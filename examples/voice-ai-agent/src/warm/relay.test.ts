import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { takeCall } from '../calls.js';
import type { CallInfo, VoiceProvider } from '../providers/provider.js';
import { TransferRefused } from '../transfer-target.js';
import type { ControlClient } from './control.js';
import { makeWarmRelay, parseWarmTimeout, type ProviderRole } from './relay.js';

const SECRET = 'whsec_test';
const ENV = { TRANSFER_EXTENSIONS: '1003:Sales' };
const callInfo = (callId: string): CallInfo => ({
  callId,
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
});

class FakeProvider extends EventEmitter {
  texts: string[] = [];
  closed = false;
  failConnect = false;
  async connect(): Promise<void> {
    if (this.failConnect) throw new Error('boom');
  }
  sendAudio(): void {}
  sendText(text: string): void {
    this.texts.push(text);
  }
  close(): void {
    this.closed = true;
    this.emit('close');
  }
}

/** The relay under test, with a scripted platform behind its call-control client. */
function rig(opts: { secret?: string; canBrief?: boolean; env?: Record<string, string> } = {}) {
  const providers: { role: ProviderRole; p: FakeProvider }[] = [];
  const commands: string[] = [];
  const ref: { relay?: ReturnType<typeof makeWarmRelay> } = {};
  let n = 0;
  const deliver = (type: string, data: object) => {
    const raw = Buffer.from(
      JSON.stringify({ id: 'evt', type, created_at: '', account: 'a', data })
    );
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto
      .createHmac('sha256', SECRET)
      .update(`${t}.${raw.toString('utf8')}`)
      .digest('hex');
    ref.relay?.eventsHandler?.(
      { body: raw, header: () => `t=${t},v1=${v1}` } as never,
      { status: () => ({ end() {} }) } as never
    );
  };
  const control: ControlClient = {
    verb: async (call, _acct, verb) => {
      const command = `cmd_${++n}`;
      // The consult must already be known when its attach goes out.
      if (verb === 'attach')
        commands.push(`attach:${call}:${takeCall(call) ? 'remembered' : 'unknown'}`);
      else commands.push(`${verb}:${call}`);
      queueMicrotask(() => deliver('call.command_succeeded', { command, verb, call_id: call }));
      return { command_id: command };
    },
    createCall: async (_acct, body) => {
      const command = `cmd_${++n}`;
      commands.push(`create:${body.to}`);
      queueMicrotask(() => {
        deliver('call.command_succeeded', { command, verb: 'create', call_id: 'K' });
        deliver('call.answered', { call_id: 'K', answered_by: { type: 'user' } });
      });
      return { command_id: command };
    },
  };
  const relay = makeWarmRelay({
    apiBase: 'http://unused',
    apiKey: 'k',
    mediaWsUrl: 'wss://x/media',
    webhookEndpointSecret: 'secret' in opts ? opts.secret : SECRET,
    canBrief: opts.canBrief ?? true,
    timeoutMs: 1000,
    env: opts.env ?? ENV,
    control,
    makeProvider: (role) => {
      const p = new FakeProvider();
      providers.push({ role, p });
      return p as unknown as VoiceProvider;
    },
  });
  ref.relay = relay;
  const open = async (callId: string) => {
    const p = relay.providerFor(callInfo(callId));
    await p.connect(callInfo(callId));
    return p as unknown as FakeProvider;
  };
  const tool = (p: FakeProvider, name: string, args: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => p.emit('tool', name, args, resolve));
  return { relay, providers, commands, open, tool, deliver };
}

const settle = () => new Promise((r) => setTimeout(r, 30));

test('warm transfer is refused with a clear error when no account webhook secret is set', async () => {
  const r = rig({ secret: undefined });
  assert.match(r.relay.disabledReason ?? '', /WEBHOOK_ENDPOINT_SECRET/);
  assert.equal(r.relay.eventsHandler, undefined);
  const caller = await r.open('C');
  const out = await r.tool(caller, 'warm_transfer', { extension: '1003' });
  assert.match(String(out.error), /Warm transfer is not available.*transfer_to_human/);
  assert.deepEqual(r.commands, []);
});

