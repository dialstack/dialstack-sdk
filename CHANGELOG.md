# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.16.0](https://github.com/dialstack/dialstack-sdk/compare/v3.15.0...v3.16.0) (2026-12-18)

### Features

- **Organizations.** On the **server** SDK, `client.organizations` creates,
  retrieves, updates, deletes and lists organizations: groups of accounts on
  your platform that own their member accounts and are billed at their own
  rates. `retrievePricing` and `updatePricing` read and change an
  organization's agreed rates, and `retrieveEffectivePricing` returns what its
  accounts are billed today, which is what to quote. `retrieveDeviceSettings`
  and `updateDeviceSettings` manage the device settings its accounts inherit,
  and `DeviceSettingsSource` gains `organization`. Accounts and webhook
  endpoints carry an `organization` field, and `accounts.list` filters by it.
  `accounts.update({ organization })` moves an account into or out of an
  organization; once the account has signed its agreement, it only sets the
  new `pending_organization` field until the account's owner completes the
  transfer in the portal. `webhookEndpoints.create` and `list` take
  `organization` for an organization's own endpoints, and `voicemailSettings`
  takes a `dialstackOrganization` request option to read and change an
  organization's voicemail defaults.
- **server:** Call control: `calls.hold`, `calls.unhold`, `calls.hangup`,
  `calls.transfer` and `calls.bridge` act on calls in progress, and
  `calls.create` takes `related_call`.
- **server:** `usageSummaries.list` reports metered live transcription usage
  per account, product and time window.
- **server:** Listeners take `transcript_keyterms`, words and phrases expected
  on the call (such as names) so the transcript spells them right.
- **server:** Live transcript finals carry `latency_ms`, and a failed
  transcription can report `internal_error`, which replaces the deprecated
  `metering_unavailable`.
- **server:** A `transfer` action to a `sips:` URI, or to a `sip:` URI ending
  in `;transport=tls`, encrypts its signaling and audio.
- `AccountConfig.redaction_categories` chooses which categories of sensitive
  information redaction covers. Unset or `null` means every category.
- `TosVariant` gains `canada_hipaa`, the Canadian healthcare edition of the
  Service Subscription Agreement. A Canadian account names `canada` or
  `canada_hipaa`, and a US account `standard` or `hipaa`.
- `CallBlockedReason` gains `busy_on_other_user_agent` (a user's calls all stay
  on one desk phone or softphone session) and `user_live_call_limit` (the user
  already had two live calls, neither on hold).
- A `transfer` button takes an optional `destination` or `user` in its target:
  one press then blind-transfers the active call there.
- **react/softphone:** An attended transfer's caller and consult can be merged
  into a three-way call. Once the consult answers, the transfer banner offers
  Merge; while merged, Complete transfer still works and leaves the two
  talking, Split returns to the consult, and `cancelAttendedTransfer()` ends
  the conference and hangs up the consult.
- **react:** `ScheduleHolidays` lists one country's holidays at a time, behind
  a country picker that starts on the account's country, and a Federal
  holidays switch turns all of that country's federal holidays on or off at
  once.

### Bug Fixes

- The browser and server SDKs encode every ID they put in a request path, and
  refuse an ID of `.` or `..`.
- **react/softphone:** Splitting a merged call right after the merge holds the
  other call, instead of leaving that party live behind the on-hold screen.
- **react:** The Merge calls label stays on one line.
- Canada's holidays are listed in calendar order.

## [3.15.0](https://github.com/dialstack/dialstack-sdk/compare/v3.14.0...v3.15.0) (2026-12-13)

### Features

- **Schedule editors.** Two new components edit one schedule:
  `ScheduleHours` (`<dialstack-schedule-hours>`), its weekly open hours, and
  `ScheduleHolidays` (`<dialstack-schedule-holidays>`), its named holidays and
  other closed days, shown beside a calendar of the year. A holiday picked on
  the calendar closes the schedule every year or only on that day, and
  consecutive days picked become one closure. In React they have their own
  entry points, `@dialstack/sdk-react/schedule-hours` and
  `@dialstack/sdk-react/schedule-holidays`. Like the other resource editors
  they have two submit modes (`SubmitMode`): `sdk` loads and saves the
  schedule by `scheduleId` through the session, and `host` edits
  `initialValue` and hands each save to `onSaveRequested`, which your app
  persists. `ScheduleHolidays` also takes `timezone` (which day is "today"),
  `country` (whose holidays to offer) and a `heading` shown on the year's row.
  On the **server** SDK, enable them with the `schedule_hours` and
  `schedule_holidays` account session components.
- **Schedules in the browser SDK.** `schedules.retrieve()` and
  `schedules.list()` return the whole `Schedule` (hours, holidays, timezone and
  hold) instead of only its id and name, and the new `schedules.update()`
  (`ScheduleUpdateParams`) changes one. The schedule types (`Schedule`,
  `TimeRange`, `ScheduleHoliday`, `OneOffHoliday`, `NamedHoliday`,
  `HolidayKey`, `HolidayCountry`, `ScheduleHold`) are exported, along with
  `holidayKeys()`, `holidayDate()`, `nextHolidayDate()`, `holidayCountry()`,
  `resolveScheduleTimezone()` and `scheduleLocalDate()`, which give the dates
  call routing closes a schedule on.
- **Good Friday and Easter Sunday** are new `HolidayKey` values:
  `us_good_friday`, `us_easter_sunday` and `ca_easter_sunday`.
- **react:** `DialPlan` gains the same two submit modes: `submitMode: 'host'`
  shows `initialValue` and hands each save to `onSaveRequested`
  (`DialPlanSavePayload`), or to `onCreateRequested` (`DialPlanCreatePayload`)
  while the dial plan doesn't exist yet.
- **Unsaved changes.** `AIAgent`, `ScheduleHours` and `ScheduleHolidays` fire
  `onDirtyChange` (the `dialstack:<component>:dirty-change` event on the web
  components) when they gain or lose unsaved changes, so your app can warn
  before the user leaves the page.
- **Caller ID verification (STIR/SHAKEN).** `CallerVerification` says whether
  an inbound caller's number passed the carrier's check, and at which
  attestation level. It is about the number, not the person: don't treat it as
  proof of identity. It is on `CallLog.caller_verification`, the incoming and
  ringing call events, and on the **server** SDK also on webhook events, queue
  call lifecycle events and `ParkedCall`. On **webrtc**, an incoming `Call` has
  `callerVerification`. The **react** softphone shows a verified badge on an
  attestation `A` pass and a warning when the check failed
  (`callerVerificationBadge()`), and `onIncomingCall` receives
  `callerVerification`.
- **react: Do Not Disturb in the softphone.** The dial screen has a Do Not
  Disturb pill beside the emergency location pill. It opens a menu with two
  switches: all of the user's devices, or this device only. It is
  exported as `DoNotDisturbMenu`, and `useDoNotDisturb()` reads both settings
  with a setter for each. An incoming call that rings through Do Not Disturb
  because the user dialed 911 in the last two hours says so on its card. On
  **webrtc**, an incoming `Call` has `doNotDisturbBypass`
  (`DoNotDisturbBypass`) giving the reason, and `onIncomingCall` receives it.
- **webrtc: Emergency calls on mobile phones.** Two new `PhoneOptions`, both
  for a phone app (the browser has neither and keeps the emergency address
  flow):
  - `emergencyDialer` (`EmergencyDialer`): when the device can place a
    cellular call, `call()` hands 911, 112 and 933 to the device's own dialer
    and rejects with the new `emergency_handed_off` code. The cellular
    network then reports where the caller is, and the softphone stops asking
    for an emergency address. If the dialer can't be started, the call goes
    over the internet instead. `handOffEmergencyCall()` and
    `emergencyNumberOf()` are public for an app that must act before a call
    is placed. Such an app then passes `call(destination, { emergencyDialer:
false })` so the dialer is tried only once.
  - `emergencyLocation` (`EmergencyLocationSource`): the user can share the
    device's precise location instead of confirming an emergency address. An
    emergency call then carries the device's position (`DevicePosition`).
    `enableEmergencyLocation()` asks for permission and turns it on, and
    `disableEmergencyLocation()` goes back to an address.
    `phone.emergencyLocation` (`EmergencyLocationMode`) and the
    `emergencyLocationChange` event follow it. If the permission is lost,
    location sharing turns off.
- **webrtc:** the consult `Call` that `attendedTransfer()` resolves with has
  `relatedCall`, the id of the call the transfer started from.
- **Canadian agreement.** `TosVariant` gains `canada`, the agreement every
  Canadian account is on. `Tos.acknowledgments` (`TosAcknowledgment`) lists
  every checkbox the customer must tick: one on the US agreements, two on the
  Canadian one. Pass the ticked ones' types to `accept()` (browser,
  `TosAcceptOptions`) or `acceptTos()` (**server**) in `acknowledgments`; the
  Canadian agreement is refused without all of them. The onboarding agreement
  screen shows one checkbox per acknowledgment.
- **Blocked outbound calls.** `CallBlockedReason` gains `outbound_call_limit`:
  the account's outbound call limit refused a call it placed.
