import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardReducer, initialBoardState, type BoardEvent, type BoardState } from '../state';
import { commandRunner } from '../useBoard';
import { liveCall } from './fixtures';

describe('the command runner', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    let state: BoardState = initialBoardState;
    const dispatch = (e: BoardEvent) => (state = boardReducer(state, e));
    const run = commandRunner(dispatch, () => state, new Map());
    return { dispatch, run, state: () => state };
  };
  const call = liveCall('call_a', 1);

  it('puts things back when nothing shows the command in time', async () => {
    const { dispatch, run, state } = setup();
    dispatch({ type: 'callsSnapshot', calls: [call] });
    const onFail = vi.fn();
    run(
      'k',
      'call_a',
      { verb: 'consult', name: 'x', done: () => false, timeoutMs: 1000, onFail },
      () => Promise.resolve()
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(state().commands.get('k')?.failed).toBe(true);
  });

  it('puts things back once when the request is refused', async () => {
    const { run } = setup();
    const onFail = vi.fn();
    run(
      'k',
      'call_a',
      { verb: 'consult', name: 'x', done: () => false, timeoutMs: 1000, onFail },
      () => Promise.reject(new Error('refused'))
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('leaves alone a command a frame already settled', async () => {
    const { dispatch, run } = setup();
    dispatch({ type: 'callsSnapshot', calls: [call] });
    const onFail = vi.fn();
    run(
      'k',
      'call_a',
      {
        verb: 'hold',
        name: 'x',
        done: (now) => Boolean(now?.caller?.hold),
        timeoutMs: 1000,
        onFail,
      },
      () => Promise.resolve()
    );
    dispatch({
      type: 'call',
      call: { ...call, caller: { ...call.caller!, hold: { source: 'api' } } },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(onFail).not.toHaveBeenCalled();
  });
});
