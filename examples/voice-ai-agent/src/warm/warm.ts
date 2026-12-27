// Warm transfer over the call-control commands, sent with the caller's call
// session token and `wait`, so every outcome comes back in the response:
//
//   hold C → create K beside C → attach K once a user answers (the agent
//   briefs the person) → decide →
//     commit: bridge C with K, displacing C's agent leg
//     abort:  hang K up, give C back to its agent (unhold)
//
// Any failure after the hold hangs K up if it exists and gives C back, and a
// compensation that fails is reported, never hidden. What a `202` (an outcome
// not known in time) leaves behind is the exception:
//   - a create's: no ID for the call it may still place; C is given back, and
//     DialStack ends that call with the session;
//   - an attach's: K is hung up and C given back;
//   - a bridge's: it may have joined C and K, so nothing is undone.
//
// The caller hanging up ends its call session, and DialStack ends K with it.
// The person hanging up during the brief closes the briefing's socket, which
// the relay reports as the decision `ended`.

import {
  requestDidNothing,
  type CommandAnswer,
  type ControlClient,
  type VerbParams,
} from './control.js';

export interface WarmDeps {
  control: ControlClient;
  /** The caller's call session token: every command is sent with it. */
  token: string;
  /** Where the consult's media goes: the agent session that briefs the person. */
  consultMediaUrl: string;
  /** Sent with the consult's attach, so /media accepts it. */
  consultStreamAuthToken?: string;
  /** Bound on the briefing's decision; defaults to 3 minutes. */
  decisionTimeoutMs?: number;
}

/** The person accepted, declined, or their call ended during the brief. */
export type Decision = 'commit' | 'abort' | 'ended';

export interface WarmRequest {
  caller: string;
  to: string;
  /** Resolves once the person has been briefed. */
  decide: (consult: string) => Promise<Decision>;
  /** The decision window closed: a later answer for this consult must be refused. */
  expire?: (consult: string) => void;
}

export type WarmResult =
  | {
      result: 'committed' | 'aborted' | 'no_answer' | 'consult_ended' | 'caller_gone';
      consult: string;
      reason?: string;
    }
  | {
      result: 'failed';
      consult?: string;
      reason: string;
      /** The bridge may have joined the calls: nothing was undone. */
      outcomeUnknown?: true;
      /** The unhold failed: the caller may still be on hold. */
      callerHeld?: true;
    };

// How long the briefing agent may take to accept or decline before the caller is given back.
const BRIEF_DECISION_MS = 180_000;

/** What a command came to. */
type Outcome =
  | { kind: 'succeeded'; call?: string | null }
  | { kind: 'failed'; reason: string }
  /** The API refused it, or it never reached the API: it did nothing. */
  | { kind: 'refused'; reason: string; status?: number }
  /** It may have run: a `202`, a timeout or a 5xx. */
  | { kind: 'unknown'; reason: string };

async function ask(send: () => Promise<CommandAnswer>): Promise<Outcome> {
  try {
    const a = await send();
    if (a.result === 'succeeded') return { kind: 'succeeded', call: a.call };
    if (a.result === 'failed') return { kind: 'failed', reason: a.reason ?? 'failed' };
    return { kind: 'unknown', reason: 'outcome_unknown' };
  } catch (err) {
    const reason = String((err as Error).message);
    if (!requestDidNothing(err)) return { kind: 'unknown', reason };
    return { kind: 'refused', reason, status: (err as { statusCode?: number }).statusCode };
  }
}

// The call is over: it ended (`call_ended`, `409`), or its session did, which
// the API answers as an unknown call or a rejected token.
function callGone(o: Outcome): boolean {
  if (o.kind === 'failed') return o.reason === 'call_ended';
  return o.kind === 'refused' && [401, 404, 409].includes(o.status ?? 0);
}

// A give-back the person never chose (no pickup, no decision) reads as no answer.
const asNoAnswer = (back: WarmResult): WarmResult =>
  back.result === 'aborted' ? { ...back, result: 'no_answer' } : back;

