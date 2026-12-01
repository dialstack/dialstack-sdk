import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { clock, destinationText, endedText, failureText } from '../callText';
import { matchContact, type Contact } from '../contacts';
import { formatForDisplay, toE164 } from '../phone';
import { isFinished, type CallRecord, type CallVerb, type Consult } from '../rig';
import { colors } from '../theme';
import { KEYPAD_WIDTH, Keypad } from './Keypad';

interface Props {
  /** The user's cell, which rings first. */
  mobile: string;
  /** The call placed from this app, or null. */
  call: CallRecord | null;
  /** An E.164 number, or the digits as typed (an extension, say). */
  onCall: (destination: string) => void;
  onControl: (verb: CallVerb) => void;
  /** Sends the person on the call on to an E.164 number or an extension. */
  onTransfer: (destination: string) => void;
  /** Rings the user's cell with a second call to `destination`, to talk before transferring. */
  onConsult: (destination: string) => void;
  /** Hands the person on the call to whoever the consult reached. */
  onComplete: () => void;
  /** Hangs up the consult. */
  onCancelConsult: () => void;
  /** Leaves the call screen for the keypad. */
  onClose: () => void;
}

// A full phone number goes out as E.164; anything else, such as an extension
// like 1001, goes out as typed. DialStack decides which it is.
const destinationOf = (digits: string) => toE164(digits) ?? digits;

/**
 * The phone screen: a dial pad until a call is placed, then that call. Audio is
 * on the user's cell, so mute and the speaker live on its own call screen; here
 * are the things the backend can do: hold, resume, transfer and end, once the
 * call has an id to act on.
 */
export function Dialer({ call, onCall, ...callProps }: Props) {
  const [digits, setDigits] = useState('');

  if (call) {
    return (
      <CallView
        // A new call starts with the transfer keypad closed.
        key={call.requestedAt}
        call={call}
        {...callProps}
      />
    );
  }

  const destination = destinationOf(digits);
  const canCall = digits.length > 0;

  return (
    <View style={styles.screen}>
      <Keypad digits={digits} onChange={setDigits} placeholder="Enter a number" />
      <View style={styles.bottom}>
        <Pressable
          accessibilityLabel="Call"
          disabled={!canCall}
          onPress={() => {
            onCall(destination);
            setDigits('');
          }}
          style={[styles.button, styles.call, !canCall && styles.disabled]}
        >
          <Text style={styles.buttonText}>Call</Text>
        </Pressable>
      </View>
    </View>
  );
}

