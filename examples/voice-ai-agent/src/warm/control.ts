// The call-control commands: POST /v1/calls/{call}/{verb}, and POST /v1/calls
// to create a call. Called with fetch because the SDK has no wrapper for them.
// A request is never retried: a repeated command could run twice, so a request
// that fails without an answer is an unknown outcome, reported to the caller.

export interface ControlClient {
  /** Any command: POST /v1/calls/{call}/{verb}. */
  verb(
    call: string,
    account: string,
    verb: string,
    body: Record<string, unknown>
  ): Promise<{ command_id: string }>;
  /** A created call: POST /v1/calls. */
  createCall(
    account: string,
    body: {
      type: 'direct';
      to: string;
      related_call: string;
      metadata?: Record<string, string>;
    }
  ): Promise<{ command_id: string }>;
}

const REQUEST_TIMEOUT_MS = 5_000;

export function makeControlClient(cfg: { apiBase: string; apiKey: string }): ControlClient {
  const request = async (path: string, account: string, verb: string, body: object) => {
    const res = await fetch(`${cfg.apiBase}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'DialStack-Account': account,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      // Covers the body read too. An abort is an unknown outcome: the command
      // may already have run.
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${verb} answered ${res.status}: ${text}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${verb} answered ${res.status} with a body that is not JSON: ${text}`);
    }
    const commandId = (parsed as { command_id?: unknown } | null)?.command_id;
    if (typeof commandId !== 'string' || !commandId) {
      throw new Error(`${verb} answered ${res.status} with no command_id: ${text}`);
    }
    return { command_id: commandId };
  };
  return {
    verb: (call, account, verb, body) =>
      request(`/v1/calls/${encodeURIComponent(call)}/${verb}`, account, verb, body),
    createCall: (account, body) => request('/v1/calls', account, 'create', body),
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
  if (/ answered 4\d\d/.test(String((err as Error | null)?.message))) return true;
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
