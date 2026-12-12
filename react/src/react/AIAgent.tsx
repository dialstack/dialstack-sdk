/**
 * AIAgent — thin React wrapper around the framework-agnostic
 * `<dialstack-ai-agent>` Custom Element. Mirrors Voicemails.tsx /
 * CallLogs.tsx: useCreateComponent instantiates the element and
 * useUpdateWithSetter forwards each prop to its setter. `onSaved` /
 * `onError` are wired via `addEventListener` on the element's
 * `dialstack:ai-agent:saved` / `:error` events — the same path a non-React
 * host would use — so the wrapper and a plain HTML drop-in stay in sync.
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { useDialstackComponents } from './DialstackComponentsProvider';
import { useCreateComponent } from './useCreateComponent';
import { useLayoutUpdateHandlerWithSetter, useLayoutUpdateWithSetter } from './useUpdateWithSetter';
import {
  type AIAgent as AIAgentData,
  type AIAgentExtensionAvailabilityResult,
  type AIAgentFormValues,
  type AIAgentHostCreateResult,
  type AIAgentHostSubmitPayload,
  type AIAgentField,
  type Locale,
} from '@dialstack/sdk-js';

export interface AIAgentProps {
  /** ID of the AI agent to edit, which your app has resolved for the current account. */
  agentId?: string;
  /** Render an existing agent editor or a host-controlled create form. */
  mode?: 'edit' | 'create';
  /** Initial form values for host-controlled create/edit surfaces. */
  initialValues?: AIAgentFormValues;
  /** Host-provided webhook secret to display in full admin-style surfaces. */
  secret?: string | null;
  /**
   * Fields the editor should not render. An app that manages exactly one agent
   * per account might pass `hideFields={['name']}`, since that label is never
   * heard by callers. Saving leaves a hidden field's stored value as it was.
   * @default []
   */
  hideFields?: AIAgentField[];
  /** Optional callback invoked after a successful save. */
  onSaved?: (agent: { id: string }) => void;
  /** Host-controlled create callback. When set, the component does not call the API itself. */
  onCreateRequested?: (
    payload: AIAgentHostSubmitPayload
  ) => AIAgentHostCreateResult | Promise<AIAgentHostCreateResult>;
  /** Host-controlled save callback. When set, the component does not call the API itself. */
  onSaveRequested?: (payload: AIAgentHostSubmitPayload) => void | Promise<void>;
  /** Host-controlled extension availability callback for privileged extension surfaces. */
  onCheckExtensionAvailability?: (
    extensionNumber: string
  ) => AIAgentExtensionAvailabilityResult | Promise<AIAgentExtensionAvailabilityResult>;
  /** Host-controlled secret rotation callback. */
  onRotateSecretRequested?: () => void | Promise<void>;
  /** Optional callback invoked after a successful host-controlled create. */
  onCreated?: (agent: AIAgentHostCreateResult) => void;
  /**
   * Called when the editor gains or loses unsaved changes, so your app can
   * warn before the user leaves the page.
   */
  onDirtyChange?: (dirty: boolean) => void;
  /** Optional callback invoked when the load or save call rejects. */
  onError?: (error: Error) => void;
  /** Optional locale for translatable strings (labels, placeholders, errors). */
  locale?: Locale;
  /**
   * Host content rendered inside the form, immediately above its actions.
   *
   * The component owns its submit button, so a host that needs something read
   * before the action — a billing disclosure for a create it performs itself —
   * has nowhere to put it otherwise. Rendered into the element's light DOM, so
   * it keeps the host page's styles.
   */
  beforeActions?: React.ReactNode;
  /** Optional className applied to the container element. */
  className?: string;
  /** Optional inline styles applied to the container element. */
  style?: React.CSSProperties;
}

