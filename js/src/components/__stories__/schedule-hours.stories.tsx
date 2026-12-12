import '../../components/schedule-hours';
import type { Meta, StoryObj } from '@storybook/react';
import { expect, waitFor } from 'storybook/test';
import type { DialStackInstanceImpl } from '../../types/core';
import { WebComponentStory } from './WebComponentStory';

const meta: Meta<typeof WebComponentStory> = {
  title: 'Web Components/ScheduleHours',
  component: WebComponentStory,
  args: {
    tagName: 'schedule-hours',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => el.setScheduleId?.('sched_01abc'),
  },
};

export default meta;
type Story = StoryObj<typeof WebComponentStory>;

export const Default: Story = { tags: ['vrt-cross-browser'] };
export const DarkTheme: Story = { args: { theme: 'dark' } };

/** The host supplies the ranges and saves them itself. */
export const HostMode: Story = {
  args: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => {
      el.setSubmitMode?.('host');
      el.setInitialValue?.([
        { day: 1, start: '08:00', end: '12:00' },
        { day: 1, start: '13:00', end: '17:30' },
        { day: 6, start: '10:00', end: '14:00' },
      ]);
      el.setOnSaveRequested?.(async () => undefined);
    },
  },
};

export const Empty: Story = {
  args: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    setup: (el: any) => {
      el.setSubmitMode?.('host');
      el.setInitialValue?.([]);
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
  canvasElement.querySelector('dialstack-schedule-hours')?.shadowRoot;

function drag(col: HTMLElement, toCol: HTMLElement, fromHour: number, toHour: number): void {
  const y = (el: HTMLElement, hour: number) => el.getBoundingClientRect().top + hour * 32 + 4;
  const x = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2;
  };
  const fire = (target: HTMLElement, type: string, clientX: number, clientY: number) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX, clientY })
    );
  fire(col, 'pointerdown', x(col), y(col, fromHour));
  fire(toCol, 'pointermove', x(toCol), y(toCol, toHour));
  fire(toCol, 'pointerup', x(toCol), y(toCol, toHour));
}

/** Paint Saturday and Sunday mornings: the change waits behind Save and Cancel. */
export const PaintPending: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(shadow(canvasElement)?.querySelector('.ds-block')).toBeTruthy());
    const root = shadow(canvasElement)!;
    const cols = root.querySelectorAll<HTMLElement>('.ds-grid__col');
    drag(cols[5]!, cols[6]!, 9, 12);
    await waitFor(() => expect(root.querySelectorAll('.ds-block')).toHaveLength(7));
    expect(root.querySelector<HTMLButtonElement>('[data-action="cancel"]')!.disabled).toBe(false);
    expect(root.querySelector('.ds-actions')!.textContent).toContain('Unsaved changes');
  },
};
