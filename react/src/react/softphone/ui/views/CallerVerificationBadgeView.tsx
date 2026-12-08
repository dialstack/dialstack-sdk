import React from 'react';
import type { CallerVerificationBadge } from '../../core/view-model';
import type { SoftphoneViewChrome } from './types';

/**
 * The caller ID check's badge, inline after a caller's name: a checkmark for a
 * verified caller, a warning when the caller ID failed its check, nothing
 * otherwise. Labelled for screen readers and hover, since the glyph alone says
 * little.
 */
export const CallerVerificationBadgeView: React.FC<
  Pick<SoftphoneViewChrome, 't'> & { verification?: CallerVerificationBadge }
> = ({ verification, t }) => {
  if (!verification) return null;
  const label = t(verification === 'verified' ? 'callerVerified' : 'callerVerificationFailed');
  return (
    <span
      className={`ds-caller-verification ds-caller-verification-${verification}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        {verification === 'verified' ? (
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-1.2 14.2-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4-7 7Z" />
        ) : (
          <path d="M12 2 1 21h22L12 2Zm1 16h-2v-2h2v2Zm0-4h-2V9h2v5Z" />
        )}
      </svg>
    </span>
  );
};
