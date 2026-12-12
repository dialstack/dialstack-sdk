import React from 'react';
import { render, waitFor } from '@testing-library/react';
// A value import, so the elements register; the type rides along.
import { defaultIcons, type DialStackInstance } from '@dialstack/sdk-js';
import { ScheduleHours } from '../ScheduleHours';
import { ScheduleHolidays } from '../ScheduleHolidays';
import { DialstackComponentsProvider } from '../DialstackComponentsProvider';

void defaultIcons;

const schedule = {
  id: 'sched_1',
  name: 'Hours',
  timezone: 'America/New_York',
  ranges: [{ day: 1, start: '09:00', end: '17:00' }],
  holidays: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function setup() {
  const instance = {
    getAppearance: () => undefined,
    schedules: { retrieve: jest.fn(async () => schedule), update: jest.fn() },
    account: { retrieve: jest.fn(async () => ({ country: 'US', config: {} })) },
  };
  let element: HTMLElement | null = null;
  const dialstack = {
    create: jest.fn((tag: string) => {
      const el = document.createElement(`dialstack-${tag}`) as HTMLElement & {
        setInstance: (i: unknown) => void;
      };
      el.setInstance(instance);
      element = el;
      return el;
    }),
    update: jest.fn(),
    logout: jest.fn(),
    removeAppearanceTarget: jest.fn(),
  } as unknown as DialStackInstance;
  return { dialstack, instance, element: () => element };
}

describe('ScheduleHours', () => {
  it('loads by id in sdk mode', async () => {
    const { dialstack, instance, element } = setup();
    render(
      <DialstackComponentsProvider dialstack={dialstack}>
        <ScheduleHours scheduleId="sched_1" />
      </DialstackComponentsProvider>
    );
    await waitFor(() =>
      expect(element()?.shadowRoot?.querySelectorAll('.ds-block')).toHaveLength(1)
    );
    expect(instance.schedules.retrieve).toHaveBeenCalledWith('sched_1');
  });

  it('switches to host mode when onSaveRequested is passed', async () => {
    const { dialstack, instance, element } = setup();
    render(
      <DialstackComponentsProvider dialstack={dialstack}>
        <ScheduleHours
          initialValue={[
            { day: 2, start: '08:00', end: '10:00' },
            { day: 3, start: '08:00', end: '10:00' },
          ]}
          onSaveRequested={async () => {}}
        />
      </DialstackComponentsProvider>
    );
    await waitFor(() =>
      expect(element()?.shadowRoot?.querySelectorAll('.ds-block')).toHaveLength(2)
    );
    expect(instance.schedules.retrieve).not.toHaveBeenCalled();
  });
});

describe('ScheduleHolidays', () => {
  it('reports a host save through onSaved', async () => {
    const { dialstack, element } = setup();
    const onSaveRequested = jest.fn(async () => {});
    const onSaved = jest.fn();
    render(
      <DialstackComponentsProvider dialstack={dialstack}>
        <ScheduleHolidays
          initialValue={[]}
          country="ca"
          timezone="America/Toronto"
          onSaveRequested={onSaveRequested}
          onSaved={onSaved}
        />
      </DialstackComponentsProvider>
    );
    const toggle = () =>
      element()?.shadowRoot?.querySelector<HTMLElement>('[data-holiday="ca_canada_day"]');
    await waitFor(() => expect(toggle()).toBeTruthy());
    toggle()!.click();

    await waitFor(() => expect(onSaved).toHaveBeenCalledWith([{ holiday: 'ca_canada_day' }]));
    expect(onSaveRequested).toHaveBeenCalledWith([{ holiday: 'ca_canada_day' }]);
  });
});
