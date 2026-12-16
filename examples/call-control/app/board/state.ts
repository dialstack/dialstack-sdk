import type { CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import { findConsult, type Directory, type LocalConsult, type PartySide } from './model';

export type BoardVerb =
  'hold' | 'resume' | 'end' | 'transfer' | 'park' | 'consult' | 'complete' | 'cancel';

/** A command sent on a call, until a frame shows it took effect. */
export interface BoardCommand {
  verb: BoardVerb;
  /** Who the command acts on, for its failure message. */
  name: string;
  failed: boolean;
}

/** When a command has taken effect: given its call now, every call, and the board's consults. */
export type CommandDone = (
  call: CallPresence | undefined,
  calls: Map<string, CallPresence>,
  consults: Map<string, LocalConsult>
) => boolean;

export interface CommandEntry extends BoardCommand {
  callId: string;
  token: number;
  done: CommandDone;
}

/**
 * The API only accepts a command: whether it worked shows later, on the
 * presence stream. A command with no such frame after this long is reported as
 * failed.
 */
export const COMMAND_TIMEOUT_MS = 8000;

/**
 * A consult rings the user's own phone before the person consulted, so it
 * waits as long as a phone rings.
 */
export const CONSULT_TIMEOUT_MS = 45000;

/** The two subscriptions behind the presence stream. */
export type PresenceStream = 'calls' | 'slots';

const opposite = (side: PartySide): PartySide => (side === 'caller' ? 'callee' : 'caller');

/** When `verb` on `party` of `call` has taken effect. An ended call ends every command. */
export function commandDone(verb: BoardVerb, call: CallPresence, party: PartySide): CommandDone {
  // Who is on the other side, not whether they are on hold: their own Hold
  // is no sign the transfer or park went through.
  const other = (c: CallPresence) => {
    const p = c[opposite(party)];
    return JSON.stringify([c.state, p && { ...p, hold: null }]);
  };
  const before = other(call);
  return (now) => {
    if (!now) return true;
    switch (verb) {
      case 'hold':
        return Boolean(now[party]?.hold);
      case 'resume':
        return !now[party]?.hold;
      case 'end':
        return false;
      case 'consult':
      case 'cancel':
        // Settled by the consult appearing or leaving: see the board.
        return false;
      default:
        // A transfer or park releases the other side of the call.
        return other(now) !== before;
    }
  };
}

/** What the board knows, from its presence stream and the directory. */
export interface BoardState {
  calls: Map<string, CallPresence>;
  /** The occupied park slots, by slot number. */
  parks: Map<number, ParkSlotPresence>;
  dir: Directory;
  /**
   * `loading` until the first snapshot of the calls; `failed` if the stream
   * drops before one, or stops for good. Once `live`, a dropped stream only marks it
   * reconnecting.
   */
  phase: 'loading' | 'live' | 'failed';
  /** Each subscription that dropped and has not sent a fresh snapshot yet. */
  reconnecting: Record<PresenceStream, boolean>;
  /**
   * The commands in flight, one per call per tile (the two tiles of an
   * internal call act on different parties): pending from the click until a
   * frame confirms it, failed if the API rejects it or no frame confirms it in
   * time.
   */
  commands: Map<string, CommandEntry>;
  /** The consults this board asked for, by the call each is about. */
  consults: Map<string, LocalConsult>;
}

export type BoardEvent =
  /** Every call in progress: replaces what the board had. */
  | { type: 'callsSnapshot'; calls: CallPresence[] }
  /** Every occupied park slot: replaces what the board had. */
  | { type: 'slotsSnapshot'; slots: ParkSlotPresence[] }
  | { type: 'call'; call: CallPresence }
  | { type: 'callDeleted'; id: string }
  | { type: 'slot'; slot: ParkSlotPresence }
  /** A subscription dropped and is retrying; with none named, both did. */
  | { type: 'reconnecting'; stream?: PresenceStream }
  /** The stream gave up for good: what it last said is stale. */
  | { type: 'stopped' }
  | { type: 'directory'; patch: Partial<Directory> }
  | { type: 'commandSent'; key: string; entry: CommandEntry }
  /** Ignored unless `token` is still the key's command: a newer one replaced it. */
  | { type: 'commandFailed'; key: string; token: number }
  | { type: 'commandDismissed'; key: string }
  /** The board asked for a consult about `callId`. */
  | { type: 'consultStarted'; callId: string; consult: LocalConsult }
  /** That consult is called off, or never came. */
  | { type: 'consultEnded'; callId: string };

export const EMPTY_DIR: Directory = { users: [], names: new Map(), extensions: new Map() };

export const initialBoardState: BoardState = {
  calls: new Map(),
  parks: new Map(),
  dir: EMPTY_DIR,
  phase: 'loading',
  reconnecting: { calls: false, slots: false },
  commands: new Map(),
  consults: new Map(),
};

/**
 * The commands the calls now confirm are dropped, failed ones too: a failure
 * reported on the timeout is moot once a late frame shows the change, or the
 * call has ended.
 */
function settle(state: BoardState): BoardState {
  const kept = [...state.commands].filter(
    ([, e]) => !e.done(state.calls.get(e.callId), state.calls, state.consults)
  );
  return kept.length === state.commands.size ? state : { ...state, commands: new Map(kept) };
}

/**
 * Each consult the board is waiting for claims its call when it shows up, and
 * is forgotten once either call is gone.
 */
function trackConsults(state: BoardState): BoardState {
  if (state.consults.size === 0) return state;
  const consults = new Map<string, LocalConsult>();
  const claimed = new Set<string>();
  for (const c of state.consults.values()) if (c.consultId) claimed.add(c.consultId);
  for (const [callId, c] of state.consults) {
    if (!state.calls.has(callId)) continue;
    if (c.consultId) {
      // Gone without a Complete: kept, so the board can take its hold back.
      const ended = c.ended || !state.calls.has(c.consultId);
      consults.set(callId, ended && !c.ended ? { ...c, ended } : c);
      continue;
    }
    const found = findConsult(state.calls, callId, c, claimed);
    if (found) claimed.add(found.id);
    consults.set(callId, found ? { ...c, consultId: found.id } : c);
  }
  return { ...state, consults };
}

export function boardReducer(state: BoardState, event: BoardEvent): BoardState {
  const next = apply(state, event);
  // A frame that changes the calls settles the consults and commands it confirms.
  return next.calls === state.calls && next.consults === state.consults
    ? next
    : settle(trackConsults(next));
}

function apply(state: BoardState, event: BoardEvent): BoardState {
  switch (event.type) {
    case 'callsSnapshot':
      // The calls are what the board is about: once they arrive it is live.
      return {
        ...state,
        calls: new Map(event.calls.filter((c) => c.state !== 'ended').map((c) => [c.id, c])),
        phase: 'live',
        reconnecting: { ...state.reconnecting, calls: false },
      };
    case 'slotsSnapshot':
      return {
        ...state,
        parks: new Map(event.slots.filter((s) => s.parked_call).map((s) => [s.slot, s])),
        reconnecting: { ...state.reconnecting, slots: false },
      };
    case 'call': {
      const calls = new Map(state.calls);
      if (event.call.state === 'ended') calls.delete(event.call.id);
      else calls.set(event.call.id, event.call);
      return { ...state, calls };
    }
    case 'callDeleted': {
      if (!state.calls.has(event.id)) return state;
      const calls = new Map(state.calls);
      calls.delete(event.id);
      return { ...state, calls };
    }
    case 'reconnecting':
      // Before the first snapshot there is nothing to keep showing, so the
      // failure is the state; after it, the calls stay up while it retries.
      if (state.phase !== 'live') return { ...state, phase: 'failed' };
      return {
        ...state,
        reconnecting: event.stream
          ? { ...state.reconnecting, [event.stream]: true }
          : { calls: true, slots: true },
      };
    case 'stopped':
      // Nothing will correct what the board shows, so none of it is shown.
      return {
        ...state,
        calls: new Map(),
        parks: new Map(),
        phase: 'failed',
        reconnecting: { calls: false, slots: false },
      };
    case 'slot': {
      const parks = new Map(state.parks);
      if (event.slot.parked_call) parks.set(event.slot.slot, event.slot);
      else parks.delete(event.slot.slot);
      return { ...state, parks };
    }
    case 'directory':
      return { ...state, dir: { ...state.dir, ...event.patch } };
    case 'commandSent':
      return { ...state, commands: new Map(state.commands).set(event.key, event.entry) };
    case 'commandFailed': {
      const e = state.commands.get(event.key);
      if (!e || e.token !== event.token || e.failed) return state;
      return {
        ...state,
        commands: new Map(state.commands).set(event.key, { ...e, failed: true }),
      };
    }
    case 'consultStarted':
      return { ...state, consults: new Map(state.consults).set(event.callId, event.consult) };
    case 'consultEnded': {
      if (!state.consults.has(event.callId)) return state;
      const consults = new Map(state.consults);
      consults.delete(event.callId);
      return { ...state, consults };
    }
    case 'commandDismissed': {
      if (!state.commands.has(event.key)) return state;
      const commands = new Map(state.commands);
      commands.delete(event.key);
      return { ...state, commands };
    }
  }
}

/** Whether either subscription is still catching up after a drop. */
export const isReconnecting = (state: BoardState) =>
  state.reconnecting.calls || state.reconnecting.slots;
