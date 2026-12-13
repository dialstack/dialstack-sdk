import type { Meta, StoryObj } from '@storybook/react';
import React, { useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { DialPadView } from '../views/DialPadView';
import { DoNotDisturbButtonView } from '../views/DoNotDisturbButtonView';
import { EmergencyBannerView } from '../views/EmergencyBannerView';
import { IncomingCallCardView } from '../views/IncomingCallCardView';
import { OngoingCallView } from '../views/OngoingCallView';
import { HOST_SIZES, SoftphoneFrame, type HostSize } from './SoftphoneFrame';
import { Chip, makeStyles } from '../primitives';
import { useRoomyHost } from '../views/useRoomyHost';
import { formatDisplayNumber } from '@dialstack/sdk-react/core';
import {
  brandedDarkPalette,
  brandedLightPalette,
  darkPalette,
  lightPalette,
  noop,
  presenceDirectory,
  sampleDirectory,
  t,
} from './fixtures';

const ErrorChip: React.FC<{ palette: Palette }> = ({ palette }) => {
  const { roomy } = useRoomyHost();
  const styles = useMemo(() => makeStyles(palette, !roomy), [palette, roomy]);
  return <Chip styles={styles} tone="error" label={t('callError')} onDismiss={noop} />;
};

const meta: Meta = { title: 'Native/Softphone/Views' };
export default meta;
type Story = StoryObj;

type Palette = typeof lightPalette;

// A generated portrait (inline, so the stories need no network): an image avatar
// as `resolvePeer` can return one.
const PHOTO = {
  uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAIAAABMXPacAAAEpUlEQVR42u1dS08TURQ+0/Aor0bUIH9KSYyJWnmJIIKl+APQhMIvIMhSBRKQBIk8CoSFcaGJC5eyc+cGC20JFGjBWBeDSKQ8pszcc+be78ssuhjunfm+ufOdc+/hjpX7+ooAPpRQHiSwCgD+eREABdwjAEOA2QPIAgvwAERBAEYAoiCAZwTAhOEB8AAAHoBMGEAmDA8AEAVhBACIgpAJC8bd7sGzT5ga6fPR7Vjpz2M+IP3pYHF/OPVSuhhWSrAA94rl/STeSlVCqAAuUi9cBiv5SZYA9yODXncxOdwnSoBxMdQPqOxucvi5iDA0TyThUMy+rbeEGw9IoD+snH0b4cgA+73zj4BwzwDjGyDcM8A9AljxgJV9CdcQyJPFdUhg/0gDLhLYPKCxJyYq/G3siRnkAY1RWewfahCNGecBQCCfJ8VHk8jH30ZTNKaYDawJF5gd0DkTbu7tF05/c2+/SkKwJlwIeawJm8K/2iio9Vm/LwRQeZ2ojj5tEFioCzLiNQQPYLYBZMLcScePDxMsHZfSvjQuDqiMUB1tTg7M6QFllBNIfynl9qncjOpoCzkYoiAR/CMKIlRHG5kAc3pAMJAVK0DQymZ/BxWHoXJxp/uF/WN6JMbVgoaliU65++83edyCAaWJDrkrToPiW1DLBkyY2YcRhppXlnIRnPRMpy5adAuK2ZA7Ao7zVVwMc/kWVEzKfF+ZUtxldcme5HdC5lcFpqMNmpTGdjUFPEDzKGj7oFIs++qvDdPRzNPRKEvhX5CBCXNORyMTJhM37dvMVV0p35HGxWauChs2YcsyVUjnqmolDYI0x+OPTJi/VIZhNtTRtKiNmaGJmSFnJZROz+cigdMDUtlqT9u/uAZeX8lZ4251cZp35F8LZhyxeTsadutMG0k+9onIWo1zC1CRKeKJLkjuuScUFmCPVYBv8Xfs9ne9Ytvdt8rF2d/Yq2G2fgkCONLgDCUuzrsQ9n28HuCUawlT/6Iz4fXdGu17lL4ekNitqavcVtYXPuBQkJdQXeWWgl7wCZNT8XMnREQ3qra8a5ywfT0LUwLZF70mvLYTqndvHKyJZF/6mvBaJkRE9dVbl2+E8C9KZMwyL1bECCtiRpf6oC7ITwpgBCATJmP3RTCjOlr4DSIKggcgChKIptnNo98fmy/X1Pt/TY03XEEmfA6aZ9Ne6zrWUCsqCjKC+pMdCZFBhAe0qKL+pAyj3DIwe0DLXFqC9qO32GSwvszMcvXdys3+cbxh0iBAZLEcotj/+zQw8MCQCT+cT8kMyVvnUkT0+uZVnTNhsexzXaHSHbPks3+kgYY7ZrX5hH0bbfMpZR9yU/HBvrYFP7F/qMFCSsmnDL3Ho4WkTyfyFFy55x7gX/aPNMBnrEjjGW1vR0B7PKkB/+3xpKcf8/Qqx+vQgn0bHfGkPpkw1pZVZMKPFzc0E8CjO8KOWcxm7Ekm3Knd42+jc3EDe0frVmvtvgc8WVrXWADX7w4ewOwELntAl9aPv42upXV3PQDgHATYMYt4K67d3DGrezlhCP3dywn9vx9AqI4GFNgA1gOYFXBtTTiykjCK/8hKwjdrwgA8QO5L6A97y24lhCPQRwAAAABJRU5ErkJggg==',
  initials: 'MR',
};

// Named peers carry an avatar, as a host's `resolvePeer` gives them, so every
// state shows it wherever it fits; a bare number is the unresolved fallback.
const PEER = {
  id: 'c1',
  name: 'Alice Kowalski',
  number: '(415) 555-0134',
  avatar: { initials: 'AK' },
};

const SAVED_ADDRESS = {
  id: 'ea_1',
  address: {
    address_number: '500',
    street: 'Terry A Francois Blvd',
    city: 'San Francisco',
    state: 'CA',
    postal_code: '94158',
    country: 'US',
  },
  registered_ip: null,
  created_at: '2026-01-01T00:00:00Z',
};

const OTHER_ADDRESS = {
  id: 'ea_2',
  address: {
    address_number: '1200',
    street: 'Congress Ave',
    city: 'Austin',
    state: 'TX',
    postal_code: '78701',
    country: 'US',
  },
  registered_ip: null,
  created_at: '2026-01-02T00:00:00Z',
};

const LONG_ADDRESS = {
  id: 'ea_long',
  address: {
    address_number: '10450',
    street: 'North Martin Luther King Junior Memorial Parkway',
    unit: 'Suite 2200',
    city: 'Oklahoma City',
    state: 'OK',
    postal_code: '73131',
    country: 'US',
  },
  registered_ip: null,
  created_at: '2026-01-03T00:00:00Z',
};

const displayNumber = (value: string): string => formatDisplayNumber(value);

const pad = (palette: Palette, over: Partial<React.ComponentProps<typeof DialPadView>> = {}) => (
  <DialPadView
    palette={palette}
    t={t}
    displayNumber={displayNumber}
    connection="connected"
    destination=""
    onDestinationChange={noop}
    canCall={false}
    onCall={noop}
    {...over}
  />
);

const emergency = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof EmergencyBannerView>> = {}
) => (
  <EmergencyBannerView
    palette={palette}
    t={t}
    savedAddresses={[SAVED_ADDRESS]}
    submitting={false}
    error={null}
    onConfirm={async () => {}}
    onCreate={async () => {}}
    {...over}
  />
);