- **Device settings:** `features.ringtone` accepts 1 to 10.
- **server: Live transcripts on listeners.** A listener can stream a live
  transcript of the call as well as, or instead of, its audio: pass `include`
  (`ListenerInclude`: `audio`, `transcript`) and `transcript_model` when you
  create it. The new `calls.updateListener()` (`ListenerUpdateParams`) switches
  the transcript on or off during the call on the same WebSocket. `MediaStream`
  emits `transcript` (`MediaStreamTranscriptEvent`: partial and final text per
  party, with word timings on the audio timeline) and `transcription`
  (`MediaStreamTranscriptionEvent`: whether text is flowing, and why it isn't).
  `MediaStreamBeginEvent` gains `listener_id` or `voice_app_id`, so one server
  can tell listener and voice-app sessions apart.
- **server: Authenticated media WebSockets.** Listener create and the `attach`
  action take `stream_auth_token`, sent as `Authorization: Bearer` on the
  WebSocket upgrade so your server can check the connection is from
  DialStack.
- **server: Who holds a party.** Each `CallParty` of a call in progress has
  `hold` (`CallPartyHold`), null unless the party is on hold. Its `source`
  (`CallHoldSource`) says whether the hold came from the API or from the other
  side's phone. `POST /v1/calls/{call_id}/unhold` does not end a phone's
  hold.

### Bug Fixes

- `list()` on schedules, ring groups, call queues, dial plans, voice apps, AI
  agents, shared voicemail boxes, audio clips, users, locations and extensions
  returned only the API's first page. Without a `limit` they now return every
  item, and throw `ApiError` if any page fails. A `limit` still returns one
  page of that many.
- A write that gets no answer within 60 seconds now fails instead of holding
  every later write from the same instance.
- **react:** `DialPlan`'s audio clip and AI agent pickers list every item, not
  only the newest page.
- US port orders take a five-digit ZIP code: `SUPPORTED_COUNTRIES` rejects a
  ZIP+4, which the carrier refuses.
- `@dialstack/sdk-js` bundles its country and region data instead of
  installing `country-region-data` as a dependency.
- The porting calendar is checked against the carrier's 2027 holidays,
  including the observed Christmas days.
- **server:** `DialStack.webhooks.constructEvent()` throws `DialStackError` for a
  malformed timestamp or a signature of the wrong length, instead of letting a
  `RangeError` through.

## [3.14.0](https://github.com/dialstack/dialstack-sdk/compare/v3.13.0...v3.14.0) (2026-12-06)

### Features

- **server: Calls in progress on presence.** `presence.list()` with
  `calls: true` includes every call in progress in the account (`CallPresence`,
  the same object `calls.retrieve()` returns while the call goes on), and the
  list is typed `PresenceItem | CallPresence` accordingly. The new
  `presence.subscribeCalls()` streams them (`CallSubscriptionHandlers`): every
  call on connect and after each reconnect (`onSnapshot`), then each call's
  whole new state (`onCall`), `onCallDeleted` when a call leaves the
  subscription, and `onTerminated` / `onError`. A call's last frame has
  `state: 'ended'` and carries its `status` and `ended_at`.
- **server: Who is on a call.** `CallLog` gains `caller` and `callee`
  (`CallParty`: a user, an outside phone number, a voice app's audio, or
  `unknown`), `state` (`CallState`: `initiated`, `ringing`, `connected`,
  `ended`) and `ringing`, the parties the call is ringing now. They are filled
  in while the call is in progress; on a finished call `caller` and `callee` are
  null, `ringing` is empty and `state` is `ended`. More `CallParty` types may be
  added: treat one you don't recognize as `unknown`. `ListenerChannel`'s
  `caller` and `callee` are now documented in terms of these parties.
- **server: Supervised transfer.** `TransferAction.mode` accepts
  `'supervised'`: the caller is handed to the target as with a blind transfer,
  and the action succeeds once the caller is connected (answered, picked up by
  a queue agent, retrieved from a park slot, or taken by a voice app). If the
  target's routing would end the call or send it to voicemail, or the new
  `timeout` (1–3600 seconds, default 30) runs out, the next action runs on the
  same call.
- **server: Recurring holidays in schedules.** A schedule's holiday
  (`DateRange`) is now either a one-off date range (`OneOffHoliday`, which gains
  an optional `name`) or a named holiday (`NamedHoliday`) that closes the
  schedule on its actual date every year, picked from the US and Canadian
  holidays in `HolidayKey`. A named holiday has no `start` or `end`, so code
  that reads them should check `holiday` first.
- **server: Voicemail defaults.** `voicemailSettings.retrieve()` and
  `voicemailSettings.update()` (`VoicemailSettings`,
  `VoicemailSettingsUpdateParams`, `VoicemailEmailSettings`) read and set the
  voicemail email defaults for every user and shared voicemail box of the
  platform or, with `dialstackAccount`, of one account. A user's or box's own
  value still wins.
- **server:** `accounts.create()` takes `send_onboarding_invite` to email the
  owner their onboarding invitation as the account is created.
- **Account currency.** A Canadian account can be priced and billed in CAD or
  USD. `Account.currency` (`AccountCurrency`), `AccountPricing.currency`, and
  on the **server** SDK `currency` on account create, say which. `EffectivePricing`
  gains `currency`, `country` and `recovery_fees` (`RecoveryFees`), the
  cost-recovery fees charged on top of the rates.
- **Pricing in the onboarding portal and phone number ordering** is shown in
  the account's currency. For a Canadian account each price includes its
  cost-recovery fee, with the fee named beside it, and an account billed in USD
  sees a note that its cost in Canadian dollars varies with the exchange rate.
  The agreement screen lists pricing under Monthly and One-time headings, so the
  `perMonthSuffix` and `oneTimeSuffix` locale strings are deprecated and empty
  by default; a host that sets them still sees them appended.
- **Amounts in the viewer's convention.** With no locale set by the host,
  amounts are formatted for the region of the viewer's browser language rather
  than always `en-US`, so CAD reads "$" to a Canadian and "CA$" to an American.
  `formatMoney()`, `formatMinuteRate()` and `defaultMoneyLocale()` are exported.
- **Phone diagnostic logs.** `Device.diagnostic_logs_until` says when a desk
  phone or DECT base stops sending diagnostic logs; set it in a device update
  (up to 30 days ahead) to start or renew them, or send `null` to end them.
  `AccountConfig.diagnostic_logs_for_new_devices` has each new phone send them
  for its first 7 days. Available in the browser and **server** SDKs.
- **Device settings:** new `audio.hearing_assist`, `audio.voice_boost`
  (`VoiceBoost`), `audio.ring_volume_min` and `features.ringtone`.
  `deviceSettingsCatalog` lists them along with `display.backlight_level`, and
  `deviceSettingValue()` converts an option string to the value the API takes.
  `DeviceSettingsResource.support` (`DeviceSettingSupport`) says which phone
  families and models apply each setting.
- **webrtc: Do Not Disturb.** `phone.setDoNotDisturb({ enabled, scope })` turns
  Do Not Disturb on or off for the user (`scope: 'user'`: none of their devices
  ring, and presence shows it) or for this softphone only (`scope: 'device'`:
  this phone turns calls away as busy while the user's other devices ring).
  `phone.doNotDisturb` (`DoNotDisturbState`) holds both, and
  `doNotDisturbChange` fires when either changes, from any device. The device
  setting is saved per user in `storage`; on React Native, pass the saved value
  back as the `deviceDoNotDisturb` option. Any call in the 2 hours after the user
  dialed 911 still rings through either one, so an emergency service can call
  back. `setPresence()`, which was never implemented, and
  `SettablePresenceStatus` are deprecated in favour of `setDoNotDisturb()`.
- **webrtc:** `setEmergencyAddress()` rejects with the new code
  `emergency_address_limit` when the user already keeps the maximum number of
  saved addresses; delete one with `deleteEmergencyAddress()` first.
- **react/softphone: Change the emergency location.** Once a location is
  confirmed, the softphone's emergency pill shows its street and lets the user
  switch to another saved address, set a new one, or remove a saved address
  other than the one in use.

### Bug Fixes

- When a newer event stream for the same user replaces this instance's, the
  instance stops reconnecting instead of replacing it in turn. Remove all
  listeners and add one again to reconnect.
- **webrtc:** `listEmergencyAddresses()` returns every saved address in its
  first page.

## [3.13.0](https://github.com/dialstack/dialstack-sdk/compare/v3.12.0...v3.13.0) (2026-11-30)

### Features

- **Blocked calls:** a call refused before it rang now has the status
  `blocked` (`CallStatus` and `CallLog.status`), and the new
  `CallLog.blocked_reason` (`CallBlockedReason`) says why: a blocked number, a
  missing or invalid caller ID on a toll-free call, or one of the toll-free
  limits. The call log shows these calls as Blocked and can filter on them.
- **Toll-free limits:** `AccountConfig.toll_free_limits` (`TollFreeLimits`)
  sets limits on inbound calls to an account's toll-free numbers; a call over a
  limit is refused and never answered or billed. Available in the browser and
  **server** SDKs.
- **server:** `MediaStream` gains `sendClear()`, to drop queued audio when the
  caller talks over the agent, and `sendMark(name)`, echoed as a `mark` event
  once everything sent before it has played. An `overflow` event reports that
  the queue of outgoing audio is full and audio is being dropped, and
  `protocolVersion` gives the media protocol version announced in `begin`.
  `sendAudio()` can be called at any pace: the server plays the audio at real
  time, in order. `MediaStreamEvents` is unchanged, so existing listeners keep
  compiling.
- **Appearance:** new `colorPrimaryText` variable sets the text and icons drawn
  on a `colorPrimary` fill, across the web components, the softphone, the dial
  plan and the onboarding portal. It defaults to white.
- **Phone numbers:** `emergency_language` (`EmergencyLanguage`: `en` or `fr`)
  on a phone number, and settable through `phoneNumbers.update()`, sets the
  language a 9-1-1 call from that number asks for. Only Canadian emergency call
  takers act on it.
- **Hardware orders:** `hardwareOrders.submitForApproval()` and
  `hardwareOrders.approve()` take an optional `{ location }`
  (`HardwareOrderApprovalParams`): the location the order's deskphones and DECT
  bases are going to, which sets their emergency address.
- `CallLog` now carries `object: 'call'`.
- **Onboarding** tells the user when emergency services can't use the business
  address, instead of a generic save error. `locations.create()` and
  `locations.update()` now throw an `ApiError` carrying the API's error code.
  The new locale key `accountOnboarding.account.addressNotDispatchable` is
  optional with an English fallback.

### Deprecations

- Emergency address (E911) registration is now automatic when a location is
  created or its address changes, so **onboarding** no longer runs it.
  `locations.validateE911()`, `locations.provisionE911()`,
  `E911ValidationResult`, `OnboardingLocation.e911_status` and the
  `accountOnboarding.complete.e911` locale strings are deprecated and will be
  removed in the next major. `provisionE911()` keeps working but now only
  returns the location.

### Bug Fixes

- Call activity leaves blocked calls out of the inbound total.
- **Onboarding** no longer shows success at the end of the numbers step when
  routing a number to the dial plan failed; it offers a retry instead. The new
  locale key `accountOnboarding.numbers.routingError` is optional with an
  English fallback.
- Without a `colorPrimaryHover`, the hover color is now derived from
  `colorPrimary` instead of always being the default indigo.
- **react:** `Voicemails` refreshes on every `refreshKey` change, including a
  change back to an earlier value.
- UI text writes the emergency number as 9-1-1 and says "emergency" rather
  than "E911".

## [3.12.0](https://github.com/dialstack/dialstack-sdk/compare/v3.11.0...v3.12.0) (2026-11-23)

### Features

- **Onboarding** splits business details and users into two steps:
  `AccountOnboardingStep` gains `users`, and every step can be hidden with
  `steps.include` / `steps.exclude`. Existing options keep their meaning: when
  neither list names `users`, it follows `account`. With every step hidden, the
  portal shows an all-set screen. The new locale keys (`steps.users`,
  `overview.usersDesc`, `complete.allSetTitle`) are optional with an English
  fallback, so existing custom locales still compile.
- **Onboarding** overview shows one card column per visible step (two by two
  when narrow), and the welcome screen no longer lists the steps. Its three
  step-chip locale strings are deprecated.
- **Onboarding** supports Canadian accounts: the business-details step uses
  provinces, postal codes, address search and time zones for the account's
  country. `Account.country` (`AccountCountry`: `US` or `CA`) is set at
  creation and cannot change; **server:** `accounts.create()` accepts
  `country`. `AccountConfig.region` is deprecated and is now a read-only copy
  of `country`.
- **Onboarding** porting supports partial ports: each current carrier's order
  asks for a full or partial port, and for a new billing number when the
  billing number itself is ported (local, US or Canadian). `PortOrderSubscriber`
  gains `partial_port` and `new_btn`.
- `FeatureSettings.directory_enabled` shows the account's phone directory on
  desk phones. The device settings catalog lists it and asks for confirmation
  before enabling it.
- **server:** list filters by audio clip: `users.list()` takes
  `voicemail_greeting_clip`, `dialPlans.list()` takes `audio_clip`, and
  `queues.list()` takes `hold_music_clip`, `entry_prompt_clip` and
  `periodic_prompt_clip`.

## [3.11.0](https://github.com/dialstack/dialstack-sdk/compare/v3.10.0...v3.11.0) (2026-11-16)

### Features

- New call activity components, each a standalone web component with a React
  wrapper under `@dialstack/sdk-react/call-activity`: **To call back**
  (`<dialstack-to-call-back>`, callers nobody reached in the last 7 days, with
  a timeline of their tries and yours), **Call analytics**
  (`<dialstack-call-analytics>`, inbound outcomes, sentiment, call quality and
  volume against the previous period, with its own range picker) and **Device
  health** (`<dialstack-device-health>`, assigned desk phones and DECT bases
  that are not registered, and since when). The appearance gains
  `colorChart1`–`colorChart4` for their charts.
- **Voicemails** can list every mailbox in the account or a shared voicemail
  box: the new `mailbox` prop (`setMailbox()`) takes a user id, a shared
  voicemail box id or `null` for every mailbox. `userId` (`setUserId()`) still
  works and is deprecated. New `listOptions` (unread only, oldest first,
  received within N days), `pollInterval`, `refreshKey`, and the display
  options `variant: 'card'`, `showMailbox` and `showMarkAsReadButton` (mark as
  read, with a few seconds to undo).
- **CallLogs** filters on sentiment (overall, your user's side or the other
  party's: a label plus score and magnitude ranges) and on a custom date
  range, highlights any filter narrowing the list, and shows a sentiment
  column. `CallLogFilters` takes the sentiment filters, `dateRange`,
  `remote_number`, `connected`, and several statuses at once.
- **server:** `calls.list` takes the same new filters, and `from_number`,
  `to_number` and `status` accept several values. New `calls.summary`,
  `voicemails.summary` and `remoteNumbers.list` / `remoteNumbers.retrieve`;
  calls can expand `remote_number`.
- `calls.create` resolves with the request's `command_id`, which the
  `call.command_succeeded` / `call.command_failed` webhook events carry as
  `command`, and accepts `metadata` that those events echo back.
- Call and voicemail transcripts carry `utterances`: timed, per-speaker
  segments of the text.
- Canadian numbers: phone number ordering and onboarding search, order and
  port them. A local search now takes one location field that reads an area
  code, a US ZIP code, or a state or province suggested as it is typed, and
  region menus name the country with the region. A Canadian port takes a
  province and postal code and a `losing_reseller_name`, needs no phone bill,
  and offers the carrier's equipment record as its optional upload.
  Phone numbers, available numbers and port orders report their `country`.
- Onboarding refuses porting holidays as port dates, by the country of the
  numbers being ported, and counts the earliest date in porting days.
- Onboarding offers the directory listing only for US numbers.
- Phone numbers expose `activated_at`.
- Deskphones expose `firmware_version`, as reported by the phone's last
  config fetch.
- Network settings take `dns_mode` (`dhcp`, `public` or `custom`) and
  `dns_servers`.
- **server:** devices expose `offline_since` and the device list filters on
  `registration_status`; hardware order items carry the `part_number` they
  were bought as, and shipments list their `items`, and
  accounts take `customer_approval_required` (with
  `customer_approval_required_effective`) for hardware orders.
- **webrtc:** a blind transfer the far end refuses is reported as a
  `transfer_failed` error (a new `PhoneErrorCode`) and the call stays up; the
  softphone shows "Transfer failed". Once the far end accepts, the call ends
  as `transferred` while the target may still be ringing.
- **react/softphone:** a park glyph in the call UI glyph set.

### Bug Fixes

- **webrtc:** `call.transfer()` throws `transfer_failed` while an earlier
  transfer on the same call is still unanswered, and a call can transfer
  again after a reconnect lost the answer to its last transfer.
- **webrtc:** a server error for an action of a call that has already ended
  is dropped, and a fatal error answering a transfer keeps its own code.
- **react/softphone:** the softphone sizes itself only by its host's imposed
  height, so a content-sized host no longer flips between compact and full
  layouts depending on earlier screens.
- **react/softphone:** closing the keypad keeps keyboard focus, and a
  disabled action button no longer brightens on hover.
- An opened voicemail shows its transcript again, as plain text.
- CallLogs: a press outside an open toolbar panel is no longer swallowed,
  focus stays on the date button after a reload, a corrected date range
  applies, and `setFilters` falls back to the host's window.
- Phone number ordering opens on toll-free when the configured search types
  start with it, and the ZIP field says it is US only.
- Québec is spelled with its accent.

## [3.10.0](https://github.com/dialstack/dialstack-sdk/compare/v3.9.0...v3.10.0) (2026-11-09)

### Features

- **webrtc:** Calls stay up through a dropped signalling socket. While the
  phone resumes its session, `call.isReconnecting` is true and the call emits
  `reconnecting`, then `reconnected`. Mute and hang-up take effect locally at
  once and reach the server on the resume; hold, resume and transfer throw
  `transport_closed` until the call is back. The softphone shows
  "Reconnecting…" and disables those buttons meanwhile.
- **webrtc:** Calls restart ICE by themselves when the network changes under
  them (ICE failed, stuck disconnected, or media down after a resume).
  `call.restartIce()` is public for hosts that learn of a network change
  first.
- **webrtc:** `rebindEmergencyAddress(id, { anchor })` binds an emergency
  address on the open connection, keeping calls in progress up, and resolves
  with the verdict. Pass `anchor: true` when the user has just confirmed or
  created the address, to confirm it for the current network. The softphone
  now binds this way and never drops a call to bind E911.
  `reconnectWithEmergency` is deprecated.
- **react/softphone:** Outbound calls are named after the directory contact
  they dialled. When the host's `directory` replaces the account's users,
  calls are still named after those users, fetched names-only on the first
  call nothing else names; `useAccountNames` exposes that lookup.
  `accountDirectory: false` keeps the account out of call naming.
- **react/softphone:** Numbers in the directory, dial matches and call views
  are formatted through `displayNumber`; the view props interfaces
  (`DialPadViewProps`, `DialPanelViewProps`, `DialMatchesViewProps`,
  `DirectoryPickerViewProps`, `OngoingCallViewProps`) take it.
- **react/onboarding:** Toll-free numbers can be ported in the onboarding
  portal. Portability is checked before porting, a toll-free order is split by
  provider automatically, and an order whose numbers span carriers is refused
  with the numbers to move to a separate order marked.
  `CreatePortOrderRequest.subscriber` accepts a `TollFreePortOrderSubscriber`,
  and `NonPortableNumber` reasons gain `unassigned`. New locale keys are
  optional, so a custom locale written for 3.9.0 still compiles.
- **react/onboarding:** Team members: email is optional, and a blank
  extension is assigned automatically.
- **react/onboarding:** Business details no longer ask for a phone number.
  The account `phone` field is deprecated: it reads `""` and the API ignores
  it on write.
- **react/dial-plan:** The External Number node can choose the caller ID a
  forwarded call presents: the original caller, the number the call came in
  on, or a specific account number (`caller_id`, `caller_id_did`,
  `CallerIdChoice`). Voice-app transfers take the same choice.
- Hardware ordering for an account: `hardwareOrders.create`, `update`, `del`
  and `shippingQuotes.create` / `retrieve` draft an order, and
  `hardwareCatalog.list()` lists what the account can order, with bundle
  `components`.
- Hardware orders carry `shipped_at`, and each unit `fulfilled`. An order can
  be `cancelled`, with `cancel_reason` and `cancelled_at`. A quote carries
  `backorder_terms`, the statement to show and accept when parts are on
  temporary backorder.
- Hardware order lines carry `sell_unit_price_cents` and `sell_amount_cents`;
  `unit_price_cents` and `amount_cents` are deprecated.
- `devices.retrieveZeroTouch(id)` reads a deskphone's or DECT base's live
  zero-touch status from its manufacturer, and passing it to
  `deviceReadiness` adds the `redirectEnabled` and `contacted` steps. Poly
  deskphones are covered; their contacts carry a `null` `status_code` and
  `path`.
- A materialized button can be `requires_expansion_module`, and models report
  `max_expansion_position`, for buttons placed past the phone's own keys onto
  a sidecar.
- **server:** `acceptTos` takes `tos_variant` to move an account onto a
  different agreement as it signs, and `retrieveTos` takes it to preview that
  agreement.
- **server:** `testHelpers.calls.create` accepts `scenario.transfer_to`, to
  simulate the answering user blind-transferring the caller.

### Bug Fixes

- **webrtc:** ICE restarts stay in order and no longer latch, generations are
  told apart by ufrag, and a restart's offer waits out a late completion from
  the previous generation. Session resume works within the window after a
  long outage, with its retry backoff capped at 2 s.
- **webrtc:** Gathering waits for a complete candidate set unless the far end
  trickles.
- **webrtc:** Re-INVITE handling follows RFC 3261, 6026, 6141 and 8839:
  target refresh, CANCEL on timeout, glare back-off, and ending the call on a
  481 or 408.
- **webrtc:** The far end putting the call on hold no longer emits `held`;
  the call stays `active`, and `held` reports only a local hold.
- **webrtc:** A mute the server lost is resent, and a hang-up made during a
  drop is delivered. Sockets close with code 1000.
- **webrtc:** A denied E911 submit is rejected, and a rebind whose send throws
  settles.
- **react/softphone:** Call naming: `resolvePeer` is asked again when a call's
  remote number changes; a host label names every extension of that user; a
  host contact can name a number an account user also has; directory names
  match in the provider's `defaultCountry`; a failed account-names fetch is
  retried, and refetched after a reconnect, while a call is still unnamed.
- **react/softphone:** Feature codes show their leading `*` or `#`.
- **react/onboarding:** The requested port date defaults to a weekday, and a
  weekend date is refused.
- **react/onboarding:** Business details edit the account's main location.
- **react/onboarding:** Adding a team member says no extension is free instead
  of "Extension is required".
- **react/dial-plan:** The config panel opens without motion when reduced
  motion is preferred.
- An instance opens one event stream, and a resume no longer races a replaced
  connection.

### Performance

- **react/softphone:** Directory labels are indexed once per directory rather
  than on every render.

## [3.9.0](https://github.com/dialstack/dialstack-sdk/compare/v3.8.0...v3.9.0) (2026-11-02)

### Features

- **react/softphone:** The softphone lists the account's colleagues, with
  live presence, in its directory. `SoftphoneProvider` takes
  `accountDirectory`, which defaults to on when the host passes no
  `directory`; pass both to list the colleagues ahead of the host's entries.
  `useAccountDirectory` exposes the same list for custom UIs. Each presence
  state has its own badge, and Do Not Disturb and away are marked.
- **react/softphone:** The web dial pad offers the directory and suggests
  matching contacts as you dial; tapping a suggestion or a directory entry
  calls it, from the dial pad and from Add call. `matchDirectoryByNumber` and
  `currentContact` are exported for custom dial pads.
- **react/softphone:** The transfer and add-call panels say what the target is,
  switch with an icon button, and show the picked contact as its directory row
  with live presence and a × to change it. The directory search has a search
  icon and a clear button, and closes on a pick.
- **webrtc:** `listDirectory({ types })` returns typed entries for the
  account's other dialable destinations as well as users: queues, ring
  groups, voice apps, dial plans and shared voicemail boxes. Every entry has an
  `id`. `types: 'all'` asks for every type, and entries of a type this SDK
  version doesn't know are skipped. `listDirectory()` without options is
  unchanged.
- **js:** `on('call.ringing', handler)` delivers a `RingingCallEvent` when a
  user's phones start ringing.
- **server:** `MediaStream` emits `dtmf` events carrying the key the caller
  pressed.
- **server:** Voice app call actions gain `hangup`, and `attach` takes
  `metadata`, echoed on the media WebSocket's `begin` message.
  `WebhookEvent` carries an `id` that is repeated on retries, so a duplicate
  delivery can be recognised.
- **server:** Device settings per account and per user:
  `accounts.retrieveDeviceSettings` / `updateDeviceSettings` and
  `users.retrieveDeviceSettings` / `updateDeviceSettings`, returning a
  `DeviceSettingsResource` with the inherited defaults, where each comes from,
  and which settings that level may change. Accounts also carry
  `device_settings`, and `effective_device_settings` with
  `expand: ['effective_device_settings']`.
- **js:** `deviceSettingsCatalog`, `settableDeviceSettings`,
  `readDeviceSetting` and `deviceSettingsPatch` describe how to render and
  write each device setting.
- **server:** Per-user button layouts: users take a `button_template`
  (expandable), `users.listButtonOverrides` / `createButtonOverride` /
  `delButtonOverride` manage the buttons a user changes on top of it, and a
  device's resolved buttons carry `source_user`.
- **server:** Accounts carry `outbound_announcement_clip`, the clip played to
  both parties when an outbound call to an external number is answered, and
  `customer_ordering_enabled` (with the resolved `customer_ordering_effective`)
  to override the platform's hardware-ordering default for one account.
- **js, server:** Account pricing carries `toll_free_minute_rate_decimal`, the
  per-minute rate for inbound calls to the account's toll-free numbers. It is
  absent when the account can neither order toll-free numbers nor holds one.
- **js:** `PhoneNumberOrdering` searches toll-free numbers by vanity word (e.g.
  `800-HELP`), and shows the toll-free tab only to accounts that can order
  toll-free numbers.
- **react/onboarding:** The onboarding rates card groups rates as Monthly and
  Calling, and includes the toll-free per-minute rate when it applies.
- **js, react:** Component handler setters accept `undefined` to unwire a
  callback, and a React wrapper clears a handler when the host stops passing
  it. `useUpdateHandlerWithSetter` is exported for wrappers of your own.

### Deprecations

- **react/softphone:** `useSoftphone().duration` is deprecated in favour of
  `useCallDuration(activeCall)` and will be removed in the next major release.
  It is now read on demand, so `useSoftphone()` consumers no longer re-render
  on every tick of the call clock.

### Bug Fixes

- **react/softphone:** Repeated taps on answer, decline, hang up, mute, hold,
  transfer, merge, conference hold and switch are ignored. A second
  `placeCall` is dropped while one is still being placed, and repeat calls to
  the same number are throttled.
- **react/softphone:** Directory presence re-subscribes when the server reports
  it unavailable or the subscription fails, and survives a failed refetch on
  reconnect.
- **react/softphone:** Dial pad matching waits for a second key before offering
  partial number matches, matches a presence status only as the whole label,
  closes the list when the directory empties, and keeps a picked contact's
  number and presence current.
- **react/softphone:** The web dial pad fits its keys to the available height
  in small hosts, keeps its proportions and size as it shrinks or the directory
  opens, stays still as the first digit is typed, and centres the match row
  with a visible scrollbar, including in Firefox. Its size is decided before
  the first paint.
- **js, react:** `CallHistory`, `CallLogs`, `Voicemails`, `PhoneNumbers` and
  `PhoneNumberOrdering` no longer redraw or reload when given unchanged
  options or props, while explicit repeat calls to `CallHistory` and
  `Voicemails` setters still reload. React wrappers pass a prop on only when
  its value changes, including in-place changes, and report a throwing setter
  once per value.
- **js:** `AIAgent` applies stored initial values when it switches to host
  mode.
- **react/onboarding:** The splash screen lists only the steps that are
  active, and custom locales keep compiling.
- **react/onboarding:** Suggested extensions never start with 911 and are never
  112 or 999.
- **server:** `AccountCreateParamsBase` and `AccountCreateAddress` are
  exported.

## [3.8.0](https://github.com/dialstack/dialstack-sdk/compare/v3.7.0...v3.8.0) (2026-10-25)

### Features

- **react/softphone:** `SoftphoneProvider` takes a `directory` of
  `DirectoryContact` entries (colleagues, departments or any other
  destination) that the user can pick from instead of typing a number when
  transferring or adding a call. Each entry has a stable `id`, a `label` and a
  `destination` (anything the number field accepts), plus an optional
  `description`, `group` heading and `tags`, shown as chips. The list is
  searchable by any of those fields, and a number-like search matches however
  it is punctuated. Typing a destination still works. Transfer and add call
  now open in a full-screen dial panel that shows the picked or typed
  destination. Pass a new array when the directory changes.
- **webrtc:** `listDirectory()` entries carry `extensionNumbers`, the
  colleague's active extensions dialable from this account (empty when they
  have none).
- **js, react:** `CallLogs` has a search box and Direction, Status and
  date-range filters, defaulting to the last 30 days. Set them with
  `setFilters()` (React: the `filters` prop), hear about changes through
  `onFiltersChange`, and hide the toolbar with `displayOptions.showFilters`. The new
  typed `calls.list()` takes the same filters and the `page` token from a
  response's `next_page_url` / `previous_page_url`.
- **server:** `CallListParams` takes `search`.
- **js:** the `hardwareOrders` resource lists and retrieves hardware orders and
  drives their approval: `submitForApproval()`, `approve()` and
  `decline(orderId, reason)`.
- **js, server:** `Device.next_action` is the setup step a deskphone or DECT
  base still needs before it first fetches its configuration
  (`DeviceNextAction`): `provide_serial_number`, `wait_for_release`, or
  `factory_reset` with an `after_reset` of `plug_in` or
  `set_provisioning_url`. It is `null` when nothing is needed, and always for
  DECT handsets.
- **js:** `deviceReadiness()` returns `steps`, the readiness steps that apply
  to the device. DECT handsets skip `provisioned`, since their base fetches
  their settings, so `currentStep` and `completedCount` now count only the
  applicable steps.
- **js:** `OnboardingLocation.timezone` is the read-only IANA time zone
  resolved from the location's address (`null` when none could be resolved).
  The location's devices set their clock to it; `RegionalSettings.timezone`
  still overrides it for a device.
- **js, server:** `EffectivePricing.fair_use` (`FairUse`) reports the account's
  Fair Use Policy: the monthly minutes included per user, individually and
  pooled, and the price of each minute past them.
- **js, server:** `Tos.service_setup_fee` is the account's one-time service
  set-up fee, in cents. The onboarding agreement screen shows it next to the
  monthly rates.
- **js:** the phone number ordering component searches and orders toll-free
  numbers. `SearchType` gains `toll_free`, `availablePhoneNumbers.search()`
  takes `numberType` (`PhoneNumberType`: `local` or `toll_free`), and
  `AvailablePhoneNumber` carries `number_type`. Ordering a toll-free number
  discloses that its inbound minutes are billed. Because toll-free numbers
  have no geography, `city`, `state`, `rate_center` and `lata` on
  `AvailablePhoneNumber` are now optional: code that reads them as `string`
  needs a fallback.
- **js:** `DIDItem.number_type` identifies toll-free numbers. The onboarding
  portal leaves them out of caller ID name and directory listing, which
  toll-free numbers don't support, and `phoneNumbers.update()` rejects such a
  change with an `ApiError` whose `code` is `toll_free_not_supported`.
- **js, react:** the phone number ordering component explains failures in
  plain, translated language, keyed off the API's error code rather than its
  text. `onOrderError` receives a `PhoneNumberOrderErrorEvent`: `error` is now
  always the translated message the component shows, and `message`, `code`,
  `status`, `details` and `order` carry the underlying detail for logs. The new
  `onOrderPending` callback (`PhoneNumberOrderPendingEvent`) fires when the
  component stops checking an order the carrier hasn't finished; the order
  still completes on its own. `phoneNumberOrders.create()` rejects with an
  `ApiError` whose `code` is `phone_number_limit_exceeded` or
  `phone_numbers_already_claimed`.
- **js, react, webrtc:** the SDK identifies itself to DialStack with a
  `DialStack-Client` header on API requests and the softphone's signaling
  connection, naming its packages, their versions and the components in use.
  Set `appInfo` (`ClientAppInfo`: a `name` and optional `version`) on
  `loadDialstackAndInitialize()`, or on a standalone `SoftphoneProvider`, to
  report your application too; `PhoneOptions.client` does the same for a
  `DialStackPhone`. `ClientInfo` is exported for packages that report without an
  instance. Components no longer set a `data-dialstack-sdk-version` attribute.

### Bug Fixes

- **js:** `devices.listCompatibleButtonTemplates()`,
  `devices.listButtonOverrides()`, `buttonTemplates.list()` and
  `buttonTemplates.buttons.list()` page by the `page` token from a response's
  `next_page_url` / `previous_page_url` (`CursorListOptions`). They sent bare
  `starting_after` / `ending_before`, which the API ignores, so asking for the
  next page returned the first one again. The bare fields stay in the type,
  deprecated and no longer sent.
- **js:** removing `CallLogs` while it was loading and attaching it again left
  a spinner showing forever; it now reloads.
- **js:** in host mode, the AI agent component leaves hidden fields out of its
  submit payload. A hidden FAQ was submitted as `faq_responses: []`, which
  erased the agent's FAQ when passed to the API.
  `AIAgentHostSubmitPayload.name` and `faq_responses` are now optional.
- **react:** the errors thrown by `DialstackComponentsProvider` and the
  softphone link to docs pages that exist.

## [3.7.0](https://github.com/dialstack/dialstack-sdk/compare/v3.6.0...v3.7.0) (2026-10-19)

### Features

- **react/softphone:** `SoftphoneProvider` takes a `resolvePeer` callback that
  looks up each call's remote party in your own records (for example, the
  customer behind a caller ID). The `name` it returns becomes the call's title
  in place of the caller-ID name or number, and the `avatar` (initials, or an
  image URL that falls back to the initials if it fails to load) is shown
  wherever the screen has room. A `null` result, a rejection or a throw leaves
  the default display. Pass a new function when its answers would change: live
  calls are resolved again, and removing the callback clears resolved peers.
- **react/softphone:** the web softphone has a compact size tier for small
  hosts (below about 300×480). It sizes itself from its host and applies the
  tier to every screen, including the E911 banner, call waiting, held calls
  and transfer actions. The new `layoutVariant` prop pins a tier: `'auto'`
  (default), `'full'` or `'compact'`.
- **server:** `hardwareOrders.checkout()` and `hardwareOrders.request()` take
  optional `HardwareOrderPlaceParams` before the account options, whose
  `location` says where every deskphone and DECT base on the order is going.
  It may be omitted when the account has a single location. A location that
  contradicts where a user staged on the order is seated is refused with the
  new `location_conflict` code.
- **js:** non-portable numbers from a portability check carry a `reason`
  (`NonPortabilityReason`: `unsupported_rate_center`, `unsupported_carrier` or
  `unsupported_number`; more may be added, so keep a default branch) and the
  current carrier as `losing_carrier_name` when known. The new
  `describeNonPortable()` helper turns one into a message, and the onboarding
  portal's porting step uses it to explain each number it can't port.
- **js, server:** `DECTHandset.ipei` is now typed `string | null`. It is `null`
  for the handset of a kit that left the factory paired to its base (such as
  the snom M253) while its IPEI isn't known yet; such a handset sits in slot 1
  of its base. Code that reads `ipei` as a `string` needs a fallback.

### Bug Fixes

- **js, server:** deskphones and DECT bases always have a location. A device
  created without one gets the account's only location, else its main
  location, and `location` / `location_id` on `Device`, `ProvisionedDevice`
  and `DECTBase` are typed non-null for them. On update, `null` resets the
  location to that default instead of clearing it. The `'location'`
  `DeviceReadinessPrerequisite` is deprecated, as it is no longer reported.
- **react:** before assigning a user to a device, the onboarding portal moves
  the device (for a DECT handset, its base) to the user's location, so the
  assignment isn't refused for a location mismatch. `OnboardingUser` gains
  `location`.
- **server:** every account now has an outbound porting PIN from creation;
  `AccountPortOutPin.pin` is no longer `null` for an account without numbers.

## [3.6.0](https://github.com/dialstack/dialstack-sdk/compare/v3.5.0...v3.6.0) (2026-10-09)

### Features

- `AccountConfig.intercom` (JS and server) sets who may receive an
  auto-answer intercom: `{ mode: 'off' }`, `{ mode: 'everyone' }`, or
  `{ mode: 'selected_users', users }`. Omit it on update to keep the current
  policy; `null` resets it to `everyone`, which is also the default. Only a
  secret API key can change it — component sessions cannot.
- **js:** `deviceDisplayName()` resolves the name a device is shown under: its
  stored name, else its primary user's name (fetch the device with
  `expand[]=users`), else its hardware identity, and reports which in
  `source`. A device shared by several users does not take a user's name.
