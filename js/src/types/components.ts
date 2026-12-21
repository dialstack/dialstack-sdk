/**
 * Component-specific types for DialStack SDK
 */

import type { Locale } from '../locales';
import type { ToCallBackElement, CallAnalyticsElement, DeviceHealthElement } from './call-activity';
import type {
  ComponentIcons,
  LayoutVariant,
  BaseComponentClasses,
  VoicemailsClasses,
  CallLogsClasses,
  CallHistoryClasses,
} from './appearance';
import type { PhoneNumberOrderingElement } from './phone-number-ordering';
import type { PhoneNumbersElement } from './phone-numbers';
import type { HolidayCountry, ScheduleHoliday, TimeRange } from './schedule';
import type { CallerVerification, LoaderStart, LoadError } from './callbacks';
import type { DialStackInstanceImpl } from './core';
import type {
  AIAgentExtensionAvailabilityResult,
  AIAgentFormValues,
  AIAgentHostCreateResult,
  AIAgentHostSubmitPayload,
} from './ai-agent';

// ============================================================================
// Display Options
// ============================================================================

/**
 * Display options for Voicemails component
 */
export interface VoicemailDisplayOptions {
  /**
   * Show voicemail duration
   * @default true
   */
  showDuration?: boolean;

  /**
   * Show transcription when available
   * @default true
   */
  showTranscription?: boolean;

  /**
   * Show the Call back button. It appears only when the mailbox is a user's,
   * since the call is placed from that user.
   * @default true
   */
  showCallbackButton?: boolean;

  /**
   * Show delete button
   * @default true
   */
  showDeleteButton?: boolean;

  /**
   * Show progress bar in expanded view
   * @default true
   */
  showProgressBar?: boolean;

  /**
   * Show timestamp
   * @default true
   */
  showTimestamp?: boolean;

  /**
   * `card` frames the list as a card with a title and a description of what
   * it lists, for a dashboard; `plain` is the bare list.
   * @default 'plain'
   */
  variant?: 'plain' | 'card';

  /**
   * Show which mailbox each message was left in (the user or shared
   * voicemail box), for a list of every mailbox.
   * @default false
   */
  showMailbox?: boolean;

  /**
   * Show a Mark as read button on each unread message. Marking takes effect at
   * once and can be undone for a few seconds (`undoMarkAsReadMs`).
   * @default false
   */
  showMarkAsReadButton?: boolean;
}

/**
 * Which voicemails the Voicemails component lists, and in what order.
 */
export interface VoicemailListOptions {
  /**
   * List unread messages only.
   * @default false
   */
  unreadOnly?: boolean;

  /**
   * `oldest` puts the message that has waited longest first. It reads the
   * newest 1,000 matching messages up front and shows them oldest first, with
   * no Load more; older messages beyond those are not shown. `newest` pages
   * with Load more.
   * @default 'newest'
   */
  order?: 'newest' | 'oldest';

  /**
   * List only messages received in the last this many days, counted from local
   * midnight; omit for every message.
   */
  receivedWithinDays?: number;
}

/**
 * Display options for CallLogs component
 */
export interface CallLogDisplayOptions {
  /**
   * Show date/time column
   * @default true
   */
  showDate?: boolean;

  /**
   * Show direction column
   * @default true
   */
  showDirection?: boolean;

  /**
   * Show from number column
   * @default true
   */
  showFrom?: boolean;

  /**
   * Show to number column
   * @default true
   */
  showTo?: boolean;

  /**
   * Show duration column
   * @default true
   */
  showDuration?: boolean;

  /**
   * Show status column
   * @default true
   */
  showStatus?: boolean;

  /**
   * Show quality (MOS) column
   * @default true
   */
  showQuality?: boolean;

  /**
   * Show the sentiment column: the call's overall sentiment, with each side's
   * in its tooltip. Shown whenever the toolbar's sentiment filter is, so a
   * filtered list shows what it was filtered on.
   * @default true
   */
  showSentiment?: boolean;

  /**
   * Show the search and filter toolbar above the table. When hidden, the list
   * covers all history unless a date range is set.
   * @default true
   */
  showFilters?: boolean;
}

/**
 * Preset date windows offered by the CallLogs toolbar. `custom` is the range a
 * host set with `setDateRange`.
 */
export type CallLogDatePreset = '7d' | '30d' | '90d' | 'all' | 'custom';

/**
 * Bounds on a numeric field. Each bound is optional and they combine, so
 * `{ gte: -1, lt: -0.5 }` is a half-open interval.
 */
