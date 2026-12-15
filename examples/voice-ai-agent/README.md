# DialStack Voice AI Agent example

A minimal Node/TypeScript example that connects a [DialStack](https://dialstack.ai) phone call to one of:

- **[ElevenLabs Conversational AI](https://elevenlabs.io/conversational-ai)**
- **[Google Gemini Live](https://ai.google.dev/gemini-api/docs/live)** (via Google AI Studio or Vertex AI)
- **[OpenAI Realtime](https://developers.openai.com/api/docs/guides/realtime)** (G.711 μ-law end to end — no transcoding)
- **[Telnyx AI Assistants](https://developers.telnyx.com/api-reference/websockets/talk-to-an-ai-assistant-over-websocket)** (over Telnyx's conversation WebSocket — no Telnyx number or SIP needed)
- **[Vapi](https://docs.vapi.ai/calls/websocket-transport)** (over Vapi's WebSocket transport, μ-law end to end — no Vapi number needed)
- **[Retell](https://docs.retellai.com/deploy/custom-telephony)** (handed off over SIP — no audio passes through this server)

The provider is selected with a CLI flag at start time. For the first five, this server is a relay: audio runs both directions over a single WebSocket, and we transcode μ-law ⇄ PCM and resample as needed so each provider gets the format it expects. Retell takes the call itself over SIP, so for Retell this server only registers the call and transfers it.

This is the runnable companion to the [BYO VoiceAI guide](https://docs.dialstack.ai/guides/voiceai/byo).

## What it does

Relay (ElevenLabs, Gemini, OpenAI, Telnyx, Vapi):

```
Caller ──► DialStack ──webhook──► this server ──► attaches /media WebSocket
                                       │
                                       └──► Voice AI provider (WebSocket)
```

1. A Voice App routes the inbound call to your server and DialStack POSTs `call.received` to `/webhook`.
2. The handler verifies the HMAC signature and calls `POST /v1/calls/{id}` with an `attach` action that points at `wss://<your-host>/media`.
3. DialStack opens the media WebSocket. Audio frames flow in (μ-law 8 kHz, ~20 ms each).
4. For a provider that takes PCM, the example decodes μ-law → PCM, resamples to the provider's input rate, and forwards each frame. OpenAI and Vapi take μ-law, so the frames pass through unchanged.
5. The provider streams audio back; the example converts it to μ-law 8 kHz if needed and writes it back to the call as it arrives. DialStack plays it at real time.

SIP handoff (Retell):

```
Caller ──► DialStack ──webhook──► this server ──► Retell: register-phone-call → call_id
              │                        │
              │◄── transfer to sip:{call_id}@sip.retellai.com ──┘
              │
              └──── SIP + RTP ────► Retell agent
```

1. As above, DialStack POSTs `call.received` and the handler verifies it.
2. The handler registers the call with Retell (`POST /v2/register-phone-call`), passing the caller's and called numbers, and gets back a `call_id`.
3. It sends the call a `transfer` to `sip:{call_id}@sip.retellai.com;transport=tcp`. DialStack connects the caller to Retell; the audio never reaches this server.
4. If registering fails or takes more than 5 seconds, or the transfer is refused, it sends a `hangup` instead, so the caller isn't left waiting. In production, transfer the caller to a person instead.

## Prerequisites

- Node.js 20+ (`nvm use`)
- A DialStack account with:
  - An API key
  - A Voice App with a webhook URL pointing at this server (we'll set this up once you have a public URL)
- An account on the AI provider(s) you want to use:
  - **ElevenLabs**: a Conversational AI agent and an API key with **write** access to Agents (`convai_write`; a read-only key can't fetch a signed URL)
  - **Gemini (AI Studio)**: an API key from [aistudio.google.com](https://aistudio.google.com/)
  - **OpenAI**: an API key with Realtime API access from [platform.openai.com](https://platform.openai.com/)
  - **Telnyx**: an AI Assistant and an API v2 key from the Telnyx Mission Control portal
  - **Vapi**: an assistant and your **private** API key from the Vapi dashboard
  - **Retell**: an agent and an API key from the Retell dashboard
  - **Gemini (Vertex AI)**: a GCP project with the Vertex AI API enabled and Application Default Credentials configured locally (`gcloud auth application-default login`)
- A way to expose your local server publicly during development — [cloudflared](https://github.com/cloudflare/cloudflared) or [ngrok](https://ngrok.com/) both work.

## Setup

```sh
npm run build --prefix ../..   # builds the local @dialstack/sdk-server this example links
npm install
cp .env.example .env
# edit .env — fill in the keys for whichever provider you plan to use
```

Expose your local port with a public HTTPS tunnel:

```sh
cloudflared tunnel --url http://localhost:8080
# (or: ngrok http 8080)
# copy the https:// forwarding URL into PUBLIC_URL in .env
```

Create a Voice App in DialStack pointed at `https://<your-ngrok>/webhook`. (Either via the dashboard or `POST /v1/voice-apps` — see the [Voice Apps guide](https://docs.dialstack.ai/guides/voiceai/voice-apps).) Assign that Voice App to a DID or dial plan node so inbound calls land on it.

## Run

```sh
# ElevenLabs
npm run dev -- --provider elevenlabs

# Gemini Live (Google AI Studio)
npm run dev -- --provider gemini

# Gemini Live (Vertex AI)
GOOGLE_GENAI_USE_VERTEXAI=true npm run dev -- --provider gemini

# OpenAI Realtime
npm run dev -- --provider openai

# Telnyx AI Assistant
npm run dev -- --provider telnyx

# Vapi assistant
npm run dev -- --provider vapi

# Retell agent (SIP handoff)
npm run dev -- --provider retell
```

Then call the DID assigned to your Voice App. You should hear the agent answer; speak back and forth as you would with any voice agent.

## Configuration reference

All settings come from environment variables — see [`.env.example`](./.env.example) for the full list with comments. The non-obvious ones:

| Var                         | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUBLIC_URL`                | The HTTPS URL where this server is reachable from the public internet. The webhook handler derives the `wss://.../media` URL from this.                                                                                                                                                                                                                                                                                                               |
| `VOICE_APP_WEBHOOK_SECRET`  | The HMAC secret DialStack uses to sign webhook payloads. Set when you create the Voice App.                                                                                                                                                                                                                                                                                                                                                           |
| `GOOGLE_GENAI_USE_VERTEXAI` | `true` to route Gemini through Vertex AI (requires `GOOGLE_CLOUD_PROJECT` and ADC). Unset or `false` uses the AI Studio API and `GEMINI_API_KEY`.                                                                                                                                                                                                                                                                                                     |
| `GEMINI_BARGE_IN`           | Defaults to on: queued agent audio is dropped when Gemini reports the caller interrupting. Set `false` to only log it, for example on a speakerphone without echo cancellation, where the agent's own voice can trigger it.                                                                                                                                                                                                                           |
| `TRANSFER_TARGET`           | Where to transfer the caller when the agent calls its `transfer_to_human` tool (ElevenLabs, OpenAI and Telnyx): an extension, an E.164 number or a `sip:` URI. Unset, the tool call is answered with an error.                                                                                                                                                                                                                                        |
| `TRANSFER_EXTENSIONS`       | Extensions the agent may name in the tool's optional `extension` argument, as `ext:Name` pairs (`1001:Sales,1002:Support`). A named extension that isn't listed is refused, and the agent is told the listed ones by name so it can ask the caller again; with no `extension`, `TRANSFER_TARGET` is used.                                                                                                                                             |
| `TRANSFER_TIMEOUT`          | Seconds to ring the transfer target before giving up, 1 to 3600 (default 30). The transfer is supervised: if the transfer doesn't go through (no answer, busy, DialStack voicemail, timeout, or an extension that doesn't exist), the agent is put back on the call and told, so it can help or take a message. A phone number that answers, even with its own voicemail, counts as taken. Gemini and Vapi have no transfer tool in this example yet. |
| `LOG_TRANSCRIPTS`           | Set to `true` to log caller and agent transcript text at debug level. **Off by default** — transcripts contain PII (names, account numbers, addresses). Only enable in controlled environments.                                                                                                                                                                                                                                                       |

## Layout

```
src/
├── index.ts            CLI entry; parses --provider; loads env; starts server
├── server.ts           Express + ws: POST /webhook, WS /media
├── webhook.ts          HMAC verification + POST /v1/calls/{id} attach / supervised transfer
├── calls.ts            Calls attached by a verified webhook; gates /media sessions
├── retell.ts           Retell SIP handoff: register the call, then transfer it
├── session.ts          Per-call audio plumbing (μ-law ↔ PCM, resampling, pacing)
├── logger.ts           pino
├── audio/
│   ├── mulaw.ts        μ-law ⇄ PCM16 via alawmulaw
│   └── resample.ts     8k↔16k, 24k→8k, any→8k linear resampling (dep-free)
└── providers/
    ├── provider.ts     Interface every provider implements
    ├── elevenlabs.ts   ElevenLabs Conversational AI WebSocket
    ├── gemini.ts       Google Gemini Live (AI Studio + Vertex)
    ├── openai.ts       OpenAI Realtime WebSocket
    ├── telnyx.ts       Telnyx AI Assistant conversation WebSocket
    └── vapi.ts         Vapi WebSocket transport
```

## Provider-specific notes

### ElevenLabs

- Set both audio formats on the agent to **μ-law 8000 Hz**: the input format (`asr.user_input_audio_format`) and the output format (`tts.agent_output_audio_format`). Neither is a per-conversation override, so the example sends no override and needs none enabled. It reads the formats from `conversation_initiation_metadata`: `ulaw_8000` is passed through, `pcm_16000` is transcoded, and any other format fails the call with an error log.
- On an `interruption` event, ElevenLabs has already abandoned the agent's response, so the example sends `clear` so DialStack drops the audio still queued for the caller, and ignores late audio events of that response (lower `event_id`). If echo on the caller's line triggers interruptions, tune the agent's turn settings in ElevenLabs.
- The caller's and called numbers are sent as the dynamic variables `caller_number` and `called_number`. Reference them in the agent's prompt or first message as `{{caller_number}}`.
- To let the agent hand the caller to a person, add a **client tool** named `transfer_to_human` to the agent. When the agent calls it, the example issues a supervised DialStack `transfer` action to `TRANSFER_TARGET`, or to the `extension` the agent names if it is in `TRANSFER_EXTENSIONS`, followed by an `attach` back to this server and a `hangup`. If someone takes the call, the transfer succeeds and nothing after it runs; if not, the agent returns to the caller on a new media session and is told the transfer failed. It does not use ElevenLabs' own transfer tools, which act on calls ElevenLabs carries itself.
- The connection uses a signed URL fetched with `ELEVENLABS_API_KEY`. A `401` from `get-signed-url` means a bad key or one without `convai_write`, a `404` a bad `ELEVENLABS_AGENT_ID`.

### Gemini Live

- Gemini does not have a built-in "first message" — it waits for input before generating. The example sends a one-shot text turn (`GEMINI_KICKOFF_PROMPT`) right after `connect` so the agent greets the caller without them having to speak first.
- The kickoff turn also tells the agent the caller's number and the number they dialled, from the `call.received` webhook.
- Barge-in: Gemini's `interrupted` flag drops any agent audio still queued for the caller. Set `GEMINI_BARGE_IN=false` to only log it, if echo of the agent's own voice triggers it and cuts the agent off mid-sentence.
- The default model is `gemini-3.8-live`; override it with `GEMINI_MODEL`. The example was tested with a Google AI Studio key. Vertex AI is supported by the SDK, and Google lists `gemini-3.8-live` as generally available there, but it hasn't been tested with this example. AI Studio is reached on the `v1beta` API version, which serves the Live API (`@google/genai` v3 defaults to `v1`, which doesn't).
- Long calls: the session turns on context-window compression, which lifts the 15-minute cap on audio sessions, and session resumption. Gemini resets the connection about every 10 minutes and announces it with `goAway`; the example then opens a new session with the latest resumption handle and switches to it, without touching the DialStack side of the call. If no resumable handle came, or the new session fails to open, the call ends.
- On Vertex AI, the Live API is region-limited; check the Vertex AI Live API docs for your region.

### OpenAI Realtime

- The session is configured with `audio/pcmu` (G.711 μ-law) for input and output, so audio passes through untouched in both directions.
- Model, voice and instructions come from `OPENAI_MODEL` (default `gpt-realtime-2.1`), `OPENAI_VOICE` (default `marin`) and `OPENAI_INSTRUCTIONS`. The voice can't change once the agent has spoken in a session.
- The agent speaks first: the example sends `response.create` as soon as `session.updated` confirms the configuration.
- Barge-in: server VAD with `interrupt_response` cancels the response on OpenAI's side, and `input_audio_buffer.speech_started` makes the session send `clear`, so DialStack drops any agent audio still queued for the caller.
- Before that, the provider sends `conversation.item.truncate` for every item the caller has not fully heard, cut to the last point DialStack reported played. The session sends a `mark` every 200 ms of each item's audio for this, so the model forgets at most 200 ms the caller never heard, plus however long the last echo takes to arrive.
- DialStack queues 20 seconds of audio. If a reply runs more than 17 seconds ahead of what the caller has heard, the session drops the rest of that reply rather than overflow DialStack's queue; the next reply plays normally.
- When `TRANSFER_TARGET` or `TRANSFER_EXTENSIONS` is set, the session declares a `transfer_to_human` function with an optional `extension`, so the model can hand the caller to a person. Unset, the model is offered no transfer. OpenAI keeps no assistant on its side: tools and instructions are sent in each session's `session.update`.
- Caller speech is transcribed (`gpt-4o-mini-transcribe`, billed per audio minute) only when the provider is created with `transcribe: true`, so its turns can be reported as `transcript` events. The example leaves it off. `LOG_TRANSCRIPTS` controls only whether the text is logged.

### Telnyx

- The example connects with `input_sample_rate=8000`, so caller audio is only μ-law-decoded to PCM16 — no resampling on the way in.
- The output rate is chosen by the assistant's voice, not the client. The example reads it from `session.created` and downsamples to 8 kHz, so changing the voice needs no code change.
- Barge-in: on `input_audio_buffer.speech_started` the session sends `clear`, so DialStack drops any agent audio still queued for the caller.
- Greeting, prompt, voice and tools are all configured on the assistant in Telnyx; the example sends no instructions.
- The caller's and called numbers are sent in the first `session.update` as the dynamic variables `caller_number` and `called_number`. Reference them in the assistant's instructions or greeting as `{{caller_number}}`.
- To let the assistant hand the caller to a person, add a **client-side tool** named `transfer_to_human` to the assistant. When the assistant calls it, the example issues a supervised DialStack `transfer` action (see `TRANSFER_TIMEOUT`) to `TRANSFER_TARGET`, or to the `extension` the assistant names if it is in `TRANSFER_EXTENSIONS`.

### Vapi

- The call is created with `POST https://api.vapi.ai/call` and a `vapi.websocket` transport in raw μ-law at 8000 Hz, so audio passes through untouched in both directions. Vapi answers with the socket URL (`transport.websocketCallUrl`), which the example then opens. Use your **private** API key.
- Greeting, prompt, voice and tools are configured on the assistant in Vapi; the example sends no instructions.
- The caller's and called numbers are sent as `assistantOverrides.variableValues` (`caller_number`, `called_number`). Reference them in the assistant's prompt or first message as `{{caller_number}}`.
- Barge-in: the example asks for the `user-interrupted` and `speech-update` client messages, which arrive on the socket as JSON text frames. On `user-interrupted`, it drops the agent audio still queued for the caller. Every text frame is logged by type at debug level (`LOG_LEVEL=debug`); its body only with `LOG_TRANSCRIPTS=true`.
- On hang-up, the example sends `{"type":"end-call"}` before closing the socket, so Vapi ends the call at once instead of at its silence timeout.

### Retell

- Retell is reached over SIP, not a WebSocket: Retell's audio WebSocket is deprecated, and its "dial to SIP URI" method needs no Retell number. The webhook registers each call (`POST https://api.retellai.com/v2/register-phone-call`, `direction: inbound`) and transfers it to `sip:{call_id}@sip.retellai.com;transport=tcp`. Retell expects that INVITE within 5 minutes of registering.
- `RETELL_AGENT_VERSION` (optional) picks the agent version that answers; unset, Retell picks. A new agent is unpublished until you publish it.
- The caller's and called numbers are sent as `retell_llm_dynamic_variables` (`caller_number`, `called_number`), and as `from_number` / `to_number`. Reference them in the agent's prompt or begin message as `{{caller_number}}`.
- Once transferred, the call belongs to Retell: DialStack is out of the conversation, and `TRANSFER_TARGET` doesn't apply. Retell's own transfer feature doesn't work with this method either.
- The SIP leg is plain SIP and RTP (not encrypted); see [Call Control](https://docs.dialstack.ai/guides/voiceai/call-control#transfer-to-a-sip-address-eg-an-ai-voice-agent).
- If registering fails or the transfer is refused, the example hangs up the call. In production, transfer the caller to a person instead.

## Audio plumbing notes

- **Pacing**: none on this side. Agent audio is forwarded in whatever size the provider produces it, and DialStack plays it at real time (up to 20 seconds queued).
- **Barge-in**: when a provider emits `interrupt`, the session sends `clear`, and DialStack drops every agent frame still queued for the caller. Only emit it from a signal you trust not to fire on echo.
- **Format negotiation**: handlers are attached before the upstream WebSocket opens so the `conversation_initiation_metadata` message from ElevenLabs is never raced and dropped.

## Security notes

- `/media` accepts a session only for a call ID this server attached from a signature-verified `call.received` webhook, and takes the account and caller details from that webhook, not from the socket's `begin` message. Without this, anyone who can reach `/media` could open agent sessions on your provider account, or transfer calls with your DialStack key.

## Out of scope (intentionally)

- **Transfer for the other providers.** Only the ElevenLabs, OpenAI and Telnyx providers map a tool call to a DialStack `transfer`; see the [Voice Apps guide](https://docs.dialstack.ai/guides/voiceai/voice-apps) to do the same elsewhere.
- **Reconnection / retry.** Apart from Gemini's planned `goAway` resets, a real production deployment should handle upstream WebSocket disconnects more gracefully.

## Troubleshooting

- **Webhook returns 400 "invalid signature"** — `VOICE_APP_WEBHOOK_SECRET` doesn't match the one on the Voice App in DialStack. Re-fetch from the dashboard.
- **DialStack opens the media socket but no audio plays** — verify `PUBLIC_URL` is `https://` (not `http://`) and reachable from the internet. Check that you have the `attach` URL printed in the logs.
- **ElevenLabs disconnects immediately** — check the `ElevenLabs WS closed` log line for the close code and reason, and the `unsupported agent audio format` error. Run with `LOG_LEVEL=debug`.
- **OpenAI handshake fails with HTTP 401** — `OPENAI_API_KEY` is wrong or lacks Realtime access. An `error` event right after connect usually means an invalid `OPENAI_MODEL` or `OPENAI_VOICE`; it is logged with its code.
- **Telnyx handshake fails with HTTP 401** — `TELNYX_API_KEY` is wrong or not an API v2 key. HTTP 404 usually means a wrong `TELNYX_ASSISTANT_ID`.
- **Vapi `POST /call` fails with 401** — `VAPI_API_KEY` is wrong or is the public key; use the private key. A 400 or 404 usually means a wrong `VAPI_ASSISTANT_ID`.
- **Retell: the caller hears nothing and the call ends** — check the `Retell register-phone-call failed` log line (wrong `RETELL_API_KEY` or `RETELL_AGENT_ID`), and the call's log in the Retell dashboard.
- **Gemini 401 / 403** — for AI Studio, confirm `GEMINI_API_KEY` is set; for Vertex, run `gcloud auth application-default login` and confirm the user/SA has the `Vertex AI User` role on `GOOGLE_CLOUD_PROJECT`.
- **Choppy or stuttering audio** — the example uses simple linear resampling. If you need higher fidelity, swap in `node-libsamplerate` or similar.

## License

MIT — see [LICENSE](./LICENSE).
