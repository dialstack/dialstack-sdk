/**
 * Pieces shared by the two schedule editors (schedule-hours.ts,
 * schedule-holidays.ts): escaping, string interpolation, and the button,
 * action-bar and status styles behind their Save and Cancel.
 */

export function escape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmt(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
}

export function errorMessage(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * A Save button's label: both words share one grid cell and only the current
 * one is visible, so the button keeps the width of the longer and doesn't
 * jump when "Save" becomes "Saving…" and back.
 */
export function saveLabel(saving: boolean, labels: { save: string; saving: string }): string {
  return `<span class="ds-save-label"><span ${saving ? 'aria-hidden="true"' : ''}>${escape(labels.save)}</span><span ${saving ? '' : 'aria-hidden="true"'}>${escape(labels.saving)}</span></span>`;
}

/** How long a save runs before it shows as busy: most finish sooner, and never flash "Saving…". */
export const BUSY_DELAY_MS = 400;

/**
 * Whether a running save should look busy. It turns on only once the save has
 * run for BUSY_DELAY_MS; the editors still refuse input from the first moment.
 */
export class DelayedBusy {
  visible = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  start(onShow: () => void): void {
    this.stop();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.visible = true;
      onShow();
    }, BUSY_DELAY_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.visible = false;
  }
}

export const EDITOR_STYLES = `
  .ds-save-label { display: inline-grid; }
  .ds-save-label > span { grid-area: 1 / 1; text-align: center; }
  .ds-save-label > [aria-hidden='true'] { visibility: hidden; }

  :host {
    display: block;
    width: 100%;
    color: var(--ds-color-text, #1e293b);
    font-family: var(--ds-font-family, inherit);
  }

  .ds-editor-message {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px;
    color: var(--ds-color-text-secondary, #475569);
    font-size: var(--ds-font-size-small, 14px);
  }

  .ds-editor-message--error { color: var(--ds-color-danger, #dc2626); }

  .ds-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 6px 14px;
    font: inherit;
    font-size: var(--ds-font-size-small, 14px);
    font-weight: var(--ds-font-weight-medium, 500);
    border-radius: var(--ds-border-radius, 8px);
    border: 1px solid transparent;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }

  .ds-button:focus-visible,
  .ds-icon-button:focus-visible {
    outline: 2px solid var(--ds-color-primary, #3b82f6);
    outline-offset: 2px;
  }

  .ds-button--primary {
    background: var(--ds-color-primary, #3b82f6);
    color: var(--ds-color-primary-text, #ffffff);
  }

  .ds-button--primary:hover:not(:disabled) {
    background: var(--ds-color-primary-hover, #2563eb);
  }

  .ds-button--ghost {
    background: transparent;
    color: var(--ds-color-text-secondary, #475569);
    border-color: var(--ds-color-border, #e2e8f0);
  }

  .ds-button--ghost:hover:not(:disabled) {
    background: var(--ds-color-surface-subtle, #f1f5f9);
    color: var(--ds-color-text, #1e293b);
  }

  .ds-button--danger {
    background: transparent;
    color: var(--ds-color-danger, #dc2626);
  }

  .ds-button--small {
    padding: 4px 10px;
    font-size: var(--ds-font-size-small, 13px);
  }

  .ds-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .ds-icon-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    font: inherit;
    color: var(--ds-color-text-secondary, #64748b);
    background: transparent;
    border: none;
    border-radius: var(--ds-border-radius-small, 6px);
    cursor: pointer;
  }

  .ds-icon-button:hover:not(:disabled) {
    background: var(--ds-color-surface-subtle, #f1f5f9);
    color: var(--ds-color-text, #1e293b);
  }

  .ds-icon-button:disabled { cursor: not-allowed; opacity: 0.5; }

  .ds-icon-button--danger:hover:not(:disabled) {
    color: var(--ds-color-danger, #dc2626);
  }

  .ds-input {
    padding: 4px 8px;
    font: inherit;
    font-size: var(--ds-font-size-small, 14px);
    color: var(--ds-color-text, #1e293b);
    background: var(--ds-color-input-background, var(--ds-color-background, #ffffff));
    border: 1px solid var(--ds-color-border, #e2e8f0);
    border-radius: var(--ds-border-radius-small, 6px);
    min-height: 30px;
    box-sizing: border-box;
  }

  .ds-input:focus {
    outline: none;
    border-color: var(--ds-color-primary, #3b82f6);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ds-color-primary, #3b82f6) 20%, transparent);
  }

  .ds-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
  }

  .ds-actions__trailing { margin-left: auto; }
  /* Out of reach but still taking its place, so the bar doesn't shift. */
  .ds-actions__trailing [hidden] { display: inline-flex; visibility: hidden; }

  .ds-status {
    font-size: var(--ds-font-size-small, 12px);
    color: var(--ds-color-text-secondary, #64748b);
  }

  .ds-status--error { color: var(--ds-color-danger, #dc2626); }
  .ds-status--success { color: var(--ds-color-success, #16a34a); }

  .ds-visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
`;

/** How long the inline "Saved" stays up. */
export const SAVED_VISIBLE_MS = 3000;

/**
 * Save and Cancel for a pending declarative edit, both off until something is
 * pending, as in the DialPlan toolbar; a running save also shuts Cancel.
 * `trailing` goes at the far end.
 */
export function renderActionBar(opts: {
  saving: boolean;
  dirty: boolean;
  error: string | null;
  saved: boolean;
  labels: { save: string; saving: string; cancel: string; unsaved: string; saved: string };
  trailing?: string;
}): string {
  const { saving, dirty, error, saved, labels, trailing = '' } = opts;
  const status = error
    ? `<span class="ds-status ds-status--error" role="alert">${escape(error)}</span>`
    : dirty
      ? `<span class="ds-status">${escape(labels.unsaved)}</span>`
      : saved
        ? `<span class="ds-status ds-status--success" role="status">${escape(labels.saved)}</span>`
        : '';
  return `<div class="ds-actions">
    <button type="button" class="ds-button ds-button--primary" data-action="save" ${saving ? 'aria-busy="true"' : dirty ? '' : 'disabled'}>${saveLabel(saving, labels)}</button>
    <button type="button" class="ds-button ds-button--ghost" data-action="cancel" ${saving || !dirty ? 'disabled' : ''}>${escape(labels.cancel)}</button>
    ${status}
    ${trailing ? `<span class="ds-actions__trailing">${trailing}</span>` : ''}
  </div>`;
}
