import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { mock, test } from 'node:test';

import WebSocket, { WebSocketServer } from 'ws';

import { VapiProvider } from './vapi.js';

const call = {
  callId: 'call_1',
  accountId: 'acct_1',
  fromNumber: '+15550001111',
  toNumber: '+15550002222',
};

// A local WebSocket server stands in for Vapi's call socket, and `fetch` is
// mocked to return its URL, so the whole provider runs without a network.
async function harness(t: { after(fn: () => void): void }) {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (u: string, init: RequestInit) => {
    requests.push({ url: u, init });
    return new Response(JSON.stringify({ id: 'vapi_call', transport: { websocketCallUrl: url } }), {
      status: 201,
    });
  });
  const server = new Promise<WebSocket>((resolve) => wss.once('connection', resolve));
  t.after(() => {
    fetchMock.mock.restore();
    wss.close();
  });
  const p = new VapiProvider({ apiKey: 'key', assistantId: 'asst_1' });
  await p.connect(call);
  return { p, requests, socket: await server };
}

const nextMessage = (ws: WebSocket) =>
  new Promise<{ data: Buffer; isBinary: boolean }>((resolve) =>
    ws.once('message', (data, isBinary) => resolve({ data: data as Buffer, isBinary }))
  );

test('connect creates a WebSocket-transport call for the assistant, in raw μ-law 8 kHz', async (t) => {
  const h = await harness(t);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].url, 'https://api.vapi.ai/call');
  assert.equal(h.requests[0].init.method, 'POST');
  assert.equal((h.requests[0].init.headers as Record<string, string>).Authorization, 'Bearer key');
  assert.deepEqual(JSON.parse(String(h.requests[0].init.body)), {
    assistantId: 'asst_1',
    assistantOverrides: {
      variableValues: { caller_number: '+15550001111', called_number: '+15550002222' },
      clientMessages: ['user-interrupted', 'speech-update'],
    },
    transport: {
      provider: 'vapi.websocket',
      audioFormat: { format: 'mulaw', container: 'raw', sampleRate: 8000 },
    },
  });
  h.p.close();
});

test('caller audio goes to Vapi as binary frames, unchanged', async (t) => {
  const h = await harness(t);
  const got = nextMessage(h.socket);
  h.p.sendAudio(new Uint8Array([1, 2, 3]));
  const { data, isBinary } = await got;
  assert.equal(isBinary, true);
  assert.deepEqual([...data], [1, 2, 3]);
  h.p.close();
});

test('agent audio from Vapi is emitted unchanged', async (t) => {
  const h = await harness(t);
  const audio = new Promise<Uint8Array>((resolve) => h.p.once('audio', resolve));
  h.socket.send(Buffer.from([0xff, 0x7f, 0x00]), { binary: true });
  assert.deepEqual([...(await audio)], [0xff, 0x7f, 0x00]);
  h.p.close();
});

test('user-interrupted emits interrupt; other control messages do not', async (t) => {
  const h = await harness(t);
  let interrupts = 0;
  h.p.on('interrupt', () => interrupts++);
  const audio = new Promise<void>((resolve) => h.p.once('audio', () => resolve()));
  h.socket.send(JSON.stringify({ type: 'speech-update', status: 'started', role: 'user' }));
  h.socket.send(JSON.stringify({ type: 'user-interrupted' }));
  // A binary frame after the text frames: once it arrives, they have been handled.
  h.socket.send(Buffer.from([0]), { binary: true });
  await audio;
  assert.equal(interrupts, 1);
  h.p.close();
});

test('close asks Vapi to end the call, then closes the socket', async (t) => {
  const h = await harness(t);
  const got = nextMessage(h.socket);
  const closed = new Promise<void>((resolve) => h.socket.once('close', () => resolve()));
  h.p.close();
  const { data, isBinary } = await got;
  assert.equal(isBinary, false);
  assert.deepEqual(JSON.parse(data.toString('utf8')), { type: 'end-call' });
  await closed;
});

test('Vapi closing the socket emits close', async (t) => {
  const h = await harness(t);
  const closed = new Promise<void>((resolve) => h.p.once('close', () => resolve()));
  h.socket.close();
  await closed;
});

test('a rejected call create fails connect with the status', async (t) => {
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    async () => new Response('{"message":"Invalid Key"}', { status: 401 })
  );
  t.after(() => fetchMock.mock.restore());
  const p = new VapiProvider({ apiKey: 'bad', assistantId: 'asst_1' });
  await assert.rejects(p.connect(call), /Vapi POST \/call failed: 401/);
});

test('a call closed while Vapi is still creating it is ended once it exists', async (t) => {
  const wss = new WebSocketServer({ port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  const url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`;
  let respond!: (r: Response) => void;
  const fetchMock = mock.method(
    globalThis,
    'fetch',
    () => new Promise<Response>((resolve) => (respond = resolve))
  );
  t.after(() => {
    fetchMock.mock.restore();
    wss.close();
  });
  const server = new Promise<WebSocket>((resolve) => wss.once('connection', resolve));

  const p = new VapiProvider({ apiKey: 'key', assistantId: 'asst_1' });
  const connecting = p.connect(call).catch(() => {});
  await new Promise((resolve) => setImmediate(resolve));
  p.close(); // e.g. the caller hung up, or the session's connect timeout fired
  respond(new Response(JSON.stringify({ transport: { websocketCallUrl: url } }), { status: 201 }));

  const socket = await server;
  const { data } = await nextMessage(socket);
  assert.deepEqual(JSON.parse(data.toString('utf8')), { type: 'end-call' });
  await new Promise<void>((resolve) => socket.once('close', () => resolve()));
  await connecting;
});
