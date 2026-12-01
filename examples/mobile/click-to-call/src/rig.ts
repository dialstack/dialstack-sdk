import { RIG_URL } from '@/config';

export interface RigUser {
  id: string;
  name: string | null;
  email: string | null;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${RIG_URL}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(json?.error ?? `rig returned ${res.status}`);
  return json as T;
}

export async function listUsers(): Promise<RigUser[]> {
  return (await request<{ users: RigUser[] }>('GET', '/users')).users;
}

/** The user's cell, and whether incoming calls ring it too. */
export interface MobileProfile {
  number: string | null;
  inbound: boolean;
}

export function getMobileProfile(userId: string): Promise<MobileProfile> {
  return request('GET', `/users/${userId}/mobile`);
}

export function setMobileNumber(userId: string, number: string): Promise<MobileProfile> {
  return request('POST', `/users/${userId}/mobile`, { number });
}

export function setInboundToCell(userId: string, inbound: boolean): Promise<MobileProfile> {
  return request('POST', `/users/${userId}/mobile`, { inbound });
}

export function removeMobileNumber(userId: string): Promise<MobileProfile> {
  return request('DELETE', `/users/${userId}/mobile`);
}

/**
 * Only the destination travels. The number that rings is the one stored on the
 * user's mobile profile, so the app never tells the backend which phone to call.
 */
export async function clickToCall(userId: string, to: string): Promise<void> {
  await request('POST', '/calls', { user_id: userId, to });
}

export type CallPhase = 'calling_you' | 'dialing' | 'connected' | 'ended' | 'not_answered';

export type CallVerb = 'hangup' | 'hold' | 'unhold';

/**
 * Hold, resume or hang up the user's current call. Accepted at once; the
 * result comes back on the call record, as `pending` clearing.
 */
export async function controlCall(userId: string, verb: CallVerb): Promise<void> {
  await request('POST', `/users/${userId}/call/${verb}`);
}

/**
 * Blind-transfers the person the user called to `to`, an extension or a phone
 * number, and drops the user's cell. Accepted at once; the call record ends as
 * `transferred` once it took, or carries `error` if it didn't.
 */
export async function transferCall(userId: string, to: string): Promise<void> {
  await request('POST', `/users/${userId}/call/transfer`, { to });
}

/**
 * An attended transfer's first step: the person the user called is held, and
 * the user's cell rings with a second call; once they answer, `to` is dialed.
 * The user talks to `to`, then completes or cancels.
 */
export async function consultCall(userId: string, to: string): Promise<void> {
  await request('POST', `/users/${userId}/call/consult`, { to });
}

/** Hands the person the user called to whoever the consult reached; both calls end for the user. */
export async function completeTransfer(userId: string): Promise<void> {
  await request('POST', `/users/${userId}/call/complete`);
}

/** Hangs up the consult. The person the user called stays on hold until resumed. */
export async function cancelConsult(userId: string): Promise<void> {
  await request('POST', `/users/${userId}/call/cancel`);
}

/** The second call of an attended transfer, from the user's cell to the target. */
export interface Consult {
  to: string;
  /** Holding the other party, ringing the user's cell, dialing the target, then consulting them. */
  phase: 'holding' | 'calling_you' | 'dialing' | 'connected';
  callId?: string;
}

/** The rig's view of the call placed from this app, advanced by DialStack webhooks. */
export interface CallRecord {
  to: string;
  phase: CallPhase;
  requestedAt: string;
  connectedAt?: string;
  status?: string;
  durationSeconds?: number;
  /** The destination is on hold. */
  held?: boolean;
  /** A command sent and not yet confirmed. A hang-up stays pending until the call ends. */
  pending?: CallVerb | 'transfer' | 'consult' | 'complete' | 'cancel' | null;
  /** The consult of an attended transfer in progress. */
  consult?: Consult | null;
  /** Where a transfer is sending the destination, or sent it once the call has ended. */
  transferTo?: string | null;
  /** Why the last command failed, or "timeout" if it never reported. */
  error?: string | null;
}

/** The call is over: it ended, or was never connected. */
export const isFinished = (call: CallRecord) =>
  call.phase === 'ended' || call.phase === 'not_answered';

/**
 * Watches the user's call over a WebSocket; commands go out over HTTP
 * (controlCall) and come back here as changes to the record. Reconnects while subscribed — the socket drops when the app backgrounds or
 * Wi-Fi blips — and the first message after a reconnect is the current state.
 */
export function subscribeToCall(
  userId: string,
  onUpdate: (call: CallRecord | null) => void
): () => void {
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  const connect = () => {
    socket = new WebSocket(`${RIG_URL.replace(/^http/, 'ws')}/users/${userId}/call/stream`);
    socket.onmessage = (e) => onUpdate(JSON.parse(String(e.data)) as CallRecord | null);
    socket.onclose = () => {
      if (!closed) retry = setTimeout(connect, 2000);
    };
  };
  connect();

  return () => {
    closed = true;
    clearTimeout(retry);
    socket?.close();
  };
}