export interface RangeFilter {
  gt?: number;
  gte?: number;
  lt?: number;
  lte?: number;
}

/**
 * Sentiment conditions accepted by `GET /v1/calls` and `GET /v1/calls/summary`.
 *
 * `sentiment` reads the call's overall verdict, `local_*` your user's side and
 * `remote_*` the other party's. Every condition requires the field it reads, so
 * a `remote_*` filter excludes calls with no reading for the other party.
 * Conditions combine with each other and with the other filters.
 */
export interface SentimentFilters {
  sentiment?: SentimentLabel;
  /** Overall score, -1.0 to +1.0 */
  sentiment_score?: RangeFilter;
  /** Overall magnitude, 0.0 to 1.0 */
  sentiment_magnitude?: RangeFilter;
  local_sentiment?: SentimentLabel;
  local_sentiment_score?: RangeFilter;
  local_sentiment_magnitude?: RangeFilter;
  remote_sentiment?: SentimentLabel;
  remote_sentiment_score?: RangeFilter;
  remote_sentiment_magnitude?: RangeFilter;
}

/**
 * Filters applied by the CallLogs toolbar, also settable by the host.
 */
export interface CallLogFilters extends SentimentFilters {
  /** Free-text match on either party's name or number */
  search?: string;
  direction?: 'inbound' | 'outbound' | 'internal';
  /**
   * One status, or any of several. The toolbar picks one; a host can preset
   * several (busy and failed together, say), shown as one choice until the
   * viewer picks another.
   */
  status?: CallStatus | CallStatus[];
  /**
   * Only calls with this external party, in any spelling. The toolbar has no
   * control for it: a host sets it to show one caller's calls.
   */
  remote_number?: string;
  /**
   * Whether a party connected. Host-set like `remote_number`; with
   * `status: 'completed'` and `false` it lists callers who hung up in a menu
   * or a queue.
   */
  connected?: boolean;
  /**
   * Date window.
   * @default '30d' while the toolbar is shown, otherwise 'all'
   */
  datePreset?: Exclude<CallLogDatePreset, 'custom'>;
  /**
   * A custom window picked in the toolbar, as inclusive ISO 8601 bounds (the
   * start of the first day and the end of the last, in the viewer's time
   * zone). Set, it replaces `datePreset`; either bound may be open.
   */
  dateRange?: { start?: string; end?: string };
}

/**
 * Query parameters for `calls.list`. Mirrors `GET /v1/calls`.
 */
export interface CallListParams extends SentimentFilters {
  limit?: number;
  /**
   * Opaque cursor for another page, taken from the `page` parameter of a
   * response's `next_page_url` or `previous_page_url`. The endpoint pages only
   * by this token.
   */
  page?: string;
  user_id?: string;
  /** The phone number (DID) associated with the call, by its id */
  did?: string;
  direction?: 'inbound' | 'outbound' | 'internal';
  /** One status, or any of several */
  status?: CallStatus | CallStatus[];
  /**
   * Only calls with this external party (the caller on an inbound call, the
   * number dialed on an outbound one), in any spelling.
   */
  remote_number?: string;
  /**
   * Whether a party connected. A call the platform answered only for a menu,
   * a greeting, hold music or a voicemail is completed but not connected.
   */
  connected?: boolean;
  /** The caller's number, or any of several, in any spelling */
  from_number?: string | string[];
  /** The dialed number or the routed destination, or any of several */
  to_number?: string | string[];
  /** Free-text match on either party's name or number */
  search?: string;
  /** ISO 8601; calls started on or after */
  from_date?: string;
  /** ISO 8601; calls started on or before */
  to_date?: string;
  expand?: Array<'did' | 'remote_number'>;
}

/** A call's final status. */
export type CallStatus = 'completed' | 'no-answer' | 'busy' | 'failed' | 'voicemail' | 'blocked';