export async function warmTransfer(d: WarmDeps, req: WarmRequest): Promise<WarmResult> {
  const { caller, to } = req;
  const verb = <V extends keyof VerbParams>(call: string, name: V, params: VerbParams[V]) =>
    ask(() => d.control.verb(call, d.token, name, params));
  let consult: string | undefined;

  // Compensation: its own failures are collected, never thrown. The call it
  // acts on being gone counts as done; the caller gone is reported as such.
  const giveBack = async (reason?: string, consultGone = false): Promise<WarmResult> => {
    const problems = [];
    if (consult && !consultGone) {
      const h = await verb(consult, 'hangup', {});
      if (h.kind !== 'succeeded' && !callGone(h)) problems.push(`hangup ${h.reason}`);
    }
    const u = await verb(caller, 'unhold', { party: 'caller' });
    if (callGone(u)) {
      return problems.length
        ? { result: 'failed', consult, reason: ['caller gone', ...problems].join('; ') }
        : { result: 'caller_gone', consult: consult ?? '' };
    }
    if (u.kind !== 'succeeded') problems.push(`unhold ${u.reason}`);
    if (problems.length)
      return {
        result: 'failed',
        consult,
        reason: [reason, ...problems].filter(Boolean).join('; '),
        ...(u.kind !== 'succeeded' && { callerHeld: true as const }),
      };
    return consult
      ? { result: 'aborted', consult, ...(reason && { reason }) }
      : { result: 'failed', reason: reason ?? 'no consult' };
  };
  // The platform refused a step: the caller is given back, but this is not the
  // person's decision, so it is never reported as aborted.
  const refused = async (reason: string): Promise<WarmResult> => {
    const back = await giveBack(reason);
    return back.result === 'aborted' ? { result: 'failed', consult, reason } : back;
  };

  const held = await verb(caller, 'hold', { party: 'caller' });
  switch (held.kind) {
    case 'succeeded':
      break;
    case 'failed':
    case 'refused':
      return callGone(held)
        ? { result: 'caller_gone', consult: '' }
        : { result: 'failed', reason: held.reason };
    case 'unknown': {
      // The hold may have applied without our hearing so: undo it.
      const u = await verb(caller, 'unhold', { party: 'caller' });
      if (callGone(u)) return { result: 'caller_gone', consult: '' };
      return u.kind === 'succeeded'
        ? { result: 'failed', reason: held.reason }
        : { result: 'failed', reason: `${held.reason}; unhold ${u.reason}`, callerHeld: true };
    }
  }

  try {
    const created = await ask(() =>
      d.control.createCall(d.token, { type: 'direct', to, related_call: caller })
    );
    if (created.kind === 'unknown') {
      // No ID for the call it may still place: DialStack ends it with the session.
      return await giveBack(`create_outcome_unknown: ${created.reason}`);
    }
    if (created.kind !== 'succeeded' || !created.call) {
      return await giveBack(created.kind === 'succeeded' ? 'create_failed' : created.reason);
    }
    consult = created.call;

    // A person's pickup only: anything else that answers fails it with
    // `no_answer`, and the call is hung up.
    const attached = await verb(consult, 'attach', {
      url: d.consultMediaUrl,
      when: 'user_answered',
      ...(d.consultStreamAuthToken && { stream_auth_token: d.consultStreamAuthToken }),
    });
    switch (attached.kind) {
      case 'succeeded':
        break;
      case 'failed':
        if (attached.reason === 'no_answer' || attached.reason === 'call_ended') {
          return asNoAnswer(await giveBack(attached.reason, attached.reason === 'call_ended'));
        }
        return await refused(attached.reason);
      case 'refused':
        return await refused(attached.reason);
      case 'unknown':
        return await refused(`attach_outcome_unknown: ${attached.reason}`);
    }

    // The briefing: the person decides, or ends the call, or never decides.
    let timer: NodeJS.Timeout | undefined;
    const decisionTimeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), d.decisionTimeoutMs ?? BRIEF_DECISION_MS);
      timer.unref?.();
    });
    const briefed = consult;
    const decided = await Promise.race([
      Promise.resolve().then(() => req.decide(briefed)),
      decisionTimeout,
    ]).finally(() => clearTimeout(timer));
    if (decided === 'ended') {
      // The agent's leg is gone, not necessarily the person's: hang up K. A
      // person who already hung up answers call_ended, which counts as done.
      const back = await giveBack(undefined);
      return back.result === 'aborted' ? { ...back, result: 'consult_ended' } : back;
    }
    if (decided === 'abort') return await giveBack();
    // No decision is not a refusal: the person never answered the briefing.
    if (decided === 'timeout') {
      req.expire?.(briefed);
      return asNoAnswer(await giveBack('no_decision'));
    }

    return await commit(consult);
  } catch (err) {
    const back = await giveBack(String((err as Error).message));
    return back.result === 'failed'
      ? back
      : { result: 'failed', consult, reason: back.reason ?? String((err as Error).message) };
  }

  // A refused bridge gives C back. One whose outcome is unknown may have
  // joined C and K, so it is never compensated: both calls are left as they are.
  async function commit(k: string): Promise<WarmResult> {
    const b = await verb(caller, 'bridge', {
      party: 'caller',
      other: { call: k, party: 'callee' },
    });
    if (b.kind === 'succeeded') return { result: 'committed', consult: k };
    // `bridge_uncertain`: the platform could not tell whether the caller moved.
    if (b.kind === 'unknown' || (b.kind === 'failed' && b.reason === 'bridge_uncertain')) {
      return {
        result: 'failed',
        consult: k,
        reason: b.kind === 'unknown' ? `bridge_outcome_unknown: ${b.reason}` : b.reason,
        outcomeUnknown: true,
      };
    }
    return refused(b.reason);
  }
}
