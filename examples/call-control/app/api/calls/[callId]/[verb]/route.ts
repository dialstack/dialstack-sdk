import { NextResponse } from 'next/server';
import { DialStackError, type CallPartySide } from '@dialstack/sdk-server';
import { server } from '@/lib/dialstack';

export const dynamic = 'force-dynamic';

/** What the board sends with a verb; each verb reads only the fields it needs. */
interface Body {
  party: CallPartySide;
  to: string;
  user: string;
  consult: string;
}

/**
 * Sends the board's `verb` on `callId`. Every one is accepted with a `202`.
 *
 * This acts on any call for anyone who can reach the server. A real app would
 * sign its user in and check here that they may act on this call.
 */
function send(callId: string, verb: string, b: Body) {
  const { dialstack, onAccount } = server();
  switch (verb) {
    case 'hold':
      return dialstack.calls.hold(callId, { party: b.party }, onAccount);
    case 'unhold':
      return dialstack.calls.unhold(callId, { party: b.party }, onAccount);
    case 'hangup':
      return dialstack.calls.hangup(callId, undefined, onAccount);
    case 'transfer':
      return dialstack.calls.transfer(callId, { to: b.to, party: b.party }, onAccount);
    case 'park':
      // Bare *68 parks the party in the first free slot.
      return dialstack.calls.transfer(callId, { to: '*68', party: b.party }, onAccount);
    case 'consult':
      // An attended transfer's second call: it rings `user`, then dials `to`,
      // and sits beside the call being transferred.
      return dialstack.calls.create(
        { user: b.user, dial_string: b.to, related_call: callId },
        onAccount
      );
    case 'bridge':
      // The user placed the consult, so the person they asked is its callee.
      return dialstack.calls.bridge(
        callId,
        { party: b.party, other: { call: b.consult, party: 'callee' } },
        onAccount
      );
    default:
      return null;
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ callId: string; verb: string }> }
) {
  const { callId, verb } = await params;
  const body = ((await request.json().catch(() => null)) ?? {}) as Body;
  try {
    const accepted = await send(callId, verb, body);
    if (!accepted) return NextResponse.json({ error: 'Unknown verb' }, { status: 404 });
    return NextResponse.json(accepted, { status: 202 });
  } catch (err) {
    // A connection error is a DialStackError with no HTTP status (0).
    const status =
      err instanceof DialStackError && err.statusCode >= 400 && err.statusCode <= 599
        ? err.statusCode
        : 502;
    return NextResponse.json({ error: (err as Error).message }, { status });
  }
}
