'use client';

import React, { useState } from 'react';
import type { CallPresence } from '@dialstack/sdk-server';
import { Icon, type IconName } from './icons';
import { fill, initials, partyId, type BoardText, type PartySide } from './model';
import { toTarget } from './phone';
import type { BoardCommand } from './state';

/** What the call panel shows of a call: its controls, or the transfer picker. */
export type PanelMode = 'actions' | 'transfer';

/** Someone a call can be transferred to. */
export interface TransferChoice {
  id: string;
  name: string;
  /** Where the call is sent: an extension or an E.164 number. */
  to: string;
}

export const Avatar: React.FC<{
  name: string;
  onCall?: boolean;
  outside?: boolean;
  /** A voice app's avatar is a sparkle, not initials. */
  voiceApp?: boolean;
}> = ({ name, onCall = false, outside = false, voiceApp = false }) => (
  <span className={`board-avatar${outside ? ' board-avatar-outside' : ''}`} aria-hidden="true">
    {voiceApp ? <Icon name="sparkle" /> : initials(name)}
    {onCall && <i />}
  </span>
);

/** A round button with a glyph; its label is read out, and shown in the panel. */
const ControlButton: React.FC<{
  label: string;
  icon: IconName;
  on?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}> = ({ label, icon, on = false, disabled, danger = false, onClick }) => (
  <button
    type="button"
    className={`board-control${on ? ' board-control-on' : ''}${danger ? ' board-control-danger' : ''}`}
    aria-label={label}
    aria-pressed={on || undefined}
    title={label}
    disabled={disabled}
    onClick={onClick}
  >
    <span className="board-control-glyph">
      <Icon name={icon} />
    </span>
    <span className="board-control-label">{label}</span>
  </button>
);

/** A call and the party its controls act on. */
export interface Target {
  call: CallPresence;
  party: PartySide;
  /** That party's name, for labels and messages. */
  name: string;
  /** The user or voice app whose tile it is on; absent in the waiting lane. */
  userId?: string;
  /** The tile is a voice app's: it can hand the call on, not consult first. */
  voiceApp?: boolean;
  parked?: boolean;
  /** The call its user placed to consult someone first about transferring this one. */
  consult?: CallPresence;
  /** This call is itself such a consult: it can only be ended. */
  isConsult?: boolean;
}

export interface BoardActions {
  /** The command in flight from this target's tile. */
  command: (t: Target) => BoardCommand | undefined;
  hold: (t: Target) => void;
  resume: (t: Target) => void;
  end: (t: Target) => void;
  park: (t: Target) => void;
  transfer: (t: Target, to: string) => void;
  /** Holds the party and rings the tile's user to call `to` first. */
  consult: (t: Target, to: TransferChoice) => void;
  /** Hands the party to the person asked first. */
  complete: (t: Target) => void;
  /** Hangs up the consult, and takes the party off hold if the consult put them on it. */
  cancel: (t: Target) => void;
  /** Shows the call in the call panel; `transfer` opens its transfer picker. */
  select: (t: Target, mode?: PanelMode) => void;
  /** Closes the call panel. */
  deselect: () => void;
  dismiss: (t: Target) => void;
}

/**
 * What a call's controls offer. Only a hold placed through the API can be
 * resumed from here; a parked call can be picked up (transferred), not held.
 */
export function abilities(t: Target) {
  const held = t.call[t.party]?.hold;
  const talking = t.call.state === 'connected' && !t.parked && !t.isConsult;
  const onTile = talking && Boolean(t.userId);
  const isUser = (p: CallPresence['caller']) => partyId(p) === t.userId;
  // A user who is only being rung is not on the call: End would hang it up for
  // its caller and everyone else it rings.
  const onlyRung =
    Boolean(t.userId) &&
    t.call.state === 'ringing' &&
    !isUser(t.call.caller) &&
    !isUser(t.call.callee);
  return {
    end: !onlyRung,
    hold: talking && !held,
    resume: talking && held?.source === 'api',
    transfer: Boolean(t.parked) || (onTile && !t.consult),
    park: onTile && !t.consult,
    consult: onTile && !t.consult && !t.voiceApp,
    cancel: Boolean(t.consult),
    // Only once the person asked has answered.
    complete: t.consult?.state === 'connected' && Boolean(t.consult.callee),
  };
}

