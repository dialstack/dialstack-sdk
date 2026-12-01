// Google Gemini Live provider.
//
// Backed by `@google/genai`'s Live API. Two backends, selected by env:
//   • Google AI Studio  — `GEMINI_API_KEY` (simplest).
//   • Vertex AI         — `GOOGLE_GENAI_USE_VERTEXAI=true` + ADC.
//
// Gemini Live wants PCM 16-bit 16 kHz mono on the input side and emits
// PCM 16-bit 24 kHz mono on the output side. DialStack speaks μ-law 8 kHz,
// so the format conversion lives here in the provider rather than leaking
// into the session glue.
//
// Long calls: an audio session ends at 15 minutes unless context compression
// is on, and the connection is reset about every 10 minutes. We turn on
// compression and session resumption; when Gemini announces a reset with
// `goAway`, we open a new session with the latest resumption handle and
// switch to it, without touching the DialStack side of the call.
//
// Reference: https://ai.google.dev/gemini-api/docs/live

import { EventEmitter } from 'node:events';
import { GoogleGenAI, Modality } from '@google/genai';
import type {
  GoogleGenAIOptions,
  LiveConnectParameters,
  LiveServerMessage,
  Session,
} from '@google/genai';
import {
  bufferToPcm16,
  downsample24kTo8k,
  pcm16ToBuffer,
  upsample8kTo16k,
} from '../audio/resample.js';
import { mulawToPcm16, pcm16ToMulaw } from '../audio/mulaw.js';
import { logger } from '../logger.js';
import type { CallInfo, VoiceProvider } from './provider.js';

const DEFAULT_MODEL = 'gemini-3.8-live';
const DEFAULT_SYSTEM_PROMPT =
  'You are a friendly receptionist answering a phone call. Keep replies short and natural.';
const DEFAULT_KICKOFF = 'A new caller is on the line. Greet them warmly and ask how you can help.';

/** The part of `GoogleGenAI` the provider uses; tests pass a fake. */
export interface LiveClient {
  live: { connect(params: LiveConnectParameters): Promise<Session> };
}

export interface GeminiOptions {
  /** Optional override; defaults to `GEMINI_MODEL`, then gemini-3.8-live. */
  model?: string;
  /** Optional override; defaults to env or a sensible canned prompt. */
  systemPrompt?: string;
  /**
   * Drop queued agent audio when Gemini reports an interruption. On by
   * default; `GEMINI_BARGE_IN=false` turns it off, for lines where echo of the
   * agent's own voice could trigger it and cut the agent off mid-sentence.
   */
  bargeIn?: boolean;
  /** Defaults to a client built from env (see `genAIOptions`). */
  ai?: LiveClient;
}

export class GeminiProvider extends EventEmitter implements VoiceProvider {
  private session?: Session;
  private log = logger.child({ provider: 'gemini' });
  private ai?: LiveClient;
  private model = '';
  private bargeIn: boolean;
  // The latest handle Gemini says the session can be resumed from, and
  // whether the session can be resumed right now: mid-generation it can't,
  // and resuming from the older handle would lose what came after it.
  private resumeHandle?: string;
  private resumable = false;
  // goAway arrived while not resumable: resume at the next resumable update.
  private resumePending = false;
  // Each session opened gets the next number, and becomes the current one
  // only once it has connected. Only the current one may end the call, so
  // the session a resumption replaces can close quietly after the switch.
  private opened = 0;
  private generation = 0;
  private resuming = false;
  private closed = false;

  constructor(private readonly opts: GeminiOptions = {}) {
    super();
    this.bargeIn = opts.bargeIn ?? process.env.GEMINI_BARGE_IN !== 'false';
  }

