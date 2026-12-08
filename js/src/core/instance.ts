/**
 * DialStack SDK instance management
 */

import type {
  DialStackInitParams,
  DialStackInstanceImpl,
  SessionData,
  UpdateOptions,
  AppearanceOptions,
  ComponentTagName,
  ComponentElement,
  ClientSecretResponse,
  CallEventMap,
  CallEventHandler,
  IncomingCallEvent,
  RingingCallEvent,
  CallListParams,
  CallLog,
  CallSummary,
  CallSummaryParams,
  RemoteNumber,
  RemoteNumberListParams,
  Transcript,
  VoicemailSummary,
  VoicemailSummaryParams,
  VoicemailTranscript,
  Extension,
  ExtensionListResponse,
  SearchAvailableNumbersOptions,
  AvailablePhoneNumber,
  NumberOrder,
  PaginatedResponse,
  CursorListOptions,
  DIDItem,
  UpdatePhoneNumberRequest,
  SmsPortOutWindow,
  UpdateSmsPortOutRequest,
  DeviceLine,
  Device,
  ProvisionedDevice,
  CreateDeskphoneRequest,
  UpdateDeskphoneRequest,
  CreateDeskphoneLineRequest,
  UpdateDeskphoneLineRequest,
  CreateDeviceRequest,
  CreateDeviceResponse,
  UpdateDeviceRequest,
  DeviceListOptions,
  DeviceUserAssignment,
  AssignDeviceUserRequest,
  ProvisioningEvent,
  ProvisioningEventListOptions,
  ButtonTemplate,
  ButtonTemplateWithDetails,
  TemplateButton,
  DeviceButtonOverride,
  MaterializedButton,
  DeviceZeroTouch,
  CreateButtonTemplateRequest,
  UpdateButtonTemplateRequest,
  CreateTemplateButtonRequest,
  UpdateTemplateButtonRequest,
  CreateDeviceButtonOverrideRequest,
  DECTBase,
  DECTHandset,
  DECTExtension,
  CreateDECTBaseRequest,
  UpdateDECTBaseRequest,
  CreateDECTHandsetRequest,
  UpdateDECTHandsetRequest,
  CreateDECTExtensionRequest,
  PortOrder,
  CreatePortOrderRequest,
  ApprovePortOrderRequest,
  PortEligibilityResult,
  Account,
  UpdateAccountRequest,
  Tos,
  EffectivePricing,
  OnboardingUser,
  AdminUser,
  CreateUserRequest,
  CreateExtensionRequest,
  AddressSuggestion,
  ResolvedAddress,
  OnboardingLocation,
  CreateLocationRequest,
  UpdateLocationRequest,
  E911ValidationResult,
  NamedResource,
  RoutingTarget,
  RoutingTargetType,
  TosAcceptOptions,
} from '../types';

// Re-exported for back-compat: these historically lived in this module.
export type { RoutingTargetType } from '../types';
export { ROUTING_TARGET_TYPE_ORDER } from '../types';
import type { DialPlan as DialPlanData } from '../types/dial-plan';
import { CLIENT_HEADER, ClientInfo } from './client-info';
import { appendSentimentFilters } from '../utils/call-filters';
import type {
  QualitySummary,
  QualitySummaryParams,
  VoicemailItem,
  VoicemailListParams,
} from '../types/call-activity';
import { PACKAGE_VERSION } from '../version';
import type { AIAgent, UpdateAIAgentRequest } from '../types/ai-agent';
import type {
  CreateHardwareOrderRequest,
  HardwareCatalogList,
  HardwareOrder,
  HardwareOrderApprovalParams,
  HardwareOrderList,
  HardwareShippingQuote,
  UpdateHardwareOrderRequest,
} from '../types/hardware-orders';

/**
 * Error thrown by SDK API calls, carrying the HTTP status code.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Stable machine-readable code from the API body (`{ "code": "..." }`), when present. */
    public readonly code?: string,
    /**
     * The API body's `details` object, when it sent one. Only some codes carry
     * it, and what it holds is documented per code — see the error-codes guide.
     * Kept as-is rather than typed per code, so a new code's payload does not
     * need an SDK release to reach the caller.
     */
    public readonly details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Structural check for an {@link ApiError}, for callers in other packages.
 *
 * Prefer this over `err instanceof ApiError` across a package boundary. The error
 * is constructed here but caught elsewhere — `@dialstack/sdk-react` handles 409
 * and 422 from the onboarding flow — and `instanceof` compares against one
 * specific class object, so it silently returns false whenever the two sides
 * resolve different module instances: a duplicated install, a bundler that fails
 * to dedupe, or an error crossing a realm.
 *
 * Which is why there is no `instanceof Error` gate either. That would reintroduce
 * the same failure one level up: `Error` is a per-realm intrinsic, so an error
 * thrown in an iframe, a worker or a vm context is not an `instanceof Error` in
 * the parent even though every field below is intact. The check reads only fields
 * the error carries, so it cannot skew — and `message`/`stack` are not among them
 * because nothing narrows on them.
 */
export function isApiError(err: unknown): err is ApiError {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as ApiError).name === 'ApiError' &&
    typeof (err as ApiError).status === 'number'
  );
}

/**
 * Reads an error response body and extracts the API's `error` message and
 * stable `code` when the body is JSON-shaped (`{ "error": "...", "code": "..." }`),
 * falling back to the raw text or a provided default for the message. Lets
 * callers surface a clean reason and localize against the code instead of
 * dumping a raw JSON envelope into the thrown error.
 */
async function extractApiError(
  response: Response,
  fallback: string
): Promise<{ message: string; code?: string; details?: Record<string, unknown> }> {
  const text = await response.text();
  if (!text) return { message: fallback };
  try {
    const parsed = JSON.parse(text) as { error?: unknown; code?: unknown; details?: unknown };
    const message =
      typeof parsed?.error === 'string' && parsed.error ? parsed.error : `${fallback} ${text}`;
    const code = typeof parsed?.code === 'string' && parsed.code ? parsed.code : undefined;
    // Objects only: an array or a bare string here is not the documented shape,
    // and passing it through would hand callers something they cannot key into.
    const details =
      typeof parsed?.details === 'object' &&
      parsed.details !== null &&
      !Array.isArray(parsed.details)
        ? (parsed.details as Record<string, unknown>)
        : undefined;
    return { message, code, details };
  } catch {
    // Not JSON — fall through to the raw text.
    return { message: `${fallback} ${text}` };
  }
}

/** One value as `name`, several as `name[]`. */
function appendOneOrMany(query: URLSearchParams, name: string, value?: string | string[]) {
  if (Array.isArray(value)) {
    for (const v of value) query.append(`${name}[]`, v);
  } else if (value) {
    query.set(name, value);
  }
}

/** The filters `GET /v1/calls` and `GET /v1/calls/summary` share. */
function appendCallFilters(query: URLSearchParams, params?: CallSummaryParams | CallListParams) {
  if (params?.user_id) query.set('user_id', params.user_id);
  if (params?.did) query.set('did', params.did);
  if (params?.direction) query.set('direction', params.direction);
  appendOneOrMany(query, 'status', params?.status);
  if (params?.remote_number) query.set('remote_number', params.remote_number);
  if (params?.connected !== undefined) query.set('connected', String(params.connected));
  appendOneOrMany(query, 'from_number', params?.from_number);
  appendOneOrMany(query, 'to_number', params?.to_number);
  if (params?.search) query.set('search', params.search);
  if (params?.from_date) query.set('from_date', params.from_date);
  if (params?.to_date) query.set('to_date', params.to_date);
  appendSentimentFilters(query, params);
}

/** The remote-number list's range filters, as `last_call_at[gte]=…`. */
function appendRangeFilters(query: URLSearchParams, params: RemoteNumberListParams) {
  const ranges: Array<[string, Record<string, string | number | undefined> | undefined]> = [
    ['last_call_at', params.last_call_at as Record<string, string | undefined> | undefined],
    [
      'last_connected_at',
      params.last_connected_at as Record<string, string | undefined> | undefined,
    ],
    [
      'unconnected_inbound_count',
      params.unconnected_inbound_count as Record<string, number | undefined> | undefined,
    ],
    [
      'unconnected_inbound_last_at',
      params.unconnected_inbound_last_at as Record<string, string | undefined> | undefined,
    ],
  ];
  for (const [key, range] of ranges) {
    for (const op of ['gt', 'gte', 'lt', 'lte']) {
      const v = range?.[op];
      if (v !== undefined) query.set(`${key}[${op}]`, String(v));
    }
  }
}

const DEFAULT_API_URL = 'https://api.dialstack.ai';
const DEFAULT_SESSION_DURATION_MS = 60 * 60 * 1000; // 1 hour default
const SESSION_REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before expiry
const MIN_REFRESH_INTERVAL_MS = 30 * 1000; // Minimum 30 seconds between refreshes
const SESSION_RETRY_INTERVAL_MS = 1 * 60 * 1000; // 1 minute retry on error
// Consecutive 401/403s on the event stream before we stop reconnecting. A
// rejected secret means the session is dead, not that the connection blipped;
// retrying with the same secret just loops one failed request per attempt.
const MAX_STREAM_AUTH_FAILURES = 3;

/** Canonical mapping from TypeID prefix to API path and routing target type. */
export const ROUTING_TARGET_TYPES: Record<string, { path: string; type: RoutingTargetType }> = {
  user: { path: '/v1/users', type: 'user' },
  dp: { path: '/v1/dialplans', type: 'dial_plan' },
  va: { path: '/v1/voice-apps', type: 'voice_app' },
  rg: { path: '/v1/ring_groups', type: 'ring_group' },
  qu: { path: '/v1/queues', type: 'queue' },
  svm: { path: '/v1/shared_voicemail_boxes', type: 'shared_voicemail' },
} as const;

