/**
 * What the call board shows, from the calls in progress, the occupied park
 * slots and the account's users: pure, so the views only draw it.
 */

import type { CallParty, CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import { formatDisplayNumber } from './phone';
import type { BoardText } from './text';

/** The chip a call wears. A hold shows over `connected`. */
export type CallBoardStatus = 'ringing' | 'connected' | 'held' | 'waiting';

export function callStatus(call: CallPresence): CallBoardStatus {
  if (call.state === 'ringing') return 'ringing';
  if (call.state !== 'connected') return 'waiting';
  return call.caller?.hold || call.callee?.hold ? 'held' : 'connected';
}

/** The user or voice app a party is, by id; null for a phone number or unknown party. */
export function partyId(p: CallParty | null | undefined): string | null {
  if (p?.type === 'user') return p.user;
  if (p?.type === 'voice_app') return p.voice_app;
  return null;
}

/**
 * The users and voice apps a call is with: its caller and callee, not the
 * phones it rings. Each gets a tile.
 */
export function callUsers(call: CallPresence): string[] {
  return [call.caller, call.callee].flatMap((p) => {
    const id = partyId(p);
    return id ? [id] : [];
  });
}

export function initials(name: string): string {
  const letters = name
    .replace(/[^\p{L} ]/gu, '')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
  return letters || '#';
}

/** Oldest first, as the snapshot lists them, so a row never jumps. */
export function sortCalls(calls: Iterable<CallPresence>): CallPresence[] {
  return [...calls].sort(
    (a, b) => Date.parse(a.started_at) - Date.parse(b.started_at) || a.id.localeCompare(b.id)
  );
}

export function formatElapsed(since: string, now: number): string {
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** Fills `{name}`-style placeholders. */
export function fill(template: string, params: Record<string, string> = {}): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => params[key] ?? match);
}

/** A user, or a voice app: it takes calls too, so it gets a tile of its own. */
export interface BoardUser {
  id: string;
  name: string;
  voiceApp?: boolean;
}

export type { BoardText };

/** What the board knows about the account's users, for naming. */
export interface Directory {
  users: BoardUser[];
  /** User id to name. */
  names: Map<string, string>;
  /** User id to extension number. */
  extensions: Map<string, string>;
}

/** A party's name, and the number beside it when the name is a caller's label. */
function partyParts(
  text: BoardText,
  dir: Directory,
  party: CallParty,
  call: CallPresence,
  isCaller: boolean
): { name: string; number: string | null } {
  switch (party.type) {
    case 'user':
      return { name: dir.names.get(party.user) || text.party.user, number: null };
    case 'phone_number': {
      const number = formatDisplayNumber(party.phone_number);
      // The caller's name arrives beside the call, and only for the number
      // that placed it.
      const label = isCaller && call.from_number === party.phone_number ? call.from_label : null;
      return label && label !== party.phone_number
        ? { name: label, number }
        : { name: number, number: null };
    }
    case 'voice_app':
      return { name: dir.names.get(party.voice_app) || text.party.voiceApp, number: null };
    default:
      return { name: text.party.unknown, number: null };
  }
}

export function partyName(
  text: BoardText,
  dir: Directory,
  party: CallParty,
  call: CallPresence,
  isCaller: boolean
): string {
  const { name, number } = partyParts(text, dir, party, call, isCaller);
  return number ? `${name} · ${number}` : name;
}

function names(text: BoardText, dir: Directory, parties: CallParty[], call: CallPresence): string {
  return parties.map((p) => partyName(text, dir, p, call, false)).join(', ');
}

/** The caller's name, for a call no user has yet. */
export function callerName(text: BoardText, dir: Directory, call: CallPresence): string {
  return call.caller ? partyName(text, dir, call.caller, call, true) : text.party.unknown;
}

/**
 * Incoming or Outgoing; nothing for a call between the account's users, whose
 * tiles already say who is on it.
 */
function directionOf(text: BoardText, call: CallPresence): string {
  return call.direction === 'internal' ? '' : text.direction[call.direction];
}

/** What a call no user has yet is doing, under its caller's name. */
export function describe(text: BoardText, dir: Directory, call: CallPresence): string {
  const what =
    call.state === 'ringing' && call.ringing.length > 0
      ? fill(text.ringing, { names: names(text, dir, call.ringing, call) })
      : call.callee
        ? fill(text.with, { name: partyName(text, dir, call.callee, call, false) })
        : null;
  return [directionOf(text, call), what].filter(Boolean).join(' · ');
}