  async connect(call: CallInfo): Promise<void> {
    this.ai = this.opts.ai ?? new GoogleGenAI(genAIOptions(process.env));
    this.model = this.opts.model ?? process.env.GEMINI_MODEL ?? DEFAULT_MODEL;
    const backend = process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true' ? 'vertex' : 'aistudio';
    this.log.info({ model: this.model, backend }, 'connecting to Gemini');

    const { session, gen } = await this.openSession();
    if (this.closed) {
      // The call ended (or the session's connect timeout fired) meanwhile.
      session.close();
      return;
    }
    this.session = session;
    this.generation = gen;

    // Gemini Live waits for input before speaking. Send a one-shot
    // "kickoff" turn so the agent greets the caller as soon as the call
    // connects, and tell it who is calling.
    this.session.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: kickoffText(call) }] }],
      turnComplete: true,
    });
  }

  sendAudio(ulaw: Uint8Array): void {
    if (!this.session) return;
    // μ-law 8 kHz → PCM 16 kHz, which is what Gemini Live expects.
    const pcm16k = upsample8kTo16k(mulawToPcm16(ulaw));
    this.session.sendRealtimeInput({
      audio: {
        data: pcm16ToBuffer(pcm16k).toString('base64'),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  }

  close(): void {
    this.closed = true;
    this.session?.close();
    this.session = undefined;
  }

  private async openSession(): Promise<{ session: Session; gen: number }> {
    const gen = ++this.opened;
    const current = () => gen === this.generation;
    const session = await this.ai!.live.connect({
      model: this.model,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: {
          parts: [
            {
              text:
                this.opts.systemPrompt ?? process.env.GEMINI_SYSTEM_PROMPT ?? DEFAULT_SYSTEM_PROMPT,
            },
          ],
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        contextWindowCompression: { slidingWindow: {} },
        sessionResumption: this.resumeHandle ? { handle: this.resumeHandle } : {},
      },
      callbacks: {
        onopen: () => this.log.debug({ gen }, 'Gemini live socket open'),
        onmessage: (msg) => this.handleMessage(msg, current()),
        onerror: (err) => {
          this.log.error({ err, gen }, 'Gemini live error');
          if (current()) this.emit('error', new Error(String(err.message ?? err)));
        },
        onclose: (ev) => {
          this.log.info({ reason: ev.reason, gen }, 'Gemini live closed');
          if (current()) this.emit('close', ev.reason);
        },
      },
    });
    return { session, gen };
  }

  private async resume(): Promise<void> {
    if (this.resuming || this.closed) return;
    this.resuming = true;
    const old = this.session;
    try {
      const next = await this.openSession();
      if (this.closed) {
        next.session.close();
        return;
      }
      // Switch before closing the old session, so its close is quiet. Until
      // here the old session is current: if it closes first, the call ends.
      this.session = next.session;
      this.generation = next.gen;
      this.resumable = false; // until the new session says otherwise
      this.resumePending = false; // a goAway from the old session is moot
      old?.close();
      this.log.info('resumed on a new Gemini session');
    } catch (err) {
      this.log.error({ err }, 'Gemini session resumption failed');
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.resuming = false;
    }
  }

  private handleMessage(msg: LiveServerMessage, current: boolean): void {
    // A replaced session can still deliver frames while it closes; its audio
    // or interruption must not reach the caller's playback.
    if (!current) return;

    const update = msg.sessionResumptionUpdate;
    if (update) {
      this.resumable = Boolean(update.resumable && update.newHandle);
      if (this.resumable) this.resumeHandle = update.newHandle;
    }

    if (msg.goAway) {
      this.log.info({ timeLeft: msg.goAway.timeLeft }, 'Gemini goAway');
      this.resumePending = true;
    }
    // Without a resumable handle, wait for one; if none comes, the session
    // ends with the call.
    if (this.resumePending && this.resumable) {
      this.resumePending = false;
      void this.resume();
    }

    if (msg.serverContent?.interrupted) {
      // On a line without echo cancellation, the agent's own voice can come
      // back as an interruption; GEMINI_BARGE_IN=false then only logs it.
      this.log.info({ flushing: this.bargeIn }, 'interrupted');
      if (this.bargeIn) this.emit('interrupt');
    }

    // Inbound transcripts: logged only, not forwarded in v1.
    // Gated behind LOG_TRANSCRIPTS=true — transcripts carry PII (caller
    // names, account numbers, addresses) and should not land in a log sink
    // unless explicitly opted in.
    if (process.env.LOG_TRANSCRIPTS === 'true') {
      const inText = msg.serverContent?.inputTranscription?.text;
      if (inText) this.log.debug({ text: inText }, 'caller transcript');
      const outText = msg.serverContent?.outputTranscription?.text;
      if (outText) this.log.debug({ text: outText }, 'agent transcript');
    }

    // Agent audio: PCM 24 kHz inline data → downsample to 8 kHz → encode μ-law.
    const parts = msg.serverContent?.modelTurn?.parts ?? [];
    for (const part of parts) {
      const data = part.inlineData?.data;
      if (!data) continue;
      const pcm24k = bufferToPcm16(Buffer.from(data, 'base64'));
      const pcm8k = downsample24kTo8k(pcm24k);
      this.emit('audio', pcm16ToMulaw(pcm8k));
    }
  }
}

function kickoffText(call: CallInfo): string {
  let text = process.env.GEMINI_KICKOFF_PROMPT ?? DEFAULT_KICKOFF;
  if (call.fromNumber) text += ` The caller's number is ${call.fromNumber}.`;
  if (call.toNumber) text += ` They dialled ${call.toNumber}.`;
  return text;
}

/**
 * Client options from env. AI Studio needs `v1beta`: since @google/genai
 * v3 the default is `v1`, which doesn't serve the Live API. Vertex AI keeps
 * the SDK's default (`v1beta1`).
 */
export function genAIOptions(env: NodeJS.ProcessEnv): GoogleGenAIOptions {
  if (env.GOOGLE_GENAI_USE_VERTEXAI === 'true') {
    const project = required(env, 'GOOGLE_CLOUD_PROJECT');
    const location = env.GOOGLE_CLOUD_LOCATION ?? 'us-central1';
    return { vertexai: true, project, location };
  }
  return { apiKey: required(env, 'GEMINI_API_KEY'), apiVersion: 'v1beta' };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}
