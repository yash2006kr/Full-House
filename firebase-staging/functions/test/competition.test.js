import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { command } from '../commands.js';
import { ranking } from '../model.js';
import { createDefaultPosterBuffer, slicePoster } from '../poster.js';

const load = (name) => JSON.parse(readFileSync(new URL('../private/' + name + '.json', import.meta.url)));
const bank = { sets: load('sets'), tasks: [...load('technical'), ...load('physical')] };
const rows = Array.from({ length: 30 }, (_, i) => ({
  id: 't' + i,
  email: 'test' + i + '@example.invalid',
  name: 'Team ' + i,
  set: String((i % 3) + 1),
}));
const teamAccts = Object.fromEntries(
  rows.map((r, i) => ['team_uid_' + i, { teamId: r.id, teamName: r.name, email: r.email, set: r.set }])
);
const policy = {
  graceMs: 3600000,
  qrMs: 60000,
  taskPoints: 1,
  retryPenalty: 1,
  cp1ElimCount: 5,
  cp2ElimCount: 5,
  tabSwitchPenaltyPoints: 2,
  maxTabWarnings: 3,
  maxAttempts: 150,
  tie: 'hold',
  incomplete: 'hold',
};

function harness(posterTiles, policyOverride = policy) {
  const poster = { version: 'v1', tiles: posterTiles };
  const db = new Map(
    Object.entries({
      'staff/host': { role: 'admin', displayName: 'Host Admin', station: '*' },
      'staff/helper': { role: 'volunteer', displayName: 'Roaming Vol', station: '*' },
      'staff/volLibrary': { role: 'volunteer', displayName: 'Library Vol', station: 'Library' },
      ...Object.fromEntries(Object.entries(teamAccts).map(([k, v]) => ['teamAccounts/' + k, v])),
      'private/roster': { teams: rows },
      'private/config': { policy: policyOverride, posterVersion: 'v1' },
      'posters/v1': poster,
    })
  );
  let runId = null;
  let now = 1000;
  let chain = Promise.resolve();

  function call(uid, action, data = {}) {
    const payload = { runId, action, requestId: randomUUID(), ...data };
    const execute = async () => {
      const next = new Map(db);
      const tx = {
        get: async (p) => structuredClone(next.get(p)),
        set: (p, v) => next.set(p, structuredClone(v)),
        update: (p, v) => next.set(p, { ...next.get(p), ...v }),
        del: (p) => next.delete(p),
      };
      const value = await command(
        tx,
        { uid, ip: uid, anonymous: false },
        payload,
        bank,
        ++now,
        (s) => 'h_' + s
      );
      db.clear();
      next.forEach((v, k) => db.set(k, v));
      return value;
    };
    const result = chain.then(execute);
    chain = result.catch(() => {});
    return result;
  }

  async function prepare() {
    runId = (await call('host', 'prepare', { confirm: true })).runId;
    return runId;
  }
  function login(i, sessionNonce = 'session-nonce-deviceA-' + i) {
    return call('team_uid_' + i, 'login', { sessionNonce });
  }
  function player(i, action, data = {}, sessionNonce = 'session-nonce-deviceA-' + i) {
    return call('team_uid_' + i, action, { team: 't' + i, sessionNonce, ...data });
  }
  const team = (i) => db.get('runs/' + runId + '/teams/t' + i);
  return { db, call, prepare, login, player, team, tick: (ms) => { now += ms; }, run: () => runId };
}

test('poster slicer produces 16 distinct SHA-256 tiles from canonical default poster', async () => {
  const buf = await createDefaultPosterBuffer();
  const sliced = await slicePoster(buf);
  assert.equal(sliced.tiles.length, 16);
  const hashes = new Set(sliced.tiles.map((t) => t.hash));
  assert.equal(hashes.size, 16);
});