- **js:** port orders gain `requested_foc_timezone`, the IANA zone that
  `requested_foc_date` and `requested_foc_time` are read in. It defaults to
  `America/New_York`. The carrier port-time window helpers (`focTimeOptions`,
  `isFocTimeInWindow`, `focWindowIn`, `focZoneLabel`, …) are now exported.
- **js:** `admin.users.list()` lists the account's administrators
  (`AdminUser`), including those with no phone service; each entry's `user`
  links to their user. The onboarding portal's team step lists administrators
  and can give them phone access.
- **js:** `resolveRoutingTarget()` accepts `{ refresh: true }` to fetch the
  target again instead of using the cached result.
- **react:** the `DialPlan` ref gains `refreshResources(resourceIds?)`, which
  refetches the targets the host edited (for example after `onOpenResource`)
  and updates the nodes that show them, without marking the plan as changed.
- **server:** `calls.delRecording()` and `calls.delTranscript()` permanently
  delete a call's recording, or its transcript, summary and sentiment. The
  other half and the call log entry are kept.
- **server:** hardware orders gain `po_number`, `shipments`
  (`HardwareOrderShipment`) and `account`, which can be expanded with
  `expand: ['account']`.

### Bug Fixes

- **webrtc:** a call that ends while it is being answered no longer takes or
  keeps the microphone, sends an answer, or reports mic and answer errors.
  ICE candidates arriving after a call ends are ignored. An answer that fails
  on a call that is still live is now reported.
