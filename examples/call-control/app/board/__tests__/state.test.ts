import { describe, expect, it } from 'vitest';
import type { CallPresence } from '@dialstack/sdk-server';
import {
  boardReducer,
  commandDone,
  initialBoardState,
  isReconnecting,
  type BoardEvent,
} from '../state';
import { liveCall, slot } from './fixtures';

const run = (...events: BoardEvent[]) => events.reduce(boardReducer, initialBoardState);
const mockLiveCall = (id: string, minutes: number, over: Partial<CallPresence>) =>
  liveCall(id, minutes, over);

describe('the call board state', () => {
  const snapshot = (calls: CallPresence[] = []): BoardEvent => ({ type: 'callsSnapshot', calls });

  it('fails on a drop before the first snapshot, and recovers on one after it', () => {
    expect(run({ type: 'reconnecting' }).phase).toBe('failed');
    expect(run({ type: 'reconnecting' }, snapshot()).phase).toBe('live');
  });

  it('keeps the calls up and reconnects on a drop after the first snapshot', () => {
    const call = mockLiveCall('call_a', 5, {});
    const state = run(snapshot([call]), { type: 'reconnecting' });
    expect(state.phase).toBe('live');
    expect(isReconnecting(state)).toBe(true);
    expect([...state.calls.keys()]).toEqual(['call_a']);

    // The whole stream dropped: the relay sends both snapshots again.
    const back = run(snapshot([call]), { type: 'reconnecting' }, snapshot(), {
      type: 'slotsSnapshot',
      slots: [],
    });
    expect(isReconnecting(back)).toBe(false);
  });

  it('is back once the subscription that dropped sends a fresh snapshot', () => {
    const slots: BoardEvent = { type: 'slotsSnapshot', slots: [] };
    const slotsDropped = run(snapshot(), { type: 'reconnecting', stream: 'slots' });
    expect(isReconnecting(slotsDropped)).toBe(true);
    expect(isReconnecting(boardReducer(slotsDropped, slots))).toBe(false);

    const callsDropped = run(snapshot(), { type: 'reconnecting', stream: 'calls' });
    expect(isReconnecting(boardReducer(callsDropped, slots))).toBe(true);
  });

  it('fails and shows nothing once the stream stops for good', () => {
    const state = run(
      snapshot([mockLiveCall('call_a', 5, {})]),
      { type: 'slotsSnapshot', slots: [slot(681, 'call_p')] },
      { type: 'stopped' }
    );
    expect(state.phase).toBe('failed');
    expect(state.calls.size).toBe(0);
    expect(state.parks.size).toBe(0);
  });

  it('keeps only calls in progress', () => {
    const state = run(
      snapshot([mockLiveCall('call_a', 5, {}), mockLiveCall('call_b', 5, { state: 'ended' })]),
      { type: 'call', call: mockLiveCall('call_c', 1, {}) },
      { type: 'call', call: mockLiveCall('call_a', 6, { state: 'ended' }) },
      { type: 'callDeleted', id: 'call_c' }
    );
    expect(state.calls.size).toBe(0);
  });

  it('goes live on the calls snapshot, not the slots one', () => {
    expect(run({ type: 'slotsSnapshot', slots: [] }).phase).toBe('loading');
    expect(run(snapshot()).phase).toBe('live');
  });

  it('keeps only occupied park slots', () => {
    const state = run(
      { type: 'slotsSnapshot', slots: [slot(681, 'call_p'), slot(682, null)] },
      { type: 'slot', slot: slot(683, 'call_q') },
      { type: 'slot', slot: slot(681, null) }
    );
    expect([...state.parks.keys()]).toEqual([683]);
  });

  it('merges what the directory could read', () => {
    const state = run(
      { type: 'directory', patch: { names: new Map([['usr_1', 'Alice']]) } },
      { type: 'directory', patch: { extensions: new Map([['usr_1', '101']]) } }
    );
    expect(state.dir.names.get('usr_1')).toBe('Alice');
    expect(state.dir.extensions.get('usr_1')).toBe('101');
  });

  describe('commands', () => {
    const talking = mockLiveCall('call_a', 5, {});
    const live = run(snapshot([talking]));
    const sent = (token: number): BoardEvent => ({
      type: 'commandSent',
      key: 'call_a:',
      entry: {
        callId: 'call_a',
        verb: 'hold',
        name: 'Maria',
        failed: false,
        token,
        done: commandDone('hold', talking, 'caller'),
      },
    });
    const held = mockLiveCall('call_a', 6, {
      caller: { ...talking.caller!, hold: { source: 'api' } },
    });

    it('settles a command on the frame that confirms it', () => {
      const pending = boardReducer(live, sent(1));
      expect(pending.commands.get('call_a:')?.failed).toBe(false);
      expect(boardReducer(pending, { type: 'call', call: talking }).commands.has('call_a:')).toBe(
        true
      );
      expect(boardReducer(pending, { type: 'call', call: held }).commands.has('call_a:')).toBe(
        false
      );
    });

    it('settles a transfer when the other side changes, not when it holds', () => {
      const done = commandDone('transfer', talking, 'callee');
      const none = new Map();
      const theyHold = { ...talking, caller: { ...talking.caller!, hold: { source: 'phone' } } };
      expect(done(theyHold as CallPresence, none, none)).toBe(false);
      const moved = { ...talking, caller: { type: 'user', user: 'user_2', hold: null } };
      expect(done(moved as CallPresence, none, none)).toBe(true);
    });

    it('drops a command when its call ends', () => {
      const pending = boardReducer(live, sent(1));
      expect(boardReducer(pending, { type: 'callDeleted', id: 'call_a' }).commands.size).toBe(0);
    });

    it('fails a command, unless a newer one replaced it, and keeps it until dismissed', () => {
      const pending = [sent(1), sent(2)].reduce(boardReducer, live);
      const stale = boardReducer(pending, { type: 'commandFailed', key: 'call_a:', token: 1 });
      expect(stale).toBe(pending);
      const failed = boardReducer(pending, { type: 'commandFailed', key: 'call_a:', token: 2 });
      expect(failed.commands.get('call_a:')?.failed).toBe(true);
      // A failure stays up through frames that don't show the change.
      const later = boardReducer(failed, { type: 'call', call: { ...talking } });
      expect(later.commands.get('call_a:')?.failed).toBe(true);
      expect(boardReducer(later, { type: 'commandDismissed', key: 'call_a:' }).commands.size).toBe(
        0
      );
    });

    it('drops a failure once a frame shows the change after all', () => {
      const failed = [
        sent(1),
        { type: 'commandFailed', key: 'call_a:', token: 1 } as BoardEvent,
      ].reduce(boardReducer, live);
      expect(boardReducer(failed, { type: 'call', call: held }).commands.size).toBe(0);
    });

    it('drops a failure when its call ends', () => {
      const failed = [
        sent(1),
        { type: 'commandFailed', key: 'call_a:', token: 1 } as BoardEvent,
      ].reduce(boardReducer, live);
      expect(boardReducer(failed, { type: 'callDeleted', id: 'call_a' }).commands.size).toBe(0);
    });
  });
});
