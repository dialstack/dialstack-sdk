'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import { Icon } from './icons';
import './board.css';
import {
  callStatus,
  callerName,
  consultFor,
  consultOf,
  describe,
  endedConsults,
  pairConsults,
  fill,
  formatElapsed,
  layout,
  otherSide,
  parkedParts,
  peerOf,
  slotCaller,
  type BoardText,
  type BoardUser,
  type ConsultPair,
  type Directory,
  type LocalConsult,
} from './model';
import { text } from './text';
import { serverSource, useBoard, type BoardSource } from './useBoard';
import { CONSULT_TIMEOUT_MS, commandDone, type BoardVerb, type CommandDone } from './state';
import {
  Avatar,
  CallActions,
  CommandFailure,
  PanelControls,
  type BoardActions,
  type Target,
  type PanelMode,
  type TransferChoice,
} from './controls';

/** Re-reads the clock every second, for the elapsed times. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const NowContext = createContext(0);

/**
 * Holds the ticking clock, so a tick re-renders the elapsed times that read
 * it and nothing else: its children are made by the board, not by it.
 */
const Ticker: React.FC<React.PropsWithChildren> = ({ children }) => (
  <NowContext.Provider value={useNow()}>{children}</NowContext.Provider>
);

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

interface ViewContext {
  text: BoardText;
  dir: Directory;
  act: BoardActions;
  calls: Map<string, CallPresence>;
  /** Each call and the consult placed for it, by the call. */
  consults: Map<string, ConsultPair>;
  /** What the call panel shows: a call, as one place shows it. */
  selected: Selection | null;
}

/**
 * A call is keyed by its copy, `call:user`: a call between two users is on
 * both their tiles, and the panel shows it from the side picked.
 */
type Selection = { key: string; mode: PanelMode };

/** A call as the board shows it in one place: a tile's card or a waiting row. */
interface Entry {
  key: string;
  target: Target;
  /** Who the call is with, from that place. */
  name: string;
  details: string;
  /** The chip's kind and label when no command is in flight. */
  kind: string;
  label: string;
  since: string;
  /** The user whose tile it is on; null in the waiting lane. */
  owner: BoardUser | null;
}

const Elapsed: React.FC<{ since: string }> = ({ since }) => (
  <span className="board-num board-small board-muted">
    {formatElapsed(since, useContext(NowContext))}
  </span>
);

const Chip: React.FC<{ kind: string; label: string }> = ({ kind, label }) => (
  <span className={`board-chip board-chip-${kind}`} data-part="status">
    {label}
  </span>
);

/** The call's status, or the command in flight on it. */
const StatusChip: React.FC<{ v: ViewContext; target: Target; kind: string; label: string }> = ({
  v,
  target,
  kind,
  label,
}) => {
  const cmd = v.act.command(target);
  return cmd && !cmd.failed ? (
    <Chip kind="busy" label={v.text.pending[cmd.verb]} />
  ) : (
    <Chip kind={kind} label={label} />
  );
};

/** Which copy of a call an entry is: its tile's user's, or the waiting lane's. */
const viewKey = (t: Target) => `${t.call.id}:${t.userId ?? ''}`;

/** A call's name and details. */
const Who: React.FC<
  React.PropsWithChildren<{
    name: string;
    details: React.ReactNode;
  }>
> = ({ name, details, children }) => (
  <span className="board-who">
    <span className="board-name">{name}</span>
    <span className="board-details board-small board-muted">{details}</span>
    {children}
  </span>
);

const isSelected = (v: ViewContext, e: Entry) => v.selected?.key === e.key;

const Actions: React.FC<{ v: ViewContext; e: Entry }> = ({ v, e }) => (
  <CallActions text={v.text} act={v.act} target={e.target} selected={isSelected(v, e)} />
);

