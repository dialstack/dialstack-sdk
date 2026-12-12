import '../../components/schedule-holidays';
import type { Meta, StoryObj } from '@storybook/react';
import { expect, waitFor } from 'storybook/test';
import type { DialStackInstanceImpl } from '../../types/core';
import { WebComponentStory } from './WebComponentStory';

const meta: Meta<typeof WebComponentStory> = {
  title: 'Web Components/ScheduleHolidays',
  component: WebComponentStory,
  args: {
    tagName: 'schedule-holidays',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => el.setScheduleId?.('sched_01abc'),
  },
};

export default meta;
type Story = StoryObj<typeof WebComponentStory>;

export const Default: Story = { tags: ['vrt-cross-browser'] };
export const DarkTheme: Story = { args: { theme: 'dark' } };

/** The host supplies the holidays and the country, and saves them itself. */
export const HostMode: Story = {
  args: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => {
      el.setSubmitMode?.('host');
      el.setCountry?.('ca');
      el.setTimezone?.('America/Toronto');
      el.setInitialValue?.([
        { holiday: 'ca_good_friday' },
        { holiday: 'ca_canada_day' },
        { start: '2026-03-02', end: '2026-03-06', name: 'March break' },
      ]);
      el.setOnSaveRequested?.(async () => undefined);
    },
  },
};

/** A Canadian holiday turned on for a US account: listed under its own country. */
export const OtherCountryHoliday: Story = {
  args: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => {
      el.setSubmitMode?.('host');
      el.setCountry?.('us');
      el.setTimezone?.('America/New_York');
      el.setInitialValue?.([{ holiday: 'us_labor_day' }, { holiday: 'ca_boxing_day' }]);
      el.setOnSaveRequested?.(async () => undefined);
    },
  },
};

const failingRetrieve = (instance: DialStackInstanceImpl) => {
  instance.schedules.retrieve = async () => {
    throw new Error('Schedule not found');
  };
};

export const LoadError: Story = { args: { extendInstance: failingRetrieve } };

const shadow = (canvasElement: HTMLElement): ShadowRoot | null | undefined =>
  canvasElement.querySelector('dialstack-schedule-holidays')?.shadowRoot;

const ready = (canvasElement: HTMLElement) =>
  waitFor(() => expect(shadow(canvasElement)?.querySelector('[data-day]')).toBeTruthy());

// The year shown follows the clock: frozen in VRT, real in the e2e runner.
const yearShown = (root: ShadowRoot) => root.querySelector('.ds-year__label')!.textContent!.trim();

/** A day clicked on the calendar is closed and listed under Once, saved at once. */
export const DayClosed: Story = {
  play: async ({ canvasElement }) => {
    await ready(canvasElement);
    const root = shadow(canvasElement)!;
    const day = `${yearShown(root)}-04-10`;
    root.querySelector<HTMLElement>(`[data-day="${day}"]`)!.click();
    await waitFor(() =>
      expect(root.querySelector(`[data-day="${day}"]`)!.getAttribute('aria-pressed')).toBe('true')
    );
    await waitFor(() => expect(root.querySelector('.ds-closure')).toBeTruthy());
  },
};

/** Clicking an open holiday asks whether it closes every year or that day only. */
export const HolidayChoice: Story = {
  play: async ({ canvasElement }) => {
    await ready(canvasElement);
    const root = shadow(canvasElement)!;
    root.querySelector<HTMLElement>(`[data-day="${yearShown(root)}-12-24"]`)!.click();
    await waitFor(() => expect(root.querySelector('[data-choice]')).toBeTruthy());
  },
};
