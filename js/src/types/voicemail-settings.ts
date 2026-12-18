/**
 * Voicemail email settings. Each field is `true`, `false`, or `null` when the
 * level sets nothing.
 */
export interface VoicemailEmailSettings {
  /** Whether a user's voicemails are emailed. A shared voicemail box emails whenever it has an address. */
  enabled: boolean | null;
  /** Attach the voicemail audio (MP3). Always attached when `delete_after_email` is on. */
  attach_audio: boolean | null;
  /** Include the AI-generated summary. The email then waits for transcription. */
  include_summary: boolean | null;
  /** Include the full transcript. The email then waits for transcription. */
  include_transcript: boolean | null;
  /** Delete the voicemail once the email is sent, which attaches the audio. */
  delete_after_email: boolean | null;
}

/**
 * The voicemail defaults a platform, an organization or an account sets for
 * every user and shared voicemail box beneath it. Retrieved with the platform's
 * key alone, they are the platform's for the key's mode; with
 * `dialstackOrganization` or `dialstackAccount`, that organization's or
 * account's. A user or box that sets its own
 * value keeps it; otherwise the account's default applies, else its
 * organization's, else the platform's, else the DialStack default (`true` for every
 * setting but `delete_after_email`).
 */
export interface VoicemailSettings {
  object: 'voicemail_settings';
  livemode: boolean;
  defaults: {
    email: VoicemailEmailSettings;
  };
}

/**
 * Body of a voicemail settings update. Each setting sent is set, or reset with
 * `null`; anything omitted is left unchanged.
 */
export interface VoicemailSettingsUpdateParams {
  defaults: {
    email: Partial<VoicemailEmailSettings>;
  };
}
