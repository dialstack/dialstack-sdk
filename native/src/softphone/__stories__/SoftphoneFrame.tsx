import React from 'react';
import { Text, View, type ViewStyle } from 'react-native';
import { HOST_MIN_HEIGHT, HOST_MIN_WIDTH, type SoftphonePalette } from '@dialstack/sdk-react/core';

import { HostTierContext } from '../views/useRoomyHost';

export const HOST_SIZES = {
  default: { w: 320, h: 568 },
  tall: { w: 320, h: 760 },
  short: { w: 320, h: 420 },
  narrow: { w: 260, h: 568 },
  wide: { w: 560, h: 568 },
  small: { w: 260, h: 420 },
} as const;

// Storybook renders through react-native-web, which passes CSS units through.
const FILL_VIEWPORT = { width: '100vw', height: '100vh' } as unknown as ViewStyle;

export type HostSize = { w: number; h: number };

export function SoftphoneFrame({
  label,
  palette,
  size = HOST_SIZES.default,
  fillViewport = false,
  children,
}: {
  label: string;
  palette: SoftphonePalette;
  size?: HostSize;
  /**
   * The snapshot covers the whole viewport: for a modal, which renders over
   * the page rather than inside the frame. Pair with `layout: 'fullscreen'`.
   */
  fillViewport?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  // Stands in for the <Softphone> root: the tier comes from the host's size, and
  // the padding steps down with it the same way.
  const roomy = size.w >= HOST_MIN_WIDTH && size.h >= HOST_MIN_HEIGHT;
  const space = roomy ? 16 : 10;
  return (
    // One visual-regression baseline per frame, so a diff names the state that moved.
    <View testID={`vrt-cell:${label}`} style={[{ gap: 6 }, fillViewport && FILL_VIEWPORT]}>
      <Text style={{ fontSize: 11, fontWeight: '600', opacity: 0.6, letterSpacing: 0.5 }}>
        {label.toUpperCase()}
      </Text>
      <View
        style={{
          width: size.w,
          height: size.h,
          padding: space,
          gap: space,
          overflow: 'hidden',
          backgroundColor: palette.background,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: 'rgba(128,128,128,0.35)',
        }}
      >
        <HostTierContext.Provider value={roomy}>{children}</HostTierContext.Provider>
      </View>
    </View>
  );
}