test('reset archives old run, resets all 30 teams, preserves roster, invalidates old tokens & retries safely', async () => {
  const posterTiles = Array.from({ length: 16 }, (_, i) => ({
    id: 'p' + i,
    task: i < 15 ? bank.tasks[i].id : null,
  }));
  const h = harness(posterTiles);
  const old = await h.prepare();
  await h.login(0);
  await h.call('host', 'start');
  const q = bank.sets[rows[0].set][0];
  await h.player(0, 'answer', { task: q.id, answer: q.answers[0] });

  const id = randomUUID();
  const r = await h.call('host', 'prepare', { confirm: true, requestId: id });
  assert.equal((await h.call('host', 'prepare', { confirm: true, requestId: id })).runId, r.runId);
  assert.equal(h.db.get('runs/' + old).status, 'ARCHIVED');
  assert.equal(h.db.get('event/current').runId, r.runId);
  for (const t of rows) {
    const tm = h.db.get('runs/' + r.runId + '/teams/' + t.id);
    assert.equal(tm.stage, 'UNLOCK');
    assert.equal(tm.score, 0);
    assert.deepEqual(tm.solved, []);
    assert.deepEqual(tm.completed, []);
    assert.equal(tm.question, null); // Hidden while run is PREPARED
  }
  await h.call('host', 'start', { runId: r.runId });
  assert.equal(h.db.get('runs/' + r.runId + '/teams/' + rows[0].id).question.answers, undefined); // Never leak answer key
  assert.equal(h.db.get('private/roster').teams.length, 30);
  await assert.rejects(h.call('team_uid_0', 'heartbeat', { runId: old, team: 't0', sessionNonce: 'session-nonce-deviceA-0' }), /MISMATCH/);
});

test('single active login per team, concurrent login race, refresh, release, expiry, admin revocation and maxAttempts limit', async () => {
  const posterTiles = Array.from({ length: 16 }, (_, i) => ({ id: 'p' + i, task: i < 15 ? bank.tasks[i].id : null }));
  const h = harness(posterTiles, { ...policy, maxAttempts: 4 });
  await h.prepare();
  const nonce1 = 'device-A-nonce-0123456789';
  const nonce2 = 'device-B-nonce-0123456789';
  const [a, b] = await Promise.all([h.login(0, nonce1), h.login(0, nonce2)]);
  assert.ok(a.team);
  assert.match(b.error, /another device/);
  // Same device refresh allowed with matching sessionNonce
  assert.ok((await h.login(0, nonce1)).team);
  await h.player(0, 'heartbeat', {}, nonce1);
  // Explicit release permits second device
  await h.player(0, 'release', {}, nonce1);
  assert.ok((await h.login(0, nonce2)).team);
  // Device A using old nonce cannot mutate lease held by Device B
  await assert.rejects(h.player(0, 'heartbeat', {}, nonce1), /another tab|expired/);
  // Admin revoke frees session
  await h.call('host', 'revoke', { team: 't0' });
  assert.ok((await h.login(0, nonce1)).team);
  // Enforce maxAttempts
  await h.call('host', 'start');
  for (let k = 0; k < 4; k++) {
    const r = await h.player(0, 'answer', { task: 'Q1', answer: 'wrong' }, nonce1);
    assert.equal(r.correct, false);
  }
  await assert.rejects(h.player(0, 'answer', { task: 'Q1', answer: 'wrong' }, nonce1), /Maximum submission attempts/);
  // Stale grace expiry frees session
  h.tick(policy.graceMs + 1);
  await assert.rejects(h.player(0, 'heartbeat', {}, nonce1), /expired/);
  assert.ok((await h.login(0, nonce2)).team);
});

