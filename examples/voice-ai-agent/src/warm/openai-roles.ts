// OpenAI Realtime keeps no assistant on its side, so the two roles a warm
// transfer needs (the caller's agent and the agent that briefs the person who
// answers) are set here, per session: instructions and tools.
import { TRANSFER_TOOL_DEFINITION, type OpenAITool } from '../providers/openai.js';
import {
  transferPrompt,
  WARM_EXTENSION_DESCRIPTION,
  WARM_TOOL_DESCRIPTION,
} from '../transfer-guidance.js';

const fn = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = []
): OpenAITool => ({
  type: 'function',
  name,
  description,
  parameters: { type: 'object', properties, required },
});

const WARM_TOOL = fn(
  'warm_transfer',
  WARM_TOOL_DESCRIPTION,
  {
    extension: {
      type: 'string',
      description: WARM_EXTENSION_DESCRIPTION,
    },
  },
  ['extension']
);

const BRIEF = [
  'You are a receptionist calling a colleague to hand over a phone caller who is waiting on hold.',
  'Stay silent until you receive the briefing.',
  'Then, in two or three short sentences, tell the colleague who is calling and what they need, and ask whether they will take the call.',
  'This is a live phone call: speak naturally, no lists or special characters.',
  'If they agree, say you are connecting them and call accept.',
  'If they decline, ask if there is anything to pass on to the caller, then call decline with that message.',
  'Never call both. Do not greet the colleague as a caller.',
].join(' ');

/** The caller's agent: its own instructions, plus the transfer tools that are switched on. */
export function openAICallerRole(opts: {
  instructions: string;
  /** `transfer_to_human` is offered: there is somewhere to send the caller. */
  transfer: boolean;
  /** `warm_transfer` is offered, and its guidance added to the instructions. */
  warm: boolean;
  /** `TRANSFER_EXTENSIONS` as extension to name, listed in the prompt. */
  extensions?: Map<string, string>;
}): { instructions: string; tools: OpenAITool[] } {
  return {
    instructions:
      opts.transfer || opts.warm
        ? `${opts.instructions} ${transferPrompt({ warm: opts.warm, extensions: opts.extensions })}`
        : opts.instructions,
    tools: [
      ...(opts.transfer ? [TRANSFER_TOOL_DEFINITION] : []),
      ...(opts.warm ? [WARM_TOOL] : []),
    ],
  };
}

/** The agent on the person's call: silent until briefed, then accepts or declines. */
export const OPENAI_BRIEF_ROLE: { instructions: string; tools: OpenAITool[]; greet: false } = {
  instructions: BRIEF,
  greet: false,
  tools: [
    fn('accept', 'The colleague agreed to take the call. Connects them to the caller.'),
    fn('decline', 'The colleague will not take the call now.', {
      message: {
        type: 'string',
        description:
          "The colleague's message to the caller, in the colleague's own words, such as 'Please send me an email instead.' Omit if nothing.",
      },
    }),
  ],
};
