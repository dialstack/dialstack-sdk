import { DialStack } from '../index.js';

const mockFetch = jest.fn();
global.fetch = mockFetch;

describe('organization defaults', () => {
  let dialstack: DialStack;

  beforeEach(() => {
    dialstack = new DialStack('sk_test_xxx');
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '{}',
      headers: new Headers({ 'x-request-id': 'req_123' }),
    });
  });

  it('retrieves and updates device settings', async () => {
    await dialstack.organizations.retrieveDeviceSettings('org_1');
    await dialstack.organizations.updateDeviceSettings('org_1', { settings: null });
    const path = 'https://api.dialstack.ai/v1/organizations/org_1/device-settings';
    expect(mockFetch.mock.calls.map(([url, init]) => [init.method, url])).toEqual([
      ['GET', path],
      ['POST', path],
    ]);
  });

  it('retrieves the effective pricing', async () => {
    await dialstack.organizations.retrieveEffectivePricing('org_1');
    expect(mockFetch.mock.calls[0][0]).toBe(
      'https://api.dialstack.ai/v1/organizations/org_1/effective-pricing'
    );
  });

  it('names the organization in a header', async () => {
    const options = { dialstackOrganization: 'org_1' };
    await dialstack.voicemailSettings.retrieve(options);
    await dialstack.voicemailSettings.update({ defaults: { email: {} } }, options);
    for (const [url, init] of mockFetch.mock.calls) {
      expect(url).toBe('https://api.dialstack.ai/v1/voicemail_settings');
      expect(init.headers['DialStack-Organization']).toBe('org_1');
    }
  });
});