test('30-team competition: 13 PDF/C tasks, Checkpoint 1, Checkpoint 2 independent timers, compact QR outcomes, 16th fragment & atomic 1st/2nd', async () => {
  const posterTiles = Array.from({ length: 16 }, (_, i) => ({ id: 'p' + i, task: i < 15 ? bank.tasks[i].id : null }));
  const h = harness(posterTiles);
  await h.prepare();
  await h.call('host', 'start');
  await assert.rejects(h.call('host', 'start'));

  for (let i = 0; i < 30; i++) {
    await h.login(i);
    const set = bank.sets[rows[i].set];
    await assert.rejects(h.player(i, 'unlock', { answer: 'early' }));
    for (const q of set) {
      await h.player(i, 'answer', { task: q.id, answer: q.answers[0] });
    }
    await h.player(i, 'unlock', { answer: set.map((q) => q.char).join('') });
    // Cannot skip ahead to T11 while T01..T10 incomplete, and cannot unlock F01 before CP1
    await assert.rejects(h.player(i, 'answer', { task: 'T11', answer: '20' }));
    await assert.rejects(h.player(i, 'qr', { task: 'F01' }), /Physical task unavailable/);

    for (const t of bank.tasks.slice(0, 13)) {
      assert.equal((await h.player(i, 'answer', { task: t.id, answer: 'incorrect' })).correct, false);
      const validAns =
        i === 0 && t.id === 'T04'
          ? '15'
          : i === 0 && t.id === 'T09'
            ? '13 km southeast'
            : t.id === 'T12'
              ? 'i\ni\ni\ni\n'
              : t.answers[0];
      assert.equal((await h.player(i, 'answer', { task: t.id, answer: validAns })).correct, true);
    }
    assert.equal(h.team(i).stage, 'CP1_WAIT');
  }

  async function confirm(number) {
    const p = await h.call('host', 'preview', { number });
    assert.equal(p.blocked, false);
    await h.call('host', 'confirm', { number, revision: p.revision });
    assert.equal(p.rows.filter((r) => !r.qualified).length, 5);
  }
  await confirm(1);
  // After CP1, all 12 fun tasks (F01..F12) unlock simultaneously in any order, and all 25/25 finish without waiting for startCP2
  let firstStop;
  for (let i = 0; i < 25; i++) {
    const funTasks = bank.tasks.slice(13);
    if (i % 2) funTasks.reverse();
    for (const t of funTasks) {
      const { token } = await h.player(i, 'qr', { task: t.id });
      assert.match(token, /^FH1:[A-Z0-9]{8}\.[A-Z2-9]{16}$/);
      if (t.station === 'Sports' && i === 0) {
        // Wrong station volunteer gets UNAUTHORIZED without consuming QR
        assert.equal((await h.call('volLibrary', 'scan', { token })).outcome, 'UNAUTHORIZED');
      }
      assert.equal((await h.call('helper', 'scan', { token })).outcome, 'APPROVED');
      assert.equal((await h.call('helper', 'scan', { token })).outcome, 'ALREADY_APPROVED');
    }
    assert.equal(h.team(i).stage, 'CHECKPOINT_2_COMPLETE');
    assert.equal(h.team(i).completed.length, 25);
    assert.equal(h.team(i).fragments.length, 16); // All 16 unlocked at 25/25 including 16th sealed piece
    if (i === 0) firstStop = h.team(0).cp2Elapsed;
    else {
      h.tick(50);
      assert.equal(h.team(0).cp2Elapsed, firstStop); // Team 0 timer stays frozen while others run
    }
  }
  // Confirm CP2 -> qualified teams get REVEAL single shuffled 4x4 board
  await confirm(2);
  const canonicalOrder = posterTiles.map((x) => x.id);
  for (const i of [0, 1, 2]) {
    const t = h.team(i);
    assert.equal(t.stage, 'REVEAL');
    assert.equal(new Set(t.board).size, 16);
    assert.notDeepEqual(t.board, canonicalOrder);
    // Simulate rapid double swap / cellular retry with stale revision: must succeed smoothly without Refresh error
    const tmpSwap = [...t.board];
    [tmpSwap[0], tmpSwap[1]] = [tmpSwap[1], tmpSwap[0]];
    await h.player(i, 'board', { board: tmpSwap, revision: t.boardRevision });
    await h.player(i, 'board', { board: canonicalOrder, revision: t.boardRevision });
  }
  // Simultaneous submit by 3 teams -> strictly 1st Winner and 2nd Runner-Up only
  await Promise.all([
    h.player(0, 'submit', { revision: h.team(0).boardRevision }),
    h.player(1, 'submit', { revision: h.team(1).boardRevision }),
    h.player(2, 'submit', { revision: h.team(2).boardRevision }),
  ]);
  const awards = h.db.get('runs/' + h.run()).awards;
  assert.deepEqual(awards.map((x) => x.rank), [1, 2]);
  assert.equal(h.team(0).place, 1);
  assert.equal(h.team(1).place, 2);
  assert.equal(h.team(2).place, null);

  // Global Restart Round 3/2/1 resumes RUNNING even from COMPLETED and pushes teams directly into the restarted round
  await h.call('host', 'globalRestartRound', { round: 3, reason: 'Replay Round 3' });
  assert.equal(h.db.get('runs/' + h.run()).status, 'RUNNING');
  assert.equal(h.team(0).stage, 'REVEAL');
  assert.equal(h.db.get('runs/' + h.run()).awards.length, 0);

  await h.call('host', 'globalRestartRound', { round: 2, reason: 'Replay Round 2' });
  assert.equal(h.db.get('runs/' + h.run()).status, 'RUNNING');
  assert.equal(h.team(0).stage, 'SEQUENTIAL');
  assert.equal(h.team(0).completed.length, 0);

  await h.call('host', 'globalRestartRound', { round: 1, reason: 'Replay Round 1' });
  assert.equal(h.db.get('runs/' + h.run()).status, 'RUNNING');
  assert.equal(h.team(0).stage, 'UNLOCK');
  assert.equal(h.team(0).solved.length, 0);
});

