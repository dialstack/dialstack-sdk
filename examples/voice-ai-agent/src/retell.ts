// Retell handoff: the "BYO SIP agent" pattern.
//
// Retell takes the call over SIP, not over a media WebSocket (its audio
// WebSocket is deprecated). We register the call with Retell, which answers
// with a `call_id`, then send DialStack a `transfer` to
// `sip:{call_id}@sip.retellai.com`. DialStack hands the caller to Retell, and
// this server is out of the audio path: there is no `attach` and no session.
//
// If registering or the transfer fails, the call is hung up: after a Voice App (Control) node
// the dial plan has no next step, and an acknowledged call nobody acts on
// would just wait. In production, transfer the caller to a person instead.
//
// Reference: https://docs.retellai.com/deploy/custom-telephony

import { logger } from './logger.js';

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

export type CallAction = { type: 'transfer'; target: string } | { type: 'hangup' };

/** Sends DialStack actions for a call (POST /v1/calls/{id}). */
export type UpdateCall = (
  callId: string,
  actions: CallAction[],
  accountId: string
) => Promise<unknown>;

const REGISTER_ENDPOINT = 'https://api.retellai.com/v2/register-phone-call';
// The caller is waiting: give up on a stalled registration and hang up.
const REGISTER_TIMEOUT_MS = 5_000;
// Characters a call_id may carry as the user part of the SIP URI.
const SIP_USER = /^[A-Za-z0-9._~%+-]+$/;

export async function handOffToRetell(
  opts: RetellOptions,
  call: RetellCall,
  update: UpdateCall
): Promise<void> {
  const log = logger.child({ component: 'retell', call_id: call.callId });

  let retellCallId: string;
  try {
    retellCallId = await registerPhoneCall(opts, call);
  } catch (err) {
    log.error({ err }, 'Retell register-phone-call failed; hanging up');
    await update(call.callId, [{ type: 'hangup' }], call.accountId);
    return;
  }

  // Retell expects the INVITE within 5 minutes of registering. TCP is the
  // transport Retell recommends; the leg is plain SIP and RTP.
  const target = `sip:${retellCallId}@sip.retellai.com;transport=tcp`;
  try {
    if (!SIP_USER.test(retellCallId)) throw new Error(`unusable Retell call_id: ${retellCallId}`);
    log.info({ retell_call_id: retellCallId, target }, 'transferring the caller to Retell');
    // DialStack accepts the request before it tries the transfer. If it then
    // refuses the transfer, the hangup runs; a completed handoff drops it.
    await update(call.callId, [{ type: 'transfer', target }, { type: 'hangup' }], call.accountId);
  } catch (err) {
    log.error({ err }, 'transfer to Retell failed; hanging up');
    await update(call.callId, [{ type: 'hangup' }], call.accountId);
  }
}

async function registerPhoneCall(opts: RetellOptions, call: RetellCall): Promise<string> {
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
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Retell register-phone-call failed: ${res.status} ${await res.text()}`);
  }
  const body = (await res.json()) as { call_id?: unknown };
  if (typeof body.call_id !== 'string' || !body.call_id) throw new Error('Retell register-phone-call returned no call_id');
  return body.call_id;
}