// Stable empty reference: lets `<AIAgent />` reset hideFields to "show
// everything" after a previous render passed a non-empty array.
// useUpdateWithSetter skips when value is undefined; a sentinel `[]` makes
// the reset declarative.
const EMPTY_HIDE_FIELDS: AIAgentField[] = [];
export const AIAgent: React.FC<AIAgentProps> = ({
  agentId,
  mode = 'edit',
  initialValues,
  secret,
  hideFields,
  onSaved,
  onCreateRequested,
  onSaveRequested,
  onCheckExtensionAvailability,
  onRotateSecretRequested,
  onCreated,
  onError,
  onDirtyChange,
  locale,
  beforeActions,
  className,
  style,
}) => {
  const { dialstack } = useDialstackComponents();
  const { containerRef, componentInstance } = useCreateComponent(dialstack, 'ai-agent');
  const submitMode: 'sdk' | 'host' =
    mode === 'create' || onCreateRequested || onSaveRequested ? 'host' : 'sdk';

  useLayoutUpdateWithSetter(componentInstance, mode, (comp, val) => comp.setMode(val));
  useLayoutUpdateWithSetter(componentInstance, submitMode, (comp, val) => comp.setSubmitMode(val));
  useLayoutUpdateWithSetter(componentInstance, initialValues, (comp, val) =>
    comp.setInitialValues(val)
  );
  useLayoutUpdateWithSetter(componentInstance, secret, (comp, val) => comp.setSecret(val));
  useLayoutUpdateHandlerWithSetter(componentInstance, onCreateRequested, (comp, val) =>
    comp.setOnCreateRequested(val)
  );
  useLayoutUpdateHandlerWithSetter(componentInstance, onSaveRequested, (comp, val) =>
    comp.setOnSaveRequested(val)
  );
  useLayoutUpdateHandlerWithSetter(componentInstance, onCheckExtensionAvailability, (comp, val) =>
    comp.setOnCheckExtensionAvailability(val)
  );
  useLayoutUpdateHandlerWithSetter(componentInstance, onRotateSecretRequested, (comp, val) =>
    comp.setOnRotateSecretRequested(val)
  );
  useLayoutUpdateWithSetter(componentInstance, agentId, (comp, val) => comp.setAgentId(val));
  useLayoutUpdateWithSetter(componentInstance, hideFields ?? EMPTY_HIDE_FIELDS, (comp, val) =>
    comp.setHideFields(val)
  );
  useLayoutUpdateWithSetter(componentInstance, locale, (comp, val) => comp.setLocale(val));

  useEffect(() => {
    const el = componentInstance as unknown as EventTarget | null;
    if (!el) return;
    const handleSaved = (e: Event) => {
      const detail = (e as CustomEvent<{ agentId: string }>).detail;
      onSaved?.({ id: detail.agentId });
    };
    const handleCreated = (e: Event) => {
      const detail = (e as CustomEvent<AIAgentHostCreateResult>).detail;
      onCreated?.(detail);
    };
    const handleError = (e: Event) => {
      const detail = (e as CustomEvent<{ error: Error }>).detail;
      onError?.(detail.error);
    };
    el.addEventListener('dialstack:ai-agent:saved', handleSaved);
    el.addEventListener('dialstack:ai-agent:created', handleCreated);
    el.addEventListener('dialstack:ai-agent:error', handleError);
    const handleDirty = (e: Event) =>
      onDirtyChange?.((e as CustomEvent<{ dirty: boolean }>).detail.dirty);
    el.addEventListener('dialstack:ai-agent:dirty-change', handleDirty);
    return () => {
      el.removeEventListener('dialstack:ai-agent:saved', handleSaved);
      el.removeEventListener('dialstack:ai-agent:created', handleCreated);
      el.removeEventListener('dialstack:ai-agent:error', handleError);
      el.removeEventListener('dialstack:ai-agent:dirty-change', handleDirty);
    };
  }, [componentInstance, onSaved, onCreated, onError, onDirtyChange]);

  return (
    <div ref={containerRef} className={className} style={style}>
      {componentInstance && beforeActions
        ? createPortal(<div slot="before-actions">{beforeActions}</div>, componentInstance)
        : null}
    </div>
  );
};

// Re-exported for consumers that want to type their onSaved callback.
export type { AIAgentData };
