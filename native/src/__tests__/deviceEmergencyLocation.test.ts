const platform = { OS: 'ios' };
jest.mock('react-native', () => ({ Platform: platform }));

const permissions = {
  check: jest.fn(),
  request: jest.fn(),
  requestMultiple: jest.fn(),
  checkLocationAccuracy: jest.fn(),
};
jest.mock('react-native-permissions', () => permissions, { virtual: true });

const geolocation = { setRNConfiguration: jest.fn(), getCurrentPosition: jest.fn() };
jest.mock('@react-native-community/geolocation', () => ({ default: geolocation }), {
  virtual: true,
});

import { createDeviceEmergencyLocation } from '../deviceEmergencyLocation';

describe('createDeviceEmergencyLocation', () => {
  beforeEach(() => {
    platform.OS = 'ios';
    jest.clearAllMocks();
    permissions.check.mockResolvedValue('granted');
    permissions.request.mockResolvedValue('granted');
    permissions.requestMultiple.mockResolvedValue({});
    permissions.checkLocationAccuracy.mockResolvedValue('full');
  });

  it('never lets a position read prompt', () => {
    createDeviceEmergencyLocation();
    expect(geolocation.setRNConfiguration).toHaveBeenCalledWith(
      expect.objectContaining({ skipPermissionRequests: true })
    );
  });

  it('counts precise location only on iOS', async () => {
    const source = createDeviceEmergencyLocation()!;
    await expect(source.hasPermission()).resolves.toBe(true);

    permissions.checkLocationAccuracy.mockResolvedValue('reduced');
    await expect(source.hasPermission()).resolves.toBe(false);

    permissions.check.mockResolvedValue('denied');
    await expect(source.hasPermission()).resolves.toBe(false);
    expect(permissions.request).not.toHaveBeenCalled();
  });

  it('asks Android for both, and counts fine location only', async () => {
    platform.OS = 'android';
    const source = createDeviceEmergencyLocation()!;
    permissions.check.mockImplementation(async (p: string) =>
      p.endsWith('ACCESS_FINE_LOCATION') ? 'denied' : 'granted'
    );

    await expect(source.requestPermission()).resolves.toBe(false);
    expect(permissions.requestMultiple).toHaveBeenCalledWith([
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_COARSE_LOCATION',
    ]);
  });

  it('counts Android location as off while Location is off in the settings', async () => {
    platform.OS = 'android';
    const source = createDeviceEmergencyLocation()!;
    const read = (outcome: 'fix' | number) =>
      geolocation.getCurrentPosition.mockImplementationOnce((ok, fail) =>
        outcome === 'fix'
          ? ok({ coords: { latitude: 1, longitude: 2, accuracy: 10 } })
          : fail({ code: outcome, message: '' })
      );

    read(2); // POSITION_UNAVAILABLE: no provider is on
    await expect(source.hasPermission()).resolves.toBe(false);
    read(3); // a timeout still means Location is on
    await expect(source.hasPermission()).resolves.toBe(true);
    read('fix');
    await expect(source.hasPermission()).resolves.toBe(true);
    expect(geolocation.getCurrentPosition).toHaveBeenLastCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ maximumAge: 0 })
    );
  });

  it('reads a position no older than a minute, waiting at most 5 seconds', async () => {
    geolocation.getCurrentPosition.mockImplementation((ok) =>
      ok({ coords: { latitude: 1, longitude: 2, accuracy: 3, altitude: 9 } })
    );
    const source = createDeviceEmergencyLocation()!;

    await expect(source.getPosition()).resolves.toEqual({ latitude: 1, longitude: 2, accuracy: 3 });
    expect(geolocation.getCurrentPosition.mock.calls[0][2]).toEqual({
      enableHighAccuracy: true,
      timeout: 5000,
      maximumAge: 60000,
    });
  });

  it('gives no position when the read fails', async () => {
    geolocation.getCurrentPosition.mockImplementation((_ok, fail) =>
      fail({ code: 3, message: 'timeout' })
    );
    await expect(createDeviceEmergencyLocation()!.getPosition()).resolves.toBeNull();
  });

  it('is unavailable off iOS and Android', () => {
    platform.OS = 'web';
    expect(createDeviceEmergencyLocation()).toBeNull();
  });
});