test('unapproved tie and incomplete policy hold eliminations', () => {
  const teams = rows.map((t) => ({ ...t, cp1Elapsed: 100, completed: [] }));
  assert.equal(ranking(teams, 1, policy).blocked, true);
  teams[0].cp1Elapsed = null;
  assert.equal(ranking(teams, 1, policy).blocked, true);

  // Small-team inline checkpoint override: 12 teams, 4 finished, eliminate bottom 8 pending -> unblocked!
  const smallTeams = teams.slice(0, 12).map((t, i) => ({
    ...t,
    cp1Elapsed: i < 4 ? (i + 1) * 1000 : null,
  }));
  assert.equal(ranking(smallTeams, 1, policy).blocked, true);
  const inlinePrev = ranking(smallTeams, 1, policy, { elimCount: 8, incomplete: 'rank-last', tie: 'team-id' });
  assert.equal(inlinePrev.blocked, false);
  assert.equal(inlinePrev.rows.filter((r) => r.qualified).length, 4);
  assert.equal(inlinePrev.rows.filter((r) => !r.qualified).length, 8);

  // Pending teams MUST rank by tasks completed, score, and Round 1 solved count (never put 0/25 ahead of 11/25!)
  const leaderboardOrderTeams = [
    { id: 't1', name: 'Navigators', cp1Elapsed: null, completed: [], score: 0, solved: [] },
    { id: 't2', name: 'Wildflowers', cp1Elapsed: null, completed: Array(11).fill('T'), score: 11, solved: Array(5).fill('A') },
    { id: 't3', name: 'Byte busters', cp1Elapsed: null, completed: Array(10).fill('T'), score: 10, solved: Array(5).fill('A') },
    { id: 't4', name: 'Champion', cp1Elapsed: 5000, completed: Array(13).fill('T'), score: 13, solved: Array(5).fill('A') },
  ];
  const ordered = ranking(leaderboardOrderTeams, 1, policy, { elimCount: 1, incomplete: 'rank-last', tie: 'team-id', allowPartialAdvance: true });
  assert.deepEqual(
    ordered.rows.map((r) => r.name),
    ['Champion', 'Wildflowers', 'Byte busters', 'Navigators']
  );
  assert.equal(ordered.rows[3].qualified, false);
});

