/**
 * IncomingCallCard — one ringing inbound call's card: caller name/number and
 * answer/decline buttons, driven by a SPECIFIC call (not the foreground one) so
 * several can render at once. `compact` shrinks it for the stacked / call-waiting
 * presentations.
 *
 * Answering routes through the context's `answerCall` (which auto-holds the
 * current active call), not the raw per-call action, so accepting an interrupt
 * behaves the same as switching. Declining is a plain per-call reject.
 *
 * Must be rendered inside a `<SoftphoneProvider>`.
 */

import React from 'react';
import { useSoftphone } from '../provider/SoftphoneProvider';
import { peerDisplay } from '../hooks';
import { IncomingCallCardView } from './views/IncomingCallCardView';
import type { Call } from '@dialstack/sdk-webrtc';

export const IncomingCallCard: React.FC<{
  call: Call;
  compact?: boolean;
}> = ({ call, compact = false }) => {
  const { answerCall, actions, t, displayNumber, peerInfo, peerName } = useSoftphone();
  const { name, number, avatar, verification } = peerDisplay(
    call,
    peerInfo(call),
    displayNumber,
    t('unknownCaller'),
    peerName
  );

  return (
    <IncomingCallCardView
      name={name}
      number={number}
      avatar={avatar}
      verification={verification}
      compact={compact}
      onAnswer={() => answerCall(call)}
      onDecline={() => actions.callActionsFor(call).reject()}
      t={t}
    />
  );
};