/**
 * Why a call was refused before it rang.
 *
 * - `blocklist`: the caller is on the account's blocked numbers.
 * - `anonymous_caller`: the caller's ID was not a phone number (for example
 *   `Anonymous`), and the account blocks anonymous callers
 *   (`block_anonymous_calls`).
 * - `invalid_caller_id`: a call to a toll-free number with a missing or
 *   invalid caller ID.
 * - `caller_limit`: one calling number had too many calls up at once, or
 *   started too many in a minute, to one toll-free number.
 * - `call_cap`: the account's toll-free numbers had as many calls up at once
 *   as its toll-free call cap allows.
 * - `minute_cap`: the account reached its toll-free minute cap for the month.
 * - `outbound_call_limit`: the account's outbound call limit refused a call it
 *   placed: too many outbound calls up at once, or started too fast.
 * - `busy_on_other_user_agent`: a user agent (a desk phone, one softphone
 *   session, or the number the user's calls forward to) placed the call while
 *   its user was on a call on another one. All of a user's calls stay on one
 *   user agent.
 * - `user_live_call_limit`: the call was placed while its user already had two
 *   live calls, neither on hold.
 */
export type CallBlockedReason =
  | 'blocklist'
  | 'anonymous_caller'
  | 'invalid_caller_id'
  | 'caller_limit'
  | 'call_cap'
  | 'minute_cap'
  | 'outbound_call_limit'
  | 'busy_on_other_user_agent'
  | 'user_live_call_limit';

/**
 * Query parameters for `calls.summary`. The same filters as `calls.list`, so a
 * summary describes exactly the calls the list would return; the window is
 * required and spans at most 90 days.
 */
export type CallSummaryParams = Omit<CallListParams, 'limit' | 'page' | 'expand'> & {
  from_date: string;
  to_date: string;
  /** Adds a `time_series` of calendar hours or days; `hour` spans at most 7 days. */
  granularity?: 'hour' | 'day';
  /** IANA time zone the buckets follow, such as `America/Toronto`. Defaults to UTC. */
  time_zone?: string;
};

/** Calls of one direction and status, split on whether a party connected. */
export interface CallSummaryCount {
  direction: 'inbound' | 'outbound' | 'internal';
  status: CallStatus;
  /**
   * Whether a party connected. A completed call can have connected nobody,
   * when the platform answered it for a menu, a greeting or a queue.
   */
  connected: boolean;
  count: number;
}

/** Calls of one direction with one sentiment reading. */
export interface SentimentCount {
  direction: 'inbound' | 'outbound' | 'internal';
  sentiment: SentimentLabel;
  count: number;
}

/**
 * Aggregate counts over the calls matching a `calls.summary` query. Rows with a
 * zero count are omitted. A call with no reading for a side is absent from that
 * side's rows.
 */
export interface CallSummary {
  object: 'call_summary';
  total_calls: number;
  breakdown: CallSummaryCount[];
  sentiment: {
    overall: SentimentCount[];
    local: SentimentCount[];
    remote: SentimentCount[];
  };
  /**
   * Present when `granularity` is set: every hour or day in the range, empty
   * ones included, starting at its local boundary in `time_zone`.
   */
  time_series?: Array<{ bucket: string; breakdown: CallSummaryCount[] }>;
}

/** A range condition on a timestamp (ISO 8601). */
export interface TimestampRangeFilter {
  gt?: string;
  gte?: string;
  lt?: string;
  lte?: string;
}

/**
 * An external phone number the account has had calls with, and what has
 * happened with it. The unconnected counts cover every call since a party last
 * connected, however long ago. A call answered by the other side's voicemail
 * (a call-back, or a forward to a cell phone without press-1-to-accept) counts
 * as connected.
 */
export interface RemoteNumber {
  object: 'remote_number';
  /** E.164; identifies the resource */
  phone_number: string;
  /** Caller ID name from the number's latest inbound call */
  name: string | null;
  /** The latest call with the number; the call object with `expand: ['last_call']` */
  last_call: string | CallLog;
  last_call_at: string;
  last_connected_at: string | null;
  /** The number's calls to the account since a party last connected, none connected */
  unconnected_inbound: {
    count: number;
    first_at: string | null;
    last_at: string | null;
    voicemail_count: number;
  };
  /** The account's calls to the number since a party last connected, none connected */
  unconnected_outbound: { count: number; last_at: string | null };
}

/**
 * Query parameters for `remoteNumbers.list`. A lower bound on `last_call_at`
 * or `unconnected_inbound_last_at` is required, at most 90 days back.
 */
export interface RemoteNumberListParams {
  limit?: number;
  page?: string;
  last_call_at?: TimestampRangeFilter;
  last_connected_at?: TimestampRangeFilter;
  unconnected_inbound_count?: RangeFilter;
  unconnected_inbound_last_at?: TimestampRangeFilter;
  expand?: Array<'last_call'>;
}

/**
 * Query parameters for `voicemails.summary`: the voicemail list filters, with
 * the window required (at most 90 days).
 */
