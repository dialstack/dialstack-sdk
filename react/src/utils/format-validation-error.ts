/** Map API validation error fields to human-readable messages. */
// Errors name the config key the plan used, so both spellings need an entry.
const validationMessages: Record<string, string> = {
  schedule: 'A schedule must be selected in the Schedule node',
  schedule_id: 'A schedule must be selected in the Schedule node',
  target: 'A target must be selected in the Internal Extension node',
  target_id: 'A target must be selected in the Internal Extension node',
  prompt_clip: 'A prompt must be selected in the IVR Menu node',
  prompt_clip_id: 'A prompt must be selected in the IVR Menu node',
  clip: 'An audio clip must be selected in the Audio Clip node',
  clip_id: 'An audio clip must be selected in the Audio Clip node',
  voice_app: 'A voice app must be selected in the Voice App node',
  voice_app_id: 'A voice app must be selected in the Voice App node',
  phone_number: 'Enter a valid US phone number in the External Number node',
};

const nodeTypeLabels: Record<string, string> = {
  schedule: 'Schedule',
  internal_dial: 'Internal Extension',
  ring_all_users: 'Ring All',
  external_dial: 'External Number',
};

/**
 * Formats a raw API validation error string into a human-readable message.
 *
 * API errors use JSON path prefixes like "/nodes/3/config/schedule_id: minLength: got 0, want 1".
 * This function parses the path and returns a user-friendly message.
 */
export function formatValidationError(
  apiError: string,
  payloadNodes?: Array<{ type: string }>
): string {
  // Backend 422 from rejectNotifyOnAIAgentVoiceApps — flat message, no JSON path.
  if (apiError.startsWith('voice_app notify mode is not supported on AI agent voice apps')) {
    return 'A Voice App used in Notify mode is backed by a Managed VoiceAI agent. Managed VoiceAI voice apps must use Control mode.';
  }

  // Split JSON path from message: "/nodes/3/config/schedule_id: minLength ..." → [path, message]
  const colonIdx = apiError.indexOf(': ');
  const path = colonIdx > 0 && apiError.startsWith('/') ? apiError.slice(0, colonIdx) : '';
  const message = colonIdx > 0 ? apiError.slice(colonIdx + 2) : apiError;
  const segments = path.split('/').filter(Boolean);

  // /entry_node — Start node has no connection
  if (segments[0] === 'entry_node') {
    return 'The Start node must be connected to another node';
  }

  // /nodes with minItems — empty nodes array
  if (segments[0] === 'nodes' && message.includes('minItems')) {
    return 'The dial plan must have at least one node';
  }

  // /nodes/{index}/config/{field} — node config validation
  if (segments[0] === 'nodes' && segments[2] === 'config' && segments[3]) {
    const field = segments[3];
    const nodeIndex = parseInt(segments[1] ?? '', 10);
    const nodeType = !isNaN(nodeIndex) ? payloadNodes?.[nodeIndex]?.type : undefined;
    // The message for `target` names the Internal Extension node.
    const isExternalTarget = field === 'target' && nodeType === 'external_dial';
    if (validationMessages[field] && !isExternalTarget) return validationMessages[field] as string;

    const label = nodeType ? (nodeTypeLabels[nodeType] ?? nodeType) : undefined;
    return label
      ? `Invalid ${field.replace(/_/g, ' ')} in the ${label} node`
      : `Invalid ${field.replace(/_/g, ' ')}`;
  }

  // Fallback: show the message part without the JSON path
  return path ? message : apiError;
}
