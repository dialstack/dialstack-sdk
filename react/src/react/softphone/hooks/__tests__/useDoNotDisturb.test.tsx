import { renderHook, act } from '@testing-library/react';
import type { DoNotDisturbState, SetDoNotDisturbParams } from '@dialstack/sdk-webrtc';
import { useDoNotDisturbState, type DoNotDisturbPhone } from '../useDoNotDisturb';

interface Deferred {
  resolve: () => void;
  reject: (err: unknown) => void;
}

// Only the members the hook reads. `setDoNotDisturb` hands each call's promise
// to the test, so a save can settle in any order.
function fakePhone(initial: DoNotDisturbState = { user: false, device: false }) {
  let state = initial;
  const listeners = new Set<(s: DoNotDisturbState) => void>();
  const saves: Array<SetDoNotDisturbParams & Deferred> = [];
  const phone = {
    get doNotDisturb() {
      return state;
    },
    setDoNotDisturb: jest.fn(
      (params: SetDoNotDisturbParams) =>
        new Promise<void>((resolve, reject) => saves.push({ ...params, resolve, reject }))
    ),
    on: jest.fn((_event: string, fn: (s: DoNotDisturbState) => void) => listeners.add(fn)),
    off: jest.fn((_event: string, fn: (s: DoNotDisturbState) => void) => listeners.delete(fn)),
  };
  const emit = (next: DoNotDisturbState) => {
    state = next;
    listeners.forEach((fn) => fn(next));
  };
  return { phone: phone as unknown as DoNotDisturbPhone, spy: phone, saves, emit, listeners };
}

describe('useDoNotDisturbState', () => {
  it('has nothing on and the user unknown before a phone exists', () => {
    const { result } = renderHook(() => useDoNotDisturbState(null));
    expect(result.current).toMatchObject({
      user: null,
      device: false,
      userPending: null,
      userError: null,
    });
  });

  it('follows changes made elsewhere', () => {
    const f = fakePhone({ user: null, device: false });
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    expect(result.current.user).toBeNull();

    act(() => f.emit({ user: true, device: false }));
    expect(result.current).toMatchObject({ user: true, device: false });

    act(() => f.emit({ user: false, device: true }));
    expect(result.current).toMatchObject({ user: false, device: true });
  });

  it('does not save the user setting before the phone knows it', () => {
    const f = fakePhone({ user: null, device: false });
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setUser(true));
    expect(f.spy.setDoNotDisturb).not.toHaveBeenCalled();
    expect(result.current.userPending).toBeNull();
  });

  it('shows the value being saved until the save settles', async () => {
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setUser(true));
    expect(f.spy.setDoNotDisturb).toHaveBeenCalledWith({ enabled: true, scope: 'user' });
    expect(result.current.userPending).toBe(true);

    await act(async () => {
      f.emit({ user: true, device: false });
      f.saves[0].resolve();
    });
    expect(result.current).toMatchObject({ user: true, userPending: null, userError: null });
  });

  it('reports a failed save and keeps the value the phone has', async () => {
    const onError = jest.fn();
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone, onError));
    act(() => result.current.setUser(true));
    await act(async () => f.saves[0].reject({ code: 'auth_failed', message: 'expired' }));

    expect(result.current).toMatchObject({
      user: false,
      userPending: null,
      userError: { code: 'auth_failed', message: 'expired' },
    });
    expect(onError).toHaveBeenCalledWith({ code: 'auth_failed', message: 'expired' });

    act(() => result.current.clearUserError());
    expect(result.current.userError).toBeNull();
  });

  it("drops a failed save's error once the setting changes elsewhere", async () => {
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setUser(true));
    await act(async () => f.saves[0].reject({ code: 'network', message: 'lost' }));
    expect(result.current.userError).not.toBeNull();

    act(() => f.emit({ user: true, device: false }));
    expect(result.current.userError).toBeNull();
  });

  it('lets only the newest save settle', async () => {
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setUser(true));
    act(() => result.current.setUser(false));
    expect(result.current.userPending).toBe(false);

    await act(async () => f.saves[0].reject({ code: 'network', message: 'lost' }));
    expect(result.current).toMatchObject({ userPending: false, userError: null });

    await act(async () => f.saves[1].resolve());
    expect(result.current.userPending).toBeNull();
  });

  it('drops a pending save when the user changes', async () => {
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setUser(true));
    expect(result.current.userPending).toBe(true);

    act(() => f.emit({ user: null, device: false }));
    expect(result.current).toMatchObject({ user: null, userPending: null });

    await act(async () => f.saves[0].reject({ code: 'auth_failed', message: 'expired' }));
    expect(result.current.userError).toBeNull();
  });

  it('saves the device setting without a pending state', () => {
    const f = fakePhone();
    const { result } = renderHook(() => useDoNotDisturbState(f.phone));
    act(() => result.current.setDevice(true));
    expect(f.spy.setDoNotDisturb).toHaveBeenCalledWith({ enabled: true, scope: 'device' });
    expect(result.current.userPending).toBeNull();
  });

  it('starts clean on a new phone and stops listening to the old one', async () => {
    const first = fakePhone();
    const second = fakePhone({ user: true, device: true });
    const { result, rerender } = renderHook(({ phone }) => useDoNotDisturbState(phone), {
      initialProps: { phone: first.phone },
    });
    act(() => result.current.setUser(true));

    rerender({ phone: second.phone });
    expect(first.listeners.size).toBe(0);
    expect(result.current).toMatchObject({ user: true, device: true, userPending: null });

    // The old phone's save settling late changes nothing.
    await act(async () => first.saves[0].reject({ code: 'network', message: 'lost' }));
    expect(result.current.userError).toBeNull();
  });
});