- **react:** the dial plan editor no longer shows a timeout or a No Answer
  exit on a node whose target is another dial plan, which takes over the call.
- **js:** the phone numbers component shows a port's transfer date on the day
  it was requested, keeps cancellation dates in local time, and reads the
  carrier's FOC in the order's zone.
- **react/onboarding:** new users' suggested extensions come from the user
  range and account for every existing extension, and an extension already in
  use shows an error.

## [3.5.0](https://github.com/dialstack/dialstack-sdk/compare/v3.4.0...v3.5.0) (2026-10-05)

### Features

- **js:** `AccountConfig` gains `transcription_inbound_enabled`,
  `transcription_outbound_enabled` and `transcription_internal_enabled` to turn
  transcription on or off per call direction (default `true`). They narrow
  `transcription_enabled`, which must also be on.
- **server:** queues gain `ring_busy_agents`, which rings members who are on a
  non-queue call instead of skipping them. Defaults to `false`.
- **server:** `DeviceCheckSyncLine.retiring` marks an entry for a user recently
  removed from the device.
- **webrtc:** a server error for a call action (hold, hangup, transfer, …) is
  reported on the phone's `error` event with that call's `callId`, instead of
  `null`.
- **react/softphone:** `SoftphoneProvider` accepts an `answerIncoming` prop to
  replace the default `call.answer()` when a call is accepted in-app.

