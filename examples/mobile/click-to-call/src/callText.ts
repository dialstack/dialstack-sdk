import { formatForDisplay } from './phone';
import { type CallRecord } from './rig';

const ENDED: Record<string, string> = {
  completed: 'Call ended',
  'no-answer': 'No answer',
  busy: 'Busy',
  failed: 'Call failed',
  transferred: 'Transferred',
};

const FAILURE: Record<string, string> = {
  unsupported_call_state: 'The call can’t do that right now.',
  party_not_connected: 'They’re no longer on the call.',
  timeout: 'No response from the call. Try again.',
  invalid_target: 'The call can’t be transferred there. Check the number or extension.',
  emergency_blocked: 'Calls can’t be transferred to an emergency number.',
  pstn_blocked: 'This account can’t transfer to phone numbers.',
  park_slot_occupied: 'That park slot is taken. Try another.',
  call_transferred: 'The call was already transferred.',
  no_answer: 'You didn’t answer the second call.',
  not_dispatched: 'The second call couldn’t be placed. Try again.',
  bridge_topology_unsupported: 'They can’t be transferred to that call.',
  leg_gone: 'Someone left the call.',
  party_not_movable: 'They can’t be transferred from this call.',
  other_party_not_joinable: 'They can’t be transferred to that call.',
  bridge_failed: 'The transfer didn’t go through. Try again.',
  queue_full: 'The call is busy. Try again.',
  consult_no_answer: 'The second call ended before they answered.',
  consult_busy: 'They’re busy.',
  consult_ended: 'The second call ended.',
};

/** An extension as typed, a phone number formatted. */
export const destinationText = (to: string) => (to.startsWith('+') ? formatForDisplay(to) : to);

/** Seconds as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** How an ended call ended, with how long it lasted once connected. */
export function endedText(call: CallRecord): string {
  if (call.status === 'transferred' && call.transferTo) {
    return `Transferred to ${destinationText(call.transferTo)}`;
  }
  const ended = ENDED[call.status ?? ''] ?? 'Call ended';
  return call.connectedAt && call.durationSeconds
    ? `${ended} · ${clock(call.durationSeconds)}`
    : ended;
}

/** Why a command didn't happen, from the reason the rig reports. */
export const failureText = (reason: string) => FAILURE[reason] ?? `Couldn’t do that (${reason}).`;
