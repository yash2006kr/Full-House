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

test('Pause/Resume, Points Recalculation, Level 5 Reset, Poster Split & CSV Exports', async () => {
  const adminRes = await api<{ token: string }>('/api/auth/staff', {
    method: 'POST',
    body: { username: config.defaultSuperAdminUser, password: config.defaultSuperAdminPass },
  });
  const adminToken = adminRes.data.token;

  // Create 2 teams with override enabled for <6 teams
  await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: {
      scoringMode: 'POINTS_BASED',
      gameplay: {
        eliminationCount: 5,
        minTeamsForDefaultElimination: 6,
        allowEliminationOverride: true,
        allowFragmentRotation: false,
        allowPuzzleHints: false,
        stopSubmissionsAfterWinner: true,
        sequentialTechnicalCount: 10,
        sameFragmentMappingAllTeams: true,
      },
    },
  });

  const t1 = await api<{ team: { id: string; teamCode: string; pin: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Alpha Squad' },
  });
  const t2 = await api<{ team: { id: string; teamCode: string; pin: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Beta Squad' },
  });

  await api('/api/admin/event/start', { method: 'POST', token: adminToken });

  const login1 = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { teamCode: t1.data.team.teamCode, pin: t1.data.team.pin },
  });
  const login2 = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { teamCode: t2.data.team.teamCode, pin: t2.data.team.pin },
  });

  const st1 = await api<{ round1: { dossiers: Array<{ id: string }> } }>('/api/team/state', { token: login1.data.token });

  // Team 1 solves 1 dossier -> gets 10 pts
  const r1Ans = await api<{ correct: boolean; state: { team: { points: number } } }>('/api/unlock/answer', {
    method: 'POST',
    token: login1.data.token,
    body: { questionId: st1.data.round1.dossiers[0].id, answer: 'BYTE', idempotencyKey: 'idem-1' },
  });
  assert.equal(r1Ans.data.correct, true);
  assert.equal(r1Ans.data.state.team.points, 10);

  // Team 2 solves 2 dossiers -> gets 20 pts
  await api('/api/unlock/answer', {
    method: 'POST',
    token: login2.data.token,
    body: { questionId: st1.data.round1.dossiers[0].id, answer: 'BYTE' },
  });
  await api('/api/unlock/answer', {
    method: 'POST',
    token: login2.data.token,
    body: { questionId: st1.data.round1.dossiers[1].id, answer: '10' },
  });

  // Pause blocks submissions
  await api('/api/admin/event/pause', { method: 'POST', token: adminToken, body: { reason: 'Network check' } });
  const pausedAttempt = await api('/api/unlock/answer', {
    method: 'POST',
    token: login1.data.token,
    body: { questionId: st1.data.round1.dossiers[1].id, answer: '10' },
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
  assert.ok(csvTeams.raw.includes('TeamCode,TeamName'));
  assert.ok(csvTeams.raw.includes('Alpha Squad'));
});
