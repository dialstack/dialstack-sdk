import React, { useRef } from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import type { DialPlanHandle } from '@dialstack/sdk-js';
import type { DecoratorArgs } from '#storybook-fixtures/types';
import { createMockInstance } from '#storybook-fixtures/mock-instance';
import { expect, within, userEvent, waitFor } from 'storybook/test';
import { DialPlan } from '../DialPlan';
import { DialstackComponentsProvider } from '../DialstackComponentsProvider';

type Props = React.ComponentProps<typeof DialPlan> & DecoratorArgs;

const meta: Meta<Props> = {
  title: 'React/DialPlan',
  component: DialPlan,
  args: {
    style: { width: '100%', height: '600px' },
  },
};

export default meta;
type Story = StoryObj<Props>;

// A library click drops the node at the centre of the current viewport. Clicking
// before xyflow's initial fitView runs places it in unfitted coordinates, and the
// fit then frames it with Start, so the canvas lands somewhere different.
async function waitForInitialFit(canvasElement: HTMLElement) {
  await waitFor(() => {
    const viewport = canvasElement.querySelector<HTMLElement>('.react-flow__viewport');
    expect(viewport?.style.transform).toBeTruthy();
    expect(viewport?.style.transform).not.toBe('translate(0px, 0px) scale(1)');
  });
}

// xyflow learns the canvas size from ResizeObservers, which report on a rendering
// step rather than when the layout changes, and fitView frames whatever size it
// last heard. Observers report together, in creation order, so once this one has
// seen the canvas's current width, xyflow's (created at mount) have too.
async function waitForCanvasSizeReported(canvasElement: HTMLElement) {
  const pane = canvasElement.querySelector<HTMLElement>('.react-flow')!;
  let reported = -1;
  const observer = new ResizeObserver(([entry]) => {
    reported = entry.contentRect.width;
  });
  observer.observe(pane);
  try {
    await waitFor(() => expect(reported).toBe(pane.getBoundingClientRect().width));
  } finally {
    observer.disconnect();
  }
}

// ============================================================================
// View mode stories
// ============================================================================

export const Default: Story = {
  tags: ['vrt-cross-browser'],
  args: { dialPlanId: 'dp_01abc' },
};

export const DarkTheme: Story = {
  args: { dialPlanId: 'dp_01abc', theme: 'dark' },
};

export const RingAllUsers: Story = {
  args: { dialPlanId: 'dp_ringall' },
};

// ============================================================================
// Edit mode stories
// ============================================================================

export const Editable: Story = {
  args: { dialPlanId: 'dp_01abc', mode: 'edit' },
};

export const CreateMode: Story = {
  args: { mode: 'edit' },
};

/**
 * Host submit mode: the app supplies the dial plan and persists each save
 * itself, so the component never loads or writes it through the session.
 */
export const HostMode: Story = {
  args: {
    mode: 'edit',
    initialValue: {
      id: 'dp_host',
      name: 'After hours',
      entry_node: 'voicemail_hang_up',
      nodes: [{ id: 'voicemail_hang_up', type: 'hang_up', config: {} }],
      created_at: '2026-01-05T15:00:00Z',
      updated_at: '2026-01-05T15:00:00Z',
    },
    onSaveRequested: async (payload) => console.log('Save requested:', payload),
  },
};

export const WithCallbacks: Story = {
  args: {
    dialPlanId: 'dp_01abc',
    mode: 'edit',
    onSave: (plan) => console.log('Saved:', plan),
    onDirtyChange: (dirty) => console.log('Dirty:', dirty),
    onError: (error) => console.error('Error:', error),
  },
};

/**
 * DAG validation: try dragging an edge from "Timeout" on the Dial node
 * back to the Schedule node — it should be blocked (cycle prevention).
 * Valid forward connections are allowed.
 */
export const DagValidation: Story = {
  args: { dialPlanId: 'dp_01abc', mode: 'edit' },
};

// ============================================================================
// Interaction tests (edit mode)
// ============================================================================

export const EditorRendersInCreateMode: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('Node library panel is visible', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
    });

    await step('Canvas area is present', async () => {
      expect(canvasElement.querySelector('.ds-dial-plan-editor__canvas')).toBeInTheDocument();
    });

    await step('Canvas starts blank (no default nodes)', async () => {
      const reactFlowNodes = canvasElement.querySelectorAll('.react-flow__node');
      // Only the Start node should be present
      expect(reactFlowNodes.length).toBeLessThanOrEqual(1);
    });

    await step('Toolbar is present', async () => {
      expect(canvas.getByText('Auto Layout')).toBeInTheDocument();
    });
  },
};

