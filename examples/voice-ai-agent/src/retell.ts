// Retell handoff: the "BYO SIP agent" pattern.
//
// Retell takes the call over SIP, not over a media WebSocket (its audio
// WebSocket is deprecated). We mint a call session for the call, register the
// call with Retell, which answers with a `call_id`, then send DialStack a
// `transfer` to `sip:{call_id}@sip.retellai.com` that binds the session to
// that leg. DialStack hands the caller to Retell, and this server is out of
// the audio path: there is no `attach` and no media session.
//
// The session's `cst_` token goes to Retell as the dynamic variable
// `dialstack_call_session_token`. Reference it only in your custom tools'
// `Authorization` header (`Bearer {{dialstack_call_session_token}}`), never in
// the prompt: the tools then call DialStack with a token that works for this
// call only, and only while the Retell agent is on it.
//
// If minting, registering or the transfer fails, the call is hung up: after a Voice App (Control) node
// the dial plan has no next step, and an acknowledged call nobody acts on
// would just wait. In production, transfer the caller to a person instead.
//
// Reference: https://docs.retellai.com/deploy/custom-telephony

import { logger } from './logger.js';
import { requestDidNothing } from './warm/control.js';

export interface RetellOptions {
  apiKey: string;
  agentId: string;
  /**
   * Which version of the agent answers. Unset, Retell picks; a new agent is
   * unpublished (version 0) until you publish it.
   */
  agentVersion?: number;
}

export interface RetellCall {
  callId: string;
  accountId: string;
  fromNumber?: string;
  toNumber?: string;
}

/** The DialStack calls the hand-off makes, with the platform's secret key. */
export interface RetellDialStack {
  /** POST /v1/call_sessions: a pending session for the call. */
  mintSession(call: RetellCall): Promise<{ id: string; token: string }>;
  /** POST /v1/calls/{id}/transfer, binding the session to the SIP leg. */
  transfer(call: RetellCall, target: string, callSession: string): Promise<unknown>;
  /** POST /v1/calls/{id}/hangup. */
  hangup(call: RetellCall): Promise<unknown>;
}

/** The dynamic variable carrying the `cst_` token to Retell. */
export const TOKEN_VARIABLE = 'dialstack_call_session_token';

const REGISTER_ENDPOINT = 'https://api.retellai.com/v2/register-phone-call';
// The caller is waiting: give up on a stalled registration and hang up.
const REGISTER_TIMEOUT_MS = 5_000;
// Characters a call_id may carry as the user part of the SIP URI.
const SIP_USER = /^[A-Za-z0-9._~%+-]+$/;

export async function handOffToRetell(
  opts: RetellOptions,
  call: RetellCall,
  ds: RetellDialStack
): Promise<void> {
  const log = logger.child({ component: 'retell', call_id: call.callId });

  let session: { id: string; token: string };
  try {
    session = await ds.mintSession(call);
  } catch (err) {
    log.error({ err }, 'minting the call session failed; hanging up');
    await ds.hangup(call);
    return;
  }

  let retellCallId: string;
  try {
    retellCallId = await registerPhoneCall(opts, call, session.token);
  } catch (err) {
    log.error({ err }, 'Retell register-phone-call failed; hanging up');
    await ds.hangup(call);
    return;
  }

  // Retell expects the INVITE within 5 minutes of registering. TCP is the
  // transport Retell recommends; the leg is plain SIP and RTP.
  const target = `sip:${retellCallId}@sip.retellai.com;transport=tcp`;
  if (!SIP_USER.test(retellCallId)) {
    log.error({ retell_call_id: retellCallId }, 'unusable Retell call_id; hanging up');
    await ds.hangup(call);
    return;
  }
  let outcome: { result?: string; reason?: string };
  try {
    log.info({ retell_call_id: retellCallId, target }, 'transferring the caller to Retell');
    outcome = (await ds.transfer(call, target, session.id)) as typeof outcome;
  } catch (err) {
    // Only a request that did nothing is a failure. A 5xx, a timeout or a lost
    // response may have connected the caller to Retell: leave the call alone.
    if (!requestDidNothing(err)) {
      log.error({ err }, 'transfer to Retell: outcome unknown; leaving the call alone');
      return;
    }
    log.error({ err }, 'transfer to Retell refused; hanging up');
    await ds.hangup(call);
    return;
  }
  // Sent with `wait`: a failure answers with its reason. A `202` (no result)
  // leaves the outcome unknown: the caller may be with Retell, so nothing
  // is sent again.
  if (outcome?.result === 'failed') {
    log.error({ reason: outcome.reason }, 'transfer to Retell failed; hanging up');
    await ds.hangup(call);
  }
}

async function registerPhoneCall(
  opts: RetellOptions,
  call: RetellCall,
  token: string
): Promise<string> {
  // The signal covers reading the body too.
  const res = await fetch(REGISTER_ENDPOINT, {
    signal: AbortSignal.timeout(REGISTER_TIMEOUT_MS),
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      agent_id: opts.agentId,
      agent_version: opts.agentVersion,
      // E.164 numbers, used by Retell for tracking only.
      from_number: call.fromNumber || undefined,
      to_number: call.toNumber || undefined,
      direction: 'inbound',
      // For {{caller_number}} in the agent's prompt or begin message. Left out
      // when empty, so the agent's default_dynamic_variables apply.
      retell_llm_dynamic_variables: {
        caller_number: call.fromNumber || undefined,
        called_number: call.toNumber || undefined,
        [TOKEN_VARIABLE]: token,
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Retell register-phone-call failed: ${res.status} ${await res.text()}`);
  }
  const body = (await res.json()) as { call_id?: unknown };
  if (typeof body.call_id !== 'string' || !body.call_id)
    throw new Error('Retell register-phone-call returned no call_id');
  return body.call_id;
}
