import { Linking, Platform } from 'react-native';
import type { EmergencyDialer } from '@dialstack/sdk-webrtc';

/**
 * Hands emergency calls to the phone's own dialer by opening a `tel:` link.
 * The cellular network then reports the caller's location. Pass it as the
 * `emergencyDialer` of `SoftphoneProvider` or `createPhone()`.
 *
 * `canDial()` says no on an iPad, which has no cellular calling: FaceTime and
 * iPhone relay open its `tel:` links, and neither reaches emergency services
 * the way the phone's own dialer does. Elsewhere it asks the OS whether
 * anything opens `tel:` links. iOS answers only for schemes listed in
 * `LSApplicationQueriesSchemes` (add `tel`), and Android 11 and later only for
 * intents declared in the manifest's `<queries>` (an intent with the `VIEW`
 * action and the `tel` scheme). Without them it answers no, and the address
 * flow stays.
 *
 * On Android that answer can't tell a tablet from a phone: a tablet with an
 * app that handles `tel:` links says yes. If your app runs on Android tablets,
 * combine `canDial()` with a telephony check of your own, such as
 * `PackageManager.FEATURE_TELEPHONY`:
 *
 * ```ts
 * const emergencyDialer = {
 *   ...deviceEmergencyDialer,
 *   canDial: async () => (await hasTelephony()) && deviceEmergencyDialer.canDial(),
 * };
 * ```
 */
export const deviceEmergencyDialer: EmergencyDialer = {
  canDial: async () => {
    if (Platform.OS === 'ios' && Platform.isPad) return false;
    return Linking.canOpenURL('tel:911');
  },
  dial: async (number) => {
    try {
      await Linking.openURL(`tel:${number}`);
    } catch (err) {
      // iOS asks "Call 911?" first, and reports a dismissed prompt as a failure
      // to open the link. canDial() already established that the dialer opens
      // `tel:` links, so this is the user declining the call, and placing it
      // over the internet instead would override them.
      if (Platform.OS === 'ios') return;
      throw err;
    }
  },
};