function CallView({
  call,
  mobile,
  onControl,
  onTransfer,
  onConsult,
  onComplete,
  onCancelConsult,
  onClose,
}: Omit<Props, 'onCall'> & { call: CallRecord }) {
  const [now, setNow] = useState(() => Date.now());
  const [choosingTarget, setChoosingTarget] = useState(false);
  useEffect(() => {
    if (call.phase !== 'connected') return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [call.phase]);

  const to = formatForDisplay(call.to);
  // Who the call is with, from the app's own records.
  const patient = matchContact(call.to);
  const busy = !!call.pending;
  const done = isFinished(call);

  // Only while the call is still up: if it ends meanwhile, the call screen
  // comes back to say how.
  if (choosingTarget && call.phase === 'connected') {
    return (
      <TransferTarget
        name={patient?.name ?? to}
        onTransfer={(destination) => {
          setChoosingTarget(false);
          onTransfer(destination);
        }}
        onConsult={(destination) => {
          setChoosingTarget(false);
          onConsult(destination);
        }}
        onCancel={() => setChoosingTarget(false)}
      />
    );
  }

  let status: string;
  // While a consult is up, the call itself is on hold; the consult says the rest.
  if (call.consult) status = call.held ? 'On hold' : 'Holding…';
  else if (call.pending === 'hangup') status = 'Ending…';
  else if (call.pending === 'hold') status = 'Holding…';
  else if (call.pending === 'unhold') status = 'Resuming…';
  else if (call.pending === 'transfer')
    status = call.transferTo
      ? `Transferring to ${destinationText(call.transferTo)}…`
      : 'Transferring…';
  else if (call.phase === 'calling_you')
    // No call id until the user answers, so nothing can cancel it from here.
    status = `Calling your phone, ${formatForDisplay(mobile)}. Answer to be connected, or decline to cancel.`;
  else if (call.phase === 'dialing') status = 'You picked up · dialing…';
  else if (call.phase === 'connected')
    status = call.held
      ? 'On hold'
      : call.connectedAt
        ? clock((now - Date.parse(call.connectedAt)) / 1000)
        : 'Connected';
  // Nothing reports why: the user may not have answered, or the destination
  // may not have been dialable.
  else if (call.phase === 'not_answered') status = 'The call wasn’t connected.';
  else status = endedText(call);

  return (
    <View style={styles.screen}>
      <View style={styles.peer}>
        <Text style={styles.name}>{patient?.name ?? to}</Text>
        <Text style={[styles.status, call.held && styles.held]}>{status}</Text>
        {call.error && !done ? <Text style={styles.error}>{failureText(call.error)}</Text> : null}
      </View>
      {call.consult ? (
        <ConsultCard
          call={call}
          consult={call.consult}
          name={patient?.name ?? to}
          onComplete={onComplete}
          onCancel={onCancelConsult}
        />
      ) : (
        <PatientCard patient={patient} number={to} />
      )}
      <View style={styles.bottom}>
        {call.phase === 'connected' && !call.consult ? (
          <Pressable
            disabled={busy}
            onPress={() => onControl(call.held ? 'unhold' : 'hold')}
            style={[styles.button, styles.secondary, busy && styles.disabled]}
          >
            <Text style={styles.secondaryText}>{call.held ? 'Resume' : 'Hold'}</Text>
          </Pressable>
        ) : null}
        {call.phase === 'connected' && !call.consult ? (
          <Pressable
            disabled={busy}
            onPress={() => setChoosingTarget(true)}
            style={[styles.button, styles.secondary, busy && styles.disabled]}
          >
            <Text style={styles.secondaryText}>Transfer</Text>
          </Pressable>
        ) : null}
        {(call.phase === 'dialing' || call.phase === 'connected') && !call.consult ? (
          <Pressable
            disabled={busy}
            onPress={() => onControl('hangup')}
            style={[styles.button, styles.end, busy && styles.disabled]}
          >
            <Text style={styles.buttonText}>End</Text>
          </Pressable>
        ) : null}
        {call.phase === 'calling_you' ? (
          // The call has no id yet, so this only leaves the screen; the phone
          // stops ringing when the user declines or the profile times out.
          <Pressable onPress={onClose} style={[styles.button, styles.secondary]}>
            <Text style={styles.secondaryText}>Close</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Where to send the person on the call: an extension or a phone number.
 * - Transfer now is a blind transfer: they go straight to the target and the
 *   user's cell drops.
 * - Consult first is an attended one: they are held, the user's cell rings with a
 *   second call to the target, and the user completes once the target agrees.
 */
function TransferTarget({
  name,
  onTransfer,
  onConsult,
  onCancel,
}: {
  name: string;
  onTransfer: (destination: string) => void;
  onConsult: (destination: string) => void;
  onCancel: () => void;
}) {
  const [digits, setDigits] = useState('');
  const canTransfer = digits.length > 0;

  return (
    <View style={styles.screen}>
      <Text style={styles.status}>Transfer {name} to</Text>
      <Keypad digits={digits} onChange={setDigits} placeholder="Extension or number" />
      <View style={styles.bottom}>
        <View style={styles.row}>
          <Pressable
            disabled={!canTransfer}
            onPress={() => onConsult(destinationOf(digits))}
            style={[styles.button, styles.half, styles.secondary, !canTransfer && styles.disabled]}
          >
            <Text style={styles.secondaryText}>Consult first</Text>
          </Pressable>
          <Pressable
            disabled={!canTransfer}
            onPress={() => onTransfer(destinationOf(digits))}
            style={[styles.button, styles.half, styles.call, !canTransfer && styles.disabled]}
          >
            <Text style={styles.buttonText}>Transfer now</Text>
          </Pressable>
        </View>
        <Pressable onPress={onCancel} style={[styles.button, styles.secondary]}>
          <Text style={styles.secondaryText}>Cancel</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The consult of an attended transfer: the user's second call, to the target.
 * Until the user answers it on their cell there is no call to hang up, so
 * Cancel waits for that too.
 */
function ConsultCard({
  call,
  consult,
  name,
  onComplete,
  onCancel,
}: {
  call: CallRecord;
  consult: Consult;
  name: string;
  onComplete: () => void;
  onCancel: () => void;
}) {
  const target = destinationText(consult.to);
  let status: string;
  if (call.pending === 'complete') status = `Transferring ${name}…`;
  else if (call.pending === 'cancel') status = 'Hanging up…';
  else if (consult.phase === 'holding') status = `Putting ${name} on hold…`;
  else if (consult.phase === 'calling_you')
    status = `Answer the second call on your phone. ${name} hears hold music.`;
  else if (consult.phase === 'dialing') status = 'Dialing…';
  else status = 'Consulting…';
  const busy = !!call.pending;

  return (
    <View style={[styles.card, styles.consult]}>
      <Text style={styles.consultName}>{target}</Text>
      <Text style={[styles.cardMuted, styles.consultStatus]}>{status}</Text>
      <Pressable
        disabled={busy || consult.phase !== 'connected'}
        onPress={onComplete}
        style={[
          styles.button,
          styles.call,
          (busy || consult.phase !== 'connected') && styles.disabled,
        ]}
      >
        <Text style={styles.buttonText}>Complete transfer</Text>
      </Pressable>
      <Pressable
        disabled={busy || !consult.callId}
        onPress={onCancel}
        style={[styles.button, styles.secondary, (busy || !consult.callId) && styles.disabled]}
      >
        <Text style={styles.secondaryText}>Cancel</Text>
      </Pressable>
    </View>
  );
}

/** What the app knows about who is on the call, as a CRM's call screen would show it. */
function PatientCard({ patient, number }: { patient: Contact | null; number: string }) {
  if (!patient) {
    return (
      <View style={[styles.card, styles.cardEmpty]}>
        <Text style={styles.cardMuted}>No matching patient for {number}</Text>
      </View>
    );
  }
  const rows: [string, string][] = [
    ['Reason', patient.detail],
    ['Date of birth', patient.dateOfBirth],
    ['Email', patient.email],
    ['Patient since', patient.patientSince],
    ['Next visit', patient.nextVisit ?? 'None booked'],
  ];
  return (
    <View style={styles.card}>
      {rows.map(([label, value]) => (
        <View key={label} style={styles.cardRow}>
          <Text style={styles.cardMuted}>{label}</Text>
          <Text style={styles.cardValue} numberOfLines={1}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Fills whatever it is given: what is dialed at the top, the action at the bottom.
  screen: { flex: 1, alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 },
  peer: { alignItems: 'center', gap: 10, marginTop: 48, paddingHorizontal: 16 },
  name: { fontSize: 32, fontWeight: '600', color: colors.text, textAlign: 'center' },
  card: {
    width: KEYPAD_WIDTH + 40,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
  },
  consult: { paddingVertical: 16, gap: 10, alignItems: 'center' },
  consultName: { fontSize: 22, fontWeight: '600', color: colors.text },
  consultStatus: { textAlign: 'center' },
  row: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  half: { flex: 1 },
  cardEmpty: { paddingVertical: 16, alignItems: 'center', borderStyle: 'dashed' },
  cardRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  cardMuted: { color: colors.muted },
  cardValue: { flexShrink: 1, textAlign: 'right', fontWeight: '600', color: colors.text },
  status: { fontSize: 17, color: colors.muted, textAlign: 'center', fontVariant: ['tabular-nums'] },
  held: { color: colors.primary },
  error: { color: colors.danger, textAlign: 'center' },
  bottom: { width: KEYPAD_WIDTH, gap: 12, alignItems: 'center' },
  button: { alignSelf: 'stretch', paddingVertical: 16, borderRadius: 999, alignItems: 'center' },
  call: { backgroundColor: colors.success },
  end: { backgroundColor: colors.danger },
  secondary: { backgroundColor: colors.key },
  buttonText: { color: colors.primaryText, fontSize: 17, fontWeight: '600' },
  secondaryText: { color: colors.text, fontSize: 17, fontWeight: '600' },
  disabled: { opacity: 0.4 },
});