/** A call on `userId`'s tile: the other party, seen from that user's side. */
function tileEntry(v: ViewContext, call: CallPresence, owner: BoardUser): Entry {
  const userId = owner.id;
  const { peer, details } = peerOf(v.text, v.dir, call, userId);
  const status = callStatus(call);
  const consultingFor = consultFor(v.consults, v.calls, call.id, userId);
  const target: Target = {
    call,
    party: otherSide(call, userId),
    name: peer,
    userId,
    voiceApp: owner.voiceApp,
    consult: consultOf(v.consults, call.id, userId),
    isConsult: Boolean(consultingFor),
  };
  return {
    key: viewKey(target),
    target,
    name: peer,
    details: consultingFor
      ? fill(v.text.consultingFor, { name: peerOf(v.text, v.dir, consultingFor, userId).peer })
      : details,
    kind: status,
    // On the caller's own tile, a call no one has answered yet is theirs to
    // place: it says Calling, and Ringing on the tiles of those it rings.
    label:
      (status === 'waiting' || status === 'ringing') && target.party === 'callee'
        ? v.text.status.calling
        : status === 'held' && call[target.party]?.hold
          ? // The person the tile's user is with is on hold: the user is holding them.
            v.text.status.holding
          : v.text.status[status],
    since: call.connected_at ?? call.started_at,
    owner,
  };
}

/** A call in the waiting lane, parked or not yet with anyone. */
function waitingEntry(v: ViewContext, call: CallPresence, park?: ParkSlotPresence): Entry {
  const parked = park ? parkedParts(v.text, v.dir, park) : null;
  const name = callerName(v.text, v.dir, call);
  const status = callStatus(call);
  const target: Target = { call, party: 'caller', name, parked: Boolean(park) };
  return {
    key: viewKey(target),
    target,
    name,
    details: parked ? parked.details : describe(v.text, v.dir, call),
    kind: parked ? (parked.ringingBack ? 'ringing' : 'parked') : status,
    label: parked ? parked.label : v.text.status[status],
    since: parked ? parked.since : (call.connected_at ?? call.started_at),
    owner: null,
  };
}

const ConsultingLine: React.FC<{ v: ViewContext; e: Entry }> = ({ v, e }) =>
  e.target.consult && e.owner ? (
    <span className="board-consulting board-small" data-part="consulting">
      {fill(v.text.consulting, {
        name: peerOf(v.text, v.dir, e.target.consult, e.owner.id).peer,
      })}
    </span>
  ) : null;

/** A call no user has yet, or a parked one, in the lane above the users. */
const WaitingRow: React.FC<{ v: ViewContext; call?: CallPresence; park?: ParkSlotPresence }> = ({
  v,
  call,
  park,
}) => {
  if (!call) {
    // A slot whose call the board does not have: drawn from the slot alone.
    const parked = parkedParts(v.text, v.dir, park!);
    const name = slotCaller(v.text, park!);
    return (
      <li className="board-row" data-part="item" data-slot={park!.slot} data-status="parked">
        <div className="board-row-top">
          <Avatar name={name} outside />
          <Who name={name} details={parked.details} />
          <span className="board-status">
            <Chip kind={parked.ringingBack ? 'ringing' : 'parked'} label={parked.label} />
            <Elapsed since={parked.since} />
          </span>
        </div>
      </li>
    );
  }
  const e = waitingEntry(v, call, park);
  return (
    <li
      className={cx('board-row', isSelected(v, e) && 'board-selected')}
      data-part="item"
      data-call={call.id}
      data-slot={park?.slot}
      data-status={park ? 'parked' : e.kind}
    >
      <div className="board-row-top">
        <Avatar name={e.name} outside />
        <Who name={e.name} details={e.details}></Who>
        <span className="board-status">
          <StatusChip v={v} target={e.target} kind={e.kind} label={e.label} />
          <Elapsed since={e.since} />
        </span>
        <Actions v={v} e={e} />
      </div>
      <CommandFailure text={v.text} act={v.act} target={e.target} />
    </li>
  );
};

