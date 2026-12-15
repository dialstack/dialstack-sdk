import assert from 'node:assert/strict';
import { test } from 'node:test';

import { makeWarmDesk } from './desk.js';
import type { WarmRequest, WarmResult } from './warm.js';

// A run that waits to be decided on consult K1, like warmTransfer does once K1 is briefed.
function harness(
  after: (decision: 'commit' | 'abort') => WarmResult = (d) => ({
    result: d === 'commit' ? 'committed' : 'aborted',
    consult: 'K1',
  })
) {
  const done: { caller: string; result: WarmResult; message?: string }[] = [];
  const started: WarmRequest[] = [];
  let finished!: () => void;
  const settled = new Promise<void>((r) => (finished = r));
  const desk = makeWarmDesk({
    run: async (req) => {
      started.push(req);
      return after(await req.decide('K1'));
    },
    onDone: (caller, result, message) => {
      done.push({ caller, result, ...(message !== undefined && { message }) });
      finished();
    },
  });
  return { desk, done, started, settled };
}

const briefed = () => new Promise((r) => setImmediate(r));

test('a started transfer is committed by accept on its consult', async () => {
  const h = harness();
  assert.equal(h.desk.start('C1', '1011'), true);
  assert.equal(h.started[0]?.caller, 'C1');
  assert.equal(h.started[0]?.to, '1011');
  await briefed();
  assert.equal(h.desk.decide('K1', 'commit'), true);
  await h.settled;
  assert.deepEqual(h.done, [{ caller: 'C1', result: { result: 'committed', consult: 'K1' } }]);
});

test('decline aborts, and the message for the caller is passed on', async () => {
  const h = harness();
  h.desk.start('C1', '1011');
  await briefed();
  assert.equal(h.desk.decide('K1', 'abort', 'call back after 3'), true);
  await h.settled;
  assert.deepEqual(h.done, [
    { caller: 'C1', result: { result: 'aborted', consult: 'K1' }, message: 'call back after 3' },
  ]);
});

test('a second transfer for the same caller is refused while one runs', () => {
  const h = harness();
  h.desk.start('C1', '1011');
  assert.equal(h.desk.start('C1', '1008'), false);
  assert.equal(h.started.length, 1);
});

test('a caller can transfer again once the first one is done', async () => {
  const h = harness();
  h.desk.start('C1', '1011');
  await briefed();
  h.desk.decide('K1', 'abort');
  await h.settled;
  assert.equal(h.desk.start('C1', '1008'), true);
});

test('a decision for a call that is not a briefed consult is refused', async () => {
  const h = harness();
  assert.equal(h.desk.decide('K1', 'commit'), false);
  h.desk.start('C1', '1011');
  assert.equal(h.desk.decide('C1', 'commit'), false);
  await briefed();
  assert.equal(h.desk.decide('K1', 'commit'), true);
  assert.equal(h.desk.decide('K1', 'abort'), false);
});

test('a run that throws is reported as failed', async () => {
  const done: { caller: string; result: WarmResult }[] = [];
  let finished!: () => void;
  const settled = new Promise<void>((r) => (finished = r));
  const desk = makeWarmDesk({
    run: () => Promise.reject(new Error('create refused')),
    onDone: (caller, result) => {
      done.push({ caller, result });
      finished();
    },
  });
  desk.start('C1', '1011');
  await settled;
  assert.deepEqual(done, [
    { caller: 'C1', result: { result: 'failed', reason: 'create refused' } },
  ]);
});

test('a decision that beats the attach outcome is kept for its consult', async () => {
  const h = harness();
  let release!: () => void;
  const attached = new Promise<void>((r) => (release = r));
  const done: WarmResult[] = [];
  let finished!: () => void;
  const settled = new Promise<void>((r) => (finished = r));
  const desk = makeWarmDesk({
    run: async (req) => {
      await attached;
      const d = await req.decide('K1');
      return { result: d === 'commit' ? 'committed' : 'aborted', consult: 'K1' };
    },
    onDone: (_c, r) => {
      done.push(r);
      finished();
    },
  });
  desk.start('C1', '1011');
  desk.expect('K1', 'C1');
  assert.equal(desk.decide('K1', 'commit'), true);
  release();
  await settled;
  assert.deepEqual(done, [{ result: 'committed', consult: 'K1' }]);
  assert.equal(h.done.length, 0);
});

