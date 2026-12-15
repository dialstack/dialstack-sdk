// The wording every vendor's agent gets for the two transfer tools. Shared so
// the README and the vendor guides quote the same text the OpenAI relay sends,
// and customers set up ElevenLabs and Telnyx agents the same way.
//
// Models pick the more elaborate tool whenever both fit, so the default is
// spelled out: `transfer_to_human` for any transfer request, `warm_transfer`
// only when the caller asks for the person to be told first.

export const TRANSFER_TOOL_DESCRIPTION =
  'Transfer the caller to a person. This is the default for any request to be transferred, put through or connected, including "transfer me directly" or "don\'t speak to them first". The caller is handed over without anyone being told about them.';

export const WARM_TOOL_DESCRIPTION =
  'Put the caller on hold and tell a colleague about them first, so the colleague can decide whether to take the call. Use it only when the caller asks for the colleague to be told about them or introduced first, or you were told to brief the colleague. For any other transfer request use transfer_to_human. The result only says the transfer started; you are told later if the colleague declined.';

export const TRANSFER_EXTENSION_DESCRIPTION =
  'The extension the caller named, digits only, exactly as in the allowed list. Never pick a different extension than the one the caller asked for. Omit if they named none.';

export const WARM_EXTENSION_DESCRIPTION =
  'The extension the caller named, digits only, exactly as in the allowed list. Never pick a different extension than the one the caller asked for.';

/** Prompt lines for the caller's agent; `extensions` is the allow-list, extension to name. */
export function transferPrompt(opts: { warm: boolean; extensions?: Map<string, string> }): string {
  const lines = [
    'When the caller asks to be transferred, use transfer_to_human. This includes "transfer me directly" or "don\'t speak to them first".',
  ];
  if (opts.warm) {
    lines.push(
      'Use warm_transfer only when the caller asks for the colleague to be told about them or introduced first, or when you are told to brief them.',
      'While the caller is on hold, say nothing.',
      'If you are later told your colleague could not take the call, tell the caller kindly and pass on any message.'
    );
  }
  if (opts.extensions?.size) {
    const list = [...opts.extensions].map(([e, n]) => (n ? `${e} (${n})` : e)).join(', ');
    lines.push(
      `Allowed extensions: ${list}. Transfer only to an extension the caller named, exactly as listed; never substitute another. If they name none, or one that is not listed, ask which they want.`
    );
  }
  return lines.join(' ');
}
