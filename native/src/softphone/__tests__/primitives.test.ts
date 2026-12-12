import { resolveSoftphonePalette } from '@dialstack/sdk-react/core';

import { makeStyles } from '../primitives';

jest.mock('react-native', () => jest.requireActual('react-native-web'));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Path: () => null }));

// react-native-web lays out with CSS, where an explicit `flexBasis: 'auto'`
// beats `flex: 1`; Yoga reads `flex: 1` as a zero basis regardless, so a key
// with it collapses on device while every web-rendered story looks right.
describe('native keypad styles', () => {
  it.each([false, true])('gives the keys no flex sizing (compact: %s)', (compact) => {
    const styles = makeStyles(resolveSoftphonePalette(undefined), compact);
    for (const prop of ['flex', 'flexGrow', 'flexShrink', 'flexBasis']) {
      expect(styles.key).not.toHaveProperty(prop);
    }
  });
});