### Bug Fixes

- **webrtc:** more reliable connections and call teardown. `connect()` and
  `setToken()` wait for a connect already in flight instead of throwing,
  `connect()` recovers after `disconnect()` or a lost connection, expired
  session tokens are never used, and calls always emit `ended` when they end.
  `PhoneErrorCode` adds `call_limit` and `token_refresh_failed`.
- **react/softphone:** a failed token fetch shows as a connection error.
- **react:** the dial plan editor shows nodes saved with the documented
  `schedule`, `target`, `prompt_clip`, `clip` and `voice_app` keys, which
  previously opened empty.
- **js:** `DeviceSettings` and the other provisioning types now use the API's
  snake_case keys (`vlan_id`, `call_waiting_enabled`, …). The API ignored the
  previous camelCase keys, so settings written with them had no effect; rename
  them. Adds `codecs`, `sip_transport`, `call_waiting_dialtone_enabled`,
  `ring_group_silent_ring_enabled` and `provisioning`.
- The published packages no longer install build and test tooling as
  dependencies. The `@xyflow/react` peer range of `@dialstack/sdk-react` is
  widened to `^12.0.0`.

## [3.4.0](https://github.com/dialstack/dialstack-sdk/compare/v3.3.0...v3.4.0) (2026-09-28)

### Features

- **server:** new `blockedNumbers` resource — `create`, `retrieve`, `update`,
  `del` and a paginated `list`, keyed by phone number.
- **server:** `queues.updateMember()` changes an existing member's `position`
  or `penalty` in place.
- **server:** a user's voicemail greeting can be an audio clip. Set
  `voicemail_greeting_clip` when updating a user (or `null` to stop using the
  clip); `User.voicemail_greeting_clip` reports it, and
  `VoicemailGreeting.audio_clip` is now always present (`null` for an uploaded
  or recorded greeting).
- **server:** `find_me_follow_me` is typed on the user config (`FMFM`). Besides
  the primary ladder it can carry named `alternates`; pass an alternate's `key`
  as `find_me_follow_me_key` to `calls.create()` to ring that ladder instead.
  A config may carry alternates only, in which case `steps` is empty and the
  fallback fields are omitted.
- **server:** hardware orders gain shipping. `hardwareOrders.update()` now
  accepts `ship_to_recipient`, `ship_to_address`, `shipping_quote` and
  `shipping_method` (with `items` optional), orders report the same fields, and
  `hardwareOrders.shippingQuotes.create()` / `.retrieve()` fetch carrier
  options for an order.
- **server:** `hardwareOrders.request()` asks DialStack to place a draft order
  for a platform that cannot check out itself yet. Nothing is charged; the
  order stays a draft with `requested_at` set.
- **server:** new hardware checkout conflict codes: `ship_to_incomplete`,
  `shipping_quote_expired`, `no_default_payment_method`,
  `payment_method_pending_verification`, `hardware_line_backordered`,
  `resale_certificate_required`, `hardware_order_changed_while_pricing` and
  `hardware_checkout_live_only`.
- `buttonTemplates.create()` (JS and server) accepts the template's `buttons`
  to create its full layout in one call, and takes `expand: ['buttons']` to
  return them. `ButtonCompatibilityReason` gains `displaced_by_own_line`.
- `serial_number` on `Device`, `ProvisionedDevice` and `DECTBase`, settable
  (or cleared with `null`) through `UpdateDeviceRequest`. Deskphones and DECT
  bases only.
- `AccountConfig.recording_retention_days` controls how long call recording
  audio is kept (default 365 days, maximum 2555). The documented default for
  `transcript_retention_days` is now 365 days.
- **react/softphone:** the web softphone sizes to its host. It fills the height
  it is given, or the height set with the `--ds-softphone-height` CSS custom
  property; when the host is too short, the screen scrolls and the call
  controls stay pinned at the bottom.
- **react/softphone:** the in-call keypad is now a mode of the call screen
  rather than an overlay on top of it.
- **react/softphone:** the emergency-address prompt is one line and expands
  over the dial pad when opened, instead of pushing it down.

### Bug Fixes

- **react/softphone:** layout fixes across every screen — dial keys stay round
  and capped in size, the connection indicator no longer overlaps content, the
  transfer, add-call and call-waiting overlays fit the space they get, and the
  incoming screen matches the in-call screens, with the caller's name staying
  put when the call connects.
- **react/dial-plan:** an Internal Extension node's timeout is shown as inert
  only when its target controls its own ring timing (a user with a Find Me /
  Follow Me ladder): the field is greyed out and the node omits the seconds.
  Elsewhere the stored timeout stays editable and visible.

## [3.3.0](https://github.com/dialstack/dialstack-sdk/compare/v3.2.0...v3.3.0) (2026-09-21)

### Features

- **webrtc/react:** the softphone can merge two calls into a local three-way
  conference. `SoftphoneContext` gains `mergedCalls`, `isMerged`, `canMerge`,
  `conferenceAudio`, `mergeCalls()`, `splitMerge()` and `hangupConference()`,
  and the web in-call screen gets a Merge/Split control. Capped at two legs;
  incoming calls are refused while merged, and hold applies to the whole
  conference.
- **react/softphone:** a host can hand the provider a phone it already owns.
  `SoftphoneProvider`, `SoftphoneCore` and `usePhone` take `existingPhone`,
  adopt any calls already live on it, and `onIncomingCall` now reports `callId`
  — which is what lets a native OS call UI map its session to an SDK call.
  Outbound calls can be reported to the OS through a `placeOutbound` seam so
  they survive backgrounding.
- **webrtc:** `DialStackPhone.setToken()` sets the token for the next connect,
  for boot or push-wake when `onTokenExpiring` cannot help because the phone
  is not connected yet. Refuses on a connected or connecting phone. New
  `isConnecting` getter.
- **webrtc:** a platform can defer an inbound call's microphone until the call
  is answered, with `deferInboundCapture`. A deferred capture that then fails
  surfaces through `Call.onCaptureFailure()` and the new `CaptureDeferred`
  error.
