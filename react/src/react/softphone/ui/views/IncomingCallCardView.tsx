import React from 'react';
import { ActionButton } from '../../../call-ui/ActionButton';
import { ControlsSlot } from '../ControlsSlot';
import { PeerAvatar } from '../../../call-ui/PeerAvatar';
import { useRoomyHost } from './useRoomyHost';
import { CallerVerificationBadgeView } from './CallerVerificationBadgeView';
import type { PeerSummary, SoftphoneViewChrome } from './types';

export interface IncomingCallCardViewProps extends Pick<SoftphoneViewChrome, 't'> {
  name: string;
  number?: string | null;
  /** The host's avatar from `resolvePeer`, on the full card only: the compact one has no room. */
  avatar?: PeerSummary['avatar'];
  verification?: PeerSummary['verification'];
  compact?: boolean;
  /** Why this call rings although Do Not Disturb is on, or null. */
  bypassNote?: string | null;
  onAnswer: () => void;
  onDecline: () => void;
}

export const IncomingCallCardView: React.FC<IncomingCallCardViewProps> = ({
  name,
  number = null,
  avatar,
  verification,
  compact = false,
  bypassNote = null,
  onAnswer,
  onDecline,
  t,
}) => {
  const { ref, roomy } = useRoomyHost<HTMLDivElement>();
  return (
    <div ref={ref} className={`ds-incoming-card ${compact ? 'ds-incoming-card-compact' : ''}`}>
      <div className="ds-peer ds-incoming-card-info">
        {!compact && roomy && <PeerAvatar avatar={avatar} />}
        <div className="ds-peer-name">
          {name}
          <CallerVerificationBadgeView verification={verification} t={t} />
        </div>
        {number && <div className="ds-peer-number">{number}</div>}
        <div className="ds-callstate">
          {/* The compact card has one line for it, and the reason matters more. */}
          {!(compact && bypassNote) && <div className="ds-incoming-label">{t('incomingCall')}</div>}
          <span className="ds-duration" aria-hidden="true">
            {' '}
          </span>
        </div>
        {bypassNote && <div className="ds-incoming-bypass">{bypassNote}</div>}
      </div>
      {!compact && <ControlsSlot />}

      <div className="ds-actions ds-actions-incoming">
        <ActionButton variant="decline" label={t('decline')} onClick={onDecline} />
        <ActionButton variant="answer" label={t('answer')} onClick={onAnswer} />
      </div>
    </div>
  );
};