/** The fields ownRingSeconds reads off a retrieved routing target. */
interface RoutingTargetPayload {
  timeout_seconds?: unknown;
  config?: { find_me_follow_me?: { steps?: Array<{ timeout?: unknown }> } };
}

/**
 * What a queue's `timeout_seconds` of 0 actually means: hold the caller for an
 * hour, not eject them immediately. Routing resolves it the same way, and the
 * hour is a real ceiling there rather than a nominal "forever".
 */
const QUEUE_MAX_WAIT_SECONDS = 3600;

/**
 * How long a routing target rings a caller when nobody overrules it, in
 * seconds, or null when it has no ring duration of its own.
 *
 * A ring group and a queue each store one. A user's comes from their Find Me /
 * Follow Me ladder, whose steps run in sequence, so the total is their sum; a
 * user with no ladder has no duration to report and falls to the platform
 * default at call time. Voice apps, shared voicemail boxes and nested dial
 * plans have no single duration to speak of.
 */
function ownRingSeconds(type: RoutingTargetType, data: RoutingTargetPayload): number | null {
  switch (type) {
    case 'ring_group':
      return typeof data.timeout_seconds === 'number' ? data.timeout_seconds : null;
    case 'queue': {
      if (typeof data.timeout_seconds !== 'number') return null;
      // A queue stores 0 for "hold as long as possible", so reporting the
      // stored number verbatim would say a caller waits no time at all when
      // they in fact wait the longest of any target.
      return data.timeout_seconds > 0 ? data.timeout_seconds : QUEUE_MAX_WAIT_SECONDS;
    }
    case 'user': {
      const steps = data.config?.find_me_follow_me?.steps;
      if (!Array.isArray(steps) || steps.length === 0) return null;
      const total = steps.reduce(
        (sum, step) => sum + (typeof step?.timeout === 'number' ? step.timeout : 0),
        0
      );
      return total > 0 ? total : null;
    }
    default:
      return null;
  }
}

/**
 * Internal implementation of DialStack SDK instance
 */
export class DialStackInstanceImplClass implements DialStackInstanceImpl {
  private publishableKey: string;

  /**
   * Whether this instance is operating on live data, from the publishable key's
   * prefix. `pk_test_` keys reach sandbox and demo accounts, which are never
   * billed; `pk_live_` keys reach live accounts only, which the API enforces.
   * Lets a component tell the two apart without reading the account.
   */
  public readonly livemode: boolean;
  private apiUrl: string;
  private fetchClientSecretFn: () => Promise<ClientSecretResponse>;
  private appearance: AppearanceOptions | undefined;
  private sessionData: SessionData | null = null;
  private sessionPromise: Promise<SessionData> | null = null;
  private cachedAccountId: string | null = null;
  private refreshTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private components: Set<HTMLElement> = new Set();
  private clientInfo: ClientInfo;

  // Event handling
  private eventListeners: Map<keyof CallEventMap, Set<CallEventHandler<unknown>>> = new Map();
  private eventStreamController: AbortController | null = null;
  private reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private routingTargetCache = new Map<
    string,
    Promise<{
      id: string;
      name: string | null;
      type: RoutingTargetType;
    } | null>
  >();
  private reconnectAttempts = 0;
  private authStreamFailures = 0;
  // Set when a newer stream of the same user replaced this instance's: it
  // stays closed until its listeners are all removed and one is added again.
  private eventStreamReplaced = false;

  constructor(params: DialStackInitParams) {
    this.publishableKey = params.publishableKey;
    this.livemode = params.publishableKey.startsWith('pk_live_');
    this.apiUrl = params.apiUrl || DEFAULT_API_URL;
    this.fetchClientSecretFn = params.fetchClientSecret;
    this.appearance = params.appearance;
    this.clientInfo = new ClientInfo(params.appInfo);
    this.clientInfo.registerPackage('sdk-js', PACKAGE_VERSION);

    // Validate publishable key
    if (!this.publishableKey) {
      throw new Error('DialStack: publishableKey is required');
    }
    if (
      !this.publishableKey.startsWith('pk_live_') &&
      !this.publishableKey.startsWith('pk_test_')
    ) {
      throw new Error('DialStack: publishableKey must start with pk_live_ or pk_test_');
    }
  }

  /**
   * Start session management (called by initialize)
   */
  async startSession(): Promise<void> {
    await this.refreshSession();
  }

  /**
   * Parse client secret response (handles both string and object formats)
   */
  private parseClientSecretResponse(response: ClientSecretResponse): {
    clientSecret: string;
    expiresAt: Date;
    accountId: string | null;
  } {
    if (typeof response === 'string') {
      // Simple format: just the client secret string, use default expiry
      return {
        clientSecret: response,
        expiresAt: new Date(Date.now() + DEFAULT_SESSION_DURATION_MS),
        accountId: null,
      };
    }

    const responseObj = response as Record<string, unknown>;
    const clientSecret = responseObj.clientSecret ?? responseObj.client_secret;
    const expiresAtRaw =
      typeof responseObj.expiresAt === 'string'
        ? responseObj.expiresAt
        : typeof responseObj.expires_at === 'string'
          ? responseObj.expires_at
          : undefined;
    const accountIdRaw =
      typeof responseObj.accountId === 'string'
        ? responseObj.accountId
        : typeof responseObj.account_id === 'string'
          ? responseObj.account_id
          : undefined;

    // nosemgrep: javascript.node.crypto.timeable-secret-comparison -- typeof/truthy check, not a secret comparison
    if (!clientSecret || typeof clientSecret !== 'string') {
      throw new Error('DialStack: clientSecret must be a valid string');
    }

    let parsedExpiresAt: Date;
    if (expiresAtRaw) {
      parsedExpiresAt = new Date(expiresAtRaw);
      if (isNaN(parsedExpiresAt.getTime())) {
        console.warn('DialStack: Invalid expiresAt format, using default duration');
        parsedExpiresAt = new Date(Date.now() + DEFAULT_SESSION_DURATION_MS);
      }
    } else {
      parsedExpiresAt = new Date(Date.now() + DEFAULT_SESSION_DURATION_MS);
    }

    if (
      (responseObj.accountId != null || responseObj.account_id != null) &&
      (!accountIdRaw || accountIdRaw.trim().length === 0)
    ) {
      throw new Error('DialStack: accountId must be a non-empty string when provided');
    }

    return {
      clientSecret,
      expiresAt: parsedExpiresAt,
      accountId: accountIdRaw ? accountIdRaw.trim() : null,
    };
  }

  /**
   * Calculate optimal refresh interval based on expiry
   */
  private calculateRefreshInterval(expiresAt: Date): number {
    const now = Date.now();
    const expiryTime = expiresAt.getTime();
    const timeUntilExpiry = expiryTime - now;

    // Refresh before expiry (with buffer)
    const refreshIn = timeUntilExpiry - SESSION_REFRESH_BUFFER_MS;

    // Ensure minimum interval
    return Math.max(refreshIn, MIN_REFRESH_INTERVAL_MS);
  }

  /**
   * Refresh the session
   */
  private async refreshSession(): Promise<void> {
    try {
      const response = await this.fetchClientSecretFn();

      if (!response) {
        throw new Error('DialStack: fetchClientSecret must return a valid response');
      }

      const { clientSecret, expiresAt, accountId } = this.parseClientSecretResponse(response);

      this.sessionData = {
        clientSecret,
        expiresAt,
        accountId,
      };
      this.cachedAccountId = accountId;

      // Schedule next refresh based on actual expiry
      const refreshInterval = this.calculateRefreshInterval(expiresAt);
      this.scheduleRefresh(refreshInterval);
    } catch (error) {
      console.error('DialStack: Failed to refresh session, retrying in 1 minute:', error);
      // Retry in 1 minute
      this.scheduleRefresh(SESSION_RETRY_INTERVAL_MS);
    }
  }

  /**
   * Schedule session refresh
   */
  private scheduleRefresh(delayMs: number): void {
    if (this.refreshTimeoutId) {
      clearTimeout(this.refreshTimeoutId);
    }

    this.refreshTimeoutId = setTimeout(() => {
      this.refreshSession();
    }, delayMs);
  }

  /**
   * Get current client secret (waits for session if needed)
   */
  async getClientSecret(): Promise<string> {
    if (this.sessionData) {
      return this.sessionData.clientSecret;
    }

    // Wait for session to be established
    if (!this.sessionPromise) {
      this.sessionPromise = this.startSession().then(() => {
        if (!this.sessionData) {
          throw new Error('DialStack: Failed to establish session');
        }
        return this.sessionData;
      });
    }

    const session = await this.sessionPromise;
    return session.clientSecret;
  }

  /**
   * Get current appearance options
   */
  getAppearance(): AppearanceOptions | undefined {
    return this.appearance;
  }

  registerClientPackage(name: string, version: string): void {
    this.clientInfo.registerPackage(name, version);
  }

  registerClientComponent(packageName: string, component: string): void {
    this.clientInfo.registerComponent(packageName, component);
  }

  clientHeader(): string {
    return this.clientInfo.header();
  }

  /**
   * Get the account ID for account-scoped endpoints
   */
  private async getAccountId(): Promise<string> {
    if (this.cachedAccountId) return this.cachedAccountId;

    if (!this.sessionData) {
      await this.getClientSecret();
    }

    const accountId = this.sessionData?.accountId;
    if (!accountId) {
      throw new Error(
        'DialStack: accountId is required for account-scoped methods. Return { clientSecret, accountId } from fetchClientSecret.'
      );
    }

    this.cachedAccountId = accountId;
    return accountId;
  }