/**
 * The controls on a call card or a waiting row: the ones that act at once, and
 * the three dots that open the call panel for the rest.
 */
export const CallActions: React.FC<{
  text: BoardText;
  act: BoardActions;
  target: Target;
  /** Its call panel is open. */
  selected: boolean;
}> = ({ text, act, target, selected }) => {
  const can = abilities(target);
  const cmd = act.command(target);
  const busy = Boolean(cmd && !cmd.failed);
  const name = { name: target.name };
  return (
    <span className="board-acts">
      {can.hold && (
        <ControlButton
          label={fill(text.holdParty, name)}
          icon="pause"
          disabled={busy}
          onClick={() => act.hold(target)}
        />
      )}
      {can.resume && (
        <ControlButton
          label={fill(text.resumeParty, name)}
          icon="pause"
          on
          disabled={busy}
          onClick={() => act.resume(target)}
        />
      )}
      {can.cancel && <ConsultButtons text={text} act={act} target={target} busy={busy} />}
      {(can.transfer || can.park || can.consult) && (
        <ControlButton
          label={fill(text.moreActions, name)}
          icon="more"
          on={selected}
          onClick={() => act.select(target)}
        />
      )}
      {can.end && (
        <ControlButton
          label={text.end}
          icon="hangup"
          danger
          disabled={busy}
          onClick={() => act.end(target)}
        />
      )}
    </span>
  );
};

/** Complete transfer and Cancel, while the call's user is consulting someone. */
const ConsultButtons: React.FC<{
  text: BoardText;
  act: BoardActions;
  target: Target;
  busy: boolean;
}> = ({ text, act, target, busy }) => (
  <>
    <ControlButton
      label={text.complete}
      icon="check"
      disabled={busy || !abilities(target).complete}
      onClick={() => act.complete(target)}
    />
    <ControlButton
      label={text.cancel}
      icon="close"
      disabled={busy}
      onClick={() => act.cancel(target)}
    />
  </>
);

/** A failed command's message, until dismissed. */
export const CommandFailure: React.FC<{ text: BoardText; act: BoardActions; target: Target }> = ({
  text,
  act,
  target,
}) => {
  const cmd = act.command(target);
  if (!cmd?.failed) return null;
  return (
    <div className="board-failure" role="alert">
      <span>{fill(text.failed[cmd.verb], { name: cmd.name })}</span>
      <button type="button" onClick={() => act.dismiss(target)}>
        {text.dismiss}
      </button>
    </div>
  );
};

/**
 * The call panel's controls, named: Hold or Resume, Transfer, Park, Complete
 * transfer and Cancel during a consult, and End. Transfer swaps them for the
 * transfer picker.
 */
