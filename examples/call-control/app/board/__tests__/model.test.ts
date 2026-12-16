import { describe, expect, it } from 'vitest';
import { abilities } from '../controls';
import type { CallPresence } from '@dialstack/sdk-server';
import {
  callStatus,
  endedConsults,
  layout,
  otherSide,
  pairConsults,
  partyName,
  type Directory,
  type LocalConsult,
} from '../model';
import { boardReducer, initialBoardState, type BoardEvent } from '../state';
import { text } from '../text';
import { liveCall, slot } from './fixtures';

const dir: Directory = {
  users: [
    { id: 'user_1', name: 'Ana Ruiz' },
    { id: 'user_2', name: 'Ben Okafor' },
  ],
  names: new Map([
    ['user_1', 'Ana Ruiz'],
    ['user_2', 'Ben Okafor'],
  ]),
  extensions: new Map([
    ['user_1', '1001'],
    ['user_2', '1002'],
  ]),
};

describe('the call board model', () => {
  it('puts a call on the tile of each user it is with or ringing', () => {
    const internal = liveCall('call_a', 1, {
      direction: 'internal',
      caller: { type: 'user', user: 'user_1', hold: null },
      callee: { type: 'user', user: 'user_2', hold: null },
    });
    const board = layout(new Map([['call_a', internal]]), new Map(), dir);
    expect(board.tiles.map((t) => t.user.id)).toEqual(['user_1', 'user_2']);
    expect(otherSide(internal, 'user_1')).toBe('callee');
    expect(otherSide(internal, 'user_2')).toBe('caller');
  });

  it('puts calls with no user, and parked calls, in the waiting lane', () => {
    const inMenu = liveCall('call_a', 1, { callee: null });
    const parked = liveCall('call_b', 2);
    const board = layout(
      new Map([
        ['call_a', inMenu],
        ['call_b', parked],
      ]),
      new Map([[1, slot(1, 'call_b')]]),
      dir
    );
    expect(board.waiting.map((w) => [w.call.id, w.park?.slot])).toEqual([
      ['call_a', undefined],
      ['call_b', 1],
    ]);
    expect(board.tiles).toEqual([]);
  });

  it('reads a hold on either side as held', () => {
    const call = liveCall('call_a', 1);
    expect(callStatus(call)).toBe('connected');
    expect(callStatus({ ...call, caller: { ...call.caller!, hold: { source: 'phone' } } })).toBe(
      'held'
    );
  });

  describe('consults', () => {
    const call = liveCall('call_a', 1);
    const related = liveCall('call_b', 2, {
      direction: 'internal',
      caller: { type: 'user', user: 'user_1', hold: null },
      callee: { type: 'user', user: 'user_2', hold: null },
      related_call: 'call_a',
    });
    const asked: LocalConsult = {
      userId: 'user_1',
      party: 'caller',
      before: new Set(['call_a']),
      heldByBoard: true,
    };
    const run = (...events: BoardEvent[]) => events.reduce(boardReducer, { ...initialBoardState });
    const snapshot = (...calls: CallPresence[]): BoardEvent => ({ type: 'callsSnapshot', calls });

    it('pairs a call with the consult this board asked for, once it shows up', () => {
      const state = run(
        snapshot(call),
        { type: 'consultStarted', callId: 'call_a', consult: asked },
        snapshot(call, related)
      );
      expect(state.consults.get('call_a')?.consultId).toBe('call_b');
      expect(pairConsults(state.calls, state.consults).get('call_a')).toEqual({
        consult: related,
        userId: 'user_1',
      });
    });

    it('does not take a related call it did not ask for as a consult', () => {
      // A parked caller picked up from a phone names the call that parked them.
      const state = run(snapshot(call, related));
      expect(pairConsults(state.calls, state.consults).size).toBe(0);
    });

    it('does not claim a related call that was already up when it asked', () => {
      const state = run(snapshot(call, related), {
        type: 'consultStarted',
        callId: 'call_a',
        consult: { ...asked, before: new Set(['call_a', 'call_b']) },
      });
      expect(state.consults.get('call_a')?.consultId).toBeUndefined();
    });

    const held = { ...call, caller: { ...call.caller!, hold: { source: 'api' as const } } };
    const none = () => undefined;
    const endedAfter = (...events: BoardEvent[]) =>
      run(
        snapshot(held),
        { type: 'consultStarted', callId: 'call_a', consult: asked },
        snapshot(held, related),
        { type: 'callDeleted', id: 'call_b' },
        ...events
      );

    it('takes its hold back once the consult ends without a Complete', () => {
      const state = endedAfter();
      expect(pairConsults(state.calls, state.consults).size).toBe(0);
      expect(endedConsults(state.calls, state.consults, none)).toEqual([
        { callId: 'call_a', consult: { ...asked, consultId: 'call_b', ended: true }, resume: true },
      ]);
    });

    it('leaves a hold it did not place', () => {
      const state = run(
        snapshot(held),
        { type: 'consultStarted', callId: 'call_a', consult: { ...asked, heldByBoard: false } },
        snapshot(held, related),
        { type: 'callDeleted', id: 'call_b' }
      );
      expect(endedConsults(state.calls, state.consults, none)[0].resume).toBe(false);
    });

    it('has nothing to take back once the party is off hold', () => {
      const state = endedAfter(snapshot(call));
      expect(endedConsults(state.calls, state.consults, none)[0].resume).toBe(false);
    });

    it('waits for a Complete in flight', () => {
      const state = endedAfter();
      expect(endedConsults(state.calls, state.consults, () => 'complete')).toEqual([]);
    });

    it('forgets the consult once its call ends', () => {
      const state = endedAfter({ type: 'callDeleted', id: 'call_a' });
      expect(state.consults.size).toBe(0);
    });
  });

  it('gives a voice app taking a call a tile of its own, which cannot consult', () => {
    const withApp: Directory = {
      ...dir,
      users: [...dir.users, { id: 'va_1', name: 'AI Receptionist', voiceApp: true }],
      names: new Map([...dir.names, ['va_1', 'AI Receptionist']]),
    };
    const call = liveCall('call_v', 1, {
      callee: { type: 'voice_app', voice_app: 'va_1', hold: null },
    });
    const board = layout(new Map([['call_v', call]]), new Map(), withApp);
    expect(board.waiting).toEqual([]);
    expect(board.tiles.map((t) => [t.user.id, t.user.voiceApp])).toEqual([['va_1', true]]);
    expect(otherSide(call, 'va_1')).toBe('caller');
    expect(partyName(text, withApp, call.callee!, call, false)).toBe('AI Receptionist');

    const can = abilities({ call, party: 'caller', name: 'x', userId: 'va_1', voiceApp: true });
    expect(can).toMatchObject({ hold: true, transfer: true, park: true, consult: false });
  });
});
