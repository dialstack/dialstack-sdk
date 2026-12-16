# Call control example: a live call board

A board of every call in progress on one account, kept current as calls ring,
connect, go on hold and end, and the controls to act on them: hold and resume,
end, transfer (at once, or after consulting the person first) and park.

> **Your server does the work.** Following the account's calls and acting on them
> both need the account's secret key, which must never reach a browser. So the
> browser talks only to your server, and your server talks to DialStack. Here the
> server is this app's Next.js route handlers under [`app/api/`](app/api).

```
browser ──EventSource /api/presence──▶ your server ──GET /v1/presence (SSE)──▶ DialStack
browser ──POST /api/calls/:id/:verb──▶ your server ──POST /v1/calls/:id/…────▶ DialStack
```

It uses `@dialstack/sdk-server` on the server, and no SDK package in the browser:
the board is plain React that draws what the server relays.

## What it shows

- **A tile per user on a call**, with their extension. Each of their calls is a
  card: who they are with, incoming or outgoing, a status and a timer. A call
  between two users is on both tiles; a call ringing a user is on their tile
  until they answer or it stops ringing them.
- **A tile per voice app taking a call**, drawn with a gradient edge. Its
  callers can be held, parked or handed to a person like any other; only
  Consult first is left out, since a voice app places no consult call.
- **A waiting lane**: calls no user is on or being rung for (a greeting, a menu,
  a queue, voicemail), and parked calls with their slot. Once a park times out,
  the call reads "Ringing back".
- **Statuses**: Calling, Ringing, In call, Holding, On hold, Waiting, Parked.

| Control                    | Request                                                                      |
| -------------------------- | ---------------------------------------------------------------------------- |
| Hold / Resume              | `POST /v1/calls/{id}/hold` / `unhold` with the party the tile's user is with |
| End                        | `POST /v1/calls/{id}/hangup`                                                 |
| Transfer now               | `POST /v1/calls/{id}/transfer` to an extension or a phone number             |
| Park                       | `POST /v1/calls/{id}/transfer` to `*68`, the first free park slot            |
| Consult first              | hold, then `POST /v1/calls` for the tile's user with `related_call`          |
| Complete transfer / Cancel | `POST /v1/calls/{id}/bridge` / hang up the consult                           |

## How it works

**Following the calls.** [`app/api/presence/route.ts`](app/api/presence/route.ts)
subscribes to the account's calls in progress and its park slots with
`dialstack.presence.subscribeCalls` and `subscribeParkSlots`, and relays every
frame to the browser over Server-Sent Events. Each subscription starts with a
snapshot of everything, then sends one frame per change. Frames carry state,
not transitions: a call frame is the call's whole new state, so the board
replaces what it had and never reconciles a history. The SDK reconnects by
itself, and every reconnect delivers a fresh snapshot; the browser's
`EventSource` does the same with the relay.

**Acting on them.** Every button posts to
[`app/api/calls/[callId]/[verb]/route.ts`](app/api/calls/[callId]/[verb]/route.ts),
which calls `dialstack.calls.hold`, `unhold`, `hangup`, `transfer`, `create` or
`bridge`. Each is answered `202 Accepted`: the request was taken, not yet done.

**Knowing it worked.** The board marks a command pending and waits for the frame
that shows it: a hold is done when the party's `hold` is set, a transfer when
the other side of the call changes, a consult when a call naming this one in
`related_call` appears. If no such frame arrives in time, or the server answers
with an error, the card says the command failed. Nothing else is stored; the
board is a projection of the stream.

### Design choices

- **Hold names a party.** `party` is the side of the call to hold, as the call's
  `caller` and `callee` name it. A user's tile acts on whoever the user is with:
  `callee` on a call they placed, `caller` on one they took.
- **Resume ends only an API hold.** A party held from a phone shows
  `hold.source: "phone"`; only the phone that holds them can take them off hold,
  so the board offers Resume only on `api` holds.
- **No End for a call that is only ringing someone.** End hangs up the call for
  everyone on it, so a tile whose user is only being rung offers nothing to end.
- **Consult first is an attended transfer.** The board holds the person, so
  they hear music, then places a click-to-call for the tile's user to the target
  with `related_call` naming the first call. The user's phone rings; once they
  answer, the target is dialed. Complete transfer bridges the person to the
  target (`party` on this call, the consult's `callee`), and Cancel hangs up the
  consult. If placing the consult is refused, the board takes the person off
  hold again.
- **Bare `*68` parks in the first free slot.** A call parked through the API has
  no parker, so nobody is rung back when the park times out.

## Running it

Node 24. Build the SDK first: this example installs `@dialstack/sdk-server`
from the repository.

```bash
# From sdk/examples/call-control
npm install --prefix ../..
npm run build --prefix ../..

cp .env.example .env.local   # your secret key and the account to show
npm install
npm run dev
```

Open <http://127.0.0.1:3000> and place a few calls on the account. The board
shows the users' names and extensions from `/api/users`, so give your test
users an extension.

To try the board without a key, open <http://127.0.0.1:3000/demo>: the same
board on a simulated account. The account keeps taking calls on its own, some
of them long, and every control acts on them. Nothing is sent anywhere.

| Env var                  | Required | Purpose                                               |
| ------------------------ | -------- | ----------------------------------------------------- |
| `DIALSTACK_SECRET_KEY`   | Yes      | Your secret key. Read only by the route handlers.     |
| `DIALSTACK_ACCOUNT`      | Yes      | The account (`acct_…`) whose calls the board shows.   |
| `DIALSTACK_API_BASE_URL` | No       | API base URL. Defaults to `https://api.dialstack.ai`. |

> **This app authenticates no one.** Anyone who can reach it can see and act on
> every call on the account, so `npm run dev` and `npm start` listen on loopback
> only. A real integration puts these routes behind its own sign-in, and decides
> per signed-in person which calls they may see and act on.

```bash
npm run typecheck
npm test     # the board's state and model, the demo
```

## Files

| Path                                      | What it is                                            |
| ----------------------------------------- | ----------------------------------------------------- |
| `lib/dialstack.ts`                        | The server's DialStack client and account             |
| `app/api/presence/route.ts`               | The presence relay                                    |
| `app/api/calls/[callId]/[verb]/route.ts`  | One call command                                      |
| `app/api/users/route.ts`                  | The account's users and voice apps, with extensions   |
| `app/board/state.ts`                      | The reducer: calls, park slots and commands in flight |
| `app/board/model.ts`                      | What each tile, card and waiting row shows            |
| `app/board/useBoard.ts`                   | The board's data, from the server or the demo         |
| `app/board/demoSource.ts`                 | The simulated account behind `/demo`                  |
| `app/board/demoActivity.ts`               | The simulated account taking calls on its own         |
| `app/board/CallBoard.tsx`, `controls.tsx` | The board, its controls and the transfer picker       |