export interface VoicemailSummaryParams {
  /** A user id or a shared voicemail box id */
  owner?: string;
  is_read?: boolean;
  /** ISO 8601; voicemails received on or after */
  from_date: string;
  /** ISO 8601; voicemails received on or before */
  to_date: string;
}

/** Voicemail counts per mailbox and read state. Zero rows are omitted. */
export interface VoicemailSummary {
  object: 'voicemail_summary';
  total: number;
  breakdown: Array<{ owner: string; is_read: boolean; count: number }>;
}

/**
 * Display options for CallHistory component
 */
export interface CallHistoryDisplayOptions {
  /**
   * Show call duration
   * @default true
   */
  showDuration?: boolean;

  /**
   * Show relative time (e.g., "2 min ago", "Yesterday")
   * @default true
   */
  showRelativeTime?: boolean;

  /**
   * Show direction icon (inbound/outbound/missed/voicemail)
   * @default true
   */
  showDirectionIcon?: boolean;
}

// ============================================================================
// Behavior Options
// ============================================================================

/**
 * Behavior options for Voicemails component
 */
export interface VoicemailBehaviorOptions {
  /**
   * Auto-play voicemail when expanded
   * @default true
   */
  autoPlayOnExpand?: boolean;

  /**
   * Show confirmation dialog before deleting
   * @default true
   */
  confirmBeforeDelete?: boolean;

  /**
   * Mark voicemail as read when played
   * @default true
   */
  markAsReadOnPlay?: boolean;

  /**
   * Allow seeking in audio playback
   * @default true
   */
  allowSeeking?: boolean;

  /**
   * How long a message marked read with the Mark as read button keeps its row
   * and an Undo, in milliseconds.
   * @default 6000
   */
  undoMarkAsReadMs?: number;
}

// ============================================================================
// Row Renderers
// ============================================================================

/**
 * Render function for custom voicemail row rendering
 */
export type VoicemailRowRenderer = (voicemail: {
  id: string;
  from_name: string;
  from_number: string;
  created_at: string;
  duration_seconds: number;
  is_read: boolean;
  transcription?: string;
  summary?: string;
}) => string;

/**
 * Render function for custom call log row rendering. Returns HTML: escape any
 * value you interpolate, since caller names come from the caller.
 */
export type CallLogRowRenderer = (call: CallLog) => string;

// ============================================================================
// Data Models
// ============================================================================

/**
 * RTP quality metrics for a single call leg (PSTN, device or WebRTC)
 */
export interface QualityMetricLeg {
  leg: 'pstn' | 'endpoint' | 'webrtc';
  endpoint?: string | null;
  /** @deprecated Use `endpoint`. Retained for backwards compatibility. */
  endpoint_id?: string | null;
  jitter_ms?: number | null;
  jitter_min_ms?: number | null;
  jitter_max_ms?: number | null;
  jitter_stddev_ms?: number | null;
  packet_loss_pct?: number | null;
  rtt_ms?: number | null;
  rtt_min_ms?: number | null;
  rtt_max_ms?: number | null;
  rtt_stddev_ms?: number | null;
  rx_count?: number | null;
  tx_count?: number | null;
  /** MOS-CQE estimated from the ITU-T G.107 E-model (1.0–4.5). */
  mos?: number | null;
  /** How `mos` was derived; `estimated` means jitter-buffer discards are estimated, not measured. */
  mos_method?: 'estimated';
  /** The far end's RTCP receiver-report view of the audio this leg sent it; absent when it sent none. */
  far_end?: QualityMetricFarEnd;
}

/** What the far end reported about a leg's outbound audio. */
export interface QualityMetricFarEnd {
  jitter_ms?: number;
  jitter_min_ms?: number;
  jitter_max_ms?: number;
  jitter_stddev_ms?: number;
  packet_loss_pct?: number;
}

/**
 * Call log data structure
 */
/**
 * Compact DID reference embedded in a call log when `expand[]=did` is
 * requested — identity and the dialable number only.
 */
export interface CallLogDID {
  id: string;
  phone_number: string;
}

