/**
 * DialStack SDK Type Definitions
 *
 * This module re-exports all types from organized domain files.
 * Import from here for convenience:
 *
 * @example
 * ```typescript
 * import type { AppearanceOptions, DialStackInstance, CallLog } from '@dialstack/sdk-js';
 * ```
 */

// Appearance and theming
export type {
  Theme,
  LayoutVariant,
  AppearanceVariables,
  AppearanceOptions,
  UpdateOptions,
  IconString,
  ComponentIcons,
  BaseComponentClasses,
  CallActivityClasses,
  VoicemailsClasses,
  CallLogsClasses,
  CallHistoryClasses,
} from './appearance';

// Callbacks and events
export type {
  LoaderStart,
  LoadError,
  CommonComponentCallbacks,
  VoicemailsCallbacks,
  CallLogsCallbacks,
  // Real-time call events
  CallerVerification,
  IncomingCallEvent,
  RingingCallEvent,
  CallEventType,
  CallEventMap,
  CallEventHandler,
} from './callbacks';

// Component types
export type {
  // Display options
  VoicemailDisplayOptions,
  VoicemailListOptions,
  CallLogDisplayOptions,
  CallHistoryDisplayOptions,
  // Filters and list params
  CallLogFilters,
  CallLogDatePreset,
  CallListParams,
  RangeFilter,
  SentimentFilters,
  // Aggregates
  CallSummaryParams,
  CallSummaryCount,
  CallStatus,
  CallBlockedReason,
  RemoteNumber,
  RemoteNumberListParams,
  TimestampRangeFilter,
  CallSummary,
  SentimentCount,
  VoicemailSummaryParams,
  VoicemailSummary,
  // Behavior options
  VoicemailBehaviorOptions,
  // Row renderers
  VoicemailRowRenderer,
  CallLogRowRenderer,
  // Data models
  CallLog,
  CallLogDID,
  QualityMetricLeg,
  QualityMetricFarEnd,
  TranscriptStatus,
  Transcript,
  TranscriptUtterance,
  VoicemailTranscript,
  SentimentLabel,
  ChannelSentiment,
  Sentiment,
  // Configuration
  PaginationOptions,
  FormattingOptions,
  ComponentConfig,
  // Element interfaces
  BaseComponentElement,
  VoicemailsElement,
  CallLogsElement,
  CallHistoryElement,
  ComponentTagName,
  ComponentElement,
  ScheduleHoursElement,
  ScheduleHolidaysElement,
  SubmitMode,
  // Named by the React AI-agent form, which builds its fields from this shape.
  AIAgentField,
} from './components';

// Phone number ordering types
export type {
  SearchType,
  PhoneNumberType,
  SearchAvailableNumbersOptions,
  AvailablePhoneNumber,
  NumberOrder,
  PhoneNumberOrderErrorEvent,
  PhoneNumberOrderPendingEvent,
  PhoneNumberOrderingClasses,
  PhoneNumberOrderingElement,
} from './phone-number-ordering';

// Number porting types
export type {
  PortOrderAddress,
  PortOrderSubscriber,
  TollFreePortOrderSubscriber,
  PortCarrier,
  PortRejection,
  PortDocumentMeta,
  PortApproval,
  ApprovePortOrderRequest,
  PortOrderStatus,
  PortOrderDetails,
  PortOrder,
  CreatePortOrderRequest,
  PortableNumber,
  NonPortableNumber,
  NonPortabilityReason,
  PortEligibilityResult,
} from './number-porting';

// Phone numbers types
export type {
  PaginatedResponse,
  CursorListOptions,
  DIDItem,
  InboundRouting,
  DIDConfig,
  DirectoryListingType,
  EmergencyLanguage,
  UpdatePhoneNumberRequest,
  SmsPortOutWindow,
  UpdateSmsPortOutRequest,
  PhoneNumberStatus,
  PhoneNumberItem,
  PhoneNumberRowSection,
  PhoneNumberRowClickEvent,
  PhoneNumbersClasses,
  PhoneNumbersElement,
} from './phone-numbers';

// Schedule types
export type {
  HolidayCountry,
  HolidayKey,
  NamedHoliday,
  OneOffHoliday,
  Schedule,
  ScheduleHold,
  ScheduleHoliday,
  ScheduleUpdateParams,
  TimeRange,
} from './schedule';

// AI agent types
export type {
  AIAgent,
  AIAgentExtensionAvailabilityResult,
  AIAgentFormValues,
  AIAgentHostCreateResult,
  AIAgentHostSubmitPayload,
  FAQItem,
  SchedulingConfig,
  UpdateAIAgentRequest,
} from './ai-agent';

// Account onboarding types
export type {
  AccountOnboardingStep,
  OnboardingCollectionOptions,
  AccountOnboardingClasses,
  OnboardingPortalClasses,
  IntercomConfig,
  AccountConfig,
  TollFreeLimits,
  Account,
  TosVariant,
  AccountCountry,
  AccountCurrency,
  RecoveryFees,
  UpdateAccountRequest,
  AccountPricing,
  EffectivePricing,
  TosAcceptance,
  TosMainLocationConfirmation,
  TosAcknowledgment,
  TosAcknowledgmentType,
  Tos,
  OnboardingUser,
  AdminUser,
  CreateUserRequest,
  CreateExtensionRequest,
  AddressSuggestion,
  ResolvedAddress,
  LocationAddressInput,
  OnboardingLocation,
  CreateLocationRequest,
  UpdateLocationRequest,
  E911ValidationResult,
} from './account-onboarding';

