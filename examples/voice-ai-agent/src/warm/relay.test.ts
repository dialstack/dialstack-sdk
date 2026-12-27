import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import { takeCall, type CallerDetails } from '../calls.js';
import type { CallInfo, VoiceProvider } from '../providers/provider.js';
import { TransferRefused } from '../transfer-target.js';
import type { ControlClient } from './control.js';
import { makeWarmRelay, type ProviderRole } from './relay.js';

const UNKNOWN = { command_id: 'cmd_1' };
const FAILED = { command_id: 'cmd_1', result: 'failed', reason: 'no_answer' };

const TOKEN = 'cst_caller';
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

/** The relay under test, with a platform answering every command (`wait`) behind it. */
function rig(opts: { canBrief?: boolean; env?: Record<string, string> } = {}) {
  const providers: { role: ProviderRole; p: FakeProvider }[] = [];
  const commands: string[] = [];
  const tokens = new Set<string>();
  let n = 0;
  const control: ControlClient = {
    verb: async (call, token, verb) => {
      tokens.add(token);
      // The consult must already be known when its attach goes out.
      if (verb === 'attach')
        commands.push(`attach:${call}:${takeCall(call) ? 'remembered' : 'unknown'}`);
      else commands.push(`${verb}:${call}`);
      return { command_id: `cmd_${++n}`, result: 'succeeded', reason: null };
    },
    createCall: async (token, body) => {
      tokens.add(token);
      commands.push(`create:${body.to}`);
      return { command_id: `cmd_${++n}`, result: 'succeeded', reason: null, call: 'K' };
    },
  };
  const relay = makeWarmRelay({
    apiBase: 'http://unused',
    mediaWsUrl: 'wss://x/media',
    canBrief: opts.canBrief ?? true,
    env: opts.env ?? ENV,
    control,
    makeProvider: (role) => {
      const p = new FakeProvider();
      providers.push({ role, p });
      return p as unknown as VoiceProvider;
    },
  });
  const open = async (callId: string) => {
    const p = relay.providerFor(callInfo(callId), callerDetails(callId));
    await p.connect(callInfo(callId));
    return p as unknown as FakeProvider;
  };
  const tool = (p: FakeProvider, name: string, args: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => p.emit('tool', name, args, resolve));
  return { relay, providers, commands, tokens, open, tool };
}

const callerDetails = (callId: string): CallerDetails => ({
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
  token: callId === 'K' ? '' : TOKEN,
});

const settle = () => new Promise((r) => setTimeout(r, 30));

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
  // Losing the agent's leg ends the colleague's call before the caller is unheld.
  assert.deepEqual(r.commands.slice(-2), ['hangup:K', 'unhold:C']);
  assert.match(caller.texts[0] ?? '', /Your colleague could not take the call/);
});

test('a briefing session whose provider fails to connect hands the caller back', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.tool(caller, 'warm_transfer', { extension: '1003' });
  await settle();
  const info = callInfo('K');
  const p = r.relay.providerFor(info, callerDetails('K'));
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
  assert.deepEqual([...r.tokens], [TOKEN], "every command goes with the caller's session token");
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
    r.relay.guardTransfer('C', async () => {
      ran = true;
      return FAILED;
    }),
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
  void r2.relay.guardTransfer('C2', () => new Promise(() => {}));
  const out = await r2.tool(caller2, 'warm_transfer', { extension: '1003' });
  assert.match(String(out.error), /already in progress/);
  assert.deepEqual(r2.commands, []);
});

test('the transfer guard clears when the transfer is refused', async () => {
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

test('the transfer guard stays when the request timed out: it may already be ringing', async () => {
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

test('the transfer guard clears once the outcome is known', async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.relay.guardTransfer('C', async () => FAILED);
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).result),
    /started/
  );
});

test("an unknown outcome keeps the guard until the caller's session closes", async () => {
  const r = rig();
  const caller = await r.open('C');
  await r.relay.guardTransfer('C', async () => UNKNOWN);
  assert.match(
    String((await r.tool(caller, 'warm_transfer', { extension: '1003' })).error),
    /in progress/
  );
  caller.close();
  const back = await r.open('C');
  assert.match(
    String((await r.tool(back, 'warm_transfer', { extension: '1003' })).result),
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
    r.relay.guardTransfer('K', async () => FAILED),
    /consult cannot be transferred/
  );
});

test('a second transfer_to_human cannot replace the first while it is pending', async () => {
  const r = rig();
  let calls = 0;
  void r.relay.guardTransfer('C', () => {
    ++calls;
    return new Promise(() => {});
  });
  await assert.rejects(
    r.relay.guardTransfer('C', async () => {
      ++calls;
      return FAILED;
    }),
    /already in progress/
  );
  assert.equal(calls, 1);
});

test('the transfer guard is bounded when unknown outcomes pile up', async () => {
  const r = rig();
  const unknown = async () => UNKNOWN;
  await r.relay.guardTransfer('first', unknown);
  for (let i = 0; i < 1000; i++) await r.relay.guardTransfer(`c${i}`, unknown);
  // The oldest entry was evicted; the newest is still guarded.
  await r.relay.guardTransfer('first', unknown);
  await assert.rejects(r.relay.guardTransfer('c999', unknown), TransferRefused);
});