export const AddNodeFromLibrary: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    await step('Wait for editor to render', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
    });

    await step('Click Schedule item in node library', async () => {
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      const scheduleItem = libraryScope.getByText('Schedule');
      await userEvent.click(scheduleItem);
    });

    await step('New Schedule node appears on canvas', async () => {
      await waitFor(() => {
        const allNodes = canvasElement.querySelectorAll('.react-flow__node');
        expect(allNodes.length).toBeGreaterThanOrEqual(2); // start + schedule
      });
    });
  },
};

export const SelectNodeOpensConfigPanel: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    await step('Wait for editor to render', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
    });

    await step('Add a Schedule node from the library', async () => {
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('Schedule'));
    });

    await step('Config panel opens automatically for the new node', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-config-panel')).toBeInTheDocument();
      });
    });
  },
};

export const EscClosesConfigPanel: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    await step('Wait for editor and add a node', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('Schedule'));
    });

    await step('Verify config panel is visible', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-config-panel')).toBeInTheDocument();
      });
    });

    await step('Press Escape to close config panel', async () => {
      await userEvent.keyboard('{Escape}');
    });

    await step('Config panel disappears', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-config-panel')).toBeNull();
      });
    });
  },
};

export const AutoLayoutButton: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('Wait for editor to render', async () => {
      await waitFor(() => {
        expect(canvas.getByText('Auto Layout')).toBeInTheDocument();
      });
    });

    await step('Add a Schedule node from the library', async () => {
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('Schedule'));
    });

    await step('Add a Dial node from the library', async () => {
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('Internal Extension'));
    });

    // Auto Layout fits the view to the canvas as it is at the click. While the
    // config panel is still opening, the canvas is still narrowing, and the fit
    // lands off-centre by however far the panel got.
    await step('Wait for the config panel to finish opening', async () => {
      await waitFor(() => {
        const wrapper = canvasElement.querySelector('.ds-dial-plan-config-panel-wrapper--open');
        expect(wrapper).toBeInTheDocument();
        expect(wrapper!.getAnimations()).toHaveLength(0);
      });
      await waitForCanvasSizeReported(canvasElement);
    });

    await step('Click the Auto Layout button without crash', async () => {
      const autoLayoutBtn = canvas.getByText('Auto Layout');
      await userEvent.click(autoLayoutBtn);
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-editor__canvas')).toBeInTheDocument();
      });
    });
  },
};

export const DeleteNodeFromConfigPanel: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    await step('Add a Schedule node from the library', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('Schedule'));
    });

    await step('Config panel opens', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-config-panel')).toBeInTheDocument();
      });
    });

    await step('Click Delete button in config panel', async () => {
      const configPanel = canvasElement.querySelector('.ds-dial-plan-config-panel')!;
      const panelScope = within(configPanel as HTMLElement);
      const deleteBtn = panelScope.getByTitle('Delete');
      await userEvent.click(deleteBtn);
    });

    await step('Config panel closes after deletion', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-config-panel')).toBeNull();
      });
    });

    await step('Deleted node is no longer in the canvas', async () => {
      await waitFor(() => {
        const reactFlowNodes = canvasElement.querySelectorAll('.react-flow__node');
        const hasSchedule = Array.from(reactFlowNodes).some((n) =>
          n.textContent?.includes('Schedule')
        );
        expect(hasSchedule).toBe(false);
      });
    });
  },
};

export const ExternalDialPhoneNumberSave: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('Add an External Number node from the library', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      const libraryScope = within(library as HTMLElement);
      await userEvent.click(libraryScope.getByText('External Number'));
    });

    await step('Config panel opens with phone number input', async () => {
      await waitFor(() => {
        const panel = canvasElement.querySelector('.ds-dial-plan-config-panel');
        expect(panel).toBeInTheDocument();
        expect(within(panel as HTMLElement).getByRole('textbox')).toBeInTheDocument();
      });
    });

    await step('Type a valid E.164 phone number', async () => {
      const panel = canvasElement.querySelector('.ds-dial-plan-config-panel')!;
      const phoneInput = within(panel as HTMLElement).getByRole('textbox');
      await userEvent.clear(phoneInput);
      await userEvent.type(phoneInput, '+14155551234');
    });

    await step('Save button enables while input is still focused', async () => {
      await waitFor(() => {
        const saveBtn = canvas.getByText('Save');
        expect(saveBtn).not.toBeDisabled();
      });
    });

    await step('Phone number appears on the node', async () => {
      await waitFor(() => {
        const externalNode = canvasElement.querySelector('.ds-dial-plan-node--external-dial');
        expect(externalNode).toBeInTheDocument();
        expect(externalNode!.textContent).toContain('(415) 555-1234');
      });
    });
  },
};

