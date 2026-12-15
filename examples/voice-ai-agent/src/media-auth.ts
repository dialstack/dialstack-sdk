// The media WebSocket carries the call's audio, so the relay checks that the
// connection comes from DialStack. We choose a `stream_auth_token` and pass it
// on every `attach` we make; DialStack sends it back as
// `Authorization: Bearer <token>` on the upgrade request, and /media refuses
// any upgrade without it. The call ID in the `begin` frame is not a secret
// (it appears in the webhook and in the events), so it proves nothing alone.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// The platform's grammar for the value (RFC 6750 b64token, at most 4000 chars).
const TOKEN_RE = /^[A-Za-z0-9\-._~+/]+=*$/;
const MIN_LEN = 32;
const MAX_LEN = 4000;

/**
 * `STREAM_AUTH_TOKEN`: unset (or empty) generates a fresh random token for this
 * process. Set it when several instances serve /media, or so an attach that
 * outlives a restart still verifies.
 */
export function parseStreamAuthToken(env: Record<string, string | undefined>): string {
  const raw = env.STREAM_AUTH_TOKEN;
  if (raw === undefined || raw === '') return randomBytes(32).toString('base64url');
  if (raw.length < MIN_LEN || raw.length > MAX_LEN || !TOKEN_RE.test(raw)) {
    throw new Error(
      `STREAM_AUTH_TOKEN must be ${MIN_LEN} to ${MAX_LEN} characters of letters, digits and - . _ ~ + / (with optional trailing =)`
    );
  }
  return raw;
}

const digest = (s: string) => createHash('sha256').update(s).digest();

/** True when `header` is `Bearer <token>`, compared in constant time. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const m = /^Bearer ([^\s]+)$/i.exec(header ?? '');
  // Hashing first makes the comparison length-independent.
  return timingSafeEqual(digest(m?.[1] ?? ''), digest(token)) && m !== null;
}
