import { formatValidationError } from '../format-validation-error';

describe('formatValidationError', () => {
  it('formats empty entry_node as start node error', () => {
    expect(formatValidationError("/entry_node: '' does not match pattern '^[a-zA-Z0-9_-]+$'")).toBe(
      'The Start node must be connected to another node'
    );
  });

  it('formats empty nodes array as min nodes error', () => {
    expect(formatValidationError('/nodes: minItems: got 0, want 1')).toBe(
      'The dial plan must have at least one node'
    );
  });

  it('formats missing schedule_id with known message', () => {
    expect(formatValidationError('/nodes/0/config/schedule_id: minLength: got 0, want 1')).toBe(
      'A schedule must be selected in the Schedule node'
    );
  });

  it('formats errors on the documented key names with the same messages', () => {
    expect(formatValidationError('/nodes/0/config/schedule: minLength: got 0, want 1')).toBe(
      'A schedule must be selected in the Schedule node'
    );
    expect(formatValidationError('/nodes/0/config/target: minLength: got 0, want 1')).toBe(
      'A target must be selected in the Internal Extension node'
    );
  });

  it.each([
    ['prompt_clip', 'A prompt must be selected in the IVR Menu node'],
    ['clip', 'An audio clip must be selected in the Audio Clip node'],
    ['voice_app', 'A voice app must be selected in the Voice App node'],
  ])('formats missing %s under either spelling', (key, want) => {
    for (const field of [key, `${key}_id`]) {
      expect(formatValidationError(`/nodes/0/config/${field}: minLength: got 0, want 1`)).toBe(
        want
      );
    }
  });

  it('names the External Number node for its own target', () => {
    expect(
      formatValidationError('/nodes/0/config/target: maxLength: got 300, want 256', [
        { type: 'external_dial' },
      ])
    ).toBe('Invalid target in the External Number node');
  });

  it('formats missing target_id with known message', () => {
    expect(formatValidationError('/nodes/1/config/target_id: minLength: got 0, want 1')).toBe(
      'A target must be selected in the Internal Extension node'
    );
  });

  it('formats unknown config field with node type from payload', () => {
    const nodes = [{ type: 'internal_dial' }];
    expect(formatValidationError('/nodes/0/config/timeout: minimum: got -1, want 0', nodes)).toBe(
      'Invalid timeout in the Internal Extension node'
    );
  });

  it('formats unknown config field with ring_all_users type', () => {
    const nodes = [{ type: 'ring_all_users' }];
    expect(formatValidationError('/nodes/0/config/timeout: minimum: got -1, want 0', nodes)).toBe(
      'Invalid timeout in the Ring All node'
    );
  });

  it('formats unknown config field without payload as generic', () => {
    expect(formatValidationError('/nodes/0/config/timeout: minimum: got -1, want 0')).toBe(
      'Invalid timeout'
    );
  });

  it('replaces underscores with spaces in field names', () => {
    const nodes = [{ type: 'schedule' }];
    expect(formatValidationError('/nodes/0/config/some_field: invalid value', nodes)).toBe(
      'Invalid some field in the Schedule node'
    );
  });

  it('strips JSON path prefix for unknown path patterns', () => {
    expect(formatValidationError('/name: minLength: got 0, want 1')).toBe(
      'minLength: got 0, want 1'
    );
  });

  it('returns raw error when no path prefix', () => {
    expect(formatValidationError('Something went wrong')).toBe('Something went wrong');
  });

  it('formats voice_app notify-on-AI-agent rejection', () => {
    expect(
      formatValidationError(
        'voice_app notify mode is not supported on AI agent voice apps: [va_01h455vb4pex5vsknk084sn02t]'
      )
    ).toBe(
      'A Voice App used in Notify mode is backed by a Managed VoiceAI agent. Managed VoiceAI voice apps must use Control mode.'
    );
  });

  it('handles unknown node type in payload gracefully', () => {
    const nodes = [{ type: 'custom_node' }];
    expect(formatValidationError('/nodes/0/config/value: required', nodes)).toBe(
      'Invalid value in the custom_node node'
    );
  });
});
