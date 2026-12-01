import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { LiveConnectParameters, LiveServerMessage } from '@google/genai';

import { GeminiProvider, genAIOptions, type LiveClient } from './gemini.js';

const call = {
  callId: 'call_1',
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
};

interface FakeSession {
  params: LiveConnectParameters;
  sent: unknown[];
  audio: unknown[];
  closed: boolean;
  recv(msg: LiveServerMessage): void;
  serverClose(reason?: string): void;
}

// Stands in for `ai.live`: every connect() opens a fake session whose
// callbacks the test drives as Gemini would.
function harness(opts: { bargeIn?: boolean } = {}) {
  const sessions: FakeSession[] = [];
  const ai: LiveClient = {
    live: {
      connect: async (params: LiveConnectParameters) => {
        const s: FakeSession = {
          params,
          sent: [],
          audio: [],
          closed: false,
          recv: (msg) => params.callbacks.onmessage(msg),
          serverClose: (reason = '') =>
            params.callbacks.onclose?.({ reason } as unknown as CloseEvent),
        };
        sessions.push(s);
        return {
          sendClientContent: (c: unknown) => s.sent.push(c),
          sendRealtimeInput: (i: unknown) => s.audio.push(i),
          close: () => {
            s.closed = true;
          },
        } as never;
      },
    },
  };
  const p = new GeminiProvider({ ai, model: 'm', systemPrompt: 'sys', ...opts });
  const events: string[] = [];
  p.on('close', () => events.push('close'));
  p.on('interrupt', () => events.push('interrupt'));
  return { p, sessions, events };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('AI Studio uses the v1beta API, where the Live API is served', () => {
  assert.deepEqual(genAIOptions({ GEMINI_API_KEY: 'k' }), { apiKey: 'k', apiVersion: 'v1beta' });
});

test('Vertex AI keeps the SDK default API version', () => {
  assert.deepEqual(
    genAIOptions({ GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'proj' }),
    { vertexai: true, project: 'proj', location: 'us-central1' }
  );
});

test('the session asks for context compression and resumption handles', async () => {
  const h = harness();
  await h.p.connect(call);
  const config = h.sessions[0].params.config;
  assert.deepEqual(config?.contextWindowCompression, { slidingWindow: {} });
  assert.deepEqual(config?.sessionResumption, {});
});

test('the default model is gemini-3.8-live', async () => {
  const sessions: LiveConnectParameters[] = [];
  const ai: LiveClient = {
    live: {
      connect: async (params: LiveConnectParameters) => {
        sessions.push(params);
        return { sendClientContent: () => {}, close: () => {} } as never;
      },
    },
  };
  const saved = process.env.GEMINI_MODEL;
  delete process.env.GEMINI_MODEL;
  try {
    await new GeminiProvider({ ai }).connect(call);
  } finally {
    if (saved !== undefined) process.env.GEMINI_MODEL = saved;
  }
  assert.equal(sessions[0].model, 'gemini-3.8-live');
});

test("the kickoff turn tells the agent the caller's number and the number dialled", async () => {
  const h = harness();
  await h.p.connect(call);
  const [kickoff] = h.sessions[0].sent as {
    turns: { parts: { text: string }[] }[];
    turnComplete: boolean;
  }[];
  const text = kickoff.turns[0].parts[0].text;
  assert.match(text, /\+15550001111/);
  assert.match(text, /\+15550002222/);
  assert.equal(kickoff.turnComplete, true);
});

test('goAway resumes on a new session with the latest handle, without ending the call', async () => {
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h2', resumable: true },
  } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  await settle();

  assert.equal(h.sessions.length, 2);
  const second = h.sessions[1];
  assert.deepEqual(second.params.config?.sessionResumption, { handle: 'h2' });
  assert.deepEqual(second.sent, [], 'a resumed session gets no second kickoff');
  assert.equal(first.closed, true);

  // The old session closing is expected: the call stays up.
  first.serverClose('going away');
  assert.deepEqual(h.events, []);

  h.p.sendAudio(new Uint8Array(160).fill(0xff));
  assert.equal(first.audio.length, 0);
  assert.equal(second.audio.length, 1);

  second.serverClose('bye');
  assert.deepEqual(h.events, ['close']);
});

test('goAway while the session is not resumable waits for the next resumable handle', async () => {
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  // Mid-generation: resuming from h1 now would lose what came after it.
  first.recv({ sessionResumptionUpdate: { resumable: false } } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 1);

  first.recv({
    sessionResumptionUpdate: { newHandle: 'h2', resumable: true },
  } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 2);
  assert.deepEqual(h.sessions[1].params.config?.sessionResumption, { handle: 'h2' });
});

