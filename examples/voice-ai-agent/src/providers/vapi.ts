// Vapi assistant provider.
//
// Creates a Vapi call on the WebSocket transport (`POST /call` with
// `transport.provider: "vapi.websocket"`) and relays audio over the socket URL
// it returns. No Vapi phone number or SIP leg is involved.
//
//   • Audio: the call is created in raw μ-law at 8 kHz, DialStack's own format,
//     so binary frames pass through untouched in both directions.
//   • Control: text frames carry JSON. Each one is logged at debug by type.
//     We ask for the `user-interrupted` client message in
//     `assistantOverrides.clientMessages`; it arrives on the socket, and we emit
//     `interrupt` so the session drops queued agent audio.
//   • The caller's and called numbers go in `assistantOverrides.variableValues`
//     as `caller_number` and `called_number`, for `{{caller_number}}` in the
//     assistant's prompt or first message.
//   • `close()` sends `{"type":"end-call"}` so Vapi ends its side of the call.
//
// Reference: https://docs.vapi.ai/calls/websocket-transport

import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import { logger } from '../logger.js';
import type { CallInfo, VoiceProvider } from './provider.js';

export interface VapiOptions {
  /** Vapi private API key. */
  apiKey: string;
  assistantId: string;
}

const CALL_ENDPOINT = 'https://api.vapi.ai/call';

export class VapiProvider extends EventEmitter implements VoiceProvider {
  private ws?: WebSocket;
  // Set by close(), which can run while the call is still being created.
  private closed = false;
  private log = logger.child({ provider: 'vapi' });

  constructor(private readonly opts: VapiOptions) {
    super();
  }

  async connect(call: CallInfo): Promise<void> {
    const url = await this.createCall(call);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const bytes = data as Buffer;
        this.emit('audio', new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      } else {
        this.handleMessage(data.toString());
      }
    });
    ws.on('close', (code, reason) => {
      this.log.info({ code, reason: reason.toString('utf8') }, 'Vapi WS closed');
      this.emit('close', reason.toString('utf8'));
    });
    ws.on('error', (err) => {
      this.log.error({ err }, 'Vapi WS error');
      this.emit('error', err);
    });

    // Closed while Vapi was creating the call: open its socket anyway, only
    // to hang it up, so the Vapi call isn't left running.
    if (this.closed) this.close();

    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    this.log.info('Vapi call socket open');
  }

  sendAudio(ulaw: Uint8Array): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(ulaw, { binary: true });
  }

  close(): void {
    this.closed = true;
    const ws = this.ws;
    if (!ws) return; // connect() ends the call once it exists
    const endCall = () => {
      ws.send(JSON.stringify({ type: 'end-call' }));
      ws.close();
    };
    if (ws.readyState === WebSocket.OPEN) endCall();
    else if (ws.readyState === WebSocket.CONNECTING) ws.once('open', endCall);
  }

  private async createCall(call: CallInfo): Promise<string> {
    this.log.info('creating Vapi call');
    const res = await fetch(CALL_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        assistantId: this.opts.assistantId,
        assistantOverrides: {
          variableValues: {
            caller_number: call.fromNumber ?? '',
            called_number: call.toNumber ?? '',
          },
          clientMessages: ['user-interrupted', 'speech-update'],
        },
        transport: {
          provider: 'vapi.websocket',
          audioFormat: { format: 'mulaw', container: 'raw', sampleRate: 8000 },
        },
      }),
    });
    if (!res.ok) {
      const hint =
        res.status === 401
          ? ' (check VAPI_API_KEY: it must be the private key)'
          : res.status === 400 || res.status === 404
            ? ' (check VAPI_ASSISTANT_ID)'
            : '';
      throw new Error(`Vapi POST /call failed: ${res.status}${hint} ${await res.text()}`);
    }
    const body = (await res.json()) as { id?: string; transport?: { websocketCallUrl?: string } };
    const url = body.transport?.websocketCallUrl;
    if (!url) throw new Error('Vapi POST /call returned no transport.websocketCallUrl');
    this.log.info({ vapiCallId: body.id }, 'Vapi call created');
    return url;
  }

  private handleMessage(text: string): void {
    let msg: { type?: unknown };
    try {
      msg = JSON.parse(text) as { type?: unknown };
    } catch {
      this.log.warn('non-JSON text frame from Vapi');
      return;
    }
    // Only the type: transcript and conversation messages carry what the
    // caller said, which stays out of the logs unless LOG_TRANSCRIPTS is set.
    if (process.env.LOG_TRANSCRIPTS === 'true') this.log.debug({ msg }, 'Vapi message');
    else this.log.debug({ type: msg.type }, 'Vapi message');

    if (msg.type === 'user-interrupted') {
      this.log.debug('user interrupted (barge-in)');
      this.emit('interrupt');
    }
  }
}
