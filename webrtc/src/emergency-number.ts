/**
 * Recognizes a destination that reaches emergency services, the same way the
 * platform does for North American accounts: 911 (and anything dialed after
 * it), 112, and the 933 address test line. A miss is safe: the call is placed
 * over WebRTC and the platform routes it as an emergency call anyway.
 *
 * Returns the digits to hand to the device's dialer, or null when the
 * destination is not an emergency number.
 */
export function emergencyNumberOf(destination: string): string | null {
  const target = destination.trim();
  // A feature code is never an emergency call ("*911…" starts with 911).
  if (target.startsWith('*')) return null;
  // A URI names a whole number, so its user part must match exactly.
  const uriUser = uriUserOf(target);
  if (uriUser !== undefined) return uriUser !== null && isExact(uriUser) ? digitsOf(uriUser) : null;
  // "+911" is an E.164-style target: exact, so "+91 1…" (India) is not 911.
  if (target.startsWith('+')) {
    const rest = target.slice(1);
    return isExact(rest) ? digitsOf(rest) : null;
  }
  const digits = digitsOf(target);
  if (digits === '933' || digits === '112') return digits;
  // Dialed, 911 followed by more digits still connects to 911.
  return digits.startsWith('911') ? '911' : null;
}

function isExact(number: string): boolean {
  const digits = digitsOf(number);
  return digits === '911' || digits === '112' || digits === '933';
}

function digitsOf(s: string): string {
  return s.replace(/\D/g, '');
}

// undefined: not a URI. null: a URI whose user part is not a number.
function uriUserOf(target: string): string | null | undefined {
  const m = /^(sips?|tel):([^@;]*)/i.exec(target);
  if (!m) return undefined;
  let user: string;
  try {
    user = decodeURIComponent(m[2] ?? '');
  } catch {
    return null;
  }
  return /^[+\d\-.() ]+$/.test(user) ? user : null;
}