export interface CallLog {
  object: 'call';
  id: string;
  user?: string | null;
  /** @deprecated Use `user`. Retained for backwards compatibility. */
  user_id: string | null;
  endpoint?: string | null;
  /** @deprecated Use `endpoint`. Retained for backwards compatibility. */
  endpoint_id: string | null;
  /** @deprecated Use `did` (its id form). Retained for backwards compatibility. */
  did_id: string | null;
  /**
   * The phone number (DID) associated with the call. The DID's id by default,
   * or a compact DID object (id + phone_number) when `expand[]=did` is
   * requested; null when none.
   */
  did: string | CallLogDID | null;
  /**
   * The external party in E.164 (the caller on an inbound call, the number
   * dialed on an outbound one); the RemoteNumber with
   * `expand: ['remote_number']`. Null on internal and emergency calls.
   */
  remote_number: string | RemoteNumber | null;
  /**
   * Another call belonging to the same conversation, as a call id; null when
   * this call stands alone, which is the common case.
   *
   * One conversation does not always fit in one call log. Today that happens
   * when a parked caller is picked back up: the retrieval is a new call from the
   * retriever's endpoint and so gets its own entry, and the two name each other.
   * Treat the field as "there is more of this conversation over there" rather
   * than as a park-specific marker — other flows may populate it later.
   *
   * It does not say which way it points, and it does not need to. `started_at`
   * orders a linked group, and the earliest entry is the one the conversation
   * started on; follow the links to walk a longer chain.
   *
   * The relation can be many-to-one — several entries may name the same call
   * while it names only one of them back — so do not assume the link round-trips
   * to the entry you came from.
   */
  related_call: string | null;
  direction: 'inbound' | 'outbound' | 'internal';
  from_number: string;
  /**
   * The caller's display name. For internal callers this is the calling user's
   * display name (the caller is always a user's device); for external callers it
   * is the caller ID name (CNAM). While a call is live it is the name captured at
   * call start. Null when no name is available.
   *
   * For external callers the CNAM is not interpreted, only trimmed and limited
   * to 80 characters, so it may be a locality rather than a person ("LA MESA
   * CA"), a placeholder ("WIRELESS CALLER"), or a restatement of `from_number` —
   * check for the latter before rendering the name beside the number.
   */
  from_label: string | null;
  /**
   * Whether the caller's number passed caller ID verification (STIR/SHAKEN) on
   * its way in. Set on inbound calls from the phone network that carried a
   * verdict; null otherwise.
   */
  caller_verification?: CallerVerification | null;
  /**
   * Destination number/extension. While a call is live it is present when the
   * destination is known at call start (outbound and internal extension-to-
   * extension calls); for an inbound call the routed destination is resolved
   * later, so this is null for the whole time the call is in flight and is
   * populated once the call completes.
   */
  to_number: string | null;
  to_label: string | null;
  started_at: string;
  answered_at: string | null;
  // When the call connected: a user's device or an external number answered,
  // or a voice app took it with attach or bridge. Null when the call never
  // connected (abandoned while ringing/greeting) or was answered by
  // voicemail. Distinct from answered_at, which is the signalling answer (a
  // greeting counts).
  connected_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  /**
   * Final call status. Null while the call is still live (in progress) — the
   * status values are terminal only.
   */
  status: 'completed' | 'no-answer' | 'busy' | 'failed' | 'voicemail' | 'blocked' | null;
  // Q.850 hangup cause code of the destination leg when the call could not be
  // connected (e.g. 17 user busy, 21 call rejected). Set even if the
  // originating side was answered (e.g. click-to-call). Null otherwise.
  hangup_cause: number | null;
  /**
   * Why the call was refused before it rang, or null for every call that was
   * not refused. A refused call has the status `blocked`.
   */
  blocked_reason: CallBlockedReason | null;
  summary: string | null;
  /**
   * AI-derived sentiment of the call transcript. Null if the call was not
   * recorded, the transcript is not yet processed, or the analysis did not
   * produce a usable result.
   */
  sentiment: Sentiment | null;
  recording_url: string | null;

  // Per-leg quality metrics. Empty array for unanswered calls.
  quality_metrics: QualityMetricLeg[];
}

/**
 * Overall sentiment verdict for a transcript, derived from the score.
 */
export type SentimentLabel = 'positive' | 'neutral' | 'negative';

/**
 * Sentiment for one speaker on a two-party call.
 */
export interface ChannelSentiment {
  sentiment: SentimentLabel;
  /** Emotional leaning, -1.0 (strongly negative) to +1.0 (strongly positive). */
  score: number;
  /** Unsigned strength of expressed feeling, 0.0 (flat) to 1.0 (intense). */
  magnitude: number;
}