test('a consult nobody expects cannot be decided early', () => {
  const h = harness();
  h.desk.start('C1', '1011');
  assert.equal(h.desk.decide('K9', 'commit'), false);
});

test('an attached consult takes one decision only', async () => {
  const h = harness();
  h.desk.start('C1', '1011');
  h.desk.expect('K1', 'C1');
  await briefed();
  assert.equal(h.desk.decide('K1', 'commit'), true);
  assert.equal(h.desk.decide('K1', 'abort'), false);
  await h.settled;
  assert.deepEqual(
    h.done.map((d) => d.result.result),
    ['committed']
  );
});

// A run decided by a hang-up instead of the colleague, like warmTransfer's event race.
function hungUp(result: WarmResult) {
  let hangUp!: () => void;
  const ended = new Promise<void>((r) => (hangUp = r));
  let finished!: () => void;
  const settled = new Promise<void>((r) => (finished = r));
  const desk = makeWarmDesk({
    run: async (req) => {
      await briefed(); // the attach outcome comes after expect()
      void req.decide('K1');
      await ended;
      return result;
    },
    onDone: () => finished(),
  });
  return { desk, hangUp, settled };
}

test('a hang-up while waiting for the answer leaves nothing to decide', async () => {
  const h = hungUp({ result: 'consult_ended', consult: 'K1' });
  h.desk.start('C1', '1011');
  h.desk.expect('K1', 'C1');
  await briefed();
  await briefed();
  h.hangUp();
  await h.settled;
  assert.equal(h.desk.decide('K1', 'commit'), false);
});

test('while a bridge outcome is unknown the caller stays guarded until its call ends', async () => {
  const h = hungUp({
    result: 'failed',
    consult: 'K1',
    reason: 'bridge_outcome_unknown',
    outcomeUnknown: true,
  });
  h.desk.start('C1', '1011');
  h.hangUp();
  await h.settled;
  assert.equal(h.desk.start('C1', '1011'), false);
  h.desk.callEnded('C1');
  assert.equal(h.desk.start('C1', '1011'), true);
});

test('the desk says when a caller has a warm transfer under way', async () => {
  const h = hungUp({
    result: 'failed',
    consult: 'K1',
    reason: 'bridge_outcome_unknown',
    outcomeUnknown: true,
  });
  assert.equal(h.desk.busy('C1'), false);
  h.desk.start('C1', '1011');
  assert.equal(h.desk.busy('C1'), true);
  h.hangUp();
  await h.settled;
  assert.equal(h.desk.busy('C1'), true);
  h.desk.callEnded('C1');
  assert.equal(h.desk.busy('C1'), false);
});

test('a throwing hand-back does not escape as an unhandled rejection', async () => {
  let finished!: () => void;
  const settled = new Promise<void>((r) => (finished = r));
  const desk = makeWarmDesk({
    run: async () => ({ result: 'aborted', consult: 'K1' }),
    onDone: () => {
      setImmediate(finished);
      throw new Error('hand-back blew up');
    },
  });
  const seen: unknown[] = [];
  const onRejection = (e: unknown) => seen.push(e);
  process.on('unhandledRejection', onRejection);
  desk.start('C1', '1011');
  await settled;
  await briefed();
  process.off('unhandledRejection', onRejection);
  assert.deepEqual(seen, []);
  assert.equal(desk.busy('C1'), false);
});

test('an accept after the decision window closed is refused', async () => {
  let expire!: (k: string) => void;
  const desk = makeWarmDesk({
    run: async (req) => {
      expire = req.expire!;
      await req.decide('K1').catch(() => {});
      return { result: 'no_answer', consult: 'K1' };
    },
    onDone: () => {},
  });
  desk.start('C1', '1011');
  await briefed();
  expire('K1');
  assert.equal(desk.decide('K1', 'commit'), false);
});