test('goAway before any handle leaves the session to end with the call', async () => {
  const h = harness();
  await h.p.connect(call);
  h.sessions[0].recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 1);
  h.sessions[0].serverClose();
  assert.deepEqual(h.events, ['close']);
});

test('a second goAway while resuming opens only one new session', async () => {
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '5s' } } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 2);
});

async function interruptedEvents(env: string | undefined, opts: { bargeIn?: boolean } = {}) {
  const saved = process.env.GEMINI_BARGE_IN;
  if (env === undefined) delete process.env.GEMINI_BARGE_IN;
  else process.env.GEMINI_BARGE_IN = env;
  try {
    const h = harness(opts);
    await h.p.connect(call);
    h.sessions[0].recv({ serverContent: { interrupted: true } } as LiveServerMessage);
    return h.events;
  } finally {
    if (saved !== undefined) process.env.GEMINI_BARGE_IN = saved;
    else delete process.env.GEMINI_BARGE_IN;
  }
}

test('interrupted emits interrupt by default', async () => {
  assert.deepEqual(await interruptedEvents(undefined), ['interrupt']);
});

test('GEMINI_BARGE_IN=false only logs interrupted', async () => {
  assert.deepEqual(await interruptedEvents('false'), []);
});

test('the bargeIn option wins over GEMINI_BARGE_IN', async () => {
  assert.deepEqual(await interruptedEvents('false', { bargeIn: true }), ['interrupt']);
  assert.deepEqual(await interruptedEvents(undefined, { bargeIn: false }), []);
});

test('the old session closing while the resumption is still connecting ends the call', async () => {
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '1s' } } as LiveServerMessage);
  // The new connect has started but not resolved yet.
  first.serverClose('time is up');
  assert.deepEqual(h.events, ['close']);
});

test('a session that connects after the call was closed is closed, with no kickoff', async () => {
  let release!: () => void;
  const sessions: { closed: boolean; sent: unknown[] }[] = [];
  const ai: LiveClient = {
    live: {
      connect: async () => {
        await new Promise<void>((resolve) => (release = resolve));
        const s = { closed: false, sent: [] as unknown[] };
        sessions.push(s);
        return {
          sendClientContent: (c: unknown) => s.sent.push(c),
          close: () => (s.closed = true),
        } as never;
      },
    },
  };
  const p = new GeminiProvider({ ai, model: 'm' });
  const connecting = p.connect(call);
  await settle();
  p.close(); // e.g. the session's connect timeout fired
  release();
  await connecting;
  assert.equal(sessions[0].closed, true);
  assert.deepEqual(sessions[0].sent, []);
});

test('goAway before any handle resumes once a resumable handle arrives', async () => {
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 2);
  assert.deepEqual(h.sessions[1].params.config?.sessionResumption, { handle: 'h1' });
});

test('a goAway left pending by the replaced session does not resume the new one', async () => {
  let release!: () => void;
  const h = harness();
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  // Hold the replacement's connect open while the old session keeps talking.
  const gate = new Promise<void>((resolve) => (release = resolve));
  const connect = h.p['ai']!.live.connect.bind(h.p['ai']!.live);
  h.p['ai']!.live.connect = async (params) => {
    await gate;
    return connect(params);
  };
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  first.recv({ sessionResumptionUpdate: { resumable: false } } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '5s' } } as LiveServerMessage);
  release();
  await settle();
  assert.equal(h.sessions.length, 2);

  h.sessions[1].recv({
    sessionResumptionUpdate: { newHandle: 'h2', resumable: true },
  } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 2, 'no unsolicited third session');
});

test('a replaced session can neither play audio nor flush playback', async () => {
  const h = harness({ bargeIn: true });
  const audio: Uint8Array[] = [];
  h.p.on('audio', (a: Uint8Array) => audio.push(a));
  await h.p.connect(call);
  const [first] = h.sessions;
  first.recv({
    sessionResumptionUpdate: { newHandle: 'h1', resumable: true },
  } as LiveServerMessage);
  first.recv({ goAway: { timeLeft: '10s' } } as LiveServerMessage);
  await settle();
  assert.equal(h.sessions.length, 2);

  first.recv({ serverContent: { interrupted: true } } as LiveServerMessage);
  first.recv({
    serverContent: {
      modelTurn: { parts: [{ inlineData: { data: Buffer.alloc(960).toString('base64') } }] },
    },
  } as LiveServerMessage);
  assert.deepEqual(h.events, []);
  assert.equal(audio.length, 0);
});