/** A call as its user's tile shows it: the other party, from that user's side. */
const CallCard: React.FC<{ v: ViewContext; e: Entry }> = ({ v, e }) => (
  <div
    className={cx('board-card', isSelected(v, e) && 'board-selected')}
    data-part="item"
    data-call={e.target.call.id}
    data-status={e.kind}
    // A click anywhere but on a control opens the call panel. The card holds
    // buttons, so it cannot be one: keyboards reach the panel through ⋯.
    onClick={(ev) => {
      if (!(ev.target as Element).closest('button, a, input')) v.act.select(e.target);
    }}
  >
    <div className="board-card-top">
      <Who name={e.name} details={e.details} />
      <Elapsed since={e.since} />
    </div>
    <StatusChip v={v} target={e.target} kind={e.kind} label={e.label} />
    <div className="board-card-bottom">
      <Actions v={v} e={e} />
    </div>
    <ConsultingLine v={v} e={e} />
    <CommandFailure text={v.text} act={v.act} target={e.target} />
  </div>
);

const UserTile: React.FC<{ v: ViewContext; user: BoardUser; calls: CallPresence[] }> = ({
  v,
  user,
  calls,
}) => {
  const name = user.name || (user.voiceApp ? v.text.party.voiceApp : v.text.party.user);
  const extension = v.dir.extensions.get(user.id);
  const live = calls.length > 0;
  return (
    <li
      className={cx(
        'board-tile',
        live && 'board-tile-live',
        user.voiceApp && 'board-tile-voice-app'
      )}
      data-part="tile"
      data-user={user.id}
    >
      <div className="board-person">
        <Avatar name={name} onCall={live} voiceApp={user.voiceApp} />
        <span className="board-who">
          <span className="board-name">{name}</span>
          {extension && (
            <span className="board-details board-small board-muted">
              {fill(v.text.extension, { number: extension })}
            </span>
          )}
        </span>
      </div>
      {calls.map((call) => (
        <CallCard key={call.id} v={v} e={tileEntry(v, call, user)} />
      ))}
    </li>
  );
};

/** Who the panel is about: the tile's user, or the waiting lane. */
const PanelHeader: React.FC<{ v: ViewContext; owner: BoardUser | null; title: string }> = ({
  v,
  owner,
  title,
}) => {
  const name = owner
    ? owner.name || (owner.voiceApp ? v.text.party.voiceApp : v.text.party.user)
    : null;
  const extension = owner && v.dir.extensions.get(owner.id);
  return (
    <div className="board-person board-panel-head">
      {name ? <Avatar name={name} voiceApp={owner?.voiceApp} /> : null}
      <span className="board-who">
        <span className="board-name">{name ?? v.text.waitingLane}</span>
        {extension && (
          <span className="board-details board-small board-muted">
            {fill(v.text.extension, { number: extension })}
          </span>
        )}
      </span>
      <button
        type="button"
        className="board-close"
        aria-label={fill(v.text.closePanel, { title })}
        onClick={v.act.deselect}
      >
        <Icon name="close" />
      </button>
    </div>
  );
};

/** The selected call, its named controls and the users to transfer it to. */
const CallPanel: React.FC<{ v: ViewContext; e: Entry }> = ({ v, e }) => (
  <div className="board-panel-body" data-part="call-panel" data-call={e.target.call.id}>
    <PanelHeader v={v} owner={e.owner} title={e.name} />
    <div className="board-call">
      <div className="board-card-top">
        <span className="board-who">
          <span className="board-name board-big">{e.name}</span>
          <span className="board-details board-small board-muted">{e.details}</span>
        </span>
        <span className="board-status">
          <StatusChip v={v} target={e.target} kind={e.kind} label={e.label} />
          <Elapsed since={e.since} />
        </span>
      </div>
      <ConsultingLine v={v} e={e} />
      <CommandFailure text={v.text} act={v.act} target={e.target} />
    </div>
    <PanelControls
      text={v.text}
      act={v.act}
      target={e.target}
      mode={v.selected?.mode ?? 'actions'}
      directory={transferDirectory(v, e.target.userId)}
    />
  </div>
);