- **server:** queues can offer a caller an exit key — `Queue.exit_key` and
  `exit`, plus a `queue.call.exited` event carrying `wait_seconds`.
- **js/server:** call logs group by conversation, through the new
  `CallLog.related_call`.
- **js/server:** `AccountConfig` gains per-direction recording
  (`recording_inbound_enabled`, `recording_outbound_enabled`,
  `recording_internal_enabled`, default true) and
  `transcript_retention_days` (default 90, maximum 2555).
  `TranscriptStatus` gains `disabled` and `skipped`.
- **js/server:** a platform can choose an account's terms variant — new
  `TosVariant` (`standard` | `hipaa`) on create and update, with
  `Account.tos_resign_by` exposing a re-signature deadline.
- **server:** `Account.port_out_pin` — the five-digit PIN a losing carrier
  requires to port a number away.
- **js/server:** numbers and users carry a service location, distinct from
  `directory_listing_location`.
- **js:** the IVR menu node can accept extension entry, and dial-plan nodes can
  declare a timeout override in the editor, with the node badge showing what
  the node will actually do.

### Bug Fixes

- **webrtc:** build only one answer when an offer arrives while the microphone
  is still being acquired.
- **server:** stop a park-slot subscription after a 401 or 403 instead of
  reconnecting against a credential that will keep failing; the rejection is
  reported through `onError`.
- **react/softphone:** never rebind the emergency address while a call is up.
- **js:** render a feature code verbatim in the call log instead of
  reformatting it as a phone number.
- **js:** read a user's escalation ladder off the key the API actually emits.
- **js/server:** `EffectivePricing.per_voiceai_location_rate` is typed optional,
  matching what the API already returns — it is absent for an account that
  cannot incur the fee. Absence is not `0`, which remains a billable line with
  no agreed price.

### Performance

- **js:** drop the count-estimate request the call log made on every page.

## [3.2.0](https://github.com/dialstack/dialstack-sdk/compare/v3.1.0...v3.2.0) (2026-09-03)

### Features

- **react/softphone:** the softphone can start a second call during an active
  one. An **Add call** control on the in-call screen dials a new destination and
  puts the current call on hold. Until now a second call could only come from an
  incoming call or a transfer.
- **server:** a Queue's `timeout_seconds` destination can now be another queue.
  `QueueTimeout` gains `{ type: 'queue'; queue: string }`. A target that would
  close a routing loop is rejected when you write it.
- **server:** `hold_music_clip` on queues — an audio clip (`aud_...`) for a
  queue's hold music on create, update and read; `null` falls back to the
  account's.
- **server:** `calls.create()` takes `did`, the account number to present as
  caller ID for that one call. Must be active and outbound-enabled. Omit for the
  standing caller ID. Ignored for calls to an internal extension.

### Bug Fixes

- **webrtc:** never send an offer carrying no ICE candidate — the cause of
  intermittent no-audio calls, mostly on React Native.
- **webrtc:** `call()` and `answer()` no longer hang when a call ends while ICE
  is still gathering.
- **server:** the ESM build threw `_NPM_PACKAGE_VERSION_ is not defined` on every
  request; `react` silently stopped stamping the SDK version.
- **server:** document `timeout_seconds` — 0-3600 seconds, default 300, `0`
  meaning the maximum.

## [3.1.0](https://github.com/dialstack/dialstack-sdk/compare/v3.0.0...v3.1.0) (2026-08-27)

### Features

- **js:** new `account.effectivePricing.retrieve()` — the rates in force today,
  plus any agreed change that has not started yet. A rate change is
  boundary-only: it takes effect at the start of the next month, so
  `account.pricing` is the latest agreed schedule and is not always what the
  account is being billed. Read effective pricing whenever you show a customer
  what something costs. A rate of `0` means no rate was agreed for that line —
  render no figure rather than `$0.00`.
- **js:** `DialStackInstance.livemode` — whether the instance is operating on
  live data, derived from the publishable key's prefix, so a component can tell
  sandbox from live without reading the account.
- **js:** the phone numbers table shows each number's inbound caller ID prefix.
- **server:** the `agreement_acceptance` session component, and the
  `EffectivePricing` type. Accepting the subscription agreement is now its own
  component, separate from `account_onboarding`: a session minted without it can
  read the agreement but not accept it, so enable both when the portal you mint
  for is meant to be able to sign. Enabling it is an attestation that the person
  you minted for may sign on the account's behalf.
- **react/onboarding:** `OnboardingPortal` takes `canAcceptAgreement`. Pass
  `false` for a signed-in user who may not sign, and the gate explains that
  instead of offering an accept button that fails. It defaults to `true`, and a
  rejected acceptance now reports that the session is not permitted to accept
  rather than a generic failure.
- **react/onboarding:** the overview screen shows the account its standing
  monthly rates, and adding a user seat or a phone number states the billing
  impact at the point of the action — the create-member dialog, the grant-seat
  confirm, the port-order review step, and the number-ordering widget. A seat is
  quoted from the moment it exists, a number from activation.
- **react/onboarding:** a port order accepts many numbers pasted at once, with
  per-number validation and conflicting entries called out individually.

### Bug Fixes

- **react/dial-plan:** an External Number the validator rejects no longer fails
  in silence. The entry keeps its text, the field is marked invalid, and a
  plain-language message explains the rejection. Save is held shut while any
  config panel holds a rejected entry, and a rejected entry leaves the node's
  stored number alone — previously a single backspace could wipe a live routing
  destination, and saving could confirm an empty external-dial node that skips
  to Next or hangs up at runtime.
- **react/dial-plan:** the External Number field has an accessible name, its
  error is linked to the input with `aria-describedby`, and the draft is keyed
  to the node rather than to its value, so switching between two nodes holding
  the same number no longer carries the previous node's error across.

## [3.0.0](https://github.com/dialstack/dialstack-sdk/compare/v2.1.0...v3.0.0) (2026-08-11)

`@dialstack/sdk` is now four packages, one per audience.

### Breaking changes

- **`@dialstack/sdk` is replaced by four packages.** Update your imports:

  | Before                  | After                   |
  | ----------------------- | ----------------------- |
  | `@dialstack/sdk`        | `@dialstack/sdk-js`     |
  | `@dialstack/sdk/react`  | `@dialstack/sdk-react`  |
  | `@dialstack/sdk/webrtc` | `@dialstack/sdk-webrtc` |
  | `@dialstack/sdk/server` | `@dialstack/sdk-server` |

  Subpaths follow their package: `@dialstack/sdk/pure` becomes
  `@dialstack/sdk-js/pure`, and `@dialstack/sdk/react/onboarding` becomes
  `@dialstack/sdk-react/onboarding`.

  The exported names are unchanged, so this is a find-and-replace on specifiers.
  `@dialstack/sdk` is no longer published.

  `@dialstack/sdk-webrtc` and `@dialstack/sdk-server` install with **no
  dependencies and no peers at all** — a headless softphone or a Node client no
  longer pulls in React, a component library or the dial-plan editor.

  `@dialstack/sdk-react` peers `react`, `react-dom`, `@dialstack/sdk-js` and
  `@xyflow/react`.

- **Each React component has its own entry point, and the package root no longer
  exports them.** `@dialstack/sdk-react` exports the provider and hooks; import a
  component from its own subpath so a bundler can drop the ones you don't use:

  ```js
  import { Softphone } from '@dialstack/sdk-react/softphone';
  import { DialPlan } from '@dialstack/sdk-react/dial-plan';
  ```

  Available subpaths: `softphone`, `dial-plan`, `onboarding`, `ai-agent`,
  `call-logs`, `voicemails`, `call-history`, `phone-numbers`,
  `phone-number-ordering`.

## [2.1.0](https://github.com/dialstack/dialstack-sdk/compare/v2.0.0...v2.1.0) (2026-08-10)

### Features

#### Softphone

- **webrtc, react:** audio input and output device selection. The phone
  enumerates the available microphones and speakers as `AudioDeviceList`
  (`inputs` / `outputs` of `AudioDevice`), lets you pin either one, and switches
  the microphone mid-call without dropping the call. A pinned microphone is
  remembered across sessions; asking for the OS default clears the pin rather
  than pinning the device that happens to be default. The React softphone ships
  a device picker in the in-call controls, and re-enumerates once a call grants
  microphone access — device labels are empty until then.

#### Web components

- **js:** the phone-numbers component takes a search bar, filtering the list as
  you type and following the admin portal's search convention.
- **js:** new appearance tokens for control height, input fill, placeholder
  color, and focus-ring offset, so embedded components can be matched to a
  surrounding form more closely.

#### Server SDK

- **server:** park slots. `presence.list` reads the calls currently parked in an
  account — pass `parkSlots: true` for every occupied slot, or `parkSlotNumbers`
  to read specific slots including free ones. A `ParkSlotPresence` carries the
  slot number and its `parked_call` (`null` when free), and a parked call
  reports the caller, who parked it, their extension, when it was parked, when
  it rings back, and whether it is `'parked'` or `'ringing_back'`. Presence
  responses are discriminated by `object`, and a park-slot subscription streams
  slot changes as they happen. A refused presence stream is reported rather than
  retried silently.
- **server:** `admin.users.list` and `admin.users.retrieve` read the people who
  can administer an account in the portal. This is a different population from
  `users.list()` — an account owner typically has no voice user and so appears
  only here — and the two overlap by email address, which `AdminUser.user`
  resolves. Read-only, and expandable with `expand: ['user']`.
- **server:** new resources — `voicemails`, `voicemailGreetings`, `faxes`,
  `devices`, `buttonTemplates`, `hardwareOrders`, `callLogs`, `recordings`, and
  `listeners`.
- **server:** account subscription-agreement retrieval and acceptance. Read the
  agreement in effect and its acceptance state, and record an acceptance with
  the pricing it was agreed against.
- **server:** `expand[]` is supported on voice apps, dial plans, ring groups,
  queues, and AI agents, and forwarded along with `search` on `users.list` and
  `users.retrieve`.
- **server:** `accounts.create` takes an `address`, which becomes the account's
  main location — the default location for emergency calling and for tax and fee
  jurisdiction. `billing_address` is deprecated in its favor but still accepted;
  exactly one of the two is required, enforced in the types so omitting both or
  sending both is a compile error rather than a rejected request.

### Bug Fixes

#### Softphone

- **webrtc:** a locked microphone — held by another application — is reported
  separately from a missing one, instead of both surfacing as "no microphone".
- **webrtc:** a microphone the live call rejects is no longer persisted as the
  saved device, so a failed switch doesn't carry into the next call.
- **webrtc:** an explicit device switch is requested with `exact`, so asking for
  a specific microphone either gets that microphone or fails, rather than
  silently capturing a different one.
- **webrtc:** speaker "system default" and mid-call microphone switching now
  work as documented.
- **webrtc:** the browser's inability to enumerate audio devices is surfaced to
  the user rather than presenting an empty picker.
- **webrtc:** early media is skipped on stacks without `pranswer` support, and
  support is probed at connect time in the correct signaling state. A missing
  WebRTC stack is treated as inconclusive rather than unsupported.