/** The side of a call a user's tile shows it from. */
export type PartySide = 'caller' | 'callee';

/** The side of `call` the user is not on: the one their tile shows and acts on. */
export function otherSide(call: CallPresence, userId: string): PartySide {
  return partyId(call.caller) === userId ? 'callee' : 'caller';
}

/** A call, and the call its user placed to consult someone first about it. */
export interface ConsultPair {
  consult: CallPresence;
  /** The user consulting: on both calls, and the one who placed the consult. */
  userId: string;
}

/**
 * A consult this board asked for, kept by the call it is about. `related_call`
 * links any calls of one conversation (a parked caller picked up from a phone
 * names the call that parked them), so only a call the board itself asked for
 * counts as a consult. One started elsewhere, or before a reload, shows as an
 * ordinary call.
 */
export interface LocalConsult {
  userId: string;
  party: PartySide;
  /** The calls already up when the board asked: the consult is none of them. */
  before: ReadonlySet<string>;
  /** The board put the party on hold for it, so it takes the hold back if the consult is called off. */
  heldByBoard: boolean;
  /** The consult's call, once it shows up. */
  consultId?: string;
  /** The consult's call came and went, and Complete did not follow. */
  ended?: boolean;
}

/**
 * The consult `consult` is waiting for, if it has shown up: a new call its
 * user placed that names the call in `related_call`.
 */
export function findConsult(
  calls: Map<string, CallPresence>,
  callId: string,
  consult: LocalConsult,
  claimed: ReadonlySet<string>
): CallPresence | undefined {
  for (const c of calls.values()) {
    if (c.related_call !== callId || consult.before.has(c.id) || claimed.has(c.id)) continue;
    if (c.caller?.type === 'user' && c.caller.user === consult.userId) return c;
  }
  return undefined;
}

/**
 * The consults that ended without a Complete, by the call each was about, and
 * whether the board takes back the hold it placed for each. A Complete still in
 * flight holds an entry back: a bridge can drop the consult before it frees the party.
 */
export function endedConsults(
  calls: Map<string, CallPresence>,
  consults: Map<string, LocalConsult>,
  pendingVerb: (callId: string, userId: string) => string | undefined
): { callId: string; consult: LocalConsult; resume: boolean }[] {
  const ended = [];
  for (const [callId, consult] of consults) {
    if (!consult.ended || pendingVerb(callId, consult.userId) === 'complete') continue;
    const held = calls.get(callId)?.[consult.party]?.hold?.source === 'api';
    ended.push({ callId, consult, resume: consult.heldByBoard && held });
  }
  return ended;
}

/** Pairs each call with the consult this board placed for it, once that consult is up. */
export function pairConsults(
  calls: Map<string, CallPresence>,
  consults: Map<string, LocalConsult>
): Map<string, ConsultPair> {
  const pairs = new Map<string, ConsultPair>();
  for (const [callId, c] of consults) {
    const consult = c.consultId ? calls.get(c.consultId) : undefined;
    if (consult && calls.has(callId)) pairs.set(callId, { consult, userId: c.userId });
  }
  return pairs;
}

/** The consult `userId` placed about transferring `call`, if any. */
export function consultOf(
  pairs: Map<string, ConsultPair>,
  callId: string,
  userId: string
): CallPresence | undefined {
  const p = pairs.get(callId);
  return p?.userId === userId ? p.consult : undefined;
}

/** The call `consult` was placed for, when `userId` placed it. */
export function consultFor(
  pairs: Map<string, ConsultPair>,
  calls: Map<string, CallPresence>,
  consultId: string,
  userId: string
): CallPresence | undefined {
  for (const [callId, p] of pairs)
    if (p.consult.id === consultId && p.userId === userId) return calls.get(callId);
  return undefined;
}

/**
 * Whom a user's call is for while nothing has answered or rung yet: the
 * account's user on the extension dialed, else the number dialed.
 */
function dialed(text: BoardText, dir: Directory, call: CallPresence): string {
  const to = call.to_number;
  if (!to) return text.party.unknown;
  const user = [...dir.extensions].find(([, number]) => number === to)?.[0];
  return (user && dir.names.get(user)) || call.to_label || formatDisplayNumber(to);
}

