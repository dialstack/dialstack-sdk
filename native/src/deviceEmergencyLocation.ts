import { Platform } from 'react-native';
import type { DevicePosition, EmergencyLocationSource } from '@dialstack/sdk-webrtc';

// The two modules are optional peer dependencies, loaded only when present:
// an app that never offers location mode installs neither. Metro treats a
// require inside try/catch as optional.
declare const require: (id: string) => unknown;

type PermissionStatus = 'unavailable' | 'denied' | 'limited' | 'granted' | 'blocked';

interface PermissionsModule {
  check(permission: string): Promise<PermissionStatus>;
  request(permission: string): Promise<PermissionStatus>;
  requestMultiple(permissions: string[]): Promise<Record<string, PermissionStatus>>;
  checkLocationAccuracy(): Promise<'full' | 'reduced'>;
}

interface GeolocationModule {
  setRNConfiguration(config: {
    skipPermissionRequests: boolean;
    authorizationLevel?: string;
  }): void;
  getCurrentPosition(
    success: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
    error: (e: { code: number; message: string }) => void,
    options: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number }
  ): void;
}

const IOS_WHEN_IN_USE = 'ios.permission.LOCATION_WHEN_IN_USE';
const ANDROID_FINE = 'android.permission.ACCESS_FINE_LOCATION';
const ANDROID_COARSE = 'android.permission.ACCESS_COARSE_LOCATION';

// A position this recent is good enough; a fresh fix may take this long.
const MAX_POSITION_AGE_MS = 60_000;
const FIX_TIMEOUT_MS = 5_000;
// How long the Android check below waits on its read; it needs only the error.
const SERVICES_PROBE_MS = 1_000;
const POSITION_UNAVAILABLE = 2;

// Each require names its module literally and sits directly inside its own
// try: Metro bundles only literal requires (a require(variable) throws at
// runtime or fails the build), and counts one as optional only when the
// try block encloses it.
function interop<T>(mod: unknown): T {
  return ((mod as { default?: T }).default ?? mod) as T;
}

function loadPermissions(): PermissionsModule | null {
  try {
    return interop<PermissionsModule>(require('react-native-permissions'));
  } catch {
    return null;
  }
}

function loadGeolocation(): GeolocationModule | null {
  try {
    return interop<GeolocationModule>(require('@react-native-community/geolocation'));
  } catch {
    return null;
  }
}

/**
 * Reads the device's location for the emergency location mode, with
 * `react-native-permissions` (permission) and
 * `@react-native-community/geolocation` (position). Null when either module
 * is missing, or on a platform other than iOS and Android: the softphone then
 * offers the address flow only.
 *
 * Only precise location counts: an approximate grant (iOS reduced accuracy,
 * Android coarse only) is treated as no permission, because it cannot locate
 * a caller. A one-time grant counts while it lasts. Background access is never
 * requested.
 */
export function createDeviceEmergencyLocation(): EmergencyLocationSource | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  const permissions = loadPermissions();
  const geolocation = loadGeolocation();
  if (!permissions || !geolocation) return null;
  // Permission is asked for by requestPermission() alone, never by a read.
  geolocation.setRNConfiguration({ skipPermissionRequests: true, authorizationLevel: 'whenInUse' });

  // Android keeps the permission granted while Location is off in the system
  // settings (iOS reports it denied), and then no read succeeds. A fresh read
  // fails at once with POSITION_UNAVAILABLE in that case, from either of the
  // module's Android back ends; any other outcome, a timeout included, means
  // Location is on. maximumAge 0 keeps a cached fix from answering for it.
  const androidLocationOn = () =>
    new Promise<boolean>((resolve) => {
      geolocation.getCurrentPosition(
        () => resolve(true),
        (e) => resolve(e.code !== POSITION_UNAVAILABLE),
        { enableHighAccuracy: false, timeout: SERVICES_PROBE_MS, maximumAge: 0 }
      );
    });

  const precise = async (): Promise<boolean> => {
    if (Platform.OS === 'android') {
      if ((await permissions.check(ANDROID_FINE)) !== 'granted') return false;
      return androidLocationOn();
    }
    if ((await permissions.check(IOS_WHEN_IN_USE)) !== 'granted') return false;
    return (await permissions.checkLocationAccuracy()) === 'full';
  };

  return {
    hasPermission: precise,
    requestPermission: async () => {
      if (Platform.OS === 'android') {
        // Android 12 and later require asking for both; the user then picks
        // precise or approximate in the same dialog.
        await permissions.requestMultiple([ANDROID_FINE, ANDROID_COARSE]);
      } else {
        await permissions.request(IOS_WHEN_IN_USE);
      }
      return precise();
    },
    getPosition: () =>
      new Promise<DevicePosition | null>((resolve) => {
        geolocation.getCurrentPosition(
          ({ coords }) =>
            resolve({
              latitude: coords.latitude,
              longitude: coords.longitude,
              accuracy: coords.accuracy,
            }),
          () => resolve(null),
          { enableHighAccuracy: true, timeout: FIX_TIMEOUT_MS, maximumAge: MAX_POSITION_AGE_MS }
        );
      }),
  };
}
