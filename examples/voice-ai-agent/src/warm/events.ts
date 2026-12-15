// The account webhook's call events, waited on by predicate. Recent events are
// kept briefly, so an event that beats the request that caused it (a command's
// outcome can arrive before its 202) is still seen by the wait that follows.
//
// The account webhook names an event's kind `type`; the voice-app webhook on
// /webhook names it `event`, so the two don't share a parser.

import { DialStack } from '@dialstack/sdk-server';

import { logger } from '../logger.js';

export interface CallEvent {
  type: string;
  data: Record<string, unknown>;
}

// Long enough for a late outcome to be retried by the webhook (about 5 minutes).
const KEEP_MS = 300_000;

export function makeCallEvents() {
  const recent: { ev: CallEvent; at: number; seq: number }[] = [];
  let seq = 0;
  const waiters = new Set<{ pred: (e: CallEvent) => boolean; resolve: (e: CallEvent) => void }>();

  return {
    push(ev: CallEvent): void {
      const now = Date.now();
      recent.push({ ev, at: now, seq: ++seq });
      while (recent.length && now - recent[0].at > KEEP_MS) recent.shift();
      for (const w of waiters) {
        if (w.pred(ev)) {
          waiters.delete(w);
          w.resolve(ev);
        }
      }
    },

    /** A position in the event stream: wait(…, since) ignores what came before it. */
    mark(): number {
      return seq;
    },

    /** The first event matching pred, already received (after since) or still to come. */
    wait(
      pred: (e: CallEvent) => boolean,
      timeoutMs: number,
      signal?: AbortSignal,
      since = 0
    ): Promise<CallEvent> {
      const seen = recent.find((r) => r.seq > since && pred(r.ev));
      if (seen) return Promise.resolve(seen.ev);
      if (signal?.aborted) return Promise.reject(new Error('event_wait_cancelled'));
      return new Promise((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          waiters.delete(w);
          reject(new Error('event_wait_cancelled'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        const w = {
          pred,
          resolve: (e: CallEvent) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            resolve(e);
          },
        };
        const timer = setTimeout(() => {
          waiters.delete(w);
          signal?.removeEventListener('abort', onAbort);
          reject(new Error('event_timeout'));
        }, timeoutMs);
        timer.unref?.(); // a wait never keeps the process alive on its own
        waiters.add(w);
      });
    },
  };
}

export type CallEvents = ReturnType<typeof makeCallEvents>;

/** Verifies and parses one /events delivery into `events`; returns the HTTP status to answer. */
export function makeEventsHandler(
  secret: string,
  events: CallEvents,
  onCallEnd: (call: string) => void = () => {}
) {
  const log = logger.child({ component: 'events' });
  return (raw: Buffer, signature: string): number => {
    let ev: { type: string; data?: Record<string, unknown> };
    try {
      ev = DialStack.webhooks.constructEvent<{ type: string; data?: Record<string, unknown> }>(
        raw,
        signature,
        secret
      );
    } catch (err) {
      log.warn({ err }, 'account webhook signature verification failed');
      return 400;
    }
    const data = ev.data ?? {};
    events.push({ type: ev.type, data });
    // Only ids and statuses: a command's metadata and a call's numbers stay out of the logs.
    log.info(
      {
        type: ev.type,
        call_id: data.call_id,
        command: data.command,
        verb: data.verb,
        reason: data.reason,
        status: data.status,
      },
      'call event'
    );
    if (ev.type === 'call.end' && typeof data.call_id === 'string') onCallEnd(data.call_id);
    return 200;
  };
}