  /**
   * Drop the cached session so the next getClientSecret() re-fetches a fresh
   * secret via fetchClientSecret. Shared by the API request path and the event
   * stream when a 401/403 reveals the cached secret is dead.
   */
  private invalidateSession(): void {
    this.sessionData = null;
    this.sessionPromise = null;
  }

  /**
   * Make an authenticated API request. On a 401/403 the cached secret has been
   * rejected (expired or revoked), so drop it, re-fetch a fresh one, and retry
   * once — otherwise a stale secret fails every subsequent call until something
   * else refreshes the session. A second 401/403 is returned as-is for the
   * caller to handle. Auth-rejected requests never reach business logic, so the
   * retry is safe for non-idempotent verbs.
   */
  async fetchApi(path: string, options: RequestInit = {}): Promise<Response> {
    let response = await this.sendApiRequest(path, options);

    if (response.status === 401 || response.status === 403) {
      this.invalidateSession();
      response = await this.sendApiRequest(path, options);
    }

    return response;
  }

  private async sendApiRequest(path: string, options: RequestInit): Promise<Response> {
    const clientSecret = await this.getClientSecret();

    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${clientSecret}`);
    headers.set(CLIENT_HEADER, this.clientInfo.header());
    if (!(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }

    return fetch(`${this.apiUrl}${path}`, {
      ...options,
      headers,
    });
  }

  // ===========================================================================
  // Resource Namespaces
  // ===========================================================================

  calls = {
    create: async (params: {
      userId: string;
      dialString: string;
      metadata?: Record<string, string>;
    }): Promise<{ commandId?: string }> => {
      const response = await this.fetchApi('/v1/calls', {
        method: 'POST',
        body: JSON.stringify({
          user_id: params.userId,
          dial_string: params.dialString,
          metadata: params.metadata,
        }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to initiate call: ${response.status} ${errorText}`);
      }
      // An API from before the command id answers 202 with no body.
      const text = await response.text();
      return {
        commandId: text ? (JSON.parse(text) as { command_id?: string }).command_id : undefined,
      };
    },
    retrieve: async (callId: string): Promise<CallLog> => {
      const response = await this.fetchApi(`/v1/calls/${callId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to get call log: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },
    list: async (params?: CallListParams): Promise<PaginatedResponse<CallLog>> => {
      const query = new URLSearchParams();
      if (params?.limit) query.set('limit', String(params.limit));
      if (params?.page) query.set('page', params.page);
      appendCallFilters(query, params);
      for (const field of params?.expand ?? []) query.append('expand[]', field);

      const queryString = query.toString();
      const response = await this.fetchApi(queryString ? `/v1/calls?${queryString}` : '/v1/calls');
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to list call logs: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    summary: async (params: CallSummaryParams): Promise<CallSummary> => {
      const query = new URLSearchParams();
      appendCallFilters(query, params);
      if (params.granularity) query.set('granularity', params.granularity);
      if (params.time_zone) query.set('time_zone', params.time_zone);
      const response = await this.fetchApi(`/v1/calls/summary?${query.toString()}`);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to summarize calls: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    transcripts: {
      retrieve: async (callId: string): Promise<Transcript> => {
        const response = await this.fetchApi(`/v1/calls/${callId}/transcript`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new ApiError(
            `Failed to get transcript: ${response.status} ${errorText}`,
            response.status
          );
        }
        return response.json();
      },
    },
  };

  remoteNumbers = {
    list: async (params: RemoteNumberListParams): Promise<PaginatedResponse<RemoteNumber>> => {
      const query = new URLSearchParams();
      if (params.limit) query.set('limit', String(params.limit));
      if (params.page) query.set('page', params.page);
      appendRangeFilters(query, params);
      for (const field of params.expand ?? []) query.append('expand[]', field);
      const response = await this.fetchApi(`/v1/remote-numbers?${query.toString()}`);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to list remote numbers: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    retrieve: async (
      phoneNumber: string,
      params?: { expand?: Array<'last_call'> }
    ): Promise<RemoteNumber> => {
      const query = new URLSearchParams();
      for (const field of params?.expand ?? []) query.append('expand[]', field);
      const qs = query.toString();
      const path = `/v1/remote-numbers/${encodeURIComponent(phoneNumber)}`;
      const response = await this.fetchApi(qs ? `${path}?${qs}` : path);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to get remote number: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
  };

  voicemails = {
    list: async (params?: VoicemailListParams): Promise<PaginatedResponse<VoicemailItem>> => {
      const query = new URLSearchParams();
      if (params?.owner) query.set('owner', params.owner);
      if (params?.is_read !== undefined) query.set('is_read', String(params.is_read));
      if (params?.from_date) query.set('from_date', params.from_date);
      if (params?.to_date) query.set('to_date', params.to_date);
      if (params?.limit) query.set('limit', String(params.limit));
      if (params?.page) query.set('page', params.page);
      const qs = query.toString();
      const response = await this.fetchApi(qs ? `/v1/voicemails?${qs}` : '/v1/voicemails');
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to list voicemails: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    summary: async (params: VoicemailSummaryParams): Promise<VoicemailSummary> => {
      const query = new URLSearchParams();
      if (params.owner) query.set('owner', params.owner);
      if (params.is_read !== undefined) query.set('is_read', String(params.is_read));
      query.set('from_date', params.from_date);
      query.set('to_date', params.to_date);
      const response = await this.fetchApi(`/v1/voicemails/summary?${query.toString()}`);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to summarize voicemails: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    retrieveTranscript: async (voicemailId: string): Promise<VoicemailTranscript> => {
      const response = await this.fetchApi(`/v1/voicemails/${voicemailId}/transcript`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get voicemail transcript: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    markAsRead: async (voicemailId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/voicemails/${voicemailId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_read: true }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to mark voicemail as read: ${response.status} ${errorText}`);
      }
    },
    markAsUnread: async (voicemailId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/voicemails/${voicemailId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_read: false }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to mark voicemail as unread: ${response.status} ${errorText}`);
      }
    },
    delete: async (voicemailId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/voicemails/${voicemailId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete voicemail: ${response.status} ${errorText}`);
      }
    },
  };

  quality = {
    summary: async (params: QualitySummaryParams): Promise<QualitySummary> => {
      const query = new URLSearchParams({
        from: params.from,
        to: params.to,
        granularity: params.granularity,
      });
      const response = await this.fetchApi(`/v1/quality/summary?${query.toString()}`);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to get the quality summary: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
  };

  phoneNumbers = {
    retrieve: async (phoneNumberId: string): Promise<DIDItem> => {
      const response = await this.fetchApi(`/v1/phone-numbers/${phoneNumberId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to get phone number: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },
    list: async (options?: {
      limit?: number;
      status?: string;
    }): Promise<PaginatedResponse<DIDItem>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      if (options?.status) params.set('status', options.status);

      const queryString = params.toString();
      const path = queryString ? `/v1/phone-numbers?${queryString}` : '/v1/phone-numbers';

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list phone numbers: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    update: async (phoneNumberId: string, data: UpdatePhoneNumberRequest): Promise<DIDItem> => {
      const response = await this.fetchApi(`/v1/phone-numbers/${phoneNumberId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        // The code is what callers branch on (e.g. `toll_free_not_supported`).
        const { message, code, details } = await extractApiError(
          response,
          `Failed to update phone number: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    updateRoute: async (phoneNumberId: string, routingTarget: string | null): Promise<DIDItem> => {
      const response = await this.fetchApi(`/v1/phone-numbers/${phoneNumberId}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ routing_target: routingTarget }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to update routing target: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },

    retrieveSmsPortOut: async (phoneNumberId: string): Promise<SmsPortOutWindow> => {
      const response = await this.fetchApi(`/v1/phone-numbers/${phoneNumberId}/sms-port-out`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to get SMS port-out window: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },

    updateSmsPortOut: async (
      phoneNumberId: string,
      data: UpdateSmsPortOutRequest
    ): Promise<SmsPortOutWindow> => {
      const response = await this.fetchApi(`/v1/phone-numbers/${phoneNumberId}/sms-port-out`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to update SMS port-out window: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },
  };

  availablePhoneNumbers = {
    search: async (options: SearchAvailableNumbersOptions): Promise<AvailablePhoneNumber[]> => {
      const params = new URLSearchParams();
      if (options.numberType) params.set('number_type', options.numberType);
      if (options.areaCode) params.set('area_code', options.areaCode);
      if (options.contains) params.set('contains', options.contains);
      if (options.zip) params.set('zip', options.zip);
      if (options.state) params.set('state', options.state);
      if (options.city) params.set('city', options.city);
      if (options.country) params.set('country', options.country);
      if (options.quantity) params.set('quantity', String(options.quantity));

      const response = await this.fetchApi(`/v1/available-phone-numbers?${params}`);
      if (!response.ok) {
        // An ApiError so a caller can tell a rejected query (400, fixable by
        // the user) from the search being unavailable without parsing text.
        const { message, code, details } = await extractApiError(
          response,
          `Failed to search available numbers: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }

      const body = await response.json();
      return body.data;
    },
  };

  phoneNumberOrders = {
    create: async (phoneNumbers: string[]): Promise<NumberOrder> => {
      const response = await this.fetchApi('/v1/phone-number-orders', {
        method: 'POST',
        body: JSON.stringify({ phone_numbers: phoneNumbers }),
      });
      if (!response.ok) {
        // Same conflicts as portOrders.create — the account's phone-number cap
        // and numbers already claimed — so callers need the `code` to say
        // which, not a message with the raw response body appended.
        const { message, code, details } = await extractApiError(
          response,
          `Failed to create phone number order: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    retrieve: async (orderId: string): Promise<NumberOrder> => {
      const response = await this.fetchApi(`/v1/phone-number-orders/${orderId}`);
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to get phone number order: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    list: async (options?: {
      limit?: number;
      status?: string;
      order_type?: string;
    }): Promise<PaginatedResponse<NumberOrder>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      if (options?.status) params.set('status', options.status);
      if (options?.order_type) params.set('order_type', options.order_type);

      const queryString = params.toString();
      const path = queryString
        ? `/v1/phone-number-orders?${queryString}`
        : '/v1/phone-number-orders';

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list number orders: ${response.status} ${errorText}`);
      }
      return response.json();
    },
  };

  hardwareOrders = {
    list: async (): Promise<HardwareOrderList> =>
      this.hardwareOrderRequest('/v1/hardware-orders', undefined, 'Failed to list hardware orders'),
    retrieve: async (orderId: string): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        `/v1/hardware-orders/${encodeURIComponent(orderId)}`,
        undefined,
        'Failed to get hardware order'
      ),
    submitForApproval: async (
      orderId: string,
      params?: HardwareOrderApprovalParams
    ): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        `/v1/hardware-orders/${encodeURIComponent(orderId)}/submit-for-approval`,
        approvalInit(params),
        'Failed to submit hardware order'
      ),
    approve: async (
      orderId: string,
      params?: HardwareOrderApprovalParams
    ): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        `/v1/hardware-orders/${encodeURIComponent(orderId)}/approve`,
        approvalInit(params),
        'Failed to approve hardware order'
      ),
    decline: async (orderId: string, reason: string): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        `/v1/hardware-orders/${encodeURIComponent(orderId)}/decline`,
        { method: 'POST', body: JSON.stringify({ reason }) },
        'Failed to decline hardware order'
      ),
    create: async (request: CreateHardwareOrderRequest): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        '/v1/hardware-orders',
        { method: 'POST', body: JSON.stringify(request) },
        'Failed to create hardware order'
      ),
    update: async (orderId: string, request: UpdateHardwareOrderRequest): Promise<HardwareOrder> =>
      this.hardwareOrderRequest(
        `/v1/hardware-orders/${encodeURIComponent(orderId)}`,
        { method: 'POST', body: JSON.stringify(request) },
        'Failed to update hardware order'
      ),
    del: async (orderId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/hardware-orders/${encodeURIComponent(orderId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          'Failed to delete hardware order'
        );
        throw new ApiError(message, response.status, code, details);
      }
    },
    // Named as in the server SDK, so one endpoint has one name across both.
    shippingQuotes: {
      create: async (orderId: string): Promise<HardwareShippingQuote> =>
        this.hardwareOrderRequest(
          `/v1/hardware-orders/${encodeURIComponent(orderId)}/shipping-quotes`,
          { method: 'POST' },
          'Failed to quote shipping'
        ),
      retrieve: async (orderId: string, quoteId: string): Promise<HardwareShippingQuote> =>
        this.hardwareOrderRequest(
          `/v1/hardware-orders/${encodeURIComponent(orderId)}/shipping-quotes/${encodeURIComponent(quoteId)}`,
          undefined,
          'Failed to get shipping quote'
        ),
    },
  };

  hardwareCatalog = {
    list: async (): Promise<HardwareCatalogList> =>
      this.hardwareOrderRequest('/v1/catalog', undefined, 'Failed to list hardware catalog'),
  };

  private async hardwareOrderRequest<T>(
    path: string,
    init: RequestInit | undefined,
    fallback: string
  ): Promise<T> {
    const response = await this.fetchApi(path, init);
    if (!response.ok) {
      const { message, code, details } = await extractApiError(response, fallback);
      throw new ApiError(message, response.status, code, details);
    }
    return response.json();
  }

  portOrders = {
    create: async (request: CreatePortOrderRequest): Promise<PortOrder> => {
      const response = await this.fetchApi('/v1/port-orders', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        // Throws an {@link ApiError} rather than a bare Error: this is where the
        // conflicts land — the account's phone-number cap, and numbers that are
        // already claimed — and a caller needs the `code` to say which, and the
        // `details` to mark the numbers it names. Raw response text carries
        // neither without re-parsing the envelope.
        const { message, code, details } = await extractApiError(
          response,
          `Failed to create port order: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    retrieve: async (orderId: string): Promise<PortOrder> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get port order: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: {
      limit?: number;
      status?: string;
    }): Promise<PaginatedResponse<PortOrder>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      if (options?.status) params.set('status', options.status);

      const queryString = params.toString();
      const path = queryString ? `/v1/port-orders?${queryString}` : '/v1/port-orders';

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list port orders: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    approve: async (orderId: string, request: ApprovePortOrderRequest): Promise<PortOrder> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/approve`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to approve port order: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    submit: async (orderId: string): Promise<PortOrder> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/submit`, {
        method: 'POST',
      });
      if (!response.ok) {
        // Carry the API's stable `code` and message so callers can render their
        // own localized reason (e.g. an invalid port date the user can fix and
        // resubmit) instead of the raw response body.
        const { message, code, details } = await extractApiError(
          response,
          `Failed to submit port order: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    cancel: async (orderId: string): Promise<PortOrder> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/cancel`, {
        method: 'POST',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to cancel port order: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    checkEligibility: async (phoneNumbers: string[]): Promise<PortEligibilityResult> => {
      const response = await this.fetchApi('/v1/port-in-eligibility', {
        method: 'POST',
        body: JSON.stringify({ phone_numbers: phoneNumbers }),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to check port eligibility: ${response.status} ${errorText}`);
      }
      // Normalize both arrays at the boundary so PortEligibilityResult's
      // non-optional typing holds for every consumer — including older SDKs
      // pinned against an API that predates the always-serialize fix.
      const raw = (await response.json()) as PortEligibilityResult;
      return {
        ...raw,
        portable_numbers: raw.portable_numbers ?? [],
        non_portable_numbers: raw.non_portable_numbers ?? [],
      };
    },
    uploadCSR: async (orderId: string, file: File): Promise<void> => {
      const formData = new FormData();
      formData.append('file', file);
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/csr`, {
        method: 'POST',
        body: formData,
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to upload CSR: ${response.status} ${errorText}`);
      }
    },
    uploadBillCopy: async (orderId: string, file: File): Promise<void> => {
      const formData = new FormData();
      formData.append('file', file);
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/bill-copy`, {
        method: 'POST',
        body: formData,
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to upload bill copy: ${response.status} ${errorText}`);
      }
    },
    downloadCSR: async (orderId: string): Promise<Blob> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/csr`, {
        method: 'GET',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to download CSR: ${response.status} ${errorText}`);
      }
      return response.blob();
    },
    downloadBillCopy: async (orderId: string): Promise<Blob> => {
      const response = await this.fetchApi(`/v1/port-orders/${orderId}/bill-copy`, {
        method: 'GET',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to download bill copy: ${response.status} ${errorText}`);
      }
      return response.blob();
    },
  };

  audioClips = {
    list: async (): Promise<NamedResource[]> => {
      const response = await this.fetchApi('/v1/audio_clips');
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list audio clips: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: NamedResource) => ({ id: r.id, name: r.name }));
    },
  };

  dialPlans = {
    retrieve: async (dialPlanId: string): Promise<DialPlanData> => {
      const response = await this.fetchApi(`/v1/dialplans/${dialPlanId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get dial plan: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: { limit?: number; expand?: string[] }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString ? `/v1/dialplans?${queryString}` : '/v1/dialplans';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list dial plans: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: Record<string, unknown>) => ({
        id: r.id as string,
        name: r.name as string,
        extension_number: (r.extensions as { data?: Array<{ number?: string }> })?.data?.[0]
          ?.number,
      }));
    },
    create: async (data: Record<string, unknown>): Promise<DialPlanData> => {
      const response = await this.fetchApi('/v1/dialplans', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errorData.error ?? `Failed to create dial plan: ${response.status}`);
      }
      return response.json();
    },
    update: async (dialPlanId: string, data: Record<string, unknown>): Promise<DialPlanData> => {
      const response = await this.fetchApi(`/v1/dialplans/${dialPlanId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errorData.error ?? `Failed to update dial plan: ${response.status}`);
      }
      return response.json();
    },
  };

  schedules = {
    retrieve: async (scheduleId: string): Promise<NamedResource> => {
      const response = await this.fetchApi(`/v1/schedules/${scheduleId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get schedule: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return { id: data.id, name: data.name };
    },
    list: async (options?: { limit?: number }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      const queryString = params.toString();
      const path = queryString ? `/v1/schedules?${queryString}` : '/v1/schedules';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list schedules: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: NamedResource) => ({ id: r.id, name: r.name }));
    },
  };

  ringGroups = {
    list: async (options?: { limit?: number; expand?: string[] }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString ? `/v1/ring_groups?${queryString}` : '/v1/ring_groups';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list ring groups: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: Record<string, unknown>) => ({
        id: r.id as string,
        name: r.name as string,
        extension_number: (r.extensions as { data?: Array<{ number?: string }> })?.data?.[0]
          ?.number,
      }));
    },
  };

  queues = {
    list: async (options?: { limit?: number; expand?: string[] }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString ? `/v1/queues?${queryString}` : '/v1/queues';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list queues: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: Record<string, unknown>) => ({
        id: r.id as string,
        name: r.name as string,
        extension_number: (r.extensions as { data?: Array<{ number?: string }> })?.data?.[0]
          ?.number,
      }));
    },
  };

  voiceApps = {
    list: async (options?: { limit?: number; expand?: string[] }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString ? `/v1/voice-apps?${queryString}` : '/v1/voice-apps';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list voice apps: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: Record<string, unknown>) => ({
        id: r.id as string,
        name: r.name as string,
        extension_number: (r.extensions as { data?: Array<{ number?: string }> })?.data?.[0]
          ?.number,
      }));
    },
  };

  aiAgents = {
    list: async (options?: { limit?: number }): Promise<AIAgent[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      const queryString = params.toString();
      const path = queryString ? `/v1/ai-agents?${queryString}` : '/v1/ai-agents';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to list AI agents: ${response.status} ${errorText}`,
          response.status
        );
      }
      const data = await response.json();
      return (data.data ?? []) as AIAgent[];
    },
    retrieve: async (aiAgentId: string): Promise<AIAgent> => {
      const response = await this.fetchApi(`/v1/ai-agents/${aiAgentId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to get AI agent: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },
    update: async (aiAgentId: string, data: UpdateAIAgentRequest): Promise<AIAgent> => {
      const response = await this.fetchApi(`/v1/ai-agents/${aiAgentId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new ApiError(
          `Failed to update AI agent: ${response.status} ${errorText}`,
          response.status
        );
      }
      return response.json();
    },
  };

  sharedVoicemailBoxes = {
    list: async (options?: { limit?: number }): Promise<NamedResource[]> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', String(options.limit));
      const queryString = params.toString();
      const path = queryString
        ? `/v1/shared_voicemail_boxes?${queryString}`
        : '/v1/shared_voicemail_boxes';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list shared voicemail boxes: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      return (data.data ?? []).map((r: NamedResource) => ({ id: r.id, name: r.name }));
    },
  };

  extensions = {
    list: async (options?: { target?: string; limit?: number }): Promise<Extension[]> => {
      const params = new URLSearchParams();
      params.set('limit', String(options?.limit ?? 100));
      if (options?.target) {
        params.set('target', options.target);
      }

      const path = `/v1/extensions?${params.toString()}`;

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list extensions: ${response.status} ${errorText}`);
      }

      const data: ExtensionListResponse = await response.json();
      return data.data ?? [];
    },
    create: async (request: CreateExtensionRequest): Promise<Extension> => {
      const response = await this.fetchApi('/v1/extensions', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create extension: ${response.status} ${errorText}`);
      }
      return response.json();
    },
  };

  deskphones = {
    create: async (data: CreateDeskphoneRequest): Promise<ProvisionedDevice> => {
      const response = await this.fetchApi('/v1/deskphones', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create deskphone: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    update: async (id: string, data: UpdateDeskphoneRequest): Promise<ProvisionedDevice> => {
      const response = await this.fetchApi(`/v1/deskphones/${id}`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update deskphone: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    del: async (id: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/deskphones/${id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete deskphone: ${response.status} ${errorText}`);
      }
    },
    lines: {
      create: async (
        deskphoneId: string,
        data: CreateDeskphoneLineRequest
      ): Promise<DeviceLine> => {
        const response = await this.fetchApi(`/v1/deskphones/${deskphoneId}/lines`, {
          method: 'POST',
          body: JSON.stringify(data),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to create deskphone line: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      list: async (deskphoneId: string): Promise<DeviceLine[]> => {
        const response = await this.fetchApi(`/v1/deskphones/${deskphoneId}/lines`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list deskphone lines: ${response.status} ${errorText}`);
        }
        const data = await response.json();
        return data.data ?? [];
      },
      update: async (
        deskphoneId: string,
        lineId: string,
        data: UpdateDeskphoneLineRequest
      ): Promise<DeviceLine> => {
        const response = await this.fetchApi(`/v1/deskphones/${deskphoneId}/lines/${lineId}`, {
          method: 'POST',
          body: JSON.stringify(data),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to update deskphone line: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      del: async (deskphoneId: string, lineId: string): Promise<void> => {
        const response = await this.fetchApi(`/v1/deskphones/${deskphoneId}/lines/${lineId}`, {
          method: 'DELETE',
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to delete deskphone line: ${response.status} ${errorText}`);
        }
      },
    },
    provisioningEvents: {
      list: async (
        deskphoneId: string,
        options?: ProvisioningEventListOptions
      ): Promise<ProvisioningEvent[]> => {
        const params = new URLSearchParams();
        if (options?.limit) {
          params.set('limit', options.limit.toString());
        }
        if (options?.from) {
          params.set('from', options.from);
        }
        if (options?.to) {
          params.set('to', options.to);
        }

        const queryString = params.toString();
        const path = queryString
          ? `/v1/deskphones/${deskphoneId}/events?${queryString}`
          : `/v1/deskphones/${deskphoneId}/events`;

        const response = await this.fetchApi(path);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list provisioning events: ${response.status} ${errorText}`);
        }

        const data = await response.json();
        return data.data ?? [];
      },
    },
  };

  devices = {
    create: async (request: CreateDeviceRequest): Promise<CreateDeviceResponse> => {
      const response = await this.fetchApi('/v1/devices', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create device: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retrieve: async (id: string): Promise<Device> => {
      const response = await this.fetchApi(`/v1/devices/${id}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get device: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: DeviceListOptions): Promise<Device[]> => {
      const params = new URLSearchParams();
      if (options?.limit) {
        params.set('limit', options.limit.toString());
      }
      if (options?.type) {
        params.set('type', options.type);
      }
      if (options?.registration_status) {
        params.set('registration_status', options.registration_status);
      }
      for (const e of options?.expand ?? []) {
        params.append('expand[]', e);
      }

      const queryString = params.toString();
      const path = queryString ? `/v1/devices?${queryString}` : '/v1/devices';

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list devices: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      return data.data ?? [];
    },
    update: async (id: string, request: UpdateDeviceRequest): Promise<Device> => {
      const response = await this.fetchApi(`/v1/devices/${id}`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update device: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retrieveZeroTouch: async (id: string): Promise<DeviceZeroTouch> => {
      const response = await this.fetchApi(`/v1/devices/${id}/zero-touch`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to retrieve device zero-touch: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    listButtons: async (id: string): Promise<PaginatedResponse<MaterializedButton>> => {
      const response = await this.fetchApi(`/v1/devices/${id}/buttons`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list device buttons: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    listCompatibleButtonTemplates: async (
      id: string,
      options?: CursorListOptions
    ): Promise<PaginatedResponse<ButtonTemplate>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', options.limit.toString());
      if (options?.page) params.set('page', options.page);
      const queryString = params.toString();
      const path = queryString
        ? `/v1/devices/${id}/compatible_button_templates?${queryString}`
        : `/v1/devices/${id}/compatible_button_templates`;
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `Failed to list compatible button templates: ${response.status} ${errorText}`
        );
      }
      return response.json();
    },
    listButtonOverrides: async (
      id: string,
      options?: CursorListOptions
    ): Promise<PaginatedResponse<DeviceButtonOverride>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', options.limit.toString());
      if (options?.page) params.set('page', options.page);
      const queryString = params.toString();
      const path = queryString
        ? `/v1/devices/${id}/button_overrides?${queryString}`
        : `/v1/devices/${id}/button_overrides`;
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list device button overrides: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    createButtonOverride: async (
      id: string,
      request: CreateDeviceButtonOverrideRequest
    ): Promise<DeviceButtonOverride> => {
      const response = await this.fetchApi(`/v1/devices/${id}/button_overrides`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create device button override: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    deleteButtonOverride: async (id: string, overrideId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/devices/${id}/button_overrides/${overrideId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete device button override: ${response.status} ${errorText}`);
      }
    },
    users: {
      create: async (
        deviceId: string,
        request: AssignDeviceUserRequest
      ): Promise<DeviceUserAssignment> => {
        const response = await this.fetchApi(`/v1/devices/${deviceId}/users`, {
          method: 'POST',
          body: JSON.stringify(request),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to assign user to device: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      list: async (deviceId: string): Promise<DeviceUserAssignment[]> => {
        const response = await this.fetchApi(`/v1/devices/${deviceId}/users`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list device users: ${response.status} ${errorText}`);
        }
        const data = await response.json();
        return data.data ?? [];
      },
      del: async (deviceId: string, userId: string): Promise<void> => {
        const response = await this.fetchApi(`/v1/devices/${deviceId}/users/${userId}`, {
          method: 'DELETE',
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to remove user from device: ${response.status} ${errorText}`);
        }
      },
    },
  };

  buttonTemplates = {
    create: async (
      request: CreateButtonTemplateRequest,
      options?: { expand?: Array<'buttons'> }
    ): Promise<ButtonTemplateWithDetails> => {
      const params = new URLSearchParams();
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString ? `/v1/button_templates?${queryString}` : '/v1/button_templates';
      const response = await this.fetchApi(path, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create button template: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retrieve: async (
      templateId: string,
      options?: { for_device?: string; expand?: Array<'buttons'> }
    ): Promise<ButtonTemplateWithDetails> => {
      const params = new URLSearchParams();
      if (options?.for_device) params.set('for_device', options.for_device);
      for (const e of options?.expand ?? []) params.append('expand[]', e);
      const queryString = params.toString();
      const path = queryString
        ? `/v1/button_templates/${templateId}?${queryString}`
        : `/v1/button_templates/${templateId}`;
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get button template: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: CursorListOptions): Promise<PaginatedResponse<ButtonTemplate>> => {
      const params = new URLSearchParams();
      if (options?.limit) params.set('limit', options.limit.toString());
      if (options?.page) params.set('page', options.page);
      const queryString = params.toString();
      const path = queryString ? `/v1/button_templates?${queryString}` : '/v1/button_templates';
      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list button templates: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    update: async (
      templateId: string,
      request: UpdateButtonTemplateRequest
    ): Promise<ButtonTemplate> => {
      const response = await this.fetchApi(`/v1/button_templates/${templateId}`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update button template: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    del: async (templateId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/button_templates/${templateId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete button template: ${response.status} ${errorText}`);
      }
    },
    buttons: {
      list: async (
        templateId: string,
        options?: CursorListOptions
      ): Promise<PaginatedResponse<TemplateButton>> => {
        const params = new URLSearchParams();
        if (options?.limit) params.set('limit', options.limit.toString());
        if (options?.page) params.set('page', options.page);
        const queryString = params.toString();
        const path = queryString
          ? `/v1/button_templates/${templateId}/buttons?${queryString}`
          : `/v1/button_templates/${templateId}/buttons`;
        const response = await this.fetchApi(path);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list template buttons: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      create: async (
        templateId: string,
        request: CreateTemplateButtonRequest
      ): Promise<TemplateButton> => {
        const response = await this.fetchApi(`/v1/button_templates/${templateId}/buttons`, {
          method: 'POST',
          body: JSON.stringify(request),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to create template button: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      update: async (
        templateId: string,
        buttonId: string,
        request: UpdateTemplateButtonRequest
      ): Promise<TemplateButton> => {
        const response = await this.fetchApi(
          `/v1/button_templates/${templateId}/buttons/${buttonId}`,
          {
            method: 'POST',
            body: JSON.stringify(request),
          }
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to update template button: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      del: async (templateId: string, buttonId: string): Promise<void> => {
        const response = await this.fetchApi(
          `/v1/button_templates/${templateId}/buttons/${buttonId}`,
          { method: 'DELETE' }
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to delete template button: ${response.status} ${errorText}`);
        }
      },
    },
  };

  dectBases = {
    create: async (data: CreateDECTBaseRequest): Promise<DECTBase> => {
      const response = await this.fetchApi('/v1/dect-bases', {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to create DECT base: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retrieve: async (id: string): Promise<DECTBase> => {
      const response = await this.fetchApi(`/v1/dect-bases/${id}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get DECT base: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: DeviceListOptions): Promise<DECTBase[]> => {
      const params = new URLSearchParams();
      if (options?.limit) {
        params.set('limit', options.limit.toString());
      }
      const queryString = params.toString();
      const path = queryString ? `/v1/dect-bases?${queryString}` : '/v1/dect-bases';

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list DECT bases: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      return data.data ?? [];
    },
    update: async (id: string, data: UpdateDECTBaseRequest): Promise<DECTBase> => {
      const response = await this.fetchApi(`/v1/dect-bases/${id}`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update DECT base: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    del: async (id: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/dect-bases/${id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete DECT base: ${response.status} ${errorText}`);
      }
    },
    handsets: {
      create: async (baseId: string, data: CreateDECTHandsetRequest): Promise<DECTHandset> => {
        const response = await this.fetchApi(`/v1/dect-bases/${baseId}/handsets`, {
          method: 'POST',
          body: JSON.stringify(data),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to create DECT handset: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      retrieve: async (baseId: string, handsetId: string): Promise<DECTHandset> => {
        const response = await this.fetchApi(`/v1/dect-bases/${baseId}/handsets/${handsetId}`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to get DECT handset: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      list: async (baseId: string): Promise<DECTHandset[]> => {
        const response = await this.fetchApi(`/v1/dect-bases/${baseId}/handsets`);
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list DECT handsets: ${response.status} ${errorText}`);
        }

        const data = await response.json();
        return data.data ?? [];
      },
      update: async (
        baseId: string,
        handsetId: string,
        data: UpdateDECTHandsetRequest
      ): Promise<DECTHandset> => {
        const response = await this.fetchApi(`/v1/dect-bases/${baseId}/handsets/${handsetId}`, {
          method: 'POST',
          body: JSON.stringify(data),
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to update DECT handset: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      del: async (baseId: string, handsetId: string): Promise<void> => {
        const response = await this.fetchApi(`/v1/dect-bases/${baseId}/handsets/${handsetId}`, {
          method: 'DELETE',
        });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to delete DECT handset: ${response.status} ${errorText}`);
        }
      },
    },
    extensions: {
      create: async (
        baseId: string,
        handsetId: string,
        data: CreateDECTExtensionRequest
      ): Promise<DECTExtension> => {
        const response = await this.fetchApi(
          `/v1/dect-bases/${baseId}/handsets/${handsetId}/extensions`,
          {
            method: 'POST',
            body: JSON.stringify(data),
          }
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to create DECT extension: ${response.status} ${errorText}`);
        }
        return response.json();
      },
      list: async (baseId: string, handsetId: string): Promise<DECTExtension[]> => {
        const response = await this.fetchApi(
          `/v1/dect-bases/${baseId}/handsets/${handsetId}/extensions`
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to list DECT extensions: ${response.status} ${errorText}`);
        }

        const data = await response.json();
        return data.data ?? [];
      },
      del: async (baseId: string, handsetId: string, extensionId: string): Promise<void> => {
        const response = await this.fetchApi(
          `/v1/dect-bases/${baseId}/handsets/${handsetId}/extensions/${extensionId}`,
          {
            method: 'DELETE',
          }
        );
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Failed to delete DECT extension: ${response.status} ${errorText}`);
        }
      },
    },
  };

  account = {
    retrieve: async (): Promise<Account> => {
      const accountId = await this.getAccountId();
      const response = await this.fetchApi(`/v1/accounts/${accountId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get account: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    update: async (request: UpdateAccountRequest): Promise<Account> => {
      const accountId = await this.getAccountId();
      const response = await this.fetchApi(`/v1/accounts/${accountId}`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to update account: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    effectivePricing: {
      /**
       * Retrieve what this account is billed today, plus any agreed change that
       * has not started yet. Read this rather than the agreed pricing whenever
       * you are showing a customer what something costs: a rate change takes
       * effect at the start of the next month, so the agreed rates are not
       * always the ones being charged.
       */
      retrieve: async (): Promise<EffectivePricing> => {
        const accountId = await this.getAccountId();
        const response = await this.fetchApi(`/v1/accounts/${accountId}/effective-pricing`);
        if (!response.ok) {
          const { message, code, details } = await extractApiError(
            response,
            'Failed to get effective pricing:'
          );
          throw new ApiError(message, response.status, code, details);
        }
        return response.json();
      },
    },
    tos: {
      /**
       * Retrieve the current subscription agreement and this account's
       * acceptance state. Pass `expand: ['pricing']` to include the pricing
       * the customer is agreeing to.
       */
      retrieve: async (options?: { expand?: string[] }): Promise<Tos> => {
        const accountId = await this.getAccountId();
        const params = new URLSearchParams();
        for (const e of options?.expand ?? []) params.append('expand[]', e);
        const query = params.toString();
        const path = `/v1/accounts/${accountId}/tos${query ? `?${query}` : ''}`;
        const response = await this.fetchApi(path);
        if (!response.ok) {
          const { message, code, details } = await extractApiError(
            response,
            'Failed to get subscription agreement:'
          );
          throw new ApiError(message, response.status, code, details);
        }
        return response.json();
      },
      /**
       * Record acceptance of the agreement at `version` for this account. The
       * server snapshots the account's pricing and derives the capture method
       * from the session. Throws an {@link ApiError} on a stale version (409)
       * or when pricing has not been set (422) so callers can branch on
       * `error.status`. Pass the checkboxes the customer ticked in
       * `acknowledgments`; the Canadian agreement is refused (400) without all
       * of them.
       */
      accept: async (version: string, options?: TosAcceptOptions): Promise<Tos> => {
        const accountId = await this.getAccountId();
        const acknowledgments = options?.acknowledgments;
        const response = await this.fetchApi(`/v1/accounts/${accountId}/tos`, {
          method: 'POST',
          body: JSON.stringify(acknowledgments ? { version, acknowledgments } : { version }),
        });
        if (!response.ok) {
          const { message, code, details } = await extractApiError(
            response,
            'Failed to accept subscription agreement:'
          );
          throw new ApiError(message, response.status, code, details);
        }
        return response.json();
      },
    },
  };

  admin = {
    users: {
      // Reads every page: the list is newest-first, so the owner, usually the
      // oldest administrator, is the one a single page would drop.
      list: async (options?: { limit?: number; expand?: string[] }): Promise<AdminUser[]> => {
        const params = new URLSearchParams();
        params.set('limit', String(options?.limit ?? 100));
        for (const e of options?.expand ?? []) params.append('expand[]', e);

        return this.fetchAllPages<AdminUser>(async () => {
          const response = await this.fetchApi(`/v1/admin/users?${params.toString()}`);
          if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Failed to list admin users: ${response.status} ${errorText}`);
          }
          return response.json();
        });
      },
    },
  };

  users = {
    create: async (request: CreateUserRequest): Promise<OnboardingUser> => {
      const response = await this.fetchApi('/v1/users', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        if (response.status === 409) {
          throw new Error('A user with this email already exists');
        }
        const errorText = await response.text();
        throw new Error(`Failed to create user: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (options?: { limit?: number; expand?: string[] }): Promise<OnboardingUser[]> => {
      const params = new URLSearchParams();
      params.set('limit', String(options?.limit ?? 100));
      for (const e of options?.expand ?? []) params.append('expand[]', e);

      const path = `/v1/users?${params.toString()}`;

      const response = await this.fetchApi(path);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list users: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      return data.data ?? [];
    },
    del: async (userId: string): Promise<void> => {
      const response = await this.fetchApi(`/v1/users/${userId}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to delete user: ${response.status} ${errorText}`);
      }
    },
  };

  locations = {
    create: async (request: CreateLocationRequest): Promise<OnboardingLocation> => {
      const response = await this.fetchApi('/v1/locations', {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to create location: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    retrieve: async (locationId: string): Promise<OnboardingLocation> => {
      const response = await this.fetchApi(`/v1/locations/${locationId}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get location: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    list: async (): Promise<OnboardingLocation[]> => {
      const response = await this.fetchApi('/v1/locations?limit=100');
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to list locations: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      return data.data ?? [];
    },
    update: async (
      locationId: string,
      request: UpdateLocationRequest
    ): Promise<OnboardingLocation> => {
      const response = await this.fetchApi(`/v1/locations/${locationId}`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      if (!response.ok) {
        const { message, code, details } = await extractApiError(
          response,
          `Failed to update location: ${response.status}`
        );
        throw new ApiError(message, response.status, code, details);
      }
      return response.json();
    },
    // NEXT MAJOR: delete validateE911 and provisionE911 (and E911ValidationResult).
    // E911 registration is automatic; provision-e911 is a no-op that returns the
    // location, and neither route is in the public API spec any more.
    validateE911: async (locationId: string): Promise<E911ValidationResult> => {
      const response = await this.fetchApi(`/v1/locations/${locationId}/validate-e911`, {
        method: 'POST',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to validate E911 address: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    provisionE911: async (locationId: string): Promise<OnboardingLocation> => {
      const response = await this.fetchApi(`/v1/locations/${locationId}/provision-e911`, {
        method: 'POST',
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to provision E911: ${response.status} ${errorText}`);
      }
      return response.json();
    },
  };

  addresses = {
    suggest: async (query: string, country?: string): Promise<AddressSuggestion[]> => {
      const params = new URLSearchParams({ query });
      if (country) params.set('country', country);

      const response = await this.fetchBffApi(`/bff/v1/address-suggestions?${params}`);
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to suggest addresses: ${response.status} ${errorText}`);
      }

      const data = await response.json();
      return data.suggestions;
    },
    getPlaceDetails: async (placeId: string): Promise<ResolvedAddress> => {
      const response = await this.fetchBffApi(
        `/bff/v1/address-suggestions/${encodeURIComponent(placeId)}`
      );
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to get place details: ${response.status} ${errorText}`);
      }
      return response.json();
    },
  };

  // ===========================================================================
  // Non-resource methods
  // ===========================================================================

  /**
   * Resolve a routing target TypeID to its type, display name, and how long it
   * rings a caller on its own — see `timeout_seconds` on the return.
   */
  async resolveRoutingTarget(
    target: string,
    options?: { refresh?: boolean }
  ): Promise<{
    id: string;
    name: string | null;
    type: RoutingTargetType;
    extension_number?: string | null;
    timeout_seconds?: number | null;
  } | null> {
    const cached = this.routingTargetCache.get(target);
    if (cached && !options?.refresh) return cached;

    let promise = this._fetchRoutingTarget(target);
    // A failed fetch resolves to null; on a refresh, keep the entry it would
    // otherwise replace rather than cache a transient failure.
    if (cached) promise = promise.then((fresh) => fresh ?? cached);
    this.routingTargetCache.set(target, promise);
    return promise;
  }

  private async _fetchRoutingTarget(target: string): Promise<{
    id: string;
    name: string | null;
    type: RoutingTargetType;
    extension_number?: string | null;
    timeout_seconds?: number | null;
  } | null> {
    const prefixMap = ROUTING_TARGET_TYPES;

    const lastUnderscore = target.lastIndexOf('_');
    if (lastUnderscore < 1) return null;

    const prefix = target.substring(0, lastUnderscore);
    const config = prefixMap[prefix];
    if (!config) return null;

    try {
      const response = await this.fetchApi(`${config.path}/${target}?expand[]=extensions`);
      if (!response.ok) return null;
      const data = await response.json();
      const ext = data.extensions?.data?.[0]?.number ?? null;
      return {
        id: target,
        name: data.name ?? null,
        type: config.type,
        extension_number: ext,
        timeout_seconds: ownRingSeconds(config.type, data),
      };
    } catch {
      return null;
    }
  }

  /**
   * List all selectable inbound-routing targets for the current account.
   *
   * "Routing target" is not a first-class resource — this fans out over the
   * underlying resource lists and merges them into one flat list whose `id`
   * values are exactly what `phoneNumbers.updateRoute` accepts. A list that
   * fails (e.g. a resource the session isn't scoped for) is skipped rather
   * than failing the whole aggregation.
   */
  async routingTargets(): Promise<RoutingTarget[]> {
    const sources: Array<{
      type: RoutingTargetType;
      list: () => Promise<
        Array<{ id: string; name?: string | null; extension_number?: string | null }>
      >;
    }> = [
      // Pass limit explicitly on every source: the underlying list methods
      // otherwise fall back to the API's default page size (10), which would
      // silently drop the 11th+ target of any type from the picker.
      {
        type: 'user',
        list: () =>
          this.users.list({ limit: 100, expand: ['extensions'] }).then((users) =>
            users.map((u) => ({
              id: u.id,
              name: u.name,
              extension_number: u.extensions?.data?.[0]?.number ?? null,
            }))
          ),
      },
      {
        type: 'dial_plan',
        list: () => this.dialPlans.list({ limit: 100, expand: ['extensions'] }),
      },
      {
        type: 'voice_app',
        list: () => this.voiceApps.list({ limit: 100, expand: ['extensions'] }),
      },
      {
        type: 'ring_group',
        list: () => this.ringGroups.list({ limit: 100, expand: ['extensions'] }),
      },
      { type: 'queue', list: () => this.queues.list({ limit: 100, expand: ['extensions'] }) },
      { type: 'shared_voicemail', list: () => this.sharedVoicemailBoxes.list({ limit: 100 }) },
    ];

    const results = await Promise.all(
      sources.map(async ({ type, list }) => {
        try {
          const items = await list();
          return items.map((item): RoutingTarget => ({
            id: item.id,
            name: item.name ?? '',
            type,
            extension_number: item.extension_number ?? null,
          }));
        } catch {
          return [];
        }
      })
    );

    return results.flat();
  }

  /**
   * Fetch all pages of a paginated list endpoint, following next_page_url links.
   */
  async fetchAllPages<T>(
    fetchFn: (opts: { limit: number }) => Promise<PaginatedResponse<T>>
  ): Promise<T[]> {
    const allData: T[] = [];
    const MAX_PAGES = 100;
    let pages = 0;
    let response = await fetchFn({ limit: 100 });
    allData.push(...response.data);

    while (response.next_page_url && ++pages < MAX_PAGES) {
      const nextResponse = await this.fetchApi(response.next_page_url);
      if (!nextResponse.ok) break;
      response = await nextResponse.json();
      allData.push(...response.data);
    }

    return allData;
  }

  /**
   * Create a new component
   */
  create<T extends ComponentTagName>(tagName: T): ComponentElement[T] {
    const htmlName = `dialstack-${tagName}`;
    const element = document.createElement(htmlName) as ComponentElement[T];

    // Set instance on the component (will be queued if not ready)
    if ('setInstance' in element && typeof element.setInstance === 'function') {
      // Queue the setInstance call until session is ready
      this.getClientSecret().then(() => {
        element.setInstance(this);
      });
    }

    this.components.add(element);
    return element;
  }

  /**
   * Register an arbitrary host element to receive appearance-update events.
   * Used by React-only SDK components (e.g. DialPlan, OnboardingPortal) that
   * aren't backed by a custom element created via `create()`.
   *
   * Note: the element joins the same `this.components` set that custom
   * elements use, so it will also receive `dialstack-logout` events and be
   * cleared on logout (see `logout()`). Detached targets created by
   * `useAppearance` ignore logout, so this is harmless today — but anything
   * dispatched to `this.components` in the future will reach these targets
   * too.
   */
  addAppearanceTarget(element: HTMLElement): void {
    this.components.add(element);
  }

  /**
   * Unregister a host element previously passed to addAppearanceTarget().
   */
  removeAppearanceTarget(element: HTMLElement): void {
    this.components.delete(element);
  }

  /**
   * Update appearance for all components
   */
  update(updateOptions: UpdateOptions): void {
    this.appearance = updateOptions.appearance;

    // Dispatch custom event to all components
    this.components.forEach((component) => {
      component.dispatchEvent(
        new CustomEvent('dialstack-appearance-update', {
          detail: { appearance: this.appearance },
        })
      );
    });
  }

  /**
   * Subscribe to call events
   */
  on<K extends keyof CallEventMap>(event: K, handler: CallEventHandler<CallEventMap[K]>): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(handler as CallEventHandler<unknown>);

    // Lazy connect: start SSE on first listener
    if (!this.eventStreamController && !this.eventStreamReplaced) {
      this.connectEventStream();
    }
  }

  /**
   * Unsubscribe from call events
   */
  off<K extends keyof CallEventMap>(event: K, handler?: CallEventHandler<CallEventMap[K]>): void {
    const listeners = this.eventListeners.get(event);
    if (!listeners) return;

    if (handler) {
      listeners.delete(handler as CallEventHandler<unknown>);
    } else {
      listeners.clear();
    }

    // Disconnect SSE if no listeners remain
    if (this.hasNoListeners()) {
      this.disconnectEventStream();
      this.eventStreamReplaced = false;
    }
  }

  /**
   * Check if there are any event listeners
   */
  private hasNoListeners(): boolean {
    for (const listeners of this.eventListeners.values()) {
      if (listeners.size > 0) return false;
    }
    return true;
  }

  /**
   * Emit an event to all registered handlers
   */
  private emit<K extends keyof CallEventMap>(event: K, data: CallEventMap[K]): void {
    const listeners = this.eventListeners.get(event);
    if (!listeners) return;

    listeners.forEach((handler) => {
      try {
        handler(data);
      } catch (error) {
        console.error(`DialStack: Error in ${event} handler:`, error);
      }
    });
  }

  /**
   * Connect to SSE endpoint for real-time events using fetch + ReadableStream
   * This allows proper Authorization headers (EventSource doesn't support custom headers)
   */
  private async connectEventStream(): Promise<void> {
    // Cancel any pending reconnect
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }

    // Claim the stream before the first await: on() checks the controller to
    // decide whether to connect, and off() aborts it to cancel. Set after the
    // await, a second on() in the same tick opened a second stream, and an
    // off() in between had nothing to abort and leaked one. Aborting the
    // previous controller means no claim can orphan a live stream.
    this.eventStreamController?.abort();
    const controller = new AbortController();
    this.eventStreamController = controller;
    // Checked after every await: a connect that off() cancelled, or that a
    // newer connect replaced, must not touch shared state or reconnect.
    const superseded = () => this.eventStreamController !== controller;

    try {
      const clientSecret = await this.getClientSecret();
      if (superseded()) return;

      const response = await fetch(`${this.apiUrl}/v1/events`, {
        headers: {
          Authorization: `Bearer ${clientSecret}`,
          Accept: 'text/event-stream',
          [CLIENT_HEADER]: this.clientInfo.header(),
        },
        signal: controller.signal,
      });
      if (superseded()) return;

      if (!response.ok) {
        // 401/403 means the client secret was rejected (expired or revoked),
        // not a transient drop. Reconnecting with the same secret would loop
        // forever, one failed request per attempt — so refresh the session
        // instead, and give up after a few consecutive auth failures.
        if (response.status === 401 || response.status === 403) {
          this.handleStreamAuthFailure(response.status);
          return;
        }
        throw new Error(`SSE connection failed: ${response.status}`);
      }

      this.authStreamFailures = 0;

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('No response body');
      }

      const decoder = new TextDecoder();
      let buffer = '';

      // Read the stream until done or aborted
      let done = false;
      while (!done) {
        const result = await reader.read();
        if (superseded()) return;
        done = result.done;
        const value = result.value;

        if (done) {
          // Stream closed by server, reconnect
          this.scheduleReconnect();
          continue;
        }

        buffer += decoder.decode(value, { stream: true });

        // Process complete events (separated by double newlines)
        const events = buffer.split('\n\n');
        buffer = events.pop() || ''; // Keep incomplete event in buffer

        for (const eventText of events) {
          if (/^event: replaced$/m.test(eventText)) {
            this.stopReplacedEventStream();
            return;
          }
          // The server sends `connected` the moment it accepts the stream, so
          // only what follows (a heartbeat every 5s, or an event) shows the
          // stream is healthy. Resetting the backoff on acceptance made a
          // stream that was accepted and dropped right away reconnect every
          // second forever.
          if (!/^event: connected$/m.test(eventText)) {
            this.reconnectAttempts = 0;
          }
          this.parseAndEmitEvent(eventText);
        }
      }
    } catch (error) {
      if (superseded()) {
        // Intentional disconnect, don't reconnect
        return;
      }
      console.error('DialStack: SSE connection error:', error);
      this.scheduleReconnect();
    }
  }

  /**
   * Stop for good: a newer stream of the same user took this one's place, and
   * reconnecting would replace it in turn.
   */
  private stopReplacedEventStream(): void {
    console.error(
      'DialStack: event stream replaced by a newer one for this user; not reconnecting. ' +
        'Remove all listeners and add one again to reconnect.'
    );
    this.eventStreamReplaced = true;
    this.disconnectEventStream();
  }

  /**
   * Parse SSE event text and emit to listeners
   */
  private parseAndEmitEvent(eventText: string): void {
    const lines = eventText.split('\n');
    let eventType = '';
    let data = '';

    for (const line of lines) {
      if (line.startsWith('event: ')) {
        eventType = line.slice(7);
      } else if (line.startsWith('data: ')) {
        data = line.slice(6);
      }
    }

    if (eventType === 'call.incoming' && data) {
      try {
        const rawData = JSON.parse(data);
        const event: IncomingCallEvent = {
          from_number: rawData.from_number,
          from_name: rawData.from_name ?? null,
          to_number: rawData.to_number,
          caller_verification: rawData.caller_verification ?? null,
          timestamp: new Date(rawData.timestamp),
        };
        if (rawData.user_id) {
          event.user_id = rawData.user_id;
        }
        this.emit('call.incoming', event);
      } catch (error) {
        console.error('DialStack: Failed to parse call.incoming event:', error);
      }
    } else if (eventType === 'call.ringing' && data) {
      try {
        const rawData = JSON.parse(data);
        const event: RingingCallEvent = {
          call_id: rawData.call_id,
          user: rawData.user,
          from_number: rawData.from_number,
          from_name: rawData.from_name ?? null,
          to_number: rawData.to_number,
          caller_verification: rawData.caller_verification ?? null,
          ringing_at: new Date(rawData.ringing_at),
          timestamp: new Date(rawData.timestamp),
        };
        if (rawData.direction) {
          event.direction = rawData.direction;
        }
        this.emit('call.ringing', event);
      } catch (error) {
        console.error('DialStack: Failed to parse call.ringing event:', error);
      }
    }
    // Ignore 'connected' and other events
  }

  /**
   * Handle a 401/403 from the event stream. The session secret is dead, so
   * drop the cached session — the next reconnect's getClientSecret() will
   * re-run fetchClientSecret to obtain a fresh one. After
   * MAX_STREAM_AUTH_FAILURES consecutive auth failures, stop reconnecting so a
   * permanently-invalid credential can't hammer the API indefinitely.
   */
  private handleStreamAuthFailure(status: number): void {
    this.authStreamFailures++;

    if (this.authStreamFailures > MAX_STREAM_AUTH_FAILURES) {
      console.error(
        `DialStack: event stream authentication failed (${status}) ` +
          `${this.authStreamFailures} times; giving up. ` +
          'Verify that fetchClientSecret returns a currently-valid client secret.'
      );
      // Fully wind down the dead session. Without clearing refreshTimeoutId the
      // background scheduleRefresh() timer (re-armed by each reconnect's
      // getClientSecret → startSession) would keep firing, re-invoking
      // fetchClientSecret and re-caching the rejected secret long after the
      // stream gave up. Clearing the cached session too means the next
      // resubscribe or API call re-establishes from scratch. (The no-listener
      // off() path deliberately leaves refresh running, so we wind down here
      // rather than in disconnectEventStream().)
      if (this.refreshTimeoutId) {
        clearTimeout(this.refreshTimeoutId);
        this.refreshTimeoutId = null;
      }
      this.invalidateSession();
      this.disconnectEventStream();
      return;
    }

    // Invalidate the dead session so the reconnect fetches a fresh secret.
    this.invalidateSession();
    this.scheduleReconnect();
  }

  /**
   * Schedule reconnection with exponential backoff
   */
  private scheduleReconnect(): void {
    if (this.hasNoListeners()) {
      // No listeners, don't reconnect
      return;
    }

    // Exponential backoff: 1s, 2s, 4s, 8s, max 30s
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    this.reconnectAttempts++;

    console.log(`DialStack: Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);

    this.reconnectTimeoutId = setTimeout(() => {
      this.connectEventStream();
    }, delay);
  }

  /**
   * Disconnect event stream
   */
  private disconnectEventStream(): void {
    if (this.reconnectTimeoutId) {
      clearTimeout(this.reconnectTimeoutId);
      this.reconnectTimeoutId = null;
    }

    if (this.eventStreamController) {
      this.eventStreamController.abort();
      this.eventStreamController = null;
    }

    this.reconnectAttempts = 0;
    this.authStreamFailures = 0;
  }

  /**
   * Log out and clean up
   */
  async logout(): Promise<void> {
    // Clear session data
    this.sessionData = null;
    this.sessionPromise = null;

    // Clear refresh timeout
    if (this.refreshTimeoutId) {
      clearTimeout(this.refreshTimeoutId);
      this.refreshTimeoutId = null;
    }

    // Disconnect SSE and clear event listeners
    this.disconnectEventStream();
    this.eventListeners.clear();
    this.eventStreamReplaced = false;

    // Dispatch logout event to all components
    this.components.forEach((component) => {
      component.dispatchEvent(new CustomEvent('dialstack-logout'));
    });

    // Clear components list
    this.components.clear();
  }

  // ===========================================================================
  // BFF Methods (publishable key auth)
  // ===========================================================================

  /**
   * Make an authenticated BFF API request using the publishable key
   */
  private async fetchBffApi(path: string, options: RequestInit = {}): Promise<Response> {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${this.publishableKey}`);
    headers.set(CLIENT_HEADER, this.clientInfo.header());
    headers.set('Content-Type', 'application/json');

    return fetch(`${this.apiUrl}${path}`, {
      ...options,
      headers,
    });
  }
}

// A location rides in the body; without one the request carries none, as before.
function approvalInit(params?: HardwareOrderApprovalParams): RequestInit {
  return params?.location
    ? { method: 'POST', body: JSON.stringify({ location: params.location }) }
    : { method: 'POST' };
}