/** The users a call can be transferred to: those with an extension, but the one on it. */
function transferDirectory(v: ViewContext, exceptUser?: string): TransferChoice[] {
  return v.dir.users.flatMap((u) => {
    const extension = v.dir.extensions.get(u.id);
    if (!extension || u.id === exceptUser) return [];
    return [{ id: u.id, name: u.name || v.text.party.user, to: extension }];
  });
}

/**
 * The account's users with the calls they are on, kept current as calls ring,
 * connect, go on hold and end, and the calls no user has yet, parked ones
 * included. Every fact comes from the presence stream; every action goes
 * through this app's server.
 */
export const CallBoard: React.FC<{ source?: BoardSource }> = ({ source = serverSource }) => {
  const data = useBoard(source);
  const post = source.send;
  const [selected, setSelected] = useState<Selection | null>(null);
  const deselect = useCallback(() => setSelected(null), []);

  const send = (
    t: Target,
    verb: BoardVerb,
    request: () => Promise<unknown>,
    done: CommandDone = commandDone(verb, t.call, t.party),
    more: { timeoutMs?: number; onFail?: () => void } = {}
  ) => data.run(viewKey(t), t.call.id, { verb, name: t.name, done, ...more }, request);
  const consultNow = (
    t: Target,
    calls: Map<string, CallPresence>,
    consults: Map<string, LocalConsult>
  ) => consultOf(pairConsults(calls, consults), t.call.id, t.userId!);
  const act: BoardActions = {
    command: (t) => data.command(viewKey(t)),
    dismiss: (t) => data.dismiss(viewKey(t)),
    select: (t, mode = 'actions') => setSelected({ key: viewKey(t), mode }),
    deselect,
    hold: (t) => send(t, 'hold', () => post(t.call.id, 'hold', { party: t.party })),
    resume: (t) => send(t, 'resume', () => post(t.call.id, 'unhold', { party: t.party })),
    end: (t) => {
      send(t, 'end', () => post(t.call.id, 'hangup'));
    },
    park: (t) => {
      send(t, 'park', () => post(t.call.id, 'park', { party: t.party }));
    },
    consult: (t, to) => {
      const held = t.call[t.party]?.hold?.source === 'api';
      data.startConsult(t.call.id, {
        userId: t.userId!,
        party: t.party,
        before: new Set(data.calls.keys()),
        heldByBoard: !held,
      });
      send(
        t,
        'consult',
        async () => {
          // The person waits on hold music while the user consults.
          if (!held) await post(t.call.id, 'hold', { party: t.party });
          await post(t.call.id, 'consult', { user: t.userId, to: to.to });
        },
        (now, calls, consults) => !now || Boolean(consultNow(t, calls, consults)),
        {
          timeoutMs: CONSULT_TIMEOUT_MS,
          // Refused, or never showed up (the user didn't answer their own
          // phone): no consult is coming, so the hold the board placed goes.
          onFail: () => {
            data.endConsult(t.call.id);
            if (!held) post(t.call.id, 'unhold', { party: t.party }).catch(() => {});
          },
        }
      );
    },
    complete: (t) => {
      const consult = t.consult!;
      send(t, 'complete', () => post(t.call.id, 'bridge', { party: t.party, consult: consult.id }));
    },
    // Hanging up the consult is all: like a consult that ends on its own, the
    // board then takes back the hold it placed (see the effect below).
    cancel: (t) => {
      send(
        t,
        'cancel',
        () => post(t.consult!.id, 'hangup'),
        (now, calls, consults) => !now || !consultNow(t, calls, consults)
      );
    },
    transfer: (t, to) => {
      send(t, 'transfer', () => post(t.call.id, 'transfer', { to, party: t.party }));
    },
  };
  const board = layout(data.calls, data.parks, data.dir);
  const v: ViewContext = {
    text,
    dir: data.dir,
    calls: data.calls,
    consults: pairConsults(data.calls, data.consults),
    act,
    selected,
  };

  const entries: Entry[] = [
    ...board.waiting.map(({ call, park }) => waitingEntry(v, call, park)),
    ...board.tiles.flatMap(({ user, calls }) => calls.map((call) => tileEntry(v, call, user))),
  ];
  // A consult that ended without a Complete (called off, declined, hung up):
  // the person goes back to the call they were on, unless they were on hold
  // before it. Resume is an ordinary command, so a failure shows on the tile.
  // No dependencies: a Complete settling can release an entry too.
  useEffect(() => {
    const pending = (callId: string, userId: string) => {
      const c = data.command(`${callId}:${userId}`);
      return c && !c.failed ? c.verb : undefined;
    };
    for (const { callId, consult, resume } of endedConsults(data.calls, data.consults, pending)) {
      data.endConsult(callId);
      const tile = entries.find((e) => e.key === `${callId}:${consult.userId}`);
      if (resume && tile) act.resume(tile.target);
    }
  });

  // A call that leaves its place (ended, transferred away) closes the panel.
  const openCall = selected ? entries.find((e) => e.key === selected.key) : null;
  const panel = openCall ? <CallPanel key={openCall.key} v={v} e={openCall} /> : null;

  let body: React.ReactNode;
  if (data.failed) {
    body = (
      <p className="board-message" role="alert">
        {text.failedToLoad}
      </p>
    );
  } else if (!data.loaded) {
    body = (
      <>
        <div className="board-skeleton" />
        <div className="board-skeleton" style={{ width: '70%' }} />
        <div className="board-skeleton" style={{ width: '85%' }} />
      </>
    );
  } else {
    body = (
      <div className="board-main">
        {(board.waiting.length > 0 || board.slotsOnly.length > 0) && (
          <section className="board-lane" data-part="waiting">
            <h3>{text.waitingLane}</h3>
            <ul className="board-list">
              {board.waiting.map(({ call, park }) => (
                <WaitingRow key={call.id} v={v} call={call} park={park} />
              ))}
              {board.slotsOnly.map((park) => (
                <WaitingRow key={`slot-${park.slot}`} v={v} park={park} />
              ))}
            </ul>
          </section>
        )}
        {board.count === 0 && (
          <p className="board-message" data-part="empty">
            {text.none}
          </p>
        )}
        {board.tiles.length > 0 && (
          <section className="board-lane" data-part="on-call">
            <h3>{text.onCallLane}</h3>
            <ul className="board-tiles">
              {board.tiles.map(({ user, calls }) => (
                <UserTile key={user.id} v={v} user={user} calls={calls} />
              ))}
            </ul>
          </section>
        )}
      </div>
    );
  }

  return (
    <Ticker>
      <div
        className="board"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && panel) deselect();
        }}
      >
        <section className="board-card" data-part="card" aria-label={text.title}>
          <div className="board-layout">
            <div className="board-main">
              <div className="board-header">
                <h1 className="board-title">
                  {text.title}
                  {data.loaded && board.count > 0 && (
                    <span className="board-count board-num" data-part="count">
                      {board.count}
                    </span>
                  )}
                </h1>
                {data.reconnecting && (
                  <span className="board-small board-muted" role="status">
                    {text.reconnecting}
                  </span>
                )}
              </div>
              <div className="board-body" aria-live="polite">
                {body}
              </div>
            </div>
            {panel && (
              <aside className="board-side" aria-label={text.callPanel}>
                {panel}
              </aside>
            )}
          </div>
        </section>
      </div>
    </Ticker>
  );
};