test('warm transfer is refused when there is no briefing agent', async () => {
  const r = rig({ canBrief: false });
  assert.match(r.relay.disabledReason ?? '', /briefing agent/);
  const caller = await r.open('C');
  const out = await r.tool(caller, 'warm_transfer', { extension: '1003' });
  assert.match(String(out.error), /not available/);
  assert.deepEqual(r.commands, []);
});

test('an extension off the allow-list is refused, and so is a target that is not an extension', async () => {
  const r = rig();
  const caller = await r.open('C');
  const off = await r.tool(caller, 'warm_transfer', { extension: '9999' });
  assert.match(String(off.error), /1003 \(Sales\)/);
  const r2 = rig({ env: { TRANSFER_TARGET: '+15551234567' } });
  const caller2 = await r2.open('C');
  const phone = await r2.tool(caller2, 'warm_transfer', {});
  assert.match(String(phone.error), /needs an extension/);
  assert.deepEqual([...r.commands, ...r2.commands], []);
});

test('a warm transfer without a named extension is refused, whatever TRANSFER_TARGET says', async () => {
  const r = rig({ env: { ...ENV, TRANSFER_TARGET: '1003' } });
  const caller = await r.open('C');
  for (const args of [{}, { extension: '' }, { extension: '  ' }, { extension: null }]) {
    const out = await r.tool(caller, 'warm_transfer', args);
    assert.match(String(out.error), /needs an extension/);
  }
  assert.deepEqual(r.commands, []);
});

test('a briefing session that closes before a decision hands the caller back at once', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  await settle();
  const consult = await r.open('K');
  consult.close();
  await settle();
  assert.deepEqual(r.commands.slice(-2), ['hangup:K', 'unhold:C']);
  assert.match(caller.texts[0] ?? '', /Your colleague could not take the call/);
});

test('a briefing session whose provider fails to connect hands the caller back', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  await settle();
  const info = callInfo('K');
  const p = r.relay.providerFor(info);
  (r.providers.at(-1)?.p as FakeProvider).failConnect = true;
  await assert.rejects(p.connect(info), /boom/);
  await settle();
  assert.deepEqual(r.commands.slice(-2), ['hangup:K', 'unhold:C']);
});

test("each role's tools are refused on the other's session", async () => {
  const r = rig();
  const caller = await r.open('C');
  assert.match(String((await r.tool(caller, 'accept')).error), /not available/);
  assert.match(String((await r.tool(caller, 'lookup')).error), /not available/);
});

test('commit: the consult is remembered before its attach, briefed, and bridged on accept', async () => {
  const r = rig();
  const caller = await r.open('C');
  const started = await r.tool(caller, 'warm_transfer', { extension: '1003' });
  assert.match(String(started.result), /Transfer started/);
  await settle();
  assert.deepEqual(r.commands, ['hold:C', 'create:1003', 'attach:K:remembered']);

  // The consult's socket opens: a briefing session, handed the caller's number.
  const consult = await r.open('K');
  assert.equal(r.providers.at(-1)?.role, 'brief');
  assert.match(consult.texts[0] ?? '', /\+15550001111/);
  assert.match(String((await r.tool(consult, 'warm_transfer')).error), /not available/);

  assert.deepEqual(await r.tool(consult, 'accept'), { result: 'Done.' });
  await settle();
  assert.equal(r.commands.at(-1), 'bridge:C');
  // A commit displaces the caller's session: nothing is said to it.
  assert.deepEqual(caller.texts, []);
});

test('decline: the consult is hung up, the caller unheld and told, with the message', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  await settle();
  const consult = await r.open('K');
  await r.tool(consult, 'decline', { message: 'Call back after 3' });
  await settle();
  assert.deepEqual(r.commands.slice(-2), ['hangup:K', 'unhold:C']);
  assert.match(caller.texts[0] ?? '', /Your colleague could not take the call/);
  assert.match(caller.texts[0] ?? '', /Call back after 3/);
});