export const ExternalDialSipUri: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    const uri = 'sip:+18052830702@agent-7f3c2b9d.sip.example.com';

    await step('Add an External Number node that dials a SIP URI', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      await userEvent.click(within(library as HTMLElement).getByText('External Number'));
      const panel = await waitFor(() => {
        const el = canvasElement.querySelector('.ds-dial-plan-config-panel');
        expect(el).toBeInTheDocument();
        return within(el as HTMLElement);
      });
      await userEvent.type(panel.getByRole('textbox'), uri);
      expect(panel.getByText(/not encrypted/)).toBeInTheDocument();
    });

    await step('The URI appears on the node, cut to its width', async () => {
      const node = canvasElement.querySelector('.ds-dial-plan-node--external-dial')!;
      await waitFor(() => expect(node.textContent).toContain(uri));
      const name = node.querySelector('.ds-dial-plan-node__name')!;
      expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
    });
  },
};

export const ExternalDialCallerIdSpecificNumber: Story = {
  args: { mode: 'edit' },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    // The button, not its "Save" label: a span is never disabled, so asserting
    // on the text would pass whatever the button's state.
    const saveButton = () => canvas.getByText('Save').closest('button');
    const panel = () =>
      within(canvasElement.querySelector('.ds-dial-plan-config-panel') as HTMLElement);

    await step('Add an External Number node with a destination', async () => {
      await waitFor(() => {
        expect(canvasElement.querySelector('.ds-dial-plan-node-library')).toBeInTheDocument();
      });
      await waitForInitialFit(canvasElement);
      const library = canvasElement.querySelector('.ds-dial-plan-node-library')!;
      await userEvent.click(within(library as HTMLElement).getByText('External Number'));
      await waitFor(() => expect(panel().getByRole('textbox')).toBeInTheDocument());
      await userEvent.type(panel().getByRole('textbox'), '+14155551234');
    });

    await step('Caller ID defaults to the original caller', async () => {
      expect(panel().getByRole('radio', { name: 'Original caller' })).toHaveAttribute(
        'aria-checked',
        'true'
      );
    });

    await step('Specific number holds Save shut until a number is picked', async () => {
      await userEvent.click(panel().getByRole('radio', { name: 'Specific number' }));
      await waitFor(() => expect(saveButton()).toBeDisabled());
    });

    await step('Picking one of the account numbers enables Save', async () => {
      await userEvent.click(panel().getByRole('button', { name: /select/i }));
      await userEvent.click(await panel().findByText('(555) 111-2222'));
      await waitFor(() => expect(saveButton()).not.toBeDisabled());
    });
  },
};

// ============================================================================
// refreshResources: the host edited a target (e.g. renamed it in a modal)
// ============================================================================

const RefreshHarness = () => {
  const ref = useRef<DialPlanHandle>(null);
  const [instance] = React.useState(() => {
    const base = createMockInstance({ theme: 'light' });
    let userName = 'Alice Smith';
    return Object.assign(base, {
      resolveRoutingTarget: async (target: string) => ({
        id: target,
        name: userName,
        type: 'user' as const,
        extension_number: '1001',
      }),
      renameUser: (name: string) => {
        userName = name;
      },
    });
  });
  return (
    <DialstackComponentsProvider dialstack={instance}>
      <button
        type="button"
        onClick={() => {
          instance.renameUser('Alice Renamed');
          void ref.current?.refreshResources();
        }}
      >
        Rename target
      </button>
      <DialPlan
        ref={ref}
        dialPlanId="dp_01abc"
        mode="edit"
        style={{ width: '100%', height: '600px' }}
      />
    </DialstackComponentsProvider>
  );
};

export const RefreshResourcesAfterRename: Story = {
  render: () => <RefreshHarness />,
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);

    await step('Node shows the target name resolved at load', async () => {
      await waitFor(() => expect(canvas.getByText(/^Alice Smith/)).toBeInTheDocument(), {
        timeout: 5000,
      });
    });

    // The initial fit frames the nodes as first measured, which is before or
    // after the target's name resolves depending on timing, and React Flow
    // keeps the handle positions it measured at that zoom, so both the zoom and
    // the edges varied between runs. Fitting once the name is in, before the
    // rename, puts the zoom in place first: the rename's re-measure then
    // happens at it. Dropping focus keeps the button's focus ring out of the
    // shot, which varied too.
    const fit = canvas.getByRole('button', { name: 'Fit View' });
    await userEvent.click(fit);
    fit.blur();

    await step('Refreshing after a rename shows the new name', async () => {
      await userEvent.click(canvas.getByText('Rename target'));
      await waitFor(() => expect(canvas.getByText(/^Alice Renamed/)).toBeInTheDocument());
      expect(canvas.queryByText(/^Alice Smith/)).toBeNull();
    });

    await step('A rename elsewhere is not an unsaved change to the plan', async () => {
      expect(canvas.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  },
};
