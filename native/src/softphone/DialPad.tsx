/**
 * DialPad (RN) — the idle/outbound screen: connection status chip, a destination
 * field, the keypad, and the call button. With a directory, a switch swaps the
 * field and keypad for the searchable list. Reads connection + placeCall from the
 * softphone context; owns its own destination.
 *
 * The E911 prompt is NOT rendered here — <EmergencyBanner> is a separate
 * component so a modular consumer can place it anywhere (or omit it when the host
 * manages E911). The batteries-included <Softphone> renders the banner above this
 * pad itself, so its look is unchanged.
 *
 * Must be rendered inside a <SoftphoneProvider>.
 */
import React from 'react';
import {
  useDialTarget,
  canPlaceCall,
  callOrPick,
  type DirectoryContact,
} from '@dialstack/sdk-react/core';
import { useSoftphone } from '../SoftphoneProvider';
import { CallErrorChip } from './CallErrorChip';
import { DialPadView } from './views/DialPadView';

export interface DialPadProps {
  autoFocusDestination?: boolean;
  compact?: boolean;
  /** Shown in the status row while connected (see `DialPadView`). */
  statusSlot?: React.ReactNode;
}

export function DialPad({
  autoFocusDestination = false,
  compact = false,
  statusSlot = null,
}: DialPadProps): React.JSX.Element {
  const { connection, placeCall, emergency, t, displayNumber, palette, directory } = useSoftphone();
  const { value: destination, picked, onType, pick } = useDialTarget();
  const pickOrCall = (entry: DirectoryContact) =>
    callOrPick(entry, {
      connection,
      emergencySubmitting: emergency.submitting,
      placeCall,
      pick,
    });

  return (
    <DialPadView
      palette={palette}
      t={t}
      displayNumber={displayNumber}
      connection={connection}
      destination={destination}
      onDestinationChange={onType}
      canCall={canPlaceCall(connection, destination, emergency.submitting)}
      onCall={() => void placeCall(destination)}
      autoFocusDestination={autoFocusDestination}
      compact={compact}
      errorChip={<CallErrorChip />}
      statusSlot={statusSlot}
      directory={directory}
      picked={picked}
      onPick={pickOrCall}
    />
  );
}