test('recovery applyState, snapshots, maxAttempts policy and end event lifecycle', async () => {
  const sliced = await slicePoster(await createDefaultPosterBuffer());
  const h = harness(sliced.tiles, { ...policy, maxAttempts: 42 });
  await h.prepare();
  await h.call('host', 'configure', { policy: { ...policy, maxAttempts: 42 } });
  await h.call('host', 'start');

  assert.equal(h.db.get('runs/' + h.run()).policy.maxAttempts, 42);

  // Save baseline snapshot of t0 (UNLOCK)
  const snapRes = await h.call('host', 'saveSnapshot', { team: 't0', label: 'Baseline UNLOCK' });
  assert.ok(snapRes.snapshotId);

  // ApplyState UNLOCK -> SEQUENTIAL auto-populates solved chars safely
  await h.call('host', 'applyState', { team: 't0', stage: 'SEQUENTIAL', reason: 'Advance team' });
  assert.equal(h.team(0).stage, 'SEQUENTIAL');
  assert.equal(h.team(0).solved.length, 5);

  // Reject skipping CP1 without overrideCheckpoint
  await assert.rejects(
    h.call('host', 'applyState', { team: 't0', stage: 'OPEN' }),
    /Checkpoint 1 has not been confirmed/
  );

  // Allow REVEAL with explicit overrideCheckpoint and ensure 16-tile board is generated
  await h.call('host', 'applyState', { team: 't0', stage: 'REVEAL', overrideCheckpoint: true });
  assert.equal(h.team(0).stage, 'REVEAL');
  assert.equal(new Set(h.team(0).board).size, 16);

  // Reject applyState on eliminated team unless reinstated first
  await h.login(1);
  for (let w = 0; w < 3; w++) await h.player(1, 'warning', {});
  assert.equal(h.team(1).stage, 'ELIMINATED');
  await assert.rejects(
    h.call('host', 'applyState', { team: 't1', stage: 'SEQUENTIAL' }),
    /Reinstate the eliminated team/
  );

  // Restore snapshot on t0 -> reverts to UNLOCK
  await h.call('host', 'restoreSnapshot', { team: 't0', snapshotId: snapRes.snapshotId });
  assert.equal(h.team(0).stage, 'UNLOCK');

  // End event marks non-finished/non-eliminated teams EXPIRED and sets status COMPLETED
  await h.call('host', 'pause');
  const cp1PrevWhilePaused = await h.call('host', 'preview', { number: 1, elimCount: 28, incomplete: 'rank-last', tie: 'team-id', allowPartialAdvance: true });
  assert.equal(cp1PrevWhilePaused.blocked, false);
  await h.call('host', 'end', { reason: 'Event concluded' });
  assert.equal(h.db.get('runs/' + h.run()).status, 'COMPLETED');
  assert.equal(h.team(0).stage, 'EXPIRED');
  assert.equal(h.team(1).stage, 'ELIMINATED');
});

test('all static and template Firestore document paths in index.js and commands.js have even segment counts', () => {
  for (const rel of ['../index.js', '../commands.js']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    // Match template literals or concatenated strings passed directly to db.doc(...) or tx.get/set/update/del(...)
    const matches = src.matchAll(/(?:db\.doc|tx\.(?:get|set|update|del))\(\s*([`'"])([^`'"]+)\1\s*[,)]/g);
    for (const m of matches) {
      const normalized = m[2].replace(/\$\{base\}/g, 'runs/RUN').replace(/\$\{[^}]+\}/g, 'X');
      const segs = normalized.split('/').filter(Boolean);
      assert.equal(segs.length % 2, 0, `Odd Firestore document path in ${rel}: ${m[2]}`);
    }
  }
});
