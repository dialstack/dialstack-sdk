import type { ExternalDialNodeConfig } from '@dialstack/sdk-js';
import { formatPhoneForDisplay } from './format-phone';

/**
 * What an External Number node dials: an E.164 number or a `sip:`/`sips:`
 * URI. A plan saved before `target` existed has only `phone_number`.
 */
export const readExternalTarget = (config: Partial<ExternalDialNodeConfig>): string =>
  config.target || config.phone_number || '';

/**
 * The config update for a new destination. `phone_number` keeps carrying phone
 * numbers for the clients that still read it, and never a SIP URI.
 * NEXT MAJOR: write `target` alone.
 */
export const externalTargetUpdate = (target: string): Partial<ExternalDialNodeConfig> => ({
  target,
  phone_number: isSipEntry(target) ? undefined : target,
});

/**
 * Whether what is being typed is a SIP URI rather than a phone number. Not
 * "has letters": a pasted "tel:" link or "Phone: ..." is still a phone number.
 */
export const isSipEntry = (raw: string): boolean => /^\s*s|@/i.test(raw);

/** The shape the API accepts. */
const SIP_URI =
  /^(sips?:)([a-z0-9._~%+-]+@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::(\d{1,5}))?(?:;transport=(udp|tcp|tls))?)$/i;

/** Hosts on a private network. The API refuses these and rarer reserved ranges. */
const PRIVATE_HOST =
  /^(?:10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.[\d.]+$|\.(?:local|internal|localhost|lan|home\.arpa|corp)$/i;

/**
 * The URI to store, or null when it is not one the API would accept. The API
 * takes the scheme in lowercase only; a keyboard may capitalize it.
 */
export const parseSipUri = (raw: string): string | null => {
  const [uri, scheme, rest, host, port, transport] = SIP_URI.exec(raw.trim()) ?? [];
  if (!uri || !scheme || !host || uri.length > 256) return null;
  if (PRIVATE_HOST.test(host)) return null;
  if (port && (Number(port) < 1 || Number(port) > 65535)) return null;
  if (scheme.toLowerCase() === 'sips:' && transport?.toLowerCase() === 'udp') return null;
  return `${scheme.toLowerCase()}${rest}`;
};

/** Whether calls to a valid SIP URI are encrypted. */
export const isEncryptedSipUri = (uri: string): boolean => /^sips:|;transport=tls$/i.test(uri);

export const formatExternalTarget = (target: string): string =>
  isSipEntry(target) ? target : formatPhoneForDisplay(target);
