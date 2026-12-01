import { AsYouType } from 'libphonenumber-js';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors } from '../theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export const KEY = 76;
/** Three keys and the two gaps between them. */
export const KEYPAD_WIDTH = KEY * 3 + 20 * 2;

interface Props {
  digits: string;
  onChange: (digits: string) => void;
  placeholder: string;
}

/** What has been typed, with a delete key, over a phone's dial pad. */
export function Keypad({ digits, onChange, placeholder }: Props) {
  return (
    <>
      <View style={styles.top}>
        <Text style={[styles.number, !digits && styles.placeholder]} numberOfLines={1}>
          {digits ? new AsYouType('US').input(digits) : placeholder}
        </Text>
        {digits ? (
          <Pressable
            accessibilityLabel="Delete"
            hitSlop={12}
            onPress={() => onChange(digits.slice(0, -1))}
          >
            <Text style={styles.backspace}>⌫</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.grid}>
        {KEYS.map((k) => (
          <Pressable
            key={k}
            onPress={() => onChange(digits + k)}
            style={({ pressed }) => [styles.key, pressed && styles.keyPressed]}
          >
            <Text style={styles.digit}>{k}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  number: { fontSize: 32, fontWeight: '500', color: colors.text },
  placeholder: { color: colors.muted },
  backspace: { fontSize: 24, color: colors.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', width: KEYPAD_WIDTH, columnGap: 20, rowGap: 16 },
  key: {
    width: KEY,
    height: KEY,
    borderRadius: KEY / 2,
    backgroundColor: colors.key,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyPressed: { backgroundColor: colors.border },
  digit: { fontSize: 30, fontWeight: '500', color: colors.text },
});
