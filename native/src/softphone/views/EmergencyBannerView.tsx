import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  softphoneGlyphs,
  normalizeStateCode,
  emergencyAddressLine,
  useEmergencyChoices,
  type EmergencyAddressInput,
} from '@dialstack/sdk-react/core';
import type { Locale, SoftphonePalette } from '@dialstack/sdk-react/core';
import type { EmergencyAddress } from '@dialstack/sdk-webrtc';
import { Glyph, makeStyles } from '../primitives';
import { useRoomyHost } from './useRoomyHost';

const EMPTY_FORM: EmergencyAddressInput = {
  address_number: '',
  street: '',
  unit: '',
  city: '',
  state: '',
  postal_code: '',
};

export interface EmergencyBannerViewProps {
  palette: SoftphonePalette;
  t: (key: keyof Locale['softphone']) => string;
  savedAddresses: EmergencyAddress[];
  submitting: boolean;
  error: string | null;
  onConfirm: (id: string) => Promise<void>;
  onCreate: (input: EmergencyAddressInput) => Promise<void>;
  locationProvider?: (() => Promise<Partial<EmergencyAddressInput>>) | null;
  /**
   * The location is confirmed for this network: the pill shows the address
   * and opens in change mode instead of prompting.
   */
  confirmed?: boolean;
  /** The address calls report now; marked in change mode and never removable. */
  currentId?: string | null;
  /** Delete a saved address. Without it, change mode offers no remove. */
  onRemove?: (id: string) => Promise<void>;
  defaultOpen?: boolean;
  /** Open with this address's remove confirmation showing. */
  defaultRemovingId?: string;
  /**
   * Asks for precise location; resolves whether it is now shared. Given, the
   * sheet offers it first, ahead of entering an address.
   */
  onShareLocation?: () => Promise<boolean>;
}