/**
 * AI-derived sentiment of a call or voicemail transcript, produced
 * automatically alongside the summary once transcription completes.
 *
 * Two independent axes. `score` is the emotional leaning (-1.0 to +1.0, with
 * `overall` derived from it); `magnitude` is how strongly feeling was expressed
 * at all (0.0 to 1.0, unsigned). Read them together: a call where one side was
 * angry and the other delighted scores near 0 with a HIGH magnitude, while a
 * routine call scores near 0 with a LOW one — both `neutral` by label.
 *
 * Sentiment reflects how the participants feel about the interaction, not the
 * subject matter: a calm conversation about an unpleasant topic is neutral,
 * while a frustrated caller is negative even when the exchange stays cordial.
 */
export interface Sentiment {
  overall: SentimentLabel;
  /** Emotional leaning, -1.0 (strongly negative) to +1.0 (strongly positive). */
  score: number;
  /** Unsigned strength of expressed feeling, 0.0 (flat) to 1.0 (intense). */
  magnitude: number;
  /** Your user's side. Absent for voicemail, whose audio is single-channel. */
  local?: ChannelSentiment;
  /** The other party's side. Absent for voicemail. */
  remote?: ChannelSentiment;
}

/**
 * Transcript status indicating processing state
 */
export type TranscriptStatus =
  'pending' | 'processing' | 'completed' | 'failed' | 'disabled' | 'skipped';

/**
 * Call transcript data
 */
export interface Transcript {
  call_id: string;
  status: TranscriptStatus;
  text: string | null;
  /**
   * Sentiment derived from the transcript. Null while transcription is
   * incomplete, or when the analysis did not produce a usable result.
   */
  sentiment: Sentiment | null;
  /**
   * The transcript as timed utterances, in start order. Null until
   * transcription completes, and for transcripts created before utterances
   * were introduced.
   */
  utterances?: TranscriptUtterance[] | null;
}

/**
 * One stretch of one speaker's speech in a transcript. Times are seconds from
 * the start of the recording (or voicemail) audio.
 */
export interface TranscriptUtterance {
  /** `local` is the account's own user, `remote` the other party (always `remote` in a voicemail). */
  speaker: 'local' | 'remote';
  start_seconds: number;
  end_seconds: number;
  text: string;
}

/**
 * Voicemail transcript data
 */
export interface VoicemailTranscript {
  voicemail?: string;
  /** @deprecated Use `voicemail`. Retained for backwards compatibility. */
  voicemail_id: string;
  status: TranscriptStatus;
  text: string | null;
  /**
   * Sentiment derived from the transcript. Voicemail audio is single-channel,
   * so this never carries the `local`/`remote` breakdown a call transcript
   * does. Null when not analyzed.
   */
  sentiment: Sentiment | null;
  /**
   * The transcript as timed utterances, in start order. Null until
   * transcription completes, and for transcripts created before utterances
   * were introduced.
   */
  utterances?: TranscriptUtterance[] | null;
}

// ============================================================================
// Configuration Options
// ============================================================================

/**
 * Pagination options for list components
 */
export interface PaginationOptions {
  /**
   * Available page sizes for the dropdown
   * @default [10, 20, 50, 100]
   */
  pageSizes?: number[];

  /**
   * Default page size
   * @default 20
   */
  defaultPageSize?: number;
}

/**
 * Formatting options for components
 */
export interface FormattingOptions {
  /**
   * Default country code for phone number formatting (ISO 3166-1 alpha-2)
   * @default 'US'
   */
  defaultCountry?: string;

  /**
   * Locale for date/time formatting (BCP 47 language tag)
   * @default 'en-US'
   */
  dateLocale?: string;

  /**
   * Use 24-hour time format
   * @default false
   */
  use24HourTime?: boolean;

  /**
   * Show timezone in date/time display
   * @default true
   */
  showTimezone?: boolean;
}

/**
 * Component-level configuration
 */
export interface ComponentConfig {
  /**
   * Locale for UI strings
   */
  locale?: Locale;

  /**
   * Formatting options
   */
  formatting?: FormattingOptions;
}

// ============================================================================
// Component Element Interfaces
// ============================================================================

/**
 * Base component element interface with common setters
 */
