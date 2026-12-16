import type { CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';

/** A call in progress between an outside caller and a user, `minutes` old. */
export function liveCall(
  id: string,
  minutes: number,
  over: Partial<CallPresence> = {}
): CallPresence {
  const started = new Date(Date.UTC(2026, 0, 1, 12, minutes)).toISOString();
  return {
    object: 'call',
    id,
    state: 'connected',
    direction: 'inbound',
    caller: { type: 'phone_number', phone_number: '+14155550100', hold: null },
    callee: { type: 'user', user: 'user_1', hold: null },
    ringing: [],
    started_at: started,
    connected_at: started,
    from_number: '+14155550100',
    from_label: null,
    to_number: '+14155550199',
    to_label: null,
    related_call: null,
    ...over,
  } as CallPresence;
}

export function slot(n: number, call: string | null): ParkSlotPresence {
  return {
    object: 'park_slot',
    slot: n,
    parked_call: call
      ? {
          call,
          from_number: '+14155550100',
          from_label: 'Maria Lopez',
          status: 'parked',
          parked_by: 'user_1',
          parked_at: new Date(Date.UTC(2026, 0, 1, 12)).toISOString(),
          rings_back_at: new Date(Date.UTC(2026, 0, 1, 12, 3)).toISOString(),
        }
      : null,
  } as ParkSlotPresence;
}
