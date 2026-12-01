#!/usr/bin/env node
// CLI entry point.
//
//   voice-ai-agent --provider <elevenlabs|gemini|openai|telnyx|vapi|retell> [--port 8080]
//
// All other configuration comes from environment variables (see .env.example).
// We intentionally keep the CLI surface tiny — provider choice is the one
// thing you actually want to flip at run time when developing.

import 'dotenv/config';
import { parseArgs } from 'node:util';
import { logger } from './logger.js';
import { startServer } from './server.js';
import { ElevenLabsProvider } from './providers/elevenlabs.js';
import { GeminiProvider } from './providers/gemini.js';
import { OpenAIProvider, TRANSFER_TOOL_DEFINITION } from './providers/openai.js';
import { TelnyxProvider } from './providers/telnyx.js';
import { VapiProvider } from './providers/vapi.js';
import type { VoiceProvider } from './providers/provider.js';

function main(): void {
  const { values } = parseArgs({
    options: {
      provider: { type: 'string', short: 'p' },
      port: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });

  if (values.help) {
    printUsage();
    return;
  }

  const provider = values.provider;
  if (!isProvider(provider)) {
    printUsage();
    process.exit(1);
  }

  const port = Number(values.port ?? process.env.PORT ?? 8080);
  const publicUrl = required('PUBLIC_URL').replace(/\/$/, '');
  const mediaWsUrl = `${publicUrl.replace(/^http/, 'ws')}/media`;

  // Retell takes the call over SIP: the webhook hands it off, and no audio
  // passes through this server.
  const retell =
    provider === 'retell'
      ? {
          apiKey: required('RETELL_API_KEY'),
          agentId: required('RETELL_AGENT_ID'),
          agentVersion: agentVersion(process.env.RETELL_AGENT_VERSION),
        }
      : undefined;

  startServer({
    port,
    webhook: {
      apiBase: process.env.DIALSTACK_API_BASE ?? 'https://api.dialstack.ai',
      apiKey: required('DIALSTACK_API_KEY'),
      webhookSecret: required('VOICE_APP_WEBHOOK_SECRET'),
      mediaWsUrl,
      retell,
    },
    makeProvider: provider === 'retell' ? undefined : providerFactory(provider),
  });

  logger.info({ provider, publicUrl, mediaWsUrl }, 'voice-ai-agent ready');
}

const PROVIDERS = ['elevenlabs', 'gemini', 'openai', 'telnyx', 'vapi', 'retell'] as const;
type ProviderName = (typeof PROVIDERS)[number];

function isProvider(name: unknown): name is ProviderName {
  return PROVIDERS.includes(name as ProviderName);
}

function providerFactory(name: Exclude<ProviderName, 'retell'>): () => VoiceProvider {
  if (name === 'elevenlabs') {
    const apiKey = required('ELEVENLABS_API_KEY');
    const agentId = required('ELEVENLABS_AGENT_ID');
    return () => new ElevenLabsProvider({ apiKey, agentId });
  }
  if (name === 'openai') {
    const opts = {
      apiKey: required('OPENAI_API_KEY'),
      model: process.env.OPENAI_MODEL || 'gpt-realtime-2.1',
      voice: process.env.OPENAI_VOICE || 'marin',
      instructions:
        process.env.OPENAI_INSTRUCTIONS ||
        'You are a friendly phone receptionist. Greet the caller and ask how you can help. Keep answers short.',
      // Offer the model a transfer only when there is somewhere to send the caller.
      tools:
        process.env.TRANSFER_TARGET || process.env.TRANSFER_EXTENSIONS
          ? [TRANSFER_TOOL_DEFINITION]
          : [],
    };
    return () => new OpenAIProvider(opts);
  }
  if (name === 'telnyx') {
    const apiKey = required('TELNYX_API_KEY');
    const assistantId = required('TELNYX_ASSISTANT_ID');
    return () => new TelnyxProvider({ apiKey, assistantId });
  }
  if (name === 'vapi') {
    const apiKey = required('VAPI_API_KEY');
    const assistantId = required('VAPI_ASSISTANT_ID');
    return () => new VapiProvider({ apiKey, assistantId });
  }
  // Gemini provider reads its own env vars at connect() time so we can
  // surface helpful error messages there rather than at startup.
  return () => new GeminiProvider();
}

/** A version number; unset leaves the choice to Retell. */
function agentVersion(v: string | undefined): number | undefined {
  if (!v) return undefined;
  if (!/^\d+$/.test(v)) {
    logger.error({ env: 'RETELL_AGENT_VERSION', value: v }, 'must be a whole number');
    process.exit(1);
  }
  return Number(v);
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) {
    logger.error({ env: name }, 'missing required env var');
    process.exit(1);
  }
  return v;
}

function printUsage(): void {
  process.stdout.write(
    `Usage: voice-ai-agent --provider <elevenlabs|gemini|openai|telnyx|vapi|retell> [--port 8080]\n\n` +
      `Required env vars (see .env.example):\n` +
      `  PUBLIC_URL, DIALSTACK_API_KEY, VOICE_APP_WEBHOOK_SECRET\n` +
      `  ElevenLabs: ELEVENLABS_API_KEY, ELEVENLABS_AGENT_ID\n` +
      `  Gemini:     GEMINI_API_KEY   (or GOOGLE_GENAI_USE_VERTEXAI=true + GOOGLE_CLOUD_PROJECT)\n` +
      `  OpenAI:     OPENAI_API_KEY   (optional: OPENAI_MODEL, OPENAI_VOICE, OPENAI_INSTRUCTIONS)\n` +
      `  Telnyx:     TELNYX_API_KEY, TELNYX_ASSISTANT_ID\n` +
      `  Vapi:       VAPI_API_KEY (private key), VAPI_ASSISTANT_ID\n` +
      `  Retell:     RETELL_API_KEY, RETELL_AGENT_ID   (optional: RETELL_AGENT_VERSION; SIP handoff)\n`
  );
}

main();