// Core SDK types
export type {
  ClientSecretResponse,
  ClientAppInfo,
  DialStackInitParams,
  DialStackInstance,
  SessionData,
  DialStackInstanceImpl,
  NamedResource,
  RoutingTarget,
  RoutingTargetType,
  TosAcceptOptions,
} from './core';
export { ROUTING_TARGET_TYPE_ORDER } from './core';

// Call activity components
export type {
  QualitySummaryParams,
  QualitySummary,
  VoicemailListParams,
  VoicemailItem,
  CallAnalyticsRangePreset,
  CallOutcome,
  ToCallBackElement,
  CallAnalyticsElement,
  DeviceHealthElement,
} from './call-activity';

// Dial plan types
export type {
  ScheduleNodeConfig,
  InternalDialNodeConfig,
  RingAllUsersNodeConfig,
  ExternalDialNodeConfig,
  CallerIdChoice,
  DialPlanNodeType,
  ScheduleNode,
  InternalDialNode,
  RingAllUsersNode,
  ExternalDialNode,
  DialPlanNode,
  DialPlan,
  GraphNodeType,
  StartNodeData,
  ScheduleNodeData,
  InternalDialNodeData,
  RingAllUsersNodeData,
  ExternalDialNodeData,
  GraphNodeData,
  ScheduleExitType,
  InternalDialExitType,
  // Editor-facing dial-plan types. Consumed by @dialstack/sdk-react — the editor
  // props, its imperative handle, its locale shape and the node shapes its canvas
  // renders — so they belong on this barrel rather than only in the module: a
  // package boundary can only re-export what the barrel names.
  VoiceAppNodeData,
  DialPlanMode,
  DialPlanHandle,
  DialPlanLocale,
  VoiceAppNode,
  AudioClipNode,
  HangUpNode,
  MenuNode,
  MenuOption,
  // Extension types
  ExtensionStatus,
  Extension,
  ExtensionListResponse,
} from './dial-plan';

// Provisioning configuration types
export type {
  // Audio types
  AudioCodec,
  JitterBufferMode,
  JitterBuffer,
  AudioSettings,
  // Display types
  TimeFormat,
  DateFormat,
  BacklightLevel,
  DisplaySettings,
  // Regional types
  RegionalSettings,
  // Network types
  SipTransport,
  NetworkSettings,
  // Feature types
  FeatureSettings,
  // Resync types
  ResyncMode,
  ProvisioningSettings,
  // Top-level types
  AbstractSettings,
  DeviceSettings,
  DeviceSettingsPatch,
  DeviceSettingsResource,
  DeviceSettingSupport,
  VoiceBoost,
  DeviceSettingsSource,
  DeviceSettingsUpdateParams,
} from './provisioning';

// Voicemail settings
export type {
  VoicemailEmailSettings,
  VoicemailSettings,
  VoicemailSettingsUpdateParams,
} from './voicemail-settings';

// Device types
export type {
  DeviceType,
  Device,
  DeviceZeroTouchEscalation,
  DeviceZeroTouchEscalationReason,
  DeviceZeroTouch,
  DeviceZeroTouchContact,
  DeviceStatus,
  RegistrationStatus,
  DeviceLine,
  DeviceUserAssignment,
  AssignDeviceUserRequest,
  ProvisionedDevice,
  CreateDeskphoneRequest,
  UpdateDeskphoneRequest,
  CreateDeskphoneLineRequest,
  UpdateDeskphoneLineRequest,
  CreateDeviceRequest,
  CreateDeviceResponse,
  UpdateDeviceRequest,
  DeviceListOptions,
  ProvisioningEvent,
  ProvisioningEventListOptions,
} from './device';
export { isDeskphone, isDECTBase } from './device';

// Programmable button types
export type {
  ButtonType,
  ButtonTarget,
  ButtonParams,
  ButtonCompatibilityReason,
  ButtonCompatibilityVerdict,
  ButtonCompatibilitySummary,
  ButtonTemplate,
  ButtonTemplateWithDetails,
  TemplateButton,
  DeviceButtonOverride,
  MaterializedButton,
  CreateButtonTemplateRequest,
  UpdateButtonTemplateRequest,
  CreateTemplateButtonRequest,
  UpdateTemplateButtonRequest,
  CreateDeviceButtonOverrideRequest,
} from './button';

// DECT types
export type {
  MulticellRole,
  DECTBase,
  HandsetStatus,
  DECTHandset,
  DECTExtension,
  CreateDECTBaseRequest,
  UpdateDECTBaseRequest,
  CreateDECTHandsetRequest,
  UpdateDECTHandsetRequest,
  CreateDECTExtensionRequest,
} from './dect';

export type { QueueStrategy } from './queue';

export type {
  CreateHardwareOrderRequest,
  HardwareCatalogComponent,
  HardwareCatalogItem,
  HardwareCatalogList,
  HardwareOrder,
  HardwareOrderAddress,
  HardwareOrderApproval,
  HardwareOrderApprovalParams,
  HardwareOrderLine,
  HardwareOrderLineInput,
  HardwareOrderList,
  HardwareShippingOption,
  HardwareShippingQuote,
  UpdateHardwareOrderRequest,
} from './hardware-orders';