// The pill once the location is confirmed, as a connected dial screen shows it.
const confirmedPill = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof EmergencyBannerView>> = {}
) =>
  emergency(palette, {
    confirmed: true,
    currentId: SAVED_ADDRESS.id,
    savedAddresses: [SAVED_ADDRESS, OTHER_ADDRESS],
    onRemove: async () => {},
    ...over,
  });

const dnd = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof DoNotDisturbButtonView>> = {}
) => (
  <DoNotDisturbButtonView
    palette={palette}
    t={t}
    user={false}
    device={false}
    onSetUser={noop}
    onSetDevice={noop}
    {...over}
  />
);

// The drop-in's status row: the emergency pill and the Do Not Disturb pill.
const StatusCluster: React.FC<{ palette: Palette; children: React.ReactNode }> = ({
  palette,
  children,
}) => {
  const { roomy } = useRoomyHost();
  const styles = useMemo(() => makeStyles(palette, !roomy), [palette, roomy]);
  return <View style={styles.statusCluster}>{children}</View>;
};

const withDnd = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof DoNotDisturbButtonView>> = {}
) => (
  <StatusCluster palette={palette}>
    {confirmedPill(palette)}
    {dnd(palette, over)}
  </StatusCluster>
);

const incoming = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof IncomingCallCardView>> = {}
) => (
  <IncomingCallCardView
    palette={palette}
    t={t}
    name={PEER.name}
    number={PEER.number}
    avatar={PEER.avatar}
    onAnswer={noop}
    onDecline={noop}
    {...over}
  />
);

