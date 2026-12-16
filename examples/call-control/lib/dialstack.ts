import { DialStack } from '@dialstack/sdk-server';

// Server-only: the secret key never leaves this process. Import this module
// from route handlers under app/api/, never from a component.

let client: { dialstack: DialStack; onAccount: { dialstackAccount: string } } | undefined;

/**
 * The client, and the options that name the account the board shows on every
 * request. Built on first use, so `next build` runs without a key.
 */
export function server() {
  if (!client) {
    const secretKey = process.env.DIALSTACK_SECRET_KEY;
    const account = process.env.DIALSTACK_ACCOUNT;
    if (!secretKey || !account) {
      throw new Error('Set DIALSTACK_SECRET_KEY and DIALSTACK_ACCOUNT in .env.local');
    }
    client = {
      dialstack: new DialStack(secretKey, { apiUrl: process.env.DIALSTACK_API_BASE_URL }),
      onAccount: { dialstackAccount: account },
    };
  }
  return client;
}