/** A call as a user's tile shows it: the other party, from that user's side. */
export function peerOf(
  text: BoardText,
  dir: Directory,
  call: CallPresence,
  userId: string
): { peer: string; details: string } {
  const side = otherSide(call, userId);
  const other = call[side];
  const { name: peer, number } = other
    ? partyParts(text, dir, other, call, side === 'caller')
    : {
        name:
          call.ringing.length > 0
            ? names(text, dir, call.ringing, call)
            : side === 'callee'
              ? dialed(text, dir, call)
              : text.party.unknown,
        number: null,
      };
  // A named number reads as the name, with the number beside the direction;
  // one of the account's users, with their extension.
  const only = other ?? (call.ringing.length === 1 ? call.ringing[0] : null);
  const extension = only?.type === 'user' ? dir.extensions.get(only.user) : undefined;
  const details = [
    directionOf(text, call),
    number ?? (extension && fill(text.extension, { number: extension })),
  ]
    .filter(Boolean)
    .join(' · ');
  return { peer, details };
}

/** A parked call's chip, details and timer start, from its slot. */
export function parkedParts(
  text: BoardText,
  dir: Directory,
  park: ParkSlotPresence
): { label: string; ringingBack: boolean; details: string; since: string } {
  const parked = park.parked_call!;
  const ringingBack = parked.status === 'ringing_back';
  // The parker by name: from their id, else from their extension.
  const byExtension = [...dir.extensions].find(
    ([, number]) => number === parked.parked_by_extension
  )?.[0];
  const parker =
    dir.names.get(parked.parked_by ?? byExtension ?? '') ||
    (parked.parked_by_extension
      ? fill(text.extension, { number: parked.parked_by_extension })
      : null);
  return {
    label: ringingBack ? text.ringingBack : fill(text.parkedSlot, { slot: String(park.slot) }),
    ringingBack,
    details: parker ? fill(text.parkedBy, { name: parker }) : text.parked,
    since: parked.parked_at,
  };
}

/** A parked call the board has no call for, named from its slot alone. */
export function slotCaller(text: BoardText, park: ParkSlotPresence): string {
  const parked = park.parked_call!;
  const number = formatDisplayNumber(parked.from_number);
  return parked.from_label && parked.from_label !== parked.from_number
    ? `${parked.from_label} · ${number}`
    : number || text.party.unknown;
}

export interface BoardLayout {
  /** Calls no user has yet, oldest first, with their park slot when parked. */
  waiting: { call: CallPresence; park?: ParkSlotPresence }[];
  /** Occupied slots whose call the board does not have. */
  slotsOnly: ParkSlotPresence[];
  /** The users a call is with or ringing, each with those calls. */
  tiles: { user: BoardUser; calls: CallPresence[] }[];
  /** Calls in progress plus slots the board has no call for. */
  count: number;
}

export function layout(
  calls: Map<string, CallPresence>,
  parks: Map<number, ParkSlotPresence>,
  dir: Directory
): BoardLayout {
  const parkByCall = new Map<string, ParkSlotPresence>();
  for (const park of parks.values()) {
    const id = park.parked_call?.call;
    if (id && calls.has(id)) parkByCall.set(id, park);
  }
  const slotsOnly = [...parks.values()]
    .filter((park) => !parkByCall.has(park.parked_call?.call ?? ''))
    .sort((a, b) => a.slot - b.slot);
  const byUser = new Map<string, CallPresence[]>();
  const waiting: BoardLayout['waiting'] = [];
  for (const call of sortCalls(calls.values())) {
    // A parked call waits in its slot, whoever is named on it.
    const park = parkByCall.get(call.id);
    if (park) {
      waiting.push({ call, park });
      continue;
    }
    // A call is on the tile of every user it is with or ringing; one with
    // none of them waits in the lane.
    const users = [
      ...callUsers(call),
      ...call.ringing.flatMap((p) => (p.type === 'user' ? [p.user] : [])),
    ];
    if (users.length === 0) waiting.push({ call });
    for (const id of new Set(users)) byUser.set(id, [...(byUser.get(id) ?? []), call]);
  }
  // A tile per user a call is with or ringing, in the order of the list. A
  // call can name a user the list does not have yet: it still gets a tile.
  const users = dir.users.filter((u) => byUser.has(u.id));
  const apps = new Set(
    [...calls.values()].flatMap((c) =>
      [c.caller, c.callee].flatMap((p) => (p?.type === 'voice_app' ? [p.voice_app] : []))
    )
  );
  for (const id of byUser.keys()) {
    if (!dir.names.has(id)) users.push({ id, name: '', voiceApp: apps.has(id) });
  }
  return {
    waiting,
    slotsOnly,
    tiles: users.map((user) => ({ user, calls: byUser.get(user.id)! })),
    count: calls.size + slotsOnly.length,
  };
}