export interface BaseComponentElement extends HTMLElement {
  /** Connect the element to an initialized instance. Nothing loads before this. */
  setInstance: (instance: DialStackInstanceImpl) => void;
  /** UI strings. */
  setLocale: (locale: Locale) => void;
  /** Date, time and phone number formatting. */
  setFormatting: (formatting: FormattingOptions) => void;
  /** Replace some or all of the default SVG icons. */
  setIcons: (icons: ComponentIcons) => void;
  /**
   * Spacing density: `compact` for tight spaces such as a side panel,
   * `default`, or `comfortable` for more breathing room.
   */
  setLayoutVariant: (variant: LayoutVariant) => void;
  /** Extra CSS classes on parts of the component. */
  setClasses: (classes: BaseComponentClasses) => void;
  /** Called when the component starts loading data. */
  setOnLoaderStart: (callback: ((event: LoaderStart) => void) | undefined) => void;
  /** Called when loading fails; `error` is a message string. */
  setOnLoadError: (callback: ((event: LoadError) => void) | undefined) => void;
}

/**
 * Voicemails component element interface
 */
export interface VoicemailsElement extends Omit<BaseComponentElement, 'setClasses'> {
  setClasses: (classes: VoicemailsClasses) => void;
  /**
   * The mailbox to list: a user id or a shared voicemail box id, or `null` for
   * every mailbox in the account. A user's mailbox holds only that user's own
   * voicemail, not the shared boxes. Nothing is read until this is set.
   */
  setMailbox: (owner: string | null) => void;
  /**
   * @deprecated Use `setMailbox`, which also takes a shared voicemail box or
   * every mailbox. Removed in the next major version.
   */
  setUserId: (userId: string) => void;
  setListOptions: (options: VoicemailListOptions) => void;
  /**
   * How often to check for new messages, in milliseconds; `null` (the
   * default) turns it off. Each check reads counts only; the list is read again
   * only when they change.
   */
  setPollInterval: (ms: number | null) => void;
  /** Read the list again now. */
  refresh: () => void;
  setDisplayOptions: (options: VoicemailDisplayOptions) => void;
  setBehaviorOptions: (options: VoicemailBehaviorOptions) => void;
  setCustomRowRenderer: (renderer: VoicemailRowRenderer | undefined) => void;
  setOnVoicemailSelect: (callback: ((event: { voicemailId: string }) => void) | undefined) => void;
  setOnVoicemailPlay: (callback: ((event: { voicemailId: string }) => void) | undefined) => void;
  setOnVoicemailPause: (callback: ((event: { voicemailId: string }) => void) | undefined) => void;
  setOnVoicemailDelete: (callback: ((event: { voicemailId: string }) => void) | undefined) => void;
  setOnCallBack: (callback: ((event: { phoneNumber: string }) => void) | undefined) => void;
  setOnDeleteRequest: (callback: ((voicemailId: string) => Promise<boolean>) | undefined) => void;
}

/**
 * CallLogs component element interface
 */
export interface CallLogsElement extends Omit<BaseComponentElement, 'setClasses'> {
  setClasses: (classes: CallLogsClasses) => void;
  /** Only show calls in this range, as ISO 8601 dates; `end` defaults to now. */
  setDateRange: (dateRange: { start?: string; end?: string }) => void;
  setFilters: (filters: CallLogFilters) => void;
  setOnFiltersChange: (callback: ((filters: CallLogFilters) => void) | undefined) => void;
  /** Rows per page (default 10). */
  setLimit: (limit: number) => void;
  setDisplayOptions: (options: CallLogDisplayOptions) => void;
  /** Return your own HTML for each row; escape any value you interpolate. */
  setCustomRowRenderer: (renderer: CallLogRowRenderer | undefined) => void;
  /** Called when a row is clicked, with the call's ID and the full call. */
  setOnRowClick: (
    callback: ((event: { callId: string; call: CallLog }) => void) | undefined
  ) => void;
}

/**
 * CallHistory component element interface
 */
export interface CallHistoryElement extends Omit<BaseComponentElement, 'setClasses'> {
  setClasses: (classes: CallHistoryClasses) => void;
  setPhoneNumber: (phoneNumber: string) => void;
  setLimit: (limit: number) => void;
  setDisplayOptions: (options: CallHistoryDisplayOptions) => void;
}

/**
 * Fields the AIAgent editor knows how to render. Hosts can hide individual
 * fields with `setHideFields` / `hideFields` prop — for example, an app that
 * manages exactly one agent per account can hide `name`, since that label is
 * never heard by callers.
 */
export type AIAgentField =
  | 'name'
  | 'extension_number'
  | 'persona_name'
  | 'greeting_name'
  | 'instructions'
  | 'faq'
  | 'scheduling_webhook'
  | 'secret';

/**
 * AIAgent component element interface
 */
