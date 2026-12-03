import { act, renderHook, waitFor } from '@testing-library/react';
import { defaultLocale } from '@dialstack/sdk-js';
import type { EmergencyAddress } from '@dialstack/sdk-webrtc';

import { EmergencyAddressInUseError } from '../useEmergencyBinding';
import { useEmergencyChoices, type UseEmergencyChoicesOptions } from '../useEmergencyChoices';

const t: UseEmergencyChoicesOptions['t'] = (key) => defaultLocale.softphone[key];

const address = (id: string, number: string, street: string): EmergencyAddress => ({
  id,
  address: {
    address_number: number,
    street,
    city: 'Austin',
    state: 'TX',
    postal_code: '78701',
    country: 'US',
  },
  registered_ip: null,
  created_at: '2026-01-01T00:00:00Z',
});

const HOME = address('ea_home', '500', 'Main St');
const OFFICE = address('ea_office', '1200', 'Congress Ave');

const setup = (over: Partial<UseEmergencyChoicesOptions> = {}) => {
  const options: UseEmergencyChoicesOptions = {
    savedAddresses: [OFFICE, HOME],
    confirmed: true,
    currentId: 'ea_home',
    onRemove: jest.fn().mockResolvedValue(undefined),
    t,
    ...over,
  };
  return { options, ...renderHook(() => useEmergencyChoices(options)) };
};

describe('useEmergencyChoices', () => {
  it('lists the current address first and labels the pill with its street', () => {
    const { result } = setup();

    expect(result.current.current?.id).toBe('ea_home');
    expect(result.current.choices.map((a) => a.id)).toEqual(['ea_home', 'ea_office']);
    expect(result.current.label).toBe('500 Main St');
    expect(setup({ confirmed: false }).result.current.label).toBe(
      defaultLocale.softphone.emergencyPrompt
    );
  });

  it('removes only after the user asks, then clears the confirmation', async () => {
    const { result, options } = setup();

    act(() => result.current.askRemove('ea_office'));
    expect(result.current.removingId).toBe('ea_office');
    act(() => result.current.cancelRemove());
    expect(result.current.removingId).toBeNull();
    expect(options.onRemove).not.toHaveBeenCalled();

    act(() => result.current.askRemove('ea_office'));

    act(() => result.current.remove('ea_office'));
    expect(options.onRemove).toHaveBeenCalledWith('ea_office');
    await waitFor(() => expect(result.current.removingId).toBeNull());
  });

  it('sends one removal however often it is pressed', () => {
    const { result, options } = setup({
      defaultRemovingId: 'ea_office',
      onRemove: jest.fn(() => new Promise<void>(() => {})),
    });

    act(() => result.current.remove('ea_office'));
    act(() => result.current.remove('ea_office'));

    expect(options.onRemove).toHaveBeenCalledTimes(1);
    expect(result.current.removePending).toBe(true);
  });

  it('says in the user language when the address is in use', async () => {
    const { result } = setup({
      defaultRemovingId: 'ea_office',
      onRemove: jest.fn().mockRejectedValue(new EmergencyAddressInUseError()),
    });

    act(() => result.current.remove('ea_office'));

    await waitFor(() =>
      expect(result.current.removeError).toBe(defaultLocale.softphone.emergencyRemoveInUse)
    );
  });
});