export function EmergencyBannerView({
  palette,
  t,
  savedAddresses,
  submitting,
  error,
  onConfirm,
  onCreate,
  locationProvider = null,
  confirmed = false,
  currentId = null,
  onRemove,
  defaultOpen = false,
  defaultRemovingId,
  onShareLocation,
}: EmergencyBannerViewProps): React.JSX.Element {
  const { roomy } = useRoomyHost();
  const styles = useMemo(() => makeStyles(palette, !roomy), [palette, roomy]);
  const [open, setOpen] = useState(defaultOpen);
  // The location offer comes first, until the user picks an address instead.
  const [offeringLocation, setOfferingLocation] = useState(!!onShareLocation);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(defaultOpen && savedAddresses.length > 0);
  const [form, setForm] = useState<EmergencyAddressInput>(EMPTY_FORM);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);
  const choiceState = useEmergencyChoices({
    savedAddresses,
    confirmed,
    currentId,
    onRemove,
    defaultRemovingId,
    t,
  });
  const { current, choices, label, removingId, removePending, removeError } = choiceState;
  const title = current ? t('emergencyLocation') : t('emergencyPrompt');

  const openModal = () => {
    setChoosing(savedAddresses.length > 0);
    setOfferingLocation(!!onShareLocation && !current);
    setOpen(true);
  };

  const shareLocation = () => {
    if (!onShareLocation) return;
    setShareError(null);
    setSharing(true);
    void onShareLocation()
      .then((on) => (on ? closeModal() : setShareError(t('emergencyLocationDenied'))))
      .catch(() => setShareError(t('emergencyLocationDenied')))
      .finally(() => setSharing(false));
  };

  // The address picker and form, hidden while the location is offered.
  const addressFlow = !offeringLocation;

  const setField = (k: keyof EmergencyAddressInput) => (value: string) =>
    setForm((f) => ({ ...f, [k]: value }));

  // The user closing it: not while a change saves, so a refusal is seen.
  const dismiss = () => {
    if (!submitting) closeModal();
  };

  const closeModal = () => {
    setOpen(false);
    setLocateError(null);
    setShareError(null);
    choiceState.reset();
    setForm(EMPTY_FORM);
  };

  const confirm = (id: string) => {
    void onConfirm(id)
      .then(closeModal)
      .catch(() => undefined);
  };

  const submit = () => {
    void onCreate({ ...form, state: normalizeStateCode(form.state), unit: form.unit || undefined })
      .then(closeModal)
      .catch(() => undefined);
  };

  const useMyLocation = () => {
    if (!locationProvider) return;
    setLocateError(null);
    setLocating(true);
    void locationProvider()
      .then((addr) => setForm((f) => ({ ...f, ...addr })))
      .catch((e: unknown) =>
        setLocateError(e instanceof Error ? e.message : t('emergencyLocating'))
      )
      .finally(() => setLocating(false));
  };

  const field = (key: keyof EmergencyAddressInput, label: string) => (
    <View style={styles.e911Field}>
      <Text style={styles.e911Label}>{label}</Text>
      <TextInput
        style={styles.e911Input}
        value={form[key] ?? ''}
        onChangeText={setField(key)}
        placeholderTextColor={palette.textSecondary}
        autoCorrect={false}
      />
    </View>
  );

  return (
    <View style={styles.e911}>
      <Pressable
        onPress={openModal}
        accessibilityRole="button"
        accessibilityLabel={current ? `${t('emergencyLocation')}: ${label}` : label}
        style={[styles.e911Toggle, current && styles.e911ToggleConfirmed]}
      >
        <Glyph
          glyph={softphoneGlyphs.location}
          size={14}
          color={current ? palette.textSecondary : palette.warning}
        />
        <Text
          style={[styles.e911ToggleText, current && styles.e911ToggleTextConfirmed]}
          numberOfLines={1}
        >
          {label}
        </Text>
        <Glyph
          glyph={softphoneGlyphs.chevronDown}
          size={14}
          color={current ? palette.textSecondary : palette.warning}
        />
      </Pressable>

      <Modal visible={open} animationType="slide" transparent onRequestClose={dismiss}>
        <View style={styles.e911Backdrop}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.e911ModalWrap}
          >
            <View style={styles.e911Sheet}>
              <View style={styles.e911Header}>
                <Text style={styles.e911Title}>{title}</Text>
                <Pressable
                  onPress={dismiss}
                  hitSlop={12}
                  accessibilityLabel={current ? t('emergencyClose') : t('emergencyBack')}
                >
                  <Text style={styles.e911Close}>✕</Text>
                </Pressable>
              </View>

              <ScrollView
                style={styles.e911Scroll}
                contentContainerStyle={styles.e911ScrollContent}
                keyboardShouldPersistTaps="handled"
              >
                {offeringLocation ? (
                  <>
                    <Text style={styles.e911Hint}>{t('emergencyShareLocationHint')}</Text>
                    {!!shareError && <Text style={styles.e911Error}>{shareError}</Text>}
                    <Pressable
                      disabled={sharing}
                      onPress={shareLocation}
                      accessibilityRole="button"
                      style={[styles.e911Btn, sharing && styles.e911BtnDisabled]}
                    >
                      <Text style={styles.e911BtnText}>{t('emergencyShareLocation')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setOfferingLocation(false)}
                      accessibilityRole="button"
                      style={styles.e911BtnSecondary}
                    >
                      <Text style={styles.e911BtnSecondaryText}>{t('emergencyEnterAddress')}</Text>
                    </Pressable>
                  </>
                ) : (
                  <Text style={styles.e911Hint}>
                    {current ? t('emergencyChangeHint') : t('emergencyHint')}
                  </Text>
                )}

                {addressFlow &&
                  choosing &&
                  choices.map((a) => {
                    const line = emergencyAddressLine(a.address);
                    if (current && a.id === current.id) {
                      return (
                        <View key={a.id} style={[styles.e911Choice, styles.e911ChoiceCurrent]}>
                          <Glyph glyph={softphoneGlyphs.check} size={16} color={palette.accent} />
                          <View style={styles.e911ChoiceBody}>
                            <Text style={styles.e911ChoiceAddr}>{line}</Text>
                            <Text style={styles.e911ChoiceNote}>{t('emergencyCurrent')}</Text>
                          </View>
                        </View>
                      );
                    }
                    if (a.id === removingId) {
                      return (
                        <View key={a.id} style={[styles.e911Choice, styles.e911ChoiceRemoving]}>
                          <View style={styles.e911ChoiceBody}>
                            <Text style={styles.e911ChoiceAddr}>{t('emergencyRemoveConfirm')}</Text>
                            <Text style={styles.e911ChoiceNote}>{line}</Text>
                            {!!removeError && <Text style={styles.e911Error}>{removeError}</Text>}
                          </View>
                          <Pressable
                            onPress={() => choiceState.remove(a.id)}
                            disabled={removePending}
                            accessibilityRole="button"
                            style={styles.e911SmallBtnDanger}
                          >
                            <Text style={styles.e911SmallBtnDangerText}>
                              {t('emergencyRemove')}
                            </Text>
                          </Pressable>
                          <Pressable
                            onPress={choiceState.cancelRemove}
                            disabled={removePending}
                            accessibilityRole="button"
                            style={styles.e911SmallBtn}
                          >
                            <Text style={styles.e911SmallBtnText}>{t('emergencyKeep')}</Text>
                          </Pressable>
                        </View>
                      );
                    }
                    return (
                      <View key={a.id} style={styles.e911ChoiceRow}>
                        <Pressable
                          disabled={submitting}
                          onPress={() => confirm(a.id)}
                          style={[styles.e911Choice, styles.e911ChoiceFill]}
                        >
                          <Glyph glyph={softphoneGlyphs.location} size={16} color={palette.text} />
                          <Text style={styles.e911ChoiceAddr}>{line}</Text>
                          <Text style={styles.e911ChoiceCta}>{t('emergencyConfirm')}</Text>
                        </Pressable>
                        {current && onRemove && (
                          <Pressable
                            disabled={submitting}
                            onPress={() => choiceState.askRemove(a.id)}
                            hitSlop={6}
                            accessibilityRole="button"
                            accessibilityLabel={`${t('emergencyRemove')}: ${line}`}
                            style={styles.e911Remove}
                          >
                            <Glyph
                              glyph={softphoneGlyphs.trash}
                              size={18}
                              color={palette.textSecondary}
                            />
                          </Pressable>
                        )}
                      </View>
                    );
                  })}

                {addressFlow && choosing && !!error && (
                  <Text style={styles.e911Error}>{error}</Text>
                )}

                {addressFlow && choosing && (
                  <Pressable onPress={() => setChoosing(false)} style={styles.e911BtnSecondary}>
                    <Text style={styles.e911BtnSecondaryText}>{t('emergencyNewLocation')}</Text>
                  </Pressable>
                )}

                {addressFlow && !choosing && (
                  <>
                    {!!locationProvider && (
                      <Pressable
                        disabled={locating}
                        onPress={useMyLocation}
                        style={[styles.e911LocateBtn, locating && styles.e911BtnDisabled]}
                      >
                        <Glyph glyph={softphoneGlyphs.location} size={16} color={palette.accent} />
                        <Text style={styles.e911LocateBtnText}>
                          {locating ? t('emergencyLocating') : t('emergencyUseLocation')}
                        </Text>
                      </Pressable>
                    )}

                    {field('address_number', t('emergencyNumber'))}
                    {field('street', t('emergencyStreet'))}
                    {field('unit', t('emergencyUnit'))}
                    {field('city', t('emergencyCity'))}
                    {field('state', t('emergencyState'))}
                    {field('postal_code', t('emergencyPostalCode'))}
                  </>
                )}
              </ScrollView>

              {addressFlow && !choosing && (
                <View style={styles.e911Footer}>
                  {(!!error || !!locateError) && (
                    <Text style={styles.e911Error}>{error ?? locateError}</Text>
                  )}
                  <View style={styles.e911FooterBtns}>
                    {savedAddresses.length > 0 && (
                      <Pressable
                        onPress={() => setChoosing(true)}
                        style={[styles.e911BtnSecondary, styles.e911FooterBtn]}
                      >
                        <Text style={styles.e911BtnSecondaryText}>{t('emergencyBack')}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      disabled={submitting}
                      onPress={submit}
                      style={[
                        styles.e911Btn,
                        styles.e911FooterBtn,
                        submitting && styles.e911BtnDisabled,
                      ]}
                    >
                      <Text style={styles.e911BtnText}>
                        {submitting ? t('emergencySaving') : t('emergencySave')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}