- **react:** the in-call controls wrap onto two rows so the device picker fits
  alongside the native controls.

#### Server SDK

- **server:** `page` is reachable on every paginated list, `extensions.list`
  paginates, and `limit=0` is no longer dropped.
- **server:** errors carry the code and message from the API's error body
  instead of a generic message.
- **server:** `Voicemail.call` is typed as always present rather than optional —
  it is `null`, not absent, for a voicemail with no resolvable call.
- **server:** `calls.list` filters on the supported `did` (the phone number's
  id) rather than the unsupported `endpoint_id`.
- **server:** device and button types are declared from the API spec rather than
  reused from the browser models, so the server surface no longer carries the
  browser models' deprecated `*_id` aliases.
- **server:** `devices.list` no longer advertises a `button_template` expansion
  it does not support.

## [2.0.0](https://github.com/dialstack/dialstack-sdk/compare/v1.2.0...v2.0.0) (2026-07-31)

### Breaking changes

- **server:** `accounts.create` now requires `email` (the account owner's email),
  `primary_contact_name`, `billing_address`, and `pricing`. Calls that omitted any
  of them are rejected. `primary_contact_name` is also emitted on the account
  object.
- **server:** the rates on `AccountPricing` (`per_user_rate`, `per_did_rate`,
  `per_voiceai_location_rate`) are no longer nullable — they are always present on
  a retrieved pricing singleton. Writes are range-checked; a rate outside the
  permitted range is rejected and the API error names the accepted range.
- **server:** `account_role` is removed from the user wire and from
  `OnboardingUser`. It is no longer emitted or typed, so code branching on it must
  be reworked; the built-in onboarding team list no longer renders a role badge.
- the `users.endpoints` resource (`list` / `update`) and the `OnboardingEndpoint`
  and `UpdateEndpointRequest` types are removed. Endpoints are an internal
  operator resource — manage them through device assignment
  (`devices.assignUsers`) instead.

### Features

#### Softphone

- **react:** React Native softphone, shipped as its own `@dialstack/sdk-native`
  package over a headless call-state core shared with the web softphone. The
  React Native peer libraries are declared as optional peer dependencies, and
  `./components/softphone-theme` and `./components/softphone-icons` are published
  as subpaths for native consumers.
- **react:** multi-call support — call waiting, switching between calls, and
  automatic hold of the call you switch away from. `useCalls` exposes the call
  list with per-call actions, and the web UI stacks incoming calls and offers a
  switchable held-call list.
- **react:** attended transfer — place a consult call, talk to the transfer
  target, then complete or cancel. Consult and original are freely switchable and
  the in-call controls stay available throughout.
- **react:** E911 emergency-address binding in the softphone. The provider binds
  the user's chosen dispatchable address to the network it registers from, prompts
  when no address is bound, and re-binds when the network changes. The wait for a
  re-bind is capped so a stuck bind fails fast rather than hanging.
- **webrtc:** in-band token refresh — the phone invokes an `onTokenExpiring` host
  callback shortly before the token expires and re-authenticates over the live
  socket, with no reconnect and no dropped call. Forwarded through `useCalls` and
  both providers.
- **webrtc:** stale-session watchdog — an app-layer ping/pong plus a wake probe
  detects a session the network silently dropped (laptop sleep, backgrounded tab)
  and reconnects it.
- **webrtc:** DTMF on React Native, sent as native RTP telephone-events. The
  keypad is capability-gated and hidden where DTMF cannot be sent.
- **react:** incoming-call ringtone in the web softphone, plus live appearance
  theming that matches the other components.
- **react:** call and connection errors surface in the built-in softphone UI, and
  genuine errors are always logged to the console — no opt-in flag. The chip shows
  a generic message while the specific error still reaches your `onError`.
- **webrtc:** inject the signaling-socket factory and the storage adapter
  (`PhoneOptions.createSignalingSocket` / `storage`) instead of bundling a
  platform implementation, so the React Native build keeps its own User-Agent and
  persistence.
- **webrtc:** the signaling URL is now derived from `apiBaseUrl` (`api.` →
  `webrtc.`) when `signalingBaseUrl` is not given, an explicit base wins over the
  derived default, and `http(s)` bases are upgraded to `ws(s)`.
- **webrtc:** `session_replaced` is handled as a terminal close reason: when a
  newer connection takes over the user's session slot the phone stays closed
  rather than reconnecting into a takeover war. A manual `reconnect()` is still
  allowed. Every other fatal eviction still auto-reconnects.

#### Presence

- **webrtc:** presence subscribe — watch a set of users and receive their status
  live. `presence.subscribe` requires an explicit user list, unknown users come
  back with an unknown status, and a failed subscribe names the users that failed
  instead of reporting a status.
- **webrtc:** resolve the presence watch-list from `GET /v1/me/directory`.
- **server:** `do_not_disturb` on the user resource and on presence — a separate
  axis from `state`, always emitted on responses. A user can be `available` and
  still decline calls.
- **server:** `webrtc` reachability on `UserPresence`, separate from the
  endpoint-agnostic `state`.

#### Calls and call logs

- **server:** pause and resume recording on a live call —
  `calls.pauseRecording()` / `calls.resumeRecording()` — so sensitive audio (a
  card number read aloud) is never captured. Both parties hear a confirmation
  tone.
- **server:** `GET /v1/calls/:id` now also resolves in-progress calls, so a call
  can be retrieved over its whole lifecycle. On a live call `status` and
  `to_number` are null until the call is routed and completed.
- `connected_at` on the call log — when the call was actually connected, as
  distinct from when it started.
- transcript and voicemail sentiment, carrying a magnitude on a -1..1 scale. The
  sentiment badge renders independently of the summary.
- a caller name that merely restates the caller's number is no longer rendered.

#### Accounts, numbers, and provisioning

- **server:** mode-scoped webhook endpoints. An endpoint created with a live key
  receives events from live accounts only; one created with a test key receives
  sandbox events only. The signing `secret` is returned on create only. Endpoints
  are platform-global by default; set the `DialStack-Account` header to manage a
  single account's scoped endpoints, whose events are delivered in addition to the
  platform-global ones.
- **server:** `inbound_routing` on a phone number, `'default' | 'drop'` — `drop`
  deliberately drops inbound calls with no ring and no message, and forces
  `routing_target` to null.
- **server:** `caller_id_prepend` on the phone-number types.
- **server:** `recording_enabled` and `redaction_enabled` on `AccountConfig`.
- **server:** `default_agent_visible` on `AccountConfig`, a tri-state
  account-level override for whether the managed AI agent is offered when creating
  a voice app. Null inherits the platform default.
- **server:** API reference fields drop their `_id` suffixes (`schedule` rather
  than `schedule_id`, `target` rather than `target_id`, and so on). Both keys are
  emitted and accepted during the transition; the `_id` forms are deprecated and
  the unsuffixed name wins when both are sent.
- **server:** `MaterializedButton.source` can now be `'model_default'`, for a
  button the device model gets for free because its hardware has no other way to
  reach the function. It has neither a `template_button` nor an `override`, and a
  device override at the same position shadows or suppresses it.
- **server:** `ButtonCompatibilityReason` can now be `'park_slot_not_provisioned'`.

#### Onboarding

- **react/onboarding:** assign devices to users during onboarding via
  `/v1/devices/:id/users`.
- **react/onboarding:** route numbers before an order or port-in completes, so a
  number is not left unrouted while it is in flight.
- **react/onboarding:** the subscriber-agreement (SSA) gate is variant-aware and
  serves the agreement body from the TOS API as its single source of truth.
  Acceptance is exposed through the account `tos` expand, and a superseded
  acceptance reads as none.
- **react/onboarding:** onboarding can edit the account contact email.

#### Fax

- **server:** received faxes can be attached to the notification email and purged
  from storage, with delete-on-send for outbound. The `fax_notifications` toggles
  collapse into a single `delete_documents`; `attach_pdf` remains as a
  backwards-compatible alias and defaults to false (attach is opt-in). Enabling
  `delete_documents` now requires at least one entry in `recipients` — a received
  fax would otherwise be neither stored nor delivered.

### Bug Fixes

#### Softphone and WebRTC

- **webrtc:** `connect()` and outbound calls now time out, so a wedged session
  fails loudly instead of hanging; in-flight outbound calls settle on
  `disconnect()`, and `connect()` aborts when `disconnect()` lands mid-connect.
- **webrtc:** reconnect backoff is jittered to de-synchronise clients and resets
  on successful auth rather than on socket open. `reconnect()` emits
  `reconnecting` so the connection state transitions.
- **webrtc:** the socket is torn down on a server auth-reject, so a stray
  `authenticated` frame can no longer flip the phone to connected.
- **webrtc:** `hold()` / `resume()` no-op unless the call is in a holdable state,
  and a held call can be transferred.
- **webrtc:** incoming calls are de-duplicated by `call_id`.
- **react:** dial and blind-transfer destinations are sanitized, so a pasted or
  formatted number connects; `placeCall` no-ops surface through `onError`.
- **react:** `onCallEnded` fires once per user-visible call across a transfer.
- **react:** a second inbound call is rejected as busy while a call is active, and
  placing a call over an active one no longer orphans a transfer.
- **react:** the consult is hung up if the transfer original drops mid-dial, and
  unwired on cancel rather than waiting for its `ended`.
- **react:** one call always stays active while answered calls remain; held-call
  cards render above the active call.
- **react:** the call-waiting card is an in-flow banner rather than an overlapping
  overlay, and idle multi-incoming is its own screen rather than a dial-pad
  overlay.
- **react:** autoplay-block is reported from call state rather than the answered
  event, and `audio_playback_blocked` is not surfaced on call teardown.
- **react:** connection-class failures read as "Connection error" rather than
  "Call failed".
- **react:** the transfer input clears after a transfer, the disabled Transfer
  control is greyed out, and Transfer is disabled during a transfer or with two or
  more calls.
- **react:** the dial-pad number is centred on the keypad axis on web and native.
- **react:** the React Native audio session is released on unmount.
- **react:** `usePhone` is exported publicly so the decomposed hook path works,
  and a disconnected phone rejects reads as well as writes.
- **react:** the `useCalls` call list is cleared on phone change during render.

#### E911

- **react:** the E911 address that was actually presented is used to resolve the
  active address and the bound check, rather than the first address in the list,
  and it is latched to the socket's `authenticate` frame.
- **react:** a newly-created address is presented so it binds; an already-anchored
  address is treated as bound with no reconnect; a redundant reconnect is skipped
  when the saved address is already network-bound.
- **react:** binding is no longer marked bound off a stale `registered_ip`.
- **react:** binding state resets on user (token) change, is reconciled when a
  timed-out reconnect later settles, and the loading flag clears on terminal
  connection states so the prompt is not suppressed forever.
- **webrtc:** E911 state codes are normalized to a two-letter code before
  validation.
- **webrtc:** a live primary connection is not torn down when a rebuilt
  registration subscription fails.

#### Numbers, porting, and call logs

- port orders that are approved present as pending rather than active, and the
  transfer date is gated on `submitted_at` rather than status.
- a released number no longer masks a completed re-port, and routing resolves the
  live number rather than a lingering released row.
- order-flow routing applies to ordered numbers rather than completed ones, and
  order/port numbers resolve from a fresh full list so routing persists.
- call logs render defensively for unattributed rows: a labelled number is
  formatted and internal identifiers are withheld, call-party fall-through is
  escaped, the WebRTC address-of-record shape is guarded, and the stored voicemail
  sentinel is localized.
- call routing is hidden for fax numbers in the phone-numbers table.

#### Onboarding

- **react/onboarding:** the portal fails closed when the account fetch fails
  during bootstrap.
- **react/onboarding:** the subscriber-agreement gate is skipped when acceptance
  is not required, no longer clips plan prices in the pricing box, and aligns to
  the top rather than centring.
- **react/onboarding:** primary-DID onboarding is retired, and a retired primary
  number is bypassed after number orders.
- **server:** ownerless accounts converge, and a committed update is no longer
  reported as failed.
- **server:** the unimplemented public `tos_status` filter is dropped; status is
  carried on create and update instead.

## [1.2.0](https://github.com/dialstack/dialstack-sdk/compare/v1.1.0...v1.2.0) (2026-06-22)

### Features

- **server:** user presence API — single-user and bulk reads
- per-DID SMS port-out toggle, configurable after a number is created
- voicemails now reference their originating call (`expand[]=call`)
- **react/onboarding:** in-band subscriber agreement (SSA) acceptance gate at first login
- **react:** route in-progress port/order numbers before the port or order completes
- **webrtc:** local ringback tone on `call.ringing`
- **webrtc:** apply network early media as a JSEP provisional answer (pranswer); ringing on `180` only

### Bug Fixes

- **react/onboarding:** guard port-in eligibility arrays so empty or missing values no longer white-screen onboarding
- **react/onboarding:** fail closed on agreement load and recover from a stale agreement version
- **react:** stop a released DID from masking an active re-port
- invalidate the session and retry once on an API-request auth failure
- **webrtc:** stop the event-stream reconnect loop and wind down the refresh timer on auth give-up

## [1.1.0](https://github.com/dialstack/dialstack-sdk/compare/v1.0.0...v1.1.0) (2026-06-15)

### Features

- expose the upstream API error code on `ApiError`
- expose `transfer_mode` on the AI agent types
- **react:** show "Fax" as a usage in the phone numbers table

### Bug Fixes

- **webrtc:** attach the microphone on inbound answer so the call is not `recvonly`
- **webrtc:** allow attended mode on the call transfer action
- **webrtc:** make `transfer_mode` non-nullable and expose it on server resources
- **react:** rename the phone numbers "Direction" column to "Usage"
- **react:** show a temporary badge on active phone numbers
- **react:** zoom the dial plan canvas on scroll wheel instead of panning
- **react:** clearer port-order submission — actionable failure reason, pre-submit date validation, and edit-after-failure

## 1.0.0 (2026-06-10)

### Features

- E911 emergency address registration for WebRTC softphones
- **admin:** device onboarding readiness — stepper, steady state, and guided configuration
- **admin:** enumerate steady-state signals with status icons; online implies provisioned
- **api,admin:** drag-handle reordering for template buttons
- **api,sdk:** add signed url to File object + expand[]=file on faxes
- **api,sdk:** signed url on File + expand[]=file on faxes
- extend user-session token lifetime + server-side session revocation
- **kamailio:** hold WebRTC calls for mobile push wake-up
- **kamailio:** hold WebRTC calls for mobile push wake-up
- **lib:** raise user-session MaxTTL to 7 days
- **sdk,webrtc,ari:** blind/attended transfer in WebRTC SDK + softphone example
- **sdk:** implement blind/attended transfer + softphone example UI
- **sdk:** automate SDK releases with release-please
- **sdk:** automate SDK releases with release-please
- **sdk:** session_revoked terminal close + users.revokeSessions
- **voice:** add blind transfer
- **voice:** add blind transfer to pre-built VoiceAI
- **webrtc:** echo client_call_id on the consult leg's call.trying
- **webrtc:** support transfer on inbound calls (UAS-side REFER)

### Bug Fixes

- **api,lib:** product-level position cap and add-vs-move serialization
- **api,sdk:** harden button move against races and overflow
- **api,sdk:** degrade File url signing gracefully; nullable fax file_id
- **api:** return actionable 400 for upstream ZIP search rejections
- **deps:** align @types/react to 19.2.17 across workspaces and allow go binary in admin knip
- **sdk:** take raw readiness fields at face value — no client-side clamp
- **sdk:** reject pending consult on error frames echoing the parent call_id
- **sdk:** keep just-ordered numbers out of the Cancelled tab
- **sdk:** keep just-ordered numbers out of the Cancelled tab
- **sdk:** defer inbound answer until the SDP is ready
- **sdk:** defer inbound answer until the SDP is ready
- **sdk:** don't emit a duplicate error on mic-permission denial
- **sdk:** export emergency-address + pagination types from webrtc entry
- **sdk:** hide softphone Hang up button while inbound call is ringing
- **sdk:** hide softphone Hang up button while inbound call is ringing

## [Unreleased]

### Added

- **Device readiness fields** on the `Device` type: `registration_status` (`'registered' | 'not_registered'`), `last_registered_at`, and `last_call_at`. These are always present and live-derived — `registration_status` reflects current reachability (distinct from the provisioning `status`), and `last_call_at` is the latest call attempt involving the device.

### Changed

- **`DeviceType` now includes `'dect_handset'`**: the unified `/v1/devices` endpoint already returns DECT handsets, but the SDK union previously omitted the variant. Consumers that exhaustively narrow on `DeviceType` should handle the `'dect_handset'` case.

### Breaking Changes

- **Entity ID Format Migration**: All entity IDs now use TypeID format instead of UUIDs
  - Account IDs: `acct_` prefix (e.g., `acct_01h2xcejqtf2nbrexx3vqjhp41`)
  - User IDs: `user_` prefix (e.g., `user_01h2xcejqtf2nbrexx3vqjhp42`)
  - Endpoint IDs: `ep_` prefix (e.g., `ep_01h2xcejqtf2nbrexx3vqjhp43`)
  - All IDs should be treated as opaque strings
- **Session API Changes**:
  - Session creation endpoint changed from `/api/v1/platforms/{platform_id}/accounts/{account_id}/sessions` to `/api/v1/accounts/{account_id}/sessions`
  - Platform context is now implicit (determined by API key)
  - Session response now includes `account_id` field
  - All `platform_id` fields removed from API responses

## [0.2.1-alpha.1] - 2025-11-24

### Changed

- **Session Creation Endpoint**: Updated from `/api/v1/accounts/{account_id}/sessions` to `/api/v1/account_sessions` for improved security
  - `account_id` now passed in request body instead of URL path
  - Endpoint now only accepts API keys (not session tokens)
  - Prevents session tokens from creating new session tokens

### Security

- Session creation now requires API keys only (session tokens are rejected)
- Only API keys can create sessions, preventing unauthorized session extension

### Migration

No code changes required if using the SDK. Simply update to the latest version:

```bash
npm install @dialstack/sdk@0.2.1-alpha.1
```

### Added

- **Server SDK** - Node.js SDK for server-side API operations
  - `DialStack` class exported from `@dialstack/sdk/server`
  - `sessions.create()` method for creating account-scoped sessions
  - Secure API key authentication for server environments
  - Package.json subpath exports for clean import separation
- `loadDialstackAndInitialize()` - New primary initialization function
- Eager client secret fetching for improved performance
- Automatic session refresh every 50 minutes with 1-minute retry on failure
- Synchronous wrapper API that queues operations until session is ready
- `DialStackInstance.create()` - Create embedded components
- `DialStackInstance.update()` - Update appearance for all components
- `DialStackInstance.logout()` - Clean up session and components
- Event-based communication between SDK and components
- `BaseComponent` with appearance updates and logout handling
- Styled components with CSS custom properties for theming
- `useCreateComponent` hook with `useLayoutEffect` for synchronous component creation
- Updated React components to use new SDK instance pattern
- Vanilla JavaScript example demonstrating SDK usage
- Comprehensive type definitions for all APIs
- **CallLogs Web Component** - Displays call history in a formatted table
  - Real-time data fetching from DialStack API with session authentication
  - Professional table UI with Date, Direction, From, To, Duration, and Status columns
  - Color-coded call directions (inbound/outbound) and statuses (answered/no-answer/failed)
  - Loading, error, and empty state handling
  - Date and duration formatting utilities
  - React integration setter methods: `setDateRange()`, `setLimit()`, `setOffset()`
  - Responsive design with hover effects
  - Shadow DOM isolation for clean component encapsulation
- **Voicemails Web Component** - Displays user-specific voicemails with audio playback
  - User-scoped voicemail fetching with session authentication
  - List-based UI with avatars showing caller initials
  - HTML5 audio player with native controls
  - Automatic mark-as-read when audio playback starts
  - Visual distinction for unread voicemails (bold text, colored background, indicator dot)
  - Relative timestamp formatting ("5m ago", "2h ago", "Dec 15")
  - Colorful avatar backgrounds based on name hash
  - Duration badges for quick scanning
  - React integration setter method: `setUserId()`
  - Graceful error handling with silent mark-as-read failures
  - Shadow DOM isolation for component encapsulation

### Changed

- React Context Provider now accepts `dialstack` instance instead of `clientSecret`
- Web Components now receive SDK instance via `setInstance()` method
- Components auto-initialize when both connected to DOM and instance is set
- React wrapper components simplified to use `dialstack.create()` internally
- **React Components Enhanced with Props** - Full prop synchronization support
  - `<CallLogs />` now accepts `dateRange` and `limit` props
  - `<Voicemails />` now accepts required `userId` prop
  - Props automatically sync to Web Component setter methods
  - `useUpdateWithSetter` hook for declarative prop-to-setter synchronization
  - `useCreateComponent` now returns both containerRef and componentInstance
  - `DateRange` type exported for TypeScript consumers

### Deprecated

- `initialize()` function (use `loadDialstackAndInitialize()` instead)
- `getInstance()` function (use instance returned by `loadDialstackAndInitialize()` instead)

## [0.1.0] - 2025-11-14

### Added

- Initial release of @dialstack/sdk
- Core SDK initialization with `initialize()` and `getInstance()`
- Web Components for CallLogs and Voicemails
- React wrapper components and hooks:
  - `DialstackComponentsProvider` for context management
  - `CallLogs` and `Voicemails` React components
  - `useDialstackComponents` hook
  - `useCreateComponent` hook for Web Component integration
  - `useUpdateWithSetter` utility hook
- Rollup build system with three output formats:
  - CommonJS (dist/sdk.js)
  - ES Modules (dist/sdk.esm.js)
  - UMD (dist/sdk.umd.js)
- TypeScript type definitions
- GitHub Actions CI workflow
- MIT License
- Contribution guidelines
- Pre-commit hooks for type checking and build validation

[Unreleased]: https://github.com/dialstack/dialstack-sdk/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/dialstack/dialstack-sdk/releases/tag/v0.1.0
