// Debug aid (AUDIO_TRACE=true): per-second μ-law byte counts each way, and when
// each turn ends with its length. Never the content.

import type { EventEmitter } from 'node:events';

import { logger } from '../logger.js';

type Traced = EventEmitter & { sendAudio(ulaw: Uint8Array): void };

export function traceAudio(p: Traced, call: string): void {
  const log = logger.child({ component: 'audio-trace', call_id: call });
  let inBytes = 0;
  let outBytes = 0;
  const send = p.sendAudio.bind(p);
  p.sendAudio = (ulaw) => {
    inBytes += ulaw.length;
    send(ulaw);
  };
  p.on('audio', (ulaw: Uint8Array) => (outBytes += ulaw.length));
  p.on('interrupt', () => log.info('barge-in'));
  p.on('transcript', (role: string, text: string) =>
    log.info({ role, chars: text.length }, 'turn ended')
  );
  const timer = setInterval(() => {
    if (inBytes || outBytes) log.info({ in_bytes: inBytes, out_bytes: outBytes }, 'audio');
    inBytes = outBytes = 0;
  }, 1000);
  timer.unref();
  p.on('close', () => clearInterval(timer));
}
