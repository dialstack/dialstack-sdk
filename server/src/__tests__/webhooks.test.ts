import * as crypto from 'crypto';
import { DialStack, DialStackError } from '../index.js';

const secret = 'whsec_test';

function sign(secretKey: string, t: number, body: string): string {
  return crypto.createHmac('sha256', secretKey).update(`${t}.${body}`).digest('hex');
}

describe('webhooks.constructEvent', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ type: 'call.ended' });

  it('accepts a valid signature', () => {
    const t = now();
    const header = `t=${t},v1=${sign(secret, t, body)}`;
    expect(DialStack.webhooks.constructEvent(body, header, secret)).toEqual({ type: 'call.ended' });
  });

  it('rejects a wrong-length v1 with a DialStackError', () => {
    const header = `t=${now()},v1=abcd`;
    expect(() => DialStack.webhooks.constructEvent(body, header, secret)).toThrow(DialStackError);
  });

  it('rejects an expired timestamp', () => {
    const t = now() - 1000;
    const header = `t=${t},v1=${sign(secret, t, body)}`;
    expect(() => DialStack.webhooks.constructEvent(body, header, secret)).toThrow(
      'Webhook timestamp outside tolerance'
    );
  });

  it('rejects a non-numeric timestamp', () => {
    const header = `t=abc,v1=${sign(secret, 0, body)}`;
    expect(() => DialStack.webhooks.constructEvent(body, header, secret)).toThrow(
      'Invalid signature format'
    );
  });

  it('rejects a bad signature with the webhook message', () => {
    const t = now();
    const header = `t=${t},v1=${sign('other', t, body)}`;
    expect(() => DialStack.webhooks.constructEvent(body, header, secret)).toThrow(
      'Webhook signature verification failed'
    );
  });
});
