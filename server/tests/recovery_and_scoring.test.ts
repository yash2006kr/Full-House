import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullhouse-test2-'));
process.env.DATA_DIR = tempDir;

const { initSchema, db } = await import('../src/db.js');
const { seedInitialEventIfEmpty } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { realtime } = await import('../src/realtime.js');
const { config } = await import('../src/config.js');
const { generateDefaultPosterBuffer, splitPosterIntoFragments } = await import('../src/poster.js');

let server: http.Server;
let baseUrl = '';

async function api<T>(urlPath: string, opts: { method?: string; token?: string; body?: unknown } = {}): Promise<{ status: number; data: T; raw: string }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const raw = await res.text();
  let data: T;
  try {
    data = JSON.parse(raw) as T;
  } catch {
    data = raw as unknown as T;
  }
  return { status: res.status, data, raw };
}

before(async () => {
  initSchema();
  await seedInitialEventIfEmpty();
  const app = createApp();
  server = http.createServer(app);
  realtime.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore Windows file lock
  }
});

test('Pause/Resume, Points Recalculation, Checkpoint 2 Policy Gate, Volunteer Audit Delete, Level 5 Reset & Exports', async () => {
  const adminRes = await api<{ token: string }>('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: config.defaultSuperAdminAccessCode },
  });
  assert.equal(adminRes.status, 200);
  const adminToken = adminRes.data.token;

  // Enable POINTS_BASED & Checkpoint 2 WITHOUT organizer approval first
  await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      scoringMode: 'POINTS_BASED',
      gameplay: {
        eliminationCount: 0,
        minTeamsForDefaultElimination: 6,
        allowEliminationOverride: true,
        allowFragmentRotation: false,
        allowPuzzleHints: false,
        stopSubmissionsAfterWinner: true,
        sequentialTechnicalCount: 10,
        sameFragmentMappingAllTeams: true,
        checkpoint2: {
          enabled: true,
          triggerMode: 'ADMIN_CUTOFF',
          rankingRule: 'POINTS',
          eliminationCount: 1,
          approvedByOrganizer: false,
        },
      },
    },
  });

  // Create 2 teams with leaderEmail
  const t1 = await api<{ team: { id: string; teamCode: string; leaderEmail: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Alpha Squad', leaderEmail: 'alpha@dbit.edu' },
  });
  const t2 = await api<{ team: { id: string; teamCode: string; leaderEmail: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Beta Squad', leaderEmail: 'beta@dbit.edu' },
  });

  const startRes = await api('/api/admin/event/start', {
    method: 'POST',
    token: adminToken,
    body: { forceOverride: true },
  });
  assert.equal(startRes.status, 200);

  const login1 = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { leaderEmail: t1.data.team.leaderEmail, accessCode: config.defaultCommonTeamAccessCode },
  });
  const login2 = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { leaderEmail: t2.data.team.leaderEmail, accessCode: config.defaultCommonTeamAccessCode },
  });

  const answersBySet: Record<number, string[]> = {
    1: ['FIRE', 'ICE', 'SPONGE', 'H', '9'],
    2: ['BOTTLE', 'EGG', 'APPLE', 'R', '2'],
    3: ['KEYBOARD', 'INK', 'TREE', 'E', '5'],
  };
  const st1 = await api<{ team: { unlockSetNumber: number }; round1: { dossiers: Array<{ id: string }> } }>('/api/team/state', {
    token: login1.data.token,
  });
  const st2 = await api<{ team: { unlockSetNumber: number }; round1: { dossiers: Array<{ id: string }> } }>('/api/team/state', {
    token: login2.data.token,
  });
  const ans1 = answersBySet[st1.data.team.unlockSetNumber];
  const ans2 = answersBySet[st2.data.team.unlockSetNumber];

  // Team 1 solves 1 dossier -> gets 10 pts
  const r1Ans = await api<{ correct: boolean; state: { team: { points: number } } }>('/api/unlock/answer', {
    method: 'POST',
    token: login1.data.token,
    body: { questionId: st1.data.round1.dossiers[0].id, answer: ans1[0], idempotencyKey: 'idem-1' },
  });
  assert.equal(r1Ans.data.correct, true);
  assert.equal(r1Ans.data.state.team.points, 10);

  // Team 2 solves 2 dossiers -> gets 20 pts
  await api('/api/unlock/answer', {
    method: 'POST',
    token: login2.data.token,
    body: { questionId: st2.data.round1.dossiers[0].id, answer: ans2[0] },
  });
  await api('/api/unlock/answer', {
    method: 'POST',
    token: login2.data.token,
    body: { questionId: st2.data.round1.dossiers[1].id, answer: ans2[1] },
  });

  // Pause blocks submissions
  await api('/api/admin/event/pause', { method: 'POST', token: adminToken, body: { reason: 'Network check' } });
  const pausedAttempt = await api('/api/unlock/answer', {
    method: 'POST',
    token: login1.data.token,
    body: { questionId: st1.data.round1.dossiers[1].id, answer: ans1[1] },
  });
  assert.equal(pausedAttempt.status, 409);

  await api('/api/admin/event/resume', { method: 'POST', token: adminToken });

  // Update unlockQuestionPoints from 10 -> 25 -> auto-recalculates leaderboard!
  const sRes = await api<{ settings: { scoringRules: Record<string, unknown> } }>('/api/admin/settings', { token: adminToken });
  await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      scoringRules: { ...sRes.data.settings.scoringRules, unlockQuestionPoints: 25 },
    },
  });

  const lbAfterRecalc = await api<{ teams: Array<{ teamId: string; points: number }> }>('/api/leaderboard');
  const lbT1 = lbAfterRecalc.data.teams.find((x) => x.teamId === t1.data.team.id)!;
  const lbT2 = lbAfterRecalc.data.teams.find((x) => x.teamId === t2.data.team.id)!;
  assert.equal(lbT1.points, 25);
  assert.equal(lbT2.points, 50);

  // Checkpoint 2 must reject finalization if approvedByOrganizer === false
  const blockedCp2 = await api<{ code: string }>('/api/admin/checkpoint2/finalize', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  assert.equal(blockedCp2.status, 409);
  assert.equal(blockedCp2.data.code, 'POLICY_NOT_APPROVED');

  // Approve Checkpoint 2 policy and finalize -> bottom scoring team (Alpha Squad) eliminated
  await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      gameplay: {
        eliminationCount: 0,
        minTeamsForDefaultElimination: 6,
        allowEliminationOverride: true,
        allowFragmentRotation: false,
        allowPuzzleHints: false,
        stopSubmissionsAfterWinner: true,
        sequentialTechnicalCount: 10,
        sameFragmentMappingAllTeams: true,
        checkpoint2: {
          enabled: true,
          triggerMode: 'ADMIN_CUTOFF',
          rankingRule: 'POINTS',
          eliminationCount: 1,
          approvedByOrganizer: true,
        },
      },
    },
  });

  const cp2Fin = await api<{ ok: boolean }>('/api/admin/checkpoint2/finalize', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'CP2 policy approved' },
  });
  assert.equal(cp2Fin.status, 200);

  const st1Cp2 = await api<{ team: { state: string; checkpoint2Status: string } }>('/api/team/state', { token: login1.data.token });
  assert.equal(st1Cp2.data.team.state, 'ELIMINATED');
  assert.equal(st1Cp2.data.team.checkpoint2Status, 'ELIMINATED');

  // Level 5 reset on Team 1 does NOT touch Team 2
  const resetRes = await api(`/api/admin/recovery/${t1.data.team.id}/full-reset`, {
    method: 'POST',
    token: adminToken,
    body: { confirmTeamCode: t1.data.team.teamCode, reason: 'Isolated team reset test' },
  });
  assert.equal(resetRes.status, 200);

  const st1AfterReset = await api<{ team: { points: number }; round1: { dossiers: Array<{ solved: boolean }> } }>('/api/team/state', {
    token: login1.data.token,
  });
  const st2AfterReset = await api<{ team: { points: number } }>('/api/team/state', { token: login2.data.token });
  assert.equal(st1AfterReset.data.team.points, 0);
  assert.equal(st1AfterReset.data.round1.dossiers.every((d) => !d.solved), true);
  assert.equal(st2AfterReset.data.team.points, 50);

  // Create volunteer -> regenerate code -> soft-delete preserves scan logs
  const volCreate = await api<{ volunteer: { id: string; accessCode: string } }>('/api/admin/volunteers', {
    method: 'POST',
    token: adminToken,
    body: { displayName: 'Temp Volunteer', assignedStationId: null },
  });
  assert.equal(volCreate.status, 201);
  const vLogin1 = await api<{ token: string }>('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: volCreate.data.volunteer.accessCode },
  });
  assert.equal(vLogin1.status, 200);

  await api('/api/volunteer/scan', {
    method: 'POST',
    token: vLogin1.data.token,
    body: { qrToken: 'bad-token' },
  });

  await api(`/api/admin/volunteers/${volCreate.data.volunteer.id}`, {
    method: 'DELETE',
    token: adminToken,
  });

  // Deleted volunteer code can no longer sign in, yet scan history preserves log
  const vLoginAfterDelete = await api('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: volCreate.data.volunteer.accessCode },
  });
  assert.equal(vLoginAfterDelete.status, 401);

  const adminScanHist = await api<{ scans: Array<{ volunteer_id: string }> }>('/api/admin/volunteers/scan-history', {
    token: adminToken,
  });
  assert.ok(adminScanHist.data.scans.some((s) => s.volunteer_id === volCreate.data.volunteer.id));

  // Poster splitting verification
  const buf = await generateDefaultPosterBuffer();
  const split = await splitPosterIntoFragments(buf, 'test-slug');
  assert.equal(split.width, 800);
  assert.equal(split.height, 1000);
  assert.equal(split.fragments.length, 16);
  assert.equal(new Set(split.fragments.map((f) => f.opaqueId)).size, 16);

  // CSV Export verification
  const csvTeams = await api<string>('/api/admin/export/teams', { token: adminToken });
  assert.equal(csvTeams.status, 200);
  assert.ok(csvTeams.raw.includes('TeamCode,TeamName,LeaderEmail'));
  assert.ok(csvTeams.raw.includes('Alpha Squad'));
});
