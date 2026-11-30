import { DialStackPhone } from '../phone.js';
import { PhoneError } from '../errors.js';

describe('DialStackPhone.setEmergencyAddress', () => {
  let originalFetch: unknown;

  afterEach(() => {
    (globalThis as Record<string, unknown>).fetch = originalFetch;
  });

  function mockFetch(status: number, body: unknown) {
    originalFetch = (globalThis as Record<string, unknown>).fetch;
    (globalThis as Record<string, unknown>).fetch = jest.fn(async () => ({
      ok: status >= 200 && status < 300,
      status,
      statusText: '',
      json: async () => body,
      text: async () => JSON.stringify(body),
    }));
  }

  const address = {
    address_number: '123',
    street: 'Main St',
    city: 'Raleigh',
    state: 'NC',
    postal_code: '27601',
  };

  it('rejects with emergency_address_limit when the user is at the cap', async () => {
    mockFetch(409, {
      error:
        'a user can keep at most 25 emergency addresses; reuse a saved one or delete one first',
      code: 'emergency_address_limit_exceeded',
    });
    const phone = new DialStackPhone({
      token: 'tok',
      autoReconnect: false,
      apiBaseUrl: 'https://api.test',
    });

    const err = await phone.setEmergencyAddress(address).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneError);
    expect((err as PhoneError).code).toBe('emergency_address_limit');
    expect((err as PhoneError).message).toContain('delete one first');
  });
});