const call = (
  palette: Palette,
  over: Partial<React.ComponentProps<typeof OngoingCallView>> = {}
) => (
  <OngoingCallView
    palette={palette}
    t={t}
    displayNumber={displayNumber}
    peer={PEER}
    stateLabel="In call"
    duration="2:17"
    showDuration
    isActive
    isMuted={false}
    isHeld={false}
    transferOther={null}
    canCompleteTransfer={false}
    onSwitchToTransferOther={noop}
    onCancelTransfer={noop}
    onCompleteTransfer={noop}
    switchableHeld={[]}
    onSwitchToCall={noop}
    overlay={null}
    canSendDtmf
    onSendDtmf={noop}
    dtmfEntered=""
    transferTo=""
    onTransferToChange={noop}
    onBlindTransfer={noop}
    onConsultTransfer={noop}
    addCallTo=""
    onAddCallToChange={noop}
    onSubmitAddCall={noop}
    canStartTransfer
    canAddCall
    onToggleMute={noop}
    onToggleHold={noop}
    speakerOn={false}
    canToggleSpeaker
    onToggleSpeaker={noop}
    onToggleOverlay={noop}
    onHangup={noop}
    {...over}
  />
);

const Grid: React.FC<{ palette: Palette; size?: HostSize }> = ({ palette, size }) => (
  <ScrollView
    contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 24, padding: 20 }}
  >
    <SoftphoneFrame label="dial · no e911 banner" palette={palette} size={size}>
      {pad(palette)}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · e911 banner" palette={palette} size={size}>
      {pad(palette, { statusSlot: emergency(palette) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · e911 banner · directory" palette={palette} size={size}>
      {pad(palette, { statusSlot: emergency(palette), directory: presenceDirectory })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · e911 banner · directory, typing" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: emergency(palette),
        directory: presenceDirectory,
        destination: '100',
        canCall: true,
      })}
    </SoftphoneFrame>

    <SoftphoneFrame label="dial · error chip" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: confirmedPill(palette),
        errorChip: <ErrorChip palette={palette} />,
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · e911 + error chip" palette={palette} size={size}>
      {pad(palette, { statusSlot: emergency(palette), errorChip: <ErrorChip palette={palette} /> })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · error chip" palette={palette} size={size}>
      {call(palette, { errorChip: <ErrorChip palette={palette} /> })}
    </SoftphoneFrame>

    <SoftphoneFrame label="dial · idle" palette={palette} size={size}>
      {pad(palette, { statusSlot: confirmedPill(palette) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · typed" palette={palette} size={size}>
      {pad(palette, { statusSlot: confirmedPill(palette), destination: '1002', canCall: true })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · directory, nothing typed" palette={palette} size={size}>
      {pad(palette, { statusSlot: confirmedPill(palette), directory: presenceDirectory })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · typing with matches" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: confirmedPill(palette),
        directory: presenceDirectory,
        destination: '100',
        canCall: true,
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · match picked" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: confirmedPill(palette),
        directory: presenceDirectory,
        destination: '1002',
        picked: presenceDirectory[1],
        canCall: true,
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · e911 confirmed · long address" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: confirmedPill(palette, {
          currentId: LONG_ADDRESS.id,
          savedAddresses: [LONG_ADDRESS, SAVED_ADDRESS],
        }),
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · connecting" palette={palette} size={size}>
      {pad(palette, { connection: 'connecting' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · reconnecting" palette={palette} size={size}>
      {pad(palette, { connection: 'reconnecting' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · disconnected" palette={palette} size={size}>
      {pad(palette, { connection: 'disconnected' })}
    </SoftphoneFrame>

    <SoftphoneFrame label="dial · dnd off" palette={palette} size={size}>
      {pad(palette, { statusSlot: withDnd(palette) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · dnd this device" palette={palette} size={size}>
      {pad(palette, { statusSlot: withDnd(palette, { device: true }) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · dnd all devices" palette={palette} size={size}>
      {pad(palette, { statusSlot: withDnd(palette, { user: true }) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · dnd both" palette={palette} size={size}>
      {pad(palette, { statusSlot: withDnd(palette, { user: true, device: true }) })}
    </SoftphoneFrame>
    <SoftphoneFrame label="dial · dnd · prompt" palette={palette} size={size}>
      {pad(palette, {
        statusSlot: (
          <StatusCluster palette={palette}>
            {emergency(palette)}
            {dnd(palette, { device: true })}
          </StatusCluster>
        ),
      })}
    </SoftphoneFrame>

    <SoftphoneFrame label="incoming · named" palette={palette} size={size}>
      {incoming(palette)}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · number only" palette={palette} size={size}>
      {incoming(palette, { name: PEER.number, number: null, avatar: undefined })}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · photo avatar" palette={palette} size={size}>
      {incoming(palette, { name: 'Maya Rivera', avatar: PHOTO })}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · long name" palette={palette} size={size}>
      {incoming(palette, {
        name: 'Bartholomew Featherstonehaugh-Cholmondeley',
        avatar: { initials: 'BF' },
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · compact" palette={palette} size={size}>
      {incoming(palette, { compact: true })}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · through dnd" palette={palette} size={size}>
      {incoming(palette, { bypassNote: t('doNotDisturbBypassEmergency') })}
    </SoftphoneFrame>
    <SoftphoneFrame label="incoming · compact · through dnd" palette={palette} size={size}>
      {incoming(palette, { compact: true, bypassNote: t('doNotDisturbBypassEmergency') })}
    </SoftphoneFrame>

    <SoftphoneFrame label="outgoing · ringing" palette={palette} size={size}>
      {call(palette, { isActive: false, showDuration: false, stateLabel: 'Ringing…' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call" palette={palette} size={size}>
      {call(palette)}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · photo avatar" palette={palette} size={size}>
      {call(palette, { peer: { ...PEER, name: 'Maya Rivera', avatar: PHOTO } })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · muted" palette={palette} size={size}>
      {call(palette, { isMuted: true })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · speaker" palette={palette} size={size}>
      {call(palette, { speakerOn: true })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · no audio routing" palette={palette} size={size}>
      {call(palette, { canToggleSpeaker: false })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · held" palette={palette} size={size}>
      {call(palette, { isHeld: true, showDuration: false, stateLabel: 'On hold' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · no dtmf" palette={palette} size={size}>
      {call(palette, { canSendDtmf: false })}
    </SoftphoneFrame>
    <SoftphoneFrame label="in call · reconnecting" palette={palette} size={size}>
      {call(palette, { reconnecting: true, stateLabel: 'Reconnecting…' })}
    </SoftphoneFrame>

    <SoftphoneFrame label="overlay · keypad" palette={palette} size={size}>
      {call(palette, { overlay: 'keypad' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · keypad · digits entered" palette={palette} size={size}>
      {call(palette, { overlay: 'keypad', dtmfEntered: '1234#' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · transfer" palette={palette} size={size}>
      {call(palette, { overlay: 'transfer', transferTo: '1002' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · transfer · directory" palette={palette} size={size}>
      {call(palette, {
        overlay: 'transfer',
        transferTo: '201',
        directory: sampleDirectory,
        pickedTransferContact: sampleDirectory[1],
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · transfer · presence" palette={palette} size={size}>
      {call(palette, { overlay: 'transfer', directory: presenceDirectory })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · transfer · presence, picked" palette={palette} size={size}>
      {call(palette, {
        overlay: 'transfer',
        transferTo: '1002',
        directory: presenceDirectory,
        pickedTransferContact: presenceDirectory[1],
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · add call" palette={palette} size={size}>
      {call(palette, { overlay: 'addcall', addCallTo: '1002' })}
    </SoftphoneFrame>
    <SoftphoneFrame label="overlay · add call · directory" palette={palette} size={size}>
      {call(palette, { overlay: 'addcall', directory: sampleDirectory })}
    </SoftphoneFrame>

    <SoftphoneFrame label="attended transfer" palette={palette} size={size}>
      {call(palette, {
        transferOther: { id: 'c2', name: 'Bob Chen', number: null, avatar: { initials: 'BC' } },
        canCompleteTransfer: true,
      })}
    </SoftphoneFrame>
    <SoftphoneFrame label="two held calls" palette={palette} size={size}>
      {call(palette, {
        switchableHeld: [
          { id: 'c2', name: 'Bob Chen', number: null, avatar: { initials: 'BC' } },
          { id: 'c3', name: '(415) 555-0199', number: null },
        ],
      })}
    </SoftphoneFrame>
  </ScrollView>
);

export const AllStates: Story = {
  tags: ['vrt-cross-browser'],
  render: () => <Grid palette={lightPalette} />,
};

export const AllStatesDark: Story = { render: () => <Grid palette={darkPalette} /> };

export const BrandedLight: Story = { render: () => <Grid palette={brandedLightPalette} /> };

export const BrandedDark: Story = { render: () => <Grid palette={brandedDarkPalette} /> };

// The sheet is a full-screen modal outside the phone frame, so these frames
// fill the viewport: the snapshot then covers the whole sheet, not its top.

export const EmergencyForm: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <SoftphoneFrame label="dial · e911 open" palette={lightPalette} fillViewport>
      {pad(lightPalette, { statusSlot: emergency(lightPalette, { defaultOpen: true }) })}
    </SoftphoneFrame>
  ),
};

// The confirmed pill opens the same sheet in change mode: the address in use
// marked, the others switchable or removable.
export const EmergencyChange: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <SoftphoneFrame label="dial · e911 change" palette={lightPalette} fillViewport>
      {pad(lightPalette, { statusSlot: confirmedPill(lightPalette, { defaultOpen: true }) })}
    </SoftphoneFrame>
  ),
};

export const EmergencyRemoving: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <SoftphoneFrame label="dial · e911 change · removing" palette={lightPalette} fillViewport>
      {pad(lightPalette, {
        statusSlot: confirmedPill(lightPalette, {
          defaultOpen: true,
          defaultRemovingId: OTHER_ADDRESS.id,
        }),
      })}
    </SoftphoneFrame>
  ),
};

// On a phone that can share its location, the sheet offers that first.
export const EmergencyLocationOffer: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => (
    <SoftphoneFrame label="dial · e911 location offer" palette={lightPalette} fillViewport>
      {pad(lightPalette, {
        statusSlot: emergency(lightPalette, {
          defaultOpen: true,
          onShareLocation: async () => true,
        }),
      })}
    </SoftphoneFrame>
  ),
};

// The Do Not Disturb sheet: two independent switches, here both on.
export const DoNotDisturbBoth: Story = {
  render: () => (
    <SoftphoneFrame label="dial · dnd open · both" palette={lightPalette}>
      {pad(lightPalette, {
        statusSlot: withDnd(lightPalette, { user: true, device: true, defaultOpen: true }),
      })}
    </SoftphoneFrame>
  ),
};

export const DoNotDisturbOff: Story = {
  render: () => (
    <SoftphoneFrame label="dial · dnd open · off" palette={lightPalette}>
      {pad(lightPalette, { statusSlot: withDnd(lightPalette, { defaultOpen: true }) })}
    </SoftphoneFrame>
  ),
};

// Before the phone knows the user's setting, its switch waits.
export const DoNotDisturbUserUnknown: Story = {
  render: () => (
    <SoftphoneFrame label="dial · dnd open · user unknown" palette={lightPalette}>
      {pad(lightPalette, {
        statusSlot: withDnd(lightPalette, { user: null, device: true, defaultOpen: true }),
      })}
    </SoftphoneFrame>
  ),
};

export const DoNotDisturbSaving: Story = {
  render: () => (
    <SoftphoneFrame label="dial · dnd open · saving" palette={lightPalette}>
      {pad(lightPalette, {
        statusSlot: withDnd(lightPalette, { userPending: true, defaultOpen: true }),
      })}
    </SoftphoneFrame>
  ),
};

export const DoNotDisturbError: Story = {
  render: () => (
    <SoftphoneFrame label="dial · dnd open · error" palette={lightPalette}>
      {pad(lightPalette, {
        statusSlot: withDnd(lightPalette, {
          userError: t('doNotDisturbSaveFailed'),
          defaultOpen: true,
        }),
      })}
    </SoftphoneFrame>
  ),
};

export const TallHost: Story = {
  render: () => <Grid palette={lightPalette} size={HOST_SIZES.tall} />,
};

export const ShortHost: Story = {
  render: () => <Grid palette={lightPalette} size={HOST_SIZES.short} />,
};

export const NarrowHost: Story = {
  render: () => <Grid palette={lightPalette} size={HOST_SIZES.narrow} />,
};

export const WideHost: Story = {
  render: () => <Grid palette={lightPalette} size={HOST_SIZES.wide} />,
};

export const SmallHost: Story = {
  render: () => <Grid palette={lightPalette} size={HOST_SIZES.small} />,
};
