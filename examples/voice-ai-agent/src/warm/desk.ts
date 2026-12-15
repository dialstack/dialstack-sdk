// The warm transfers the agents are running. The caller's agent starts one
// (`warm_transfer`); the briefing agent on the consult decides it (`accept` /
// `decline`). One transfer per caller at a time, and one decision per consult.

import { logger } from '../logger.js';
import type { WarmRequest, WarmResult } from './warm.js';

type Decision = 'commit' | 'abort';

export interface DeskDeps {
  run(req: WarmRequest): Promise<WarmResult>;
  /** The transfer is over; `message` is what the colleague asked to pass on, if they declined. */
  onDone(caller: string, result: WarmResult, message?: string): void;
}

export function makeWarmDesk(d: DeskDeps) {
  const log = logger.child({ component: 'desk' });
  const running = new Set<string>();
  // Each consult's caller, from its attach until the transfer is over.
  const owner = new Map<string, string>();
  // Briefed consults waiting for the colleague's answer.
  const pending = new Map<string, (decision: Decision, message?: string) => void>();
  // The brief can start, and be answered, before the attach outcome reaches
  // warmTransfer; that answer is kept here until it asks.
  const early = new Map<string, { decision: Decision; message?: string }>();
  const decided = new Set<string>();

  const settle = (k: string, decision: Decision, message?: string) => {
    decided.add(k);
    const resolve = pending.get(k);
    if (resolve) {
      pending.delete(k);
      resolve(decision, message);
    } else {
      early.set(k, { decision, ...(message !== undefined && { message }) });
    }
  };

  const forget = (k: string) => {
    pending.delete(k);
    early.delete(k);
  };

  return {
    /** False when a transfer is already running for `caller`. */
    start(caller: string, to: string): boolean {
      if (running.has(caller)) return false;
      running.add(caller);
      let message: string | undefined;
      log.info({ caller, to }, 'warm transfer started by the agent');
      d.run({
        caller,
        to,
        expire: (k) => {
          forget(k);
          decided.add(k);
        },
        decide: (k) =>
          new Promise<Decision>((resolve) => {
            owner.set(k, caller);
            const kept = early.get(k);
            if (kept) {
              early.delete(k);
              message = kept.message;
              log.info({ caller, consult: k }, 'consult was decided during the attach');
              resolve(kept.decision);
              return;
            }
            pending.set(k, (decision, m) => {
              message = m;
              resolve(decision);
            });
            log.info({ caller, consult: k }, 'consult briefed; waiting for accept or decline');
          }),
      })
        .catch((err: unknown): WarmResult => ({ result: 'failed', reason: (err as Error).message }))
        .then((result) => {
          for (const [k, c] of owner) {
            if (c !== caller) continue;
            owner.delete(k);
            forget(k);
            decided.delete(k);
          }
          // A bridge that may still join the calls keeps the caller guarded
          // until its call ends.
          if (result.result === 'failed' && result.outcomeUnknown) {
            log.warn({ caller }, 'bridge outcome unknown; caller guarded until its call ends');
          } else {
            running.delete(caller);
          }
          log.info({ caller, ...result }, 'warm transfer done');
          try {
            d.onDone(caller, result, message);
          } catch (err) {
            log.error({ err, caller }, 'hand-back failed');
          }
        });
      return true;
    },

    /** `consult` is being attached for `caller`'s transfer. */
    expect(consult: string, caller: string): void {
      if (running.has(caller)) owner.set(consult, caller);
    },

    /** False when `consult` is not a consult still waiting for its answer. */
    decide(consult: string, decision: Decision, message?: string): boolean {
      if (!owner.has(consult) || decided.has(consult)) return false;
      settle(consult, decision, message);
      return true;
    },

    /** A warm transfer is running for `caller`, or its outcome is unknown. */
    busy(caller: string): boolean {
      return running.has(caller);
    },

    /** The caller's call ended: nothing of its transfer can still happen. */
    callEnded(caller: string): void {
      running.delete(caller);
    },
  };
}

export type WarmDesk = ReturnType<typeof makeWarmDesk>;
