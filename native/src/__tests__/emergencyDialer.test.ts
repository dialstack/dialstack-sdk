const platform = { OS: 'ios', isPad: false };
const linking = { canOpenURL: jest.fn(), openURL: jest.fn() };
jest.mock('react-native', () => ({ Platform: platform, Linking: linking }));

import { deviceEmergencyDialer } from '../emergencyDialer';

describe('deviceEmergencyDialer', () => {
  beforeEach(() => {
    platform.OS = 'ios';
    platform.isPad = false;
    linking.canOpenURL.mockReset().mockResolvedValue(true);
    linking.openURL.mockReset().mockResolvedValue(undefined);
  });

  it('dials from an iPhone that opens tel: links', async () => {
    await expect(deviceEmergencyDialer.canDial()).resolves.toBe(true);
    await deviceEmergencyDialer.dial('911');
    expect(linking.openURL).toHaveBeenCalledWith('tel:911');
  });

  // FaceTime and iPhone relay open an iPad's tel: links, but it has no cellular calling.
  it('never dials from an iPad', async () => {
    platform.isPad = true;
    await expect(deviceEmergencyDialer.canDial()).resolves.toBe(false);
    expect(linking.canOpenURL).not.toHaveBeenCalled();
  });

  it('says no when nothing opens tel: links', async () => {
    platform.OS = 'android';
    linking.canOpenURL.mockResolvedValue(false);
    await expect(deviceEmergencyDialer.canDial()).resolves.toBe(false);
  });

  // A dismissed "Call 911?" prompt is the user's choice, not a dialer failure.
  it('resolves when the user declines the call on iOS', async () => {
    linking.openURL.mockRejectedValue(new Error('Unable to open URL: tel:911'));
    await expect(deviceEmergencyDialer.dial('911')).resolves.toBeUndefined();
  });

  it('rejects when the dialer fails to start on Android', async () => {
    platform.OS = 'android';
    linking.openURL.mockRejectedValue(new Error('No activity found'));
    await expect(deviceEmergencyDialer.dial('911')).rejects.toThrow('No activity found');
  });
});
