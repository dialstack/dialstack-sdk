// This example pauses a caller's agent while the caller is on hold. The platform
// holds the caller and leaves the attached media running, which lets an app
// keep its agent listening if it wants to; this one doesn't, because the
// agent otherwise answers the hold audio and can still be mid-sentence when
// the caller comes back.
//
// While a call is muted its session gets no audio, and what the agent says is
// dropped (speech already queued is flushed with an `interrupt`, which the
// session handles as a barge-in).

import type { EventEmitter } from 'node:events';

type Gated = EventEmitter & { sendAudio(ulaw: Uint8Array): void };

export function makeHoldGate() {
  const muted = new Set<string>();
  const sessions = new Map<string, Set<Gated>>();

  return {
    wrap(p: Gated, call: string): void {
      const send = p.sendAudio.bind(p);
      p.sendAudio = (ulaw) => {
        if (!muted.has(call)) send(ulaw);
      };
      const emit = p.emit.bind(p);
      p.emit = (event: string | symbol, ...args: unknown[]) =>
        event === 'audio' && muted.has(call) ? false : emit(event, ...args);
      const set = sessions.get(call) ?? new Set();
      set.add(p);
      sessions.set(call, set);
      p.once('close', () => {
        set.delete(p);
        if (!set.size && sessions.get(call) === set) sessions.delete(call);
      });
    },

    mute(call: string): void {
      if (muted.has(call)) return;
      muted.add(call);
      for (const p of sessions.get(call) ?? []) p.emit('interrupt');
    },

    unmute(call: string): void {
      muted.delete(call);
    },
  };
}
