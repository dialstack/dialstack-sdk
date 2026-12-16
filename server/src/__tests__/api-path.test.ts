import { apiPath } from '../api-path.js';

describe('apiPath', () => {
  it('encodes each value and leaves the template as written', () => {
    expect(apiPath`/v1/calls/${'call_1'}/hold`).toBe('/v1/calls/call_1/hold');
    expect(apiPath`/v1/a/${'x/../y'}/b/${'p?q#r'}`).toBe('/v1/a/x%2F..%2Fy/b/p%3Fq%23r');
    expect(apiPath`/v1/extensions/${101}`).toBe('/v1/extensions/101');
  });

  it('keeps every value in its own segment once parsed as a URL', () => {
    for (const id of ['x/../y', '../x', '%2e%2e', '.%2e', 'a?b#c']) {
      const url = new URL(apiPath`/v1/calls/${id}/transcript`, 'https://api.example.com');
      expect(url.pathname).toMatch(/^\/v1\/calls\/[^/]+\/transcript$/);
    }
  });

  it('refuses . and .., which URL parsing resolves however they are encoded', () => {
    expect(() => apiPath`/v1/calls/${'..'}/transcript`).toThrow(TypeError);
    expect(() => apiPath`/v1/calls/${'.'}/transcript`).toThrow(TypeError);
  });
});
