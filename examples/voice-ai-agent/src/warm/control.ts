// The call-control commands, sent with the caller's call session token. Each is
// sent with `wait`, so the response carries the outcome; an answer without a
// `result` means it was not known within 45 seconds.
//
// A request is never retried: a repeated command could run twice, so a request
// that fails without an answer is an unknown outcome, reported to the caller.

import { DialStack } from '@dialstack/sdk-server';
import type {
  CallAttachParams,
  CallBridgeParams,
  CallCreateDirectParams,
  CallHangupParams,
  CallHoldParams,
} from '@dialstack/sdk-server';

/** A command's answer: its outcome, or only `command_id` when it is unknown (`202`). */
export interface CommandAnswer {
  command_id: string;
  result?: 'succeeded' | 'failed';
  reason?: string | null;
  /** A create's placed call; `null` when no call was placed. */
  call?: string | null;
}

/** The commands a warm transfer sends on a call, with their parameters. */
export interface VerbParams {
  hold: CallHoldParams;
  unhold: CallHoldParams;
  hangup: CallHangupParams;
  attach: CallAttachParams;
  bridge: CallBridgeParams;
}
type Verb = keyof VerbParams;

export interface ControlClient {
  /** A command on a call: POST /v1/calls/{call}/{verb}. */
  verb<V extends Verb>(
    call: string,
    token: string,
    verb: V,
    params: VerbParams[V]
  ): Promise<CommandAnswer>;
  /** A created call: POST /v1/calls. */
  createCall(token: string, params: CallCreateDirectParams): Promise<CommandAnswer>;
}

// Past the 45 seconds a request sent with `wait` may take.
const REQUEST_TIMEOUT_MS = 55_000;

export function makeControlClient(cfg: { apiBase: string }): ControlClient {
  // The session's token, never the platform key. The account is the session's,
  // so none is named.
  const callsOf = (token: string) =>
    new DialStack(token, { apiUrl: cfg.apiBase, timeout: REQUEST_TIMEOUT_MS }).calls;
  return {
    verb: (call, token, verb, params) => {
      const calls: {
        [V in Verb]: (call: string, params: VerbParams[V]) => Promise<CommandAnswer>;
      } = callsOf(token);
      return calls[verb](call, { ...params, wait: true });
    },
    createCall: (token, params) => callsOf(token).create({ ...params, wait: true }),
  };
}

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * True when a failed request cannot have run: DialStack refused it (a 4xx), or
 * it never reached DialStack. A timeout or a 5xx may have run.
 */
export function requestDidNothing(err: unknown): boolean {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  if (typeof status === 'number' && status >= 400 && status < 500) return true;
  return connectionNeverMade(err);
}

/** True when a request failed before a connection was made, so nothing reached DialStack. */
export function connectionNeverMade(err: unknown): boolean {
  const e = err as {
    code?: unknown;
    cause?: { code?: unknown };
    originalError?: { code?: unknown; cause?: { code?: unknown } };
  } | null;
  const code = e?.code ?? e?.cause?.code ?? e?.originalError?.code ?? e?.originalError?.cause?.code;
  return typeof code === 'string' && NOT_SENT.has(code);
}
