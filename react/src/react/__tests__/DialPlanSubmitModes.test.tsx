import React, { createRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import type {
  DialPlan as DialPlanData,
  DialPlanHandle,
  DialStackInstance,
} from '@dialstack/sdk-js';
import { DialPlan } from '../DialPlan';
import { DialstackComponentsProvider } from '../DialstackComponentsProvider';

// React Flow measures its viewport.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const plan: DialPlanData = {
  id: 'dp_1',
  name: 'Main',
  entry_node: 'hang',
  nodes: [{ id: 'hang', type: 'hang_up', config: {} }],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
} as DialPlanData;

function makeDialstack() {
  const dialPlans = {
    retrieve: jest.fn(async () => plan),
    update: jest.fn(async () => plan),
    create: jest.fn(async () => plan),
    list: jest.fn(async () => []),
  };
  const dialstack = {
    getAppearance: () => undefined,
    dialPlans,
    schedules: { retrieve: jest.fn() },
    audioClips: { list: jest.fn(async () => []) },
    resolveRoutingTarget: jest.fn(async () => null),
    create: jest.fn(),
    update: jest.fn(),
    logout: jest.fn(),
    addAppearanceTarget: jest.fn(),
    removeAppearanceTarget: jest.fn(),
  } as unknown as DialStackInstance;
  return { dialstack, dialPlans };
}

function renderPlan(dialstack: DialStackInstance, props: React.ComponentProps<typeof DialPlan>) {
  const ref = createRef<DialPlanHandle>();
  render(
    <DialstackComponentsProvider dialstack={dialstack}>
      <DialPlan ref={ref} mode="edit" {...props} />
    </DialstackComponentsProvider>
  );
  return ref;
}

describe('DialPlan submit modes', () => {
  it('hands an existing plan to onSaveRequested without loading or saving it', async () => {
    const { dialstack, dialPlans } = makeDialstack();
    const onSaveRequested = jest.fn(async () => undefined);
    const onSave = jest.fn();
    const ref = renderPlan(dialstack, { initialValue: plan, onSaveRequested, onSave });

    await waitFor(() => expect(ref.current).toBeTruthy());
    await act(async () => {
      await ref.current!.save();
    });

    expect(dialPlans.retrieve).not.toHaveBeenCalled();
    expect(dialPlans.update).not.toHaveBeenCalled();
    expect(onSaveRequested).toHaveBeenCalledWith(
      expect.objectContaining({ entry_node: expect.any(String), nodes: expect.any(Array) })
    );
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 'dp_1' }));
  });

  it.each(['view', 'edit'] as const)(
    'waits for the host value in %s mode instead of fetching',
    async (mode) => {
      const { dialstack, dialPlans } = makeDialstack();
      const onLoadError = jest.fn();
      const onCreateRequested = jest.fn();
      const ref = renderPlan(dialstack, {
        mode,
        dialPlanId: 'dp_1',
        submitMode: 'host',
        onSaveRequested: jest.fn(),
        onCreateRequested,
        onLoadError,
      });

      await waitFor(() => expect(ref.current).toBeTruthy());
      if (mode === 'edit') {
        await act(async () => {
          await ref.current!.save().catch(() => undefined);
        });
      }

      expect(dialPlans.retrieve).not.toHaveBeenCalled();
      expect(onLoadError).not.toHaveBeenCalled();
      expect(onCreateRequested).not.toHaveBeenCalled();
    }
  );

  it('creates through onCreateRequested once, then saves through onSaveRequested', async () => {
    const { dialstack, dialPlans } = makeDialstack();
    const onCreateRequested = jest.fn(async () => ({ dialPlanId: 'dp_new' }));
    const onSaveRequested = jest.fn(async () => undefined);
    const ref = renderPlan(dialstack, { onCreateRequested, onSaveRequested });

    await waitFor(() => expect(ref.current).toBeTruthy());
    await act(async () => {
      await ref.current!.save();
    });
    await act(async () => {
      await ref.current!.save();
    });

    expect(dialPlans.create).not.toHaveBeenCalled();
    expect(onCreateRequested).toHaveBeenCalledTimes(1);
    expect(onCreateRequested).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.any(String), nodes: expect.any(Array) })
    );
    expect(onSaveRequested).toHaveBeenCalledTimes(1);
  });

  it('reports a rejected host save as an error', async () => {
    const { dialstack } = makeDialstack();
    const onError = jest.fn();
    const ref = renderPlan(dialstack, {
      initialValue: plan,
      onSaveRequested: async () => {
        throw new Error('nope');
      },
      onError,
    });

    await waitFor(() => expect(ref.current).toBeTruthy());
    await act(async () => {
      await expect(ref.current!.save()).rejects.toThrow('nope');
    });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'nope' }));
  });

  it('still loads and saves through the session in sdk mode', async () => {
    const { dialstack, dialPlans } = makeDialstack();
    const ref = renderPlan(dialstack, { dialPlanId: 'dp_1' });

    await waitFor(() => expect(dialPlans.retrieve).toHaveBeenCalledWith('dp_1'));
    await waitFor(() => expect(ref.current).toBeTruthy());
    await act(async () => {
      await ref.current!.save();
    });
    expect(dialPlans.update).toHaveBeenCalledWith('dp_1', expect.any(Object));
  });
});
