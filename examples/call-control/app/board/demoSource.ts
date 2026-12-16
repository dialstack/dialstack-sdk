import type { CallParty, CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import type { BoardSource, DirectoryUser, StreamHandlers } from './useBoard';

/**
 * A simulated account for trying the board without a key: a few users, the
 * calls the tour places on it, and the same commands the server route
 * accepts, applied to those calls. Nothing leaves the browser.
 */

const USERS: DirectoryUser[] = [
  { id: 'demo_ana', name: 'Ana Ruiz', extension: '101' },
  { id: 'demo_ben', name: 'Ben Okafor', extension: '102' },
  { id: 'demo_carla', name: 'Carla Diaz', extension: '103' },
  { id: 'demo_dev', name: 'Dev Patel', extension: '104' },
  { id: 'demo_emma', name: 'Emma Laurent', extension: '105' },
  { id: 'demo_receptionist', name: 'AI Receptionist', extension: '200', voiceApp: true },
];

/** How long a dialed user or number takes to answer. */
const ANSWER_MS = 1800;
/** How long a command takes to show on the stream, as over a network. */
const LATENCY_MS = 300;

const user = (id: string): CallParty => ({ type: 'user', user: id, hold: null });
const number = (phone_number: string): CallParty => ({
  type: 'phone_number',
  phone_number,
  hold: null,
});

const voiceApp = (id: string): CallParty => ({ type: 'voice_app', voice_app: id, hold: null });

/** The user, voice app or number a command names, as a party. */
function target(to: string): CallParty {
  const u = USERS.find((x) => x.extension === to || x.id === to);
  if (!u) return number(to);
  return u.voiceApp ? voiceApp(u.id) : user(u.id);
}

const userOf = (p: CallParty | null | undefined) => (p?.type === 'user' ? p.user : null);
const other = (party: 'caller' | 'callee') => (party === 'caller' ? 'callee' : 'caller');

class Simulation {
  private calls = new Map<string, CallPresence>();
  private slots = new Map<number, ParkSlotPresence>();
  private listeners = new Set<StreamHandlers>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private seq = 0;

  subscribe(on: StreamHandlers): () => void {
    this.listeners.add(on);
    on.calls([...this.calls.values()]);
    on.slots([...this.slots.values()]);
    return () => {
      this.listeners.delete(on);
      if (this.listeners.size === 0) this.stop();
    };
  }

  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
  }

  stop() {
    this.timers.forEach((t) => clearTimeout(t));
    this.timers.clear();
    for (const id of [...this.calls.keys()]) this.drop(id);
  }

  // The stream.

  private put(call: CallPresence) {
    this.calls.set(call.id, call);
    this.listeners.forEach((on) => on.call(call));
  }

  private drop(id: string) {
    if (!this.calls.delete(id)) return;
    this.listeners.forEach((on) => on.callDeleted(id));
    for (const [n, s] of this.slots) {
      if (s.parked_call?.call === id) this.unpark(n);
    }
    // A consult goes with the call it was placed for.
    for (const c of [...this.calls.values()]) if (c.related_call === id) this.drop(c.id);
  }

  private unpark(n: number) {
    this.slots.delete(n);
    this.listeners.forEach((on) => on.slot({ object: 'park_slot', slot: n, parked_call: null }));
  }

  // Calls.

  private start(fields: Partial<CallPresence>): string {
    const id = `demo_call_${++this.seq}`;
    const now = new Date().toISOString();
    this.put({
      object: 'call',
      id,
      state: 'ringing',
      direction: 'inbound',
      caller: null,
      callee: null,
      ringing: [],
      started_at: now,
      answered_at: null,
      connected_at: null,
      from_number: '',
      from_label: null,
      to_number: null,
      to_label: null,
      related_call: null,
      ...fields,
    } as CallPresence);
    return id;
  }

  private update(id: string, change: (c: CallPresence) => Partial<CallPresence>): boolean {
    const call = this.calls.get(id);
    if (!call) return false;
    this.put({ ...call, ...change(call) });
    return true;
  }

  /** Rings `who` on the call, then they answer as `side`. */
  private ring(id: string, side: 'caller' | 'callee', who: CallParty) {
    // A voice app answers at once: a ringing phase would show the caller in
    // the waiting lane for a moment, as if parked.
    if (who.type === 'voice_app') return this.answer(id, side, who);
    const rung = this.update(id, () => ({
      state: 'ringing',
      [side]: null,
      ringing: who.type === 'user' ? [who] : [],
    }));
    if (rung) this.after(ANSWER_MS, () => this.answer(id, side, who));
  }

  private answer(id: string, side: 'caller' | 'callee', who: CallParty) {
    this.update(id, (c) => ({
      state: 'connected',
      [side]: who,
      ringing: [],
      answered_at: c.answered_at ?? new Date().toISOString(),
      connected_at: c.connected_at ?? new Date().toISOString(),
    }));
  }

  private setHold(id: string, party: 'caller' | 'callee', on: boolean) {
    this.update(id, (c) => {
      const p = c[party];
      if (!p) return {};
      if (!on && p.hold?.source === 'phone') return {};
      return { [party]: { ...p, hold: on ? { source: 'api' } : null } };
    });
  }

  /** Hands `party` to `to`; the other side is released. */
  private transfer(id: string, party: 'caller' | 'callee', to: string) {
    const call = this.calls.get(id);
    const moving = call?.[party];
    if (!call || !moving) return;
    for (const [n, s] of this.slots) if (s.parked_call?.call === id) this.unpark(n);
    this.update(id, () => ({ caller: { ...moving, hold: null }, callee: null }));
    this.ring(id, 'callee', target(to));
  }

  private park(id: string, party: 'caller' | 'callee') {
    const call = this.calls.get(id);
    const parked = call?.[party];
    if (!call || !parked) return;
    let n = 701;
    while (this.slots.has(n)) n++;
    const parker = userOf(call[other(party)]);
    const now = Date.now();
    this.update(id, () => ({
      state: 'initiated',
      caller: { ...parked, hold: null },
      callee: null,
    }));
    const slot: ParkSlotPresence = {
      object: 'park_slot',
      slot: n,
      parked_call: {
        call: id,
        from_number: parked.type === 'phone_number' ? parked.phone_number : call.from_number,
        from_label: call.from_label ?? '',
        caller_verification: null,
        status: 'parked',
        parked_by: parker,
        parked_at: new Date(now).toISOString(),
        rings_back_at: new Date(now + 120_000).toISOString(),
      },
    };
    this.slots.set(n, slot);
    this.listeners.forEach((on) => on.slot(slot));
  }

  private consult(id: string, byUser: string, to: string): string | null {
    if (!this.calls.has(id)) return null;
    const consult = this.start({
      direction: 'internal',
      caller: user(byUser),
      from_number: USERS.find((u) => u.id === byUser)?.extension ?? '',
      to_number: to,
      related_call: id,
    });
    this.ring(consult, 'callee', target(to));
    return consult;
  }

  /** Joins `party` of the call to whoever answered the consult. */
  private bridge(id: string, party: 'caller' | 'callee', consultId: string) {
    const consult = this.calls.get(consultId);
    const call = this.calls.get(id);
    if (!consult?.callee || !call?.[party]) return;
    const joined = consult.callee;
    this.drop(consultId);
    this.update(id, (c) => ({ [party]: { ...c[party]!, hold: null }, [other(party)]: joined }));
  }

  // Commands from the board: the same verbs and bodies as the server route.

  send(callId: string, verb: string, body: Record<string, string> = {}): Promise<unknown> {
    if (!this.calls.has(callId)) return Promise.reject(new Error(`${verb} answered 404`));
    const party = (body.party === 'callee' ? 'callee' : 'caller') as 'caller' | 'callee';
    this.after(LATENCY_MS, () => {
      switch (verb) {
        case 'hold':
          return this.setHold(callId, party, true);
        case 'unhold':
          return this.setHold(callId, party, false);
        case 'hangup':
          return this.drop(callId);
        case 'transfer':
          return this.transfer(callId, party, body.to);
        case 'park':
          return this.park(callId, party);
        case 'consult':
          return void this.consult(callId, body.user, body.to);
        case 'bridge':
          return this.bridge(callId, party, body.consult);
      }
    });
    return Promise.resolve({ object: 'call_command', command_id: `demo_cmd_${++this.seq}` });
  }

  // What happens on the account outside the board: callers, phones answering,
  // people hanging up. demoActivity.ts plays these, and so does the docs tour.

  /** An outside caller, ringing `users` or, with none, waiting in a menu. */
  incoming(phone: string, label: string, users: string[] = []): string {
    return this.start({
      state: users.length ? 'ringing' : 'initiated',
      from_number: phone,
      from_label: label,
      caller: number(phone),
      ringing: users.map(user),
    });
  }

  /** One user calling another. */
  internal(from: string, to: string): string {
    const ext = (id: string) => USERS.find((u) => u.id === id)?.extension ?? '';
    return this.start({
      direction: 'internal',
      from_number: ext(from),
      to_number: ext(to),
      caller: user(from),
      ringing: [user(to)],
    });
  }

  /** `userId` picks up the call from their phone, if it is still ringing. */
  pickUp(id: string, userId: string) {
    if (this.calls.get(id)?.state !== 'ringing') return;
    this.answer(id, 'callee', user(userId));
  }

  /** The calls in progress. */
  live(): CallPresence[] {
    return [...this.calls.values()];
  }

  /** The account's users. */
  users(): DirectoryUser[] {
    return USERS;
  }

  /** The call rings `id`'s user, or reaches its voice app, which answers. */
  route(id: string, to: string) {
    this.ring(id, 'callee', target(to));
  }

  /** Whoever has the call hands its caller to `to`, as a blind transfer. */
  handOff(id: string, to: string) {
    const to_ = USERS.find((u) => u.id === to)?.extension ?? to;
    this.transfer(id, 'caller', to_);
  }

  hangUp(id: string) {
    this.drop(id);
  }

  clear() {
    for (const id of [...this.calls.keys()]) this.drop(id);
  }
}

/** The simulated account's side of things, for the tour to play. */
export type DemoWorld = Pick<
  Simulation,
  'incoming' | 'internal' | 'pickUp' | 'route' | 'handOff' | 'hangUp' | 'clear' | 'live' | 'users'
>;

/** A fresh simulated account: the board's source, and the world around it. */
export function demoAccount(): { source: BoardSource; world: DemoWorld } {
  const sim = new Simulation();
  return {
    source: {
      subscribe: (on) => sim.subscribe(on),
      send: (callId, verb, body) => sim.send(callId, verb, body as Record<string, string>),
      users: async () => USERS,
    },
    world: sim,
  };
}
