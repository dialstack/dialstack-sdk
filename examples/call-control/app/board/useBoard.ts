'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { CallPresence, ParkSlotPresence } from '@dialstack/sdk-server';
import type { Directory, LocalConsult } from './model';
import {
  boardReducer,
  COMMAND_TIMEOUT_MS,
  initialBoardState,
  isReconnecting,
  type BoardCommand,
  type BoardEvent,
  type BoardState,
  type CommandDone,
  type PresenceStream,
} from './state';

// Names are read once, then again when a call names a user the board has not
// seen, at most this often: a user created a moment ago shows up without a
// read per frame.
const USERS_REFRESH_MS = 60_000;

export interface BoardData {
  calls: Map<string, CallPresence>;
  /** The occupied park slots, by slot number. */
  parks: Map<number, ParkSlotPresence>;
  dir: Directory;
  /** The first snapshot of the calls has arrived. */
  loaded: boolean;
  /** The stream dropped after its snapshot; what is shown stays up meanwhile. */
  reconnecting: boolean;
  /** The stream failed before its first snapshot, or stopped for good. */
  failed: boolean;
  /** The command of a call on one tile, by `key`. */
  command: (key: string) => BoardCommand | undefined;
  /** Sends a command on a call; it stays pending until a frame confirms it. */
  run: (key: string, callId: string, command: RunCommand, send: () => Promise<unknown>) => void;
  dismiss: (key: string) => void;
  /** The consults this board asked for, by the call each is about. */
  consults: Map<string, LocalConsult>;
  /** Records a consult about `callId` before asking for it. */
  startConsult: (callId: string, consult: LocalConsult) => void;
  /** Forgets the consult about `callId`: called off, or it never came. */
  endConsult: (callId: string) => void;
}

export type RunCommand = Omit<BoardCommand, 'failed'> & {
  done: CommandDone;
  timeoutMs?: number;
  /**
   * Puts things back when the command fails while still pending: refused, or
   * no frame showed it in time. Not called once a frame has settled it.
   */
  onFail?: () => void;
};

/**
 * Sends commands for the board: each is pending until a frame settles it, and
 * failed if the request is refused or no frame comes in time.
 */
export function commandRunner(
  dispatch: (event: BoardEvent) => void,
  current: () => BoardState,
  timers: Map<string, ReturnType<typeof setTimeout>>
): BoardData['run'] {
  let nextToken = 0;
  return (key, callId, command, send) => {
    const { timeoutMs = COMMAND_TIMEOUT_MS, onFail, ...entry } = command;
    const token = ++nextToken;
    let failed = false;
    const fail = () => {
      const pending = current().commands.get(key);
      if (failed || pending?.token !== token || pending.failed) return;
      failed = true;
      dispatch({ type: 'commandFailed', key, token });
      onFail?.();
    };
    dispatch({ type: 'commandSent', key, entry: { ...entry, callId, failed: false, token } });
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(fail, timeoutMs));
    send().catch(fail);
  };
}

/** What the presence stream tells the board. */
export interface StreamHandlers {
  calls: (calls: CallPresence[]) => void;
  slots: (slots: ParkSlotPresence[]) => void;
  call: (call: CallPresence) => void;
  callDeleted: (id: string) => void;
  slot: (slot: ParkSlotPresence) => void;
  /** A subscription dropped and is retrying; with none named, the whole stream did. */
  reconnecting: (stream?: PresenceStream) => void;
  stopped: () => void;
}

export interface DirectoryUser {
  id: string;
  name: string;
  extension: string | null;
  /** A voice app rather than a person. */
  voiceApp?: boolean;
}

/**
 * Where the board's facts come from and where its commands go: this app's
 * server ({@link serverSource}), or the demo's simulated account.
 */
export interface BoardSource {
  /** Opens the stream; returns what closes it. */
  subscribe: (on: StreamHandlers) => () => void;
  /** Sends a command on a call. Accepted is all it means: the stream shows whether it worked. */
  send: (callId: string, verb: string, body?: object) => Promise<unknown>;
  users: () => Promise<DirectoryUser[]>;
}

/**
 * This app's server: the presence relay, the command route and the users
 * route. The server holds the secret key and checks every command.
 */
