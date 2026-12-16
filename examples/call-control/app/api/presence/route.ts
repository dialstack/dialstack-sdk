import {
  DialStackAuthenticationError,
  DialStackPermissionError,
  type CallSubscription,
  type ParkSlotSubscription,
} from '@dialstack/sdk-server';
import { server } from '@/lib/dialstack';

export const dynamic = 'force-dynamic';

/**
 * Relays the account's calls in progress and parked calls to the browser as
 * Server-Sent Events. The presence stream carries the secret key, so the
 * server subscribes and the browser reads this relay instead.
 *
 * Each browser connection gets its own pair of subscriptions, closed when the
 * browser goes away. The SDK reconnects them by itself, and each reconnect
 * sends a fresh snapshot: the browser only ever replaces what it holds.
 *
 * Events: `calls` and `slots` (snapshots), `call`, `call_deleted`, `slot`,
 * `reconnecting`, and `stopped` when the key is refused and retrying is
 * pointless.
 *
 * This relays every call on the account. A real app would sign its user in and
 * send them only the calls they may see.
 */
export async function GET(request: Request) {
  const { dialstack, onAccount } = server();
  const encoder = new TextEncoder();
  let calls: CallSubscription | undefined;
  let slots: ParkSlotSubscription | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  // Outside the stream: the browser leaving can cancel it before the request
  // aborts, and nothing may be written to it after that.
  let open = true;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (open)
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      const close = () => {
        if (!open) return;
        open = false;
        calls?.close();
        slots?.close();
        clearInterval(heartbeat);
        controller.close();
      };
      // Each subscription reconnects on its own, so the browser hears which
      // one dropped: its fresh snapshot is what says it is back.
      const onError = (stream: 'calls' | 'slots') => (error: Error) => {
        if (
          error instanceof DialStackAuthenticationError ||
          error instanceof DialStackPermissionError
        ) {
          // A refused key does not recover on retry: tell the browser to stop too.
          send('stopped', { message: error.message });
          close();
        } else {
          send('reconnecting', { stream, message: error.message });
        }
      };
      const onTerminated = (stream: 'calls' | 'slots') => (reason: string) =>
        send('reconnecting', { stream, message: reason });

      calls = dialstack.presence.subscribeCalls(
        {
          onSnapshot: (data) => send('calls', data),
          onCall: (call) => send('call', call),
          onCallDeleted: (id) => send('call_deleted', { id }),
          onTerminated: onTerminated('calls'),
          onError: onError('calls'),
        },
        onAccount
      );
      slots = dialstack.presence.subscribeParkSlots(
        {
          onSnapshot: (data) => send('slots', data),
          onSlot: (slot) => send('slot', slot),
          onTerminated: onTerminated('slots'),
          onError: onError('slots'),
        },
        onAccount
      );
      // A comment line now and then keeps proxies from closing a quiet stream.
      heartbeat = setInterval(
        () => open && controller.enqueue(encoder.encode(': ping\n\n')),
        15_000
      );
      request.signal.addEventListener('abort', close);
    },
    cancel() {
      open = false;
      calls?.close();
      slots?.close();
      clearInterval(heartbeat);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