test('transfer_to_human cannot race a warm transfer, and a warm transfer cannot race a transfer', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  let ran = false;
  await assert.rejects(
    r.relay.guardTransfer('C', async () => (ran = true)),
    TransferRefused
  );
  assert.equal(ran, false);
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).error),
    /already in progress/
  );

  // The other way round: a transfer_to_human in flight blocks a warm one.
  const r2 = rig();
  const caller2 = await r2.open('C2');
  await r2.relay.guardTransfer('C2', async () => 'accepted');
  const out = await r2.tool(caller2, 'warm_transfer', { extension: '1003' });
  assert.match(String(out.error), /already in progress/);
  assert.deepEqual(r2.commands, []);
});

test('the transfer guard clears when the update is refused', async () => {
  const r = rig();
  const caller = await r.open('C');
  await assert.rejects(
    r.relay.guardTransfer('C', () =>
      Promise.reject(Object.assign(new Error('refused'), { statusCode: 422 }))
    ),
    /refused/
  );
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).result),
    /started/
  );
});

test('the transfer guard stays when the update timed out: it may already be ringing', async () => {
  const r = rig();
  const caller = await r.open('C');
  await assert.rejects(
    r.relay.guardTransfer('C', () => Promise.reject(new Error('timeout'))),
    /timeout/
  );
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).error),
    /already in progress/
  );
});

test('the transfer guard clears when the connection failed before anything was sent', async () => {
  const r = rig();
  const caller = await r.open('C');
  const refused = Object.assign(new Error('connect'), {
    statusCode: 0,
    originalError: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }),
  });
  await assert.rejects(
    r.relay.guardTransfer('C', () => Promise.reject(refused)),
    /connect/
  );
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).result),
    /started/
  );
});

test('the transfer guard clears when the call comes back after a transfer that did not land', async () => {
  const r = rig();
  await r.relay.guardTransfer('C', async () => 'accepted');
  const returned = await r.open('C'); // the returning attach: a new session for the same call
  assert.match(
    String((await r.tool(returned, 'warm_transfer', { extension: '1003' })).result),
    /started/
  );
});

test('the transfer guard clears when the call ends', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.relay.guardTransfer('C', async () => 'accepted');
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).error),
    /in progress/
  );
  r.deliver('call.end', { call_id: 'C', status: 'completed' });
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).result),
    /started/
  );
});

test('a consult is never transferred', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  await settle();
  await r.open('K');
  await assert.rejects(
    r.relay.guardTransfer('K', async () => 'accepted'),
    /consult cannot be transferred/
  );
});

test('WARM_TIMEOUT is seconds, from 1 to 3600, default 45', () => {
  assert.equal(parseWarmTimeout({}), 45_000);
  assert.equal(parseWarmTimeout({ WARM_TIMEOUT: '90' }), 90_000);
  for (const bad of ['0', '3601', 'abc', '1.5', '-1']) {
    assert.throws(() => parseWarmTimeout({ WARM_TIMEOUT: bad }), /WARM_TIMEOUT/);
  }
});

test('a second transfer_to_human cannot replace the first while it is pending', async () => {
  const r = rig();
  let calls = 0;
  await r.relay.guardTransfer('C', async () => ++calls);
  await assert.rejects(
    r.relay.guardTransfer('C', async () => ++calls),
    /already in progress/
  );
  assert.equal(calls, 1);
});

test('the transfer guard is bounded when no webhook secret can clear it', async () => {
  const r = rig();
  await r.relay.guardTransfer('first', async () => 'accepted');
  for (let i = 0; i < 1000; i++) await r.relay.guardTransfer(`c${i}`, async () => 'accepted');
  // The oldest entry was evicted; the newest is still guarded.
  await r.relay.guardTransfer('first', async () => 'accepted');
  await assert.rejects(
    r.relay.guardTransfer('c999', async () => 'accepted'),
    TransferRefused
  );
});