export const serverSource: BoardSource = {
  subscribe(on) {
    // EventSource reconnects by itself after a drop, and the relay answers
    // every new connection with fresh snapshots.
    const source = new EventSource('/api/presence');
    const listen = <T>(event: string, handle: (data: T) => void) =>
      source.addEventListener(event, (e) => handle(JSON.parse((e as MessageEvent).data) as T));
    listen('calls', on.calls);
    listen('slots', on.slots);
    listen('call', on.call);
    listen<{ id: string }>('call_deleted', ({ id }) => on.callDeleted(id));
    listen('slot', on.slot);
    listen<{ stream?: PresenceStream }>('reconnecting', ({ stream }) => on.reconnecting(stream));
    listen('stopped', () => {
      source.close();
      on.stopped();
    });
    source.onerror = () => on.reconnecting();
    return () => source.close();
  },
  async send(callId, verb, body = {}) {
    const res = await fetch(`/api/calls/${callId}/${verb}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${verb} answered ${res.status}`);
    return res.json();
  },
  async users() {
    const res = await fetch('/api/users');
    if (!res.ok) throw new Error(`users answered ${res.status}`);
    return ((await res.json()) as { users: DirectoryUser[] }).users;
  },
};

function namesUnknownUser(calls: Map<string, CallPresence>, names: Map<string, string>): boolean {
  for (const call of calls.values()) {
    for (const party of [call.caller, call.callee, ...call.ringing]) {
      if (party?.type === 'user' && !names.has(party.user)) return true;
    }
  }
  return false;
}

/** The account's users, each with their extension; left out when they can't be read. */
async function readDirectory(source: BoardSource): Promise<Partial<Directory>> {
  try {
    const users = await source.users();
    const extensions = new Map<string, string>();
    for (const u of users) if (u.extension) extensions.set(u.id, u.extension);
    return {
      users: users.map(({ id, name, voiceApp }) => ({ id, name, voiceApp })),
      names: new Map(users.map((u) => [u.id, u.name])),
      extensions,
    };
  } catch {
    // The board still works without names: users read as "A user".
    return {};
  }
}

/**
 * The account's calls in progress and occupied park slots, from the source's
 * stream, and its users and extensions for naming them.
 */
export function useBoard(source: BoardSource): BoardData {
  const [state, dispatch] = useReducer(boardReducer, initialBoardState);
  const { calls, dir } = state;
  const usersReadAt = useRef(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const latest = useRef(state);
  latest.current = state;
  const [run] = useState(() => commandRunner(dispatch, () => latest.current, timers.current));
  const dismiss = useCallback((key: string) => dispatch({ type: 'commandDismissed', key }), []);
  const startConsult = useCallback(
    (callId: string, consult: LocalConsult) =>
      dispatch({ type: 'consultStarted', callId, consult }),
    []
  );
  const endConsult = useCallback(
    (callId: string) => dispatch({ type: 'consultEnded', callId }),
    []
  );

  const readUsers = useCallback(() => {
    usersReadAt.current = Date.now();
    void readDirectory(source).then((patch) => dispatch({ type: 'directory', patch }));
  }, [source]);

  useEffect(() => {
    readUsers();
    const close = source.subscribe({
      calls: (calls) => dispatch({ type: 'callsSnapshot', calls }),
      slots: (slots) => dispatch({ type: 'slotsSnapshot', slots }),
      call: (call) => dispatch({ type: 'call', call }),
      callDeleted: (id) => dispatch({ type: 'callDeleted', id }),
      slot: (slot) => dispatch({ type: 'slot', slot }),
      reconnecting: (stream) => dispatch({ type: 'reconnecting', stream }),
      stopped: () => dispatch({ type: 'stopped' }),
    });
    const pending = timers.current;
    return () => {
      close();
      pending.forEach((t) => clearTimeout(t));
    };
  }, [source, readUsers]);

  useEffect(() => {
    if (namesUnknownUser(calls, dir.names) && Date.now() - usersReadAt.current > USERS_REFRESH_MS) {
      readUsers();
    }
  }, [calls, dir.names, readUsers]);

  const loaded = state.phase === 'live';
  return {
    calls,
    parks: state.parks,
    dir,
    loaded,
    reconnecting: loaded && isReconnecting(state),
    failed: state.phase === 'failed',
    command: (key) => state.commands.get(key),
    run,
    dismiss,
    consults: state.consults,
    startConsult,
    endConsult,
  };
}
