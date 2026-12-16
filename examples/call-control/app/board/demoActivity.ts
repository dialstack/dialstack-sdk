import type { DemoWorld } from './demoSource';
import { callUsers } from './model';

/** At most this many calls at once, so the board stays readable. */
const MAX_CALLS = 4;
/** The people who call the simulated account. */
const CALLERS: [string, string][] = [
  ['+15145550142', 'Maria Lopez'],
  ['+15145550133', 'James Whitaker'],
  ['+15145550171', 'Bright Dental'],
  ['+15145550126', 'Omar Haddad'],
  ['+15145550195', 'Lakeview Clinic'],
  ['+15145550158', 'Sofia Brandt'],
  ['+15145550164', 'Northside Pharmacy'],
  ['+15145550188', 'Elena Rossi'],
];

const between = (min: number, max: number) => min + Math.random() * (max - min);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(Math.random() * xs.length)];

/**
 * Keeps the simulated account busy: callers keep coming, phones answer them,
 * the AI receptionist hands its callers on, and some calls last minutes, so
 * there is always something to act on. One change at a time so the eye can
 * follow it: each step does the most pressing of a phone answering, the
 * receptionist handing a caller on, a call ending, or a new caller. Calls end
 * by themselves only while two others remain, so the board is never empty
 * unless the reader empties it. A consult is the reader's to finish. While
 * `visible` says no, nothing changes. Returns what stops it.
 */
export function keepBusy(world: DemoWorld, visible: () => boolean = () => true): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ends = new Map<string, number>();
  const answers = new Map<string, { at: number; who: string }>();
  const handOffs = new Map<string, number>();
  let nextArrival = 0;

  function step() {
    if (stopped) return;
    const calls = world.live();
    timer = setTimeout(step, calls.length < 2 ? between(1_500, 2_500) : between(2_800, 3_800));
    if (!visible()) return;
    const now = Date.now();
    for (const c of calls) if (!ends.has(c.id)) ends.set(c.id, now + between(60_000, 150_000));
    const live = (id: string) => calls.find((c) => c.id === id);
    const busy = new Set(
      calls.flatMap((c) => [
        ...callUsers(c),
        ...c.ringing.flatMap((p) => (p.type === 'user' ? [p.user] : [])),
      ])
    );
    const free = world
      .users()
      .filter((u) => !u.voiceApp && !busy.has(u.id))
      .map((u) => u.id);

    for (const [id, a] of answers) {
      if (live(id)?.state !== 'ringing') answers.delete(id);
      else if (now >= a.at) {
        answers.delete(id);
        return world.pickUp(id, a.who);
      }
    }
    for (const [id, at] of handOffs) {
      if (live(id)?.callee?.type !== 'voice_app') handOffs.delete(id);
      else if (now >= at && free.length > 0) {
        handOffs.delete(id);
        // The person rings and answers by themselves (demoSource).
        return world.handOff(id, free[0]);
      }
    }
    const over = calls.find((c) => !c.related_call && now > ends.get(c.id)!);
    if (over && calls.length > 2) return world.hangUp(over.id);
    if (calls.length < MAX_CALLS && free.length > 0 && now >= nextArrival) {
      nextArrival = now + between(6_000, 10_000);
      arrive(calls, free);
    }
  }

  function arrive(calls: ReturnType<DemoWorld['live']>, free: string[]) {
    const now = Date.now();
    // Now and then a long call, so there is time to act on it.
    const length = Math.random() < 0.35 ? between(240_000, 360_000) : between(50_000, 120_000);
    const shuffled = [...free].sort(() => Math.random() - 0.5);
    if (free.length >= 2 && Math.random() < 0.2) {
      const [a, b] = shuffled;
      const id = world.internal(a, b);
      ends.set(id, now + length);
      answers.set(id, { at: now + 3_000, who: b });
      return;
    }
    const onCall = new Set(calls.map((c) => c.from_number));
    const callers = CALLERS.filter(([phone]) => !onCall.has(phone));
    if (callers.length === 0) return;
    const [phone, label] = pick(callers);
    if (Math.random() < 0.3) {
      // The AI receptionist answers, then hands the caller to whoever is free.
      const id = world.incoming(phone, label);
      world.route(id, 'demo_receptionist');
      ends.set(id, now + length);
      handOffs.set(id, now + between(15_000, 30_000));
      return;
    }
    const ring = shuffled.slice(0, Math.random() < 0.5 ? 1 : 2);
    const id = world.incoming(phone, label, ring);
    ends.set(id, now + length);
    answers.set(id, { at: now + 3_000, who: ring[0] });
  }

  step();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