export const PanelControls: React.FC<{
  text: BoardText;
  act: BoardActions;
  target: Target;
  mode: PanelMode;
  directory: readonly TransferChoice[];
}> = ({ text, act, target, mode, directory }) => {
  const can = abilities(target);
  const cmd = act.command(target);
  const busy = Boolean(cmd && !cmd.failed);
  if (mode === 'transfer' && can.transfer) {
    return (
      <TransferPicker text={text} act={act} target={target} directory={directory} busy={busy} />
    );
  }
  return (
    <div className="board-actions">
      {can.hold && (
        <ControlButton
          label={text.hold}
          icon="pause"
          disabled={busy}
          onClick={() => act.hold(target)}
        />
      )}
      {can.resume && (
        <ControlButton
          label={text.resume}
          icon="pause"
          on
          disabled={busy}
          onClick={() => act.resume(target)}
        />
      )}
      {can.transfer && (
        <ControlButton
          label={text.transfer}
          icon="transfer"
          disabled={busy}
          onClick={() => act.select(target, 'transfer')}
        />
      )}
      {can.cancel && <ConsultButtons text={text} act={act} target={target} busy={busy} />}
      {can.park && (
        <ControlButton
          label={text.park}
          icon="park"
          disabled={busy}
          onClick={() => act.park(target)}
        />
      )}
      {can.end && (
        <span className="board-end">
          <ControlButton
            label={text.endShort}
            icon="hangup"
            danger
            disabled={busy}
            onClick={() => act.end(target)}
          />
        </span>
      )}
    </div>
  );
};

/**
 * Pick a user or type an extension or number. Transfer now sends the person
 * on; Consult first holds them and rings the tile's user to call the one
 * picked.
 */
const TransferPicker: React.FC<{
  text: BoardText;
  act: BoardActions;
  target: Target;
  directory: readonly TransferChoice[];
  busy: boolean;
}> = ({ text, act, target, directory, busy }) => {
  const [value, setValue] = useState('');
  const [picked, setPicked] = useState<TransferChoice | null>(null);
  // What is typed is sent as the API takes it: a national number becomes E.164.
  const to = picked?.to ?? toTarget(value);
  const choice: TransferChoice = picked ?? { id: to, name: to, to };
  const query = value.trim().toLowerCase();
  const matches = picked
    ? []
    : directory.filter(
        (c) => !query || c.name.toLowerCase().includes(query) || c.to.includes(query)
      );
  const can = abilities(target);
  return (
    <div className="board-transfer" data-part="transfer">
      <div className="board-transfer-head">
        <span className="board-name">{fill(text.transferTitle, { name: target.name })}</span>
        <button
          type="button"
          className="board-close"
          aria-label={fill(text.closePanel, { title: text.transfer })}
          onClick={() => act.select(target, 'actions')}
        >
          <Icon name="close" />
        </button>
      </div>
      {picked ? (
        <div className="board-choice board-choice-picked">
          <Avatar name={picked.name} />
          <span className="board-who">
            <span className="board-name">{picked.name}</span>
            <span className="board-details board-small board-muted">
              {fill(text.extension, { number: picked.to })}
            </span>
          </span>
          <button
            type="button"
            className="board-close"
            aria-label={text.cancel}
            onClick={() => {
              setPicked(null);
              setValue('');
            }}
          >
            <Icon name="close" />
          </button>
        </div>
      ) : (
        <>
          <input
            className="board-search"
            value={value}
            placeholder={text.transferPlaceholder}
            aria-label={text.transferPlaceholder}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
          />
          <span className="board-small board-muted">{text.users}</span>
          <ul className="board-choices">
            {matches.length === 0 && (
              <li className="board-small board-muted">{text.noUserMatches}</li>
            )}
            {matches.map((c) => (
              <li key={c.id}>
                <button type="button" className="board-choice" onClick={() => setPicked(c)}>
                  <Avatar name={c.name} />
                  <span className="board-who">
                    <span className="board-name">{c.name}</span>
                    <span className="board-details board-small board-muted">
                      {fill(text.extension, { number: c.to })}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="board-transfer-send">
        <button
          type="button"
          className="board-btn"
          disabled={busy || !to}
          onClick={() => act.transfer(target, to)}
        >
          {text.transferNow}
        </button>
        {can.consult && (
          <button
            type="button"
            className="board-btn board-btn-primary"
            disabled={busy || !to}
            onClick={() => {
              act.consult(target, choice);
              // The panel goes back to the call, to Complete or Cancel from.
              act.select(target, 'actions');
            }}
          >
            {text.consultFirst}
          </button>
        )}
      </div>
    </div>
  );
};
