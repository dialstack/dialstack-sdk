// The warm transfer's brief. Each caller's conversation with the agent is kept
// in memory (never logged: it carries what the caller said) and, when the
// consult's session opens, handed to that session as a user text turn asking
// it to brief the person who answered. The agent summarises in its own words.
//
// The way back works the same: the consult's session records what the person
// said, and when they decline or hang up, the caller's agent is handed that
// as a text turn so it can tell the caller something useful. A consult's turns
// outlive its own call (it ends just before the hand-back) and go with its
// caller's.

type Role = 'caller' | 'agent';

import { boundedSet } from './bounded-set.js';
import type { WarmResult } from './warm.js';

export function makeBriefing(opts: { maxChars?: number; ttlMs?: number; now?: () => number } = {}) {
  const maxChars = opts.maxChars ?? 4000;
  const ttlMs = opts.ttlMs ?? 3600_000;
  const now = opts.now ?? Date.now;
  // When each call last recorded a turn: a call whose end never reached us
  // must not keep its words forever.
  const touched = new Map<string, number>();
  const turns = new Map<string, { role: Role; text: string }[]>();
  const consults = new Map<string, string>();
  // Text the runner sent into a session. Telnyx reports a text turn back as
  // a transcribed user turn, which must not read as the caller speaking.
  const sentText = new Map<string, string[]>();
  const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
  // Calls already forgotten: a transcript turn reported after the call ended
  // must not bring its history back. Bounded: only a late turn needs it.
  const gone = boundedSet(1000);
  const markGone = (call: string) => gone.add(call);
  const sweep = () => {
    const t = now();
    for (const [call, at] of touched) {
      if (t - at <= ttlMs) continue;
      touched.delete(call);
      turns.delete(call);
      sentText.delete(call);
      consults.delete(call);
      for (const [k, c] of consults) if (c === call) consults.delete(k);
    }
  };
  const size = (call: string) => (turns.get(call) ?? []).reduce((n, t) => n + t.text.length, 0);

  // Most recent turns first to survive the cut, then back in order.
  const lastTurns = (call: string, label: (r: Role) => string): string[] => {
    const lines: string[] = [];
    let size = 0;
    for (const t of [...(turns.get(call) ?? [])].reverse()) {
      const line = `${label(t.role)}: ${t.text}`;
      if (size + line.length > maxChars) break;
      lines.unshift(line);
      size += line.length;
    }
    return lines;
  };

  return {
    injected(call: string, text: string): void {
      const list = sentText.get(call) ?? [];
      list.push(norm(text));
      sentText.set(call, list);
    },

    record(call: string, role: Role, text: string): void {
      if (
        role === 'caller' &&
        sentText.get(call)?.some((s) => norm(text).startsWith(s.slice(0, 40)))
      )
        return;
      if (gone.has(call)) return;
      sweep();
      touched.set(call, now());
      const list = turns.get(call) ?? [];
      list.push({ role, text });
      turns.set(call, list);
      // Keep only about what a brief can use: the oldest turns go first.
      while (list.length > 1 && size(call) > 2 * maxChars) list.shift();
    },

    storedChars(call: string): number {
      return size(call);
    },

    consult(consult: string, caller: string): void {
      consults.set(consult, caller);
    },

    callerOf(consult: string): string | undefined {
      return consults.get(consult);
    },

    /** A caller's session closed with no transfer pending: its words go, the call may still reopen. */
    drop(call: string): void {
      turns.delete(call);
      sentText.delete(call);
      touched.delete(call);
    },

    forget(call: string): void {
      if (consults.has(call)) return; // kept for the hand-back
      markGone(call);
      touched.delete(call);
      turns.delete(call);
      sentText.delete(call);
      for (const [k, c] of consults) {
        if (c !== call) continue;
        consults.delete(k);
        markGone(k);
        touched.delete(k);
        turns.delete(k);
        sentText.delete(k);
      }
    },

    // Every variant opens with the same phrase, which the assistant's
    // instructions key on.
    handBack(
      consult: string,
      why: 'declined' | 'hung_up' | 'no_answer' | 'no_decision',
      message?: string
    ): string {
      const head = {
        declined: 'Your colleague could not take the call.',
        hung_up: 'Your colleague could not take the call: they hung up before taking it.',
        no_answer: 'Your colleague could not take the call: they did not pick up.',
        no_decision: 'Your colleague could not take the call: they did not say whether they would.',
      }[why];
      const lines = [
        head,
        'The caller is still on the line with you and has been on hold.',
        'Tell them kindly, pass on anything the colleague asked you to say, and offer to take a message or help another way.',
      ];
      if (message?.trim())
        lines.push(`The colleague asked you to tell the caller: ${message.trim()}`);
      if (why === 'no_answer') return lines.join('\n');
      const said = lastTurns(consult, (r) => (r === 'caller' ? 'Colleague' : 'You'));
      return [
        ...lines,
        '',
        'What was said on the call with your colleague:',
        said.length ? said.join('\n') : '(the colleague said nothing)',
      ].join('\n');
    },

    brief(caller: string, fromNumber: string): string {
      const lines = lastTurns(caller, (r) => (r === 'caller' ? 'Caller' : 'Agent'));
      return [
        'You are now on a separate call with a colleague who can take over this conversation, not the caller.',
        'Do not greet them as a caller.',
        `In two or three sentences, tell them who is calling${fromNumber ? ` (${fromNumber})` : ''} and what they need, based on the conversation below.`,
        'Then ask whether they want to take the call.',
        '',
        'Conversation so far:',
        lines.length
          ? lines.join('\n')
          : '(nothing yet: the caller was transferred before saying anything)',
      ].join('\n');
    },
  };
}

export type Briefing = ReturnType<typeof makeBriefing>;

/**
 * The hand-back a warm result owes the caller's agent, if any. None on a
 * commit or when the caller is gone, and none when the bridge's outcome is
 * unknown (it may have joined the calls). A failed unhold still hands back,
 * so the agent is not left in silence.
 */
export function handBackFor(
  r: WarmResult
): 'declined' | 'no_answer' | 'no_decision' | 'hung_up' | 'failed' | undefined {
  switch (r.result) {
    case 'aborted':
      return 'declined';
    case 'no_answer':
      // The person was reached but never decided: not the same as nobody answering.
      return r.reason === 'no_decision' ? 'no_decision' : 'no_answer';
    case 'consult_ended':
      return 'hung_up';
    case 'failed':
      return r.outcomeUnknown ? undefined : 'failed';
    default:
      return undefined;
  }
}
