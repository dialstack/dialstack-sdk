import type { CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoAccount } from '../demoSource';
import type { StreamHandlers } from '../useBoard';

function watch() {
  const calls = new Map<string, CallPresence>();
  const slots = new Map<number, ParkSlotPresence>();
  const on: StreamHandlers = {
    calls: (all) => all.forEach((c) => calls.set(c.id, c)),
    slots: (all) => all.forEach((s) => slots.set(s.slot, s)),
    call: (c) => calls.set(c.id, c),
    callDeleted: (id) => calls.delete(id),
    slot: (s) => (s.parked_call ? slots.set(s.slot, s) : slots.delete(s.slot)),
    reconnecting: () => {},
    stopped: () => {},
  };
  return { calls, slots, on };
}

describe('demoSource', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('plays calls and applies the board commands to them', async () => {
    const { source, world } = demoAccount();
    const { calls, slots, on } = watch();
    const close = source.subscribe(on);

    const id = world.incoming('+15145550164', 'Northside Pharmacy', ['demo_ana', 'demo_ben']);
    expect(calls.get(id)!.state).toBe('ringing');
    world.pickUp(id, 'demo_ana');
    const first = calls.get(id)!;
    expect(first.state).toBe('connected');
    expect(first.callee).toMatchObject({ type: 'user', user: 'demo_ana' });

    await source.send(first.id, 'hold', { party: 'caller' });
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.get(first.id)!.caller!.hold).toEqual({ source: 'api' });

    await source.send(first.id, 'park', { party: 'caller' });
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.get(first.id)!.callee).toBeNull();
    expect([...slots.values()][0].parked_call).toMatchObject({
      call: first.id,
      parked_by: 'demo_ana',
    });

    await source.send(first.id, 'transfer', { party: 'caller', to: '103' });
    await vi.advanceTimersByTimeAsync(400);
    expect(slots.size).toBe(0);
    expect(calls.get(first.id)!.ringing).toEqual([
      { type: 'user', user: 'demo_carla', hold: null },
    ]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.get(first.id)!.callee).toMatchObject({ user: 'demo_carla' });

    await source.send(first.id, 'hangup');
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.has(first.id)).toBe(false);
    close();
  });

  it('joins a consulted user to the held party', async () => {
    const { source, world } = demoAccount();
    const { calls, on } = watch();
    source.subscribe(on);
    const id = world.incoming('+15145550164', 'Northside Pharmacy', ['demo_ana']);
    world.pickUp(id, 'demo_ana');
    const first = calls.get(id)!;

    await source.send(first.id, 'consult', { user: 'demo_ana', to: '105' });
    await vi.advanceTimersByTimeAsync(2500);
    const consult = [...calls.values()].find((c) => c.related_call === first.id)!;
    expect(consult.callee).toMatchObject({ user: 'demo_emma' });

    await source.send(first.id, 'bridge', { party: 'caller', consult: consult.id });
    await vi.advanceTimersByTimeAsync(400);
    expect(calls.has(consult.id)).toBe(false);
    expect(calls.get(first.id)!.callee).toMatchObject({ user: 'demo_emma' });
  });
});