export interface AIAgentElement extends Omit<BaseComponentElement, 'setClasses'> {
  setAgentId: (agentId: string) => void;
  setMode: (mode: 'edit' | 'create') => void;
  setSubmitMode: (mode: 'sdk' | 'host') => void;
  setHideFields: (fields: AIAgentField[]) => void;
  setInitialValues: (values: AIAgentFormValues) => void;
  setSecret: (secret: string | null) => void;
  setOnCreateRequested: (
    handler:
      | ((
          payload: AIAgentHostSubmitPayload
        ) => AIAgentHostCreateResult | Promise<AIAgentHostCreateResult>)
      | undefined
  ) => void;
  setOnSaveRequested: (
    handler: ((payload: AIAgentHostSubmitPayload) => void | Promise<void>) | undefined
  ) => void;
  setOnCheckExtensionAvailability: (
    handler:
      | ((
          extensionNumber: string
        ) => AIAgentExtensionAvailabilityResult | Promise<AIAgentExtensionAvailabilityResult>)
      | undefined
  ) => void;
  setOnRotateSecretRequested: (handler: (() => void | Promise<void>) | undefined) => void;
}

/** Where a resource editor saves: through the session (`sdk`) or by handing the value to the host (`host`). */
export type SubmitMode = 'sdk' | 'host';

/**
 * ScheduleHours component element interface: the weekly hours grid of one
 * schedule.
 */
export interface ScheduleHoursElement extends Omit<BaseComponentElement, 'setClasses'> {
  /** The schedule to load and save in `sdk` submit mode. */
  setScheduleId: (scheduleId: string) => void;
  /** @default 'sdk' */
  setSubmitMode: (mode: SubmitMode) => void;
  /** The ranges to edit in `host` submit mode. */
  setInitialValue: (ranges: TimeRange[]) => void;
  /**
   * Called on Save in `host` submit mode with every range; the host persists
   * them. A rejected promise is shown as a failed save.
   */
  setOnSaveRequested: (
    handler: ((ranges: TimeRange[]) => void | Promise<void>) | undefined
  ) => void;
}

/**
 * ScheduleHolidays component element interface: one schedule's named holidays
 * and other closed days.
 */
export interface ScheduleHolidaysElement extends Omit<BaseComponentElement, 'setClasses'> {
  /** The schedule to load and save in `sdk` submit mode. */
  setScheduleId: (scheduleId: string) => void;
  /** @default 'sdk' */
  setSubmitMode: (mode: SubmitMode) => void;
  /** The holidays to edit in `host` submit mode. */
  setInitialValue: (holidays: ScheduleHoliday[]) => void;
  /**
   * Called with every holiday whenever one is saved in `host` submit mode: at
   * once for a holiday switch, on Save for the calendar and the closed-day
   * form. The host persists them. A rejected promise is shown as a failed save.
   */
  setOnSaveRequested: (
    handler: ((holidays: ScheduleHoliday[]) => void | Promise<void>) | undefined
  ) => void;
  /**
   * The IANA timezone that decides what "today" is. Defaults to the schedule's,
   * then the account's in `sdk` mode, and the browser's in `host` mode.
   */
  setTimezone: (timezone: string | undefined) => void;
  /**
   * Whose holidays to offer. Defaults to the account's country in `sdk` mode;
   * pass it in `host` mode, where the account isn't read. Without one, the US
   * holidays are offered.
   */
  setCountry: (country: HolidayCountry | undefined) => void;
}

/**
 * Component tag names for embedded components
 */
export type ComponentTagName =
  | 'call-logs'
  | 'voicemails'
  | 'call-history'
  | 'phone-number-ordering'
  | 'phone-numbers'
  | 'ai-agent'
  | 'schedule-hours'
  | 'schedule-holidays'
  | 'to-call-back'
  | 'call-analytics'
  | 'device-health';

/**
 * Web Component element types mapped by tag name
 */
export interface ComponentElement {
  'call-logs': CallLogsElement;
  voicemails: VoicemailsElement;
  'call-history': CallHistoryElement;
  'phone-number-ordering': PhoneNumberOrderingElement;
  'phone-numbers': PhoneNumbersElement;
  'ai-agent': AIAgentElement;
  'schedule-hours': ScheduleHoursElement;
  'schedule-holidays': ScheduleHolidaysElement;
  'to-call-back': ToCallBackElement;
  'call-analytics': CallAnalyticsElement;
  'device-health': DeviceHealthElement;
}
