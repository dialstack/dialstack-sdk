import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import {
  doNotDisturbIndicator,
  softphoneGlyphs,
  type Locale,
  type SoftphonePalette,
} from '@dialstack/sdk-react/core';
import { Glyph, makeStyles } from '../primitives';
import { useRoomyHost } from './useRoomyHost';

export interface DoNotDisturbButtonViewProps {
  palette: SoftphonePalette;
  t: (key: keyof Locale['softphone']) => string;
  /** The user's own setting, for all their devices; null until it is known. */
  user: boolean | null;
  /** This softphone's own setting. */
  device: boolean;
  /** The user setting being saved, or null. */
  userPending?: boolean | null;
  /** Shown under the user switch when its last save failed. */
  userError?: string | null;
  onSetUser: (enabled: boolean) => void;
  onSetDevice: (enabled: boolean) => void;
  /** Called when the sheet closes; the built-in button clears a save error here. */
  onClose?: () => void;
  defaultOpen?: boolean;
}

/**
 * The dial screen's Do Not Disturb pill. It shows which Do Not Disturb is on
 * and opens a sheet with two independent switches: all the user's devices,
 * and this softphone only. The user's own setting wins the pill, as it covers
 * this device too.
 */
export function DoNotDisturbButtonView({
  palette,
  t,
  user,
  device,
  userPending = null,
  userError = null,
  onSetUser,
  onSetDevice,
  onClose,
  defaultOpen = false,
}: DoNotDisturbButtonViewProps): React.JSX.Element {
  const { roomy } = useRoomyHost();
  const styles = useMemo(() => makeStyles(palette, !roomy), [palette, roomy]);
  const [open, setOpen] = useState(defaultOpen);
  const close = () => {
    setOpen(false);
    onClose?.();
  };

  const indicator = doNotDisturbIndicator({ user, device });
  const label =
    indicator === 'all'
      ? t('doNotDisturbOnAllDevices')
      : indicator === 'device'
        ? t('doNotDisturbOnDevice')
        : t('doNotDisturb');
  const userShown = userPending ?? user ?? false;
  const track = { true: palette.accent, false: palette.surfaceActive };

  return (
    <View>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[styles.dndToggle, indicator && styles.dndToggleOn]}
      >
        <Glyph
          glyph={softphoneGlyphs.moon}
          size={roomy ? 14 : 12}
          color={indicator ? palette.accent : palette.textSecondary}
        />
        {indicator && roomy && (
          <Text style={styles.dndToggleText} numberOfLines={1}>
            {indicator === 'all' ? t('doNotDisturbPillAll') : t('doNotDisturbPillDevice')}
          </Text>
        )}
      </Pressable>

      <Modal visible={open} animationType="slide" transparent onRequestClose={close}>
        <View style={styles.e911Backdrop}>
          <View style={styles.e911ModalWrap}>
            <View style={styles.e911Sheet}>
              <View style={styles.e911Header}>
                <Text style={styles.e911Title}>{t('doNotDisturb')}</Text>
                <Pressable onPress={close} hitSlop={12} accessibilityLabel={t('doNotDisturbClose')}>
                  <Text style={styles.e911Close}>✕</Text>
                </Pressable>
              </View>
              <ScrollView
                style={styles.e911Scroll}
                contentContainerStyle={styles.e911ScrollContent}
              >
                <View style={styles.dndRow}>
                  <View style={styles.dndRowText}>
                    <Text style={styles.dndLabel}>{t('doNotDisturbAllDevices')}</Text>
                    <Text style={styles.dndHint}>{t('doNotDisturbAllDevicesHint')}</Text>
                  </View>
                  <Switch
                    value={userShown}
                    onValueChange={onSetUser}
                    disabled={user === null || userPending !== null}
                    trackColor={track}
                    accessibilityLabel={t('doNotDisturbAllDevices')}
                  />
                </View>
                {userPending !== null && (
                  <Text style={styles.dndStatus} accessibilityLiveRegion="polite">
                    {t('doNotDisturbSaving')}
                  </Text>
                )}
                {!!userError && (
                  <Text style={styles.dndError} accessibilityRole="alert">
                    {userError}
                  </Text>
                )}
                <View style={styles.dndRow}>
                  <View style={styles.dndRowText}>
                    <Text style={styles.dndLabel}>{t('doNotDisturbThisDevice')}</Text>
                    <Text style={styles.dndHint}>{t('doNotDisturbThisDeviceHint')}</Text>
                  </View>
                  <Switch
                    value={device}
                    onValueChange={onSetDevice}
                    trackColor={track}
                    accessibilityLabel={t('doNotDisturbThisDevice')}
                  />
                </View>
              </ScrollView>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
