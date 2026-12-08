import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullhouse-final-controls-'));
process.env.DATA_DIR = tempDir;

const { initSchema, db } = await import('../src/db.js');
const { seedInitialEventIfEmpty } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { realtime } = await import('../src/realtime.js');
const { config } = await import('../src/config.js');
const { getTeamMonitorSnapshot } = await import('../src/engine.js');

let server: http.Server;
let baseUrl = '';

async function api<T>(
  urlPath: string,
  opts: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers['Authorization'] = `Bearer ${opts.token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: opts.method || 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    data = text as unknown as T;
  }
  return { status: res.status, data };
}

before(async () => {
  initSchema();
  const eventId = await seedInitialEventIfEmpty();
  realtime.onTeamPresenceChange((evId, teamId, connected) => {
    realtime.broadcastAdmin('admin:monitor', getTeamMonitorSnapshot(evId));
    realtime.broadcastAdmin('admin:presence', { teamId, connected });
  });
  const app = createApp();
  server = http.createServer(app);
  realtime.attach(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  assert.ok(eventId);
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup lock
  }
});

test('Common 4-digit access code, authoritative clocks, tab-switch elimination, retry penalties, and reinstatement', async () => {
  // 1. Admin sign-in
  const adminLogin = await api<{ token: string }>('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: config.defaultAdminAccessCode },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // 2. Unauthenticated callers cannot read GET /api/admin/access-code
  const unauthAccess = await api('/api/admin/access-code');
  assert.equal(unauthAccess.status, 401);

  // 3. Admin reads decrypted 4-digit seeded code + version 1
  const initialCode = await api<{
    configured: boolean;
    accessCode: string;
    version: number;
    lockedForLiveEvent: boolean;
  }>('/api/admin/access-code', { token: adminToken });
  assert.equal(initialCode.status, 200);
  assert.equal(initialCode.data.configured, true);
  assert.equal(initialCode.data.accessCode, config.defaultCommonTeamAccessCode);
  assert.match(initialCode.data.accessCode, /^\d{4}$/);
  assert.equal(initialCode.data.lockedForLiveEvent, false);

  // 4. Reject non-4-digit codes
  for (const invalid of ['123', '12345', 'ABCD', '']) {
    const bad = await api('/api/admin/access-code', {
      method: 'PUT',
      token: adminToken,
      body: { newCode: invalid },
    });
    assert.equal(bad.status, 400);
  }

  // 5. Pre-start random 4-digit generation & custom 4-digit code
  const rotatedPre = await api<{ accessCode: string; version: number }>('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { rotate: true },
  });
  assert.equal(rotatedPre.status, 200);
  assert.match(rotatedPre.data.accessCode, /^\d{4}$/);
  assert.equal(rotatedPre.data.version, 2);

  const customSet = await api<{ accessCode: string; version: number }>('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { newCode: '5190' },
  });
  assert.equal(customSet.status, 200);
  assert.equal(customSet.data.accessCode, '5190');
  assert.equal(customSet.data.version, 3);

  // 6. Register 2 teams & test login before event starts
  const t1Reg = await api<{ team: { id: string; name: string; leaderEmail: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Alpha Frost', leaderEmail: 'alpha@dbit.edu', members: ['A1', 'A2'] },
  });
  assert.equal(t1Reg.status, 201);

  const t2Reg = await api<{ team: { id: string; name: string; leaderEmail: string } }>('/api/admin/teams', {
    method: 'POST',
    token: adminToken,
    body: { name: 'Beta Pine', leaderEmail: 'beta@dbit.edu', members: ['B1', 'B2'] },
  });
  assert.equal(t2Reg.status, 201);

  const t1Login = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { leaderEmail: 'ALPHA@dbit.edu', accessCode: '5190' },
  });
  assert.equal(t1Login.status, 200);
  const t1Token = t1Login.data.token;

  // 7. Team state and public info / leaderboard NEVER expose accessCode
  const pubInfo = await api<Record<string, unknown>>('/api/event/public-info');
  assert.equal(JSON.stringify(pubInfo.data).includes('5190'), false);
  const lbPre = await api<{
    event: { startedAt: string | null; status: string; elapsedMs: number; publicShowWarningCount?: boolean };
  }>('/api/leaderboard');
  assert.equal(JSON.stringify(lbPre.data).includes('5190'), false);
  assert.equal(lbPre.data.event.startedAt, null);
  assert.equal(lbPre.data.event.elapsedMs, 0);

  const t1StatePre = await api<{ team: { id: string; state: string } }>('/api/team/state', { token: t1Token });
  assert.equal(JSON.stringify(t1StatePre.data).includes('5190'), false);
  assert.equal(t1StatePre.data.team.state, 'REGISTERED');

  // 8. Tab warning in pre-start lobby is ignored cleanly
  const preWarn = await api<{ ignored?: boolean; reason?: string }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Lobby', idempotencyKey: 'pre-1' },
  });
  assert.equal(preWarn.status, 200);
  assert.equal(preWarn.data.ignored, true);

  // 9. Configure Penalty Settings before start
  const settingsGet = await api<{ settings: Record<string, any> }>('/api/admin/settings', { token: adminToken });
  const updatedSettings = {
    ...settingsGet.data.settings,
    scoringMode: 'POINTS_BASED',
    gameplay: {
      ...settingsGet.data.settings.gameplay,
      penalties: {
        tabSwitchPenaltyPoints: 2,
        questionRetryPenaltyPoints: 1,
        maxTabWarnings: 3,
        allowNegativeScore: false,
        penaltiesAffectPublicPoints: true,
        tabMonitoringEnabled: true,
        applyRetryPenaltyInRound1: true,
        applyRetryPenaltyInRound2: true,
        publicShowWarningCount: true,
        penaltyPolicyConfirmed: true,
      },
    },
  };
  const settingsPut = await api('/api/admin/settings', {
    method: 'PUT',
    token: adminToken,
    body: { ...updatedSettings, reason: 'Enable penalty rules' },
  });
  assert.equal(settingsPut.status, 200);

  // 10. Start event -> timer starts atomically, ordinary access code change locked
  const startRes = await api<{ ok: boolean; startedAt: string }>('/api/admin/event/start', {
    method: 'POST',
    token: adminToken,
    body: { forceOverride: true },
  });
  assert.equal(startRes.status, 200);
  assert.ok(startRes.data.startedAt);

  const lockedRotation = await api<{ code: string }>('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { rotate: true },
  });
  assert.equal(lockedRotation.status, 409);
  assert.equal(lockedRotation.data.code, 'ACCESS_CODE_LOCKED');

  const overrideMissingReason = await api('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { rotate: true, emergencyOverride: true },
  });
  assert.equal(overrideMissingReason.status, 400);

  const overrideSuccess = await api<{ accessCode: string; version: number }>('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { newCode: '6428', emergencyOverride: true, reason: 'Emergency rotation test' },
  });
  assert.equal(overrideSuccess.status, 200);
  assert.equal(overrideSuccess.data.accessCode, '6428');
  assert.equal(overrideSuccess.data.version, 4);

  // Team 2 logs in with new post-override 4-digit code
  const t2Login = await api<{ token: string }>('/api/auth/team', {
    method: 'POST',
    body: { leaderEmail: 'beta@dbit.edu', accessCode: '6428' },
  });
  assert.equal(t2Login.status, 200);

  // 11. Question retry penalty rule in Round 1:
  // Inspect first unlock question of Team 1
  const t1Active = await api<{
    team: { points: number };
    round1: { dossiers: Array<{ id: string; order: number }> };
  }>('/api/team/state', { token: t1Token });
  const q1Id = t1Active.data.round1.dossiers[0].id;
  const q1Row = db.prepare('SELECT accepted_answers_json FROM unlock_questions WHERE id = ?').get(q1Id) as {
    accepted_answers_json: string;
  };
  const q1Answer = (JSON.parse(q1Row.accepted_answers_json) as string[])[0];

  // Wrong attempt #1 => NO penalty
  const wrong1 = await api<{ correct: boolean; isRetryPenalty: boolean; penaltyApplied: number; newScore: number }>(
    '/api/unlock/answer',
    {
      method: 'POST',
      token: t1Token,
      body: { questionId: q1Id, answer: 'TOTALLY_WRONG_1', idempotencyKey: 'w-1' },
    }
  );
  assert.equal(wrong1.status, 200);
  assert.equal(wrong1.data.correct, false);
  assert.equal(wrong1.data.isRetryPenalty, false);
  assert.equal(wrong1.data.penaltyApplied, 0);

  // Solve q1 correctly => earns +10 pts, zero penalty
  const correct1 = await api<{ correct: boolean }>('/api/unlock/answer', {
    method: 'POST',
    token: t1Token,
    body: { questionId: q1Id, answer: q1Answer, idempotencyKey: 'c-1' },
  });
  assert.equal(correct1.status, 200);
  assert.equal(correct1.data.correct, true);

  const afterQ1 = await api<{
    team: { points: number };
    round1: { dossiers: Array<{ id: string }> };
  }>('/api/team/state', { token: t1Token });
  assert.equal(afterQ1.data.team.points, 10);
  const q2Id = afterQ1.data.round1.dossiers[1].id;

  // Q2 wrong #1 => 0 penalty (score stays 10)
  const q2Wrong1 = await api<{ isRetryPenalty: boolean; penaltyApplied: number; newScore: number }>(
    '/api/unlock/answer',
    {
      method: 'POST',
      token: t1Token,
      body: { questionId: q2Id, answer: 'BAD_1', idempotencyKey: 'q2-w1' },
    }
  );
  assert.equal(q2Wrong1.data.isRetryPenalty, false);
  assert.equal(q2Wrong1.data.penaltyApplied, 0);
  assert.equal(q2Wrong1.data.newScore, 10);

  // Q2 wrong #2 => -1 retry penalty (score 10 -> 9)
  const q2Wrong2 = await api<{ isRetryPenalty: boolean; penaltyApplied: number; newScore: number }>(
    '/api/unlock/answer',
    {
      method: 'POST',
      token: t1Token,
      body: { questionId: q2Id, answer: 'BAD_2', idempotencyKey: 'q2-w2' },
    }
  );
  assert.equal(q2Wrong2.data.isRetryPenalty, true);
  assert.equal(q2Wrong2.data.penaltyApplied, 1);
  assert.equal(q2Wrong2.data.newScore, 9);

  // Q2 duplicate idempotencyKey => does not deduct again (still 9)
  const q2Dup = await api<{ newScore: number }>('/api/unlock/answer', {
    method: 'POST',
    token: t1Token,
    body: { questionId: q2Id, answer: 'BAD_2', idempotencyKey: 'q2-w2' },
  });
  assert.equal(q2Dup.data.newScore, 9);

  // 12. Tab-Switch Warnings 1, 2, 3 + debounce + auto-elimination at 3/3
  const warn1 = await api<{
    recorded: boolean;
    warningNumber: number;
    eliminated: boolean;
    penaltyApplied: number;
    previousScore: number;
    newScore: number;
  }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Round 1: Unlock', idempotencyKey: 'tw-1' },
  });
  assert.equal(warn1.status, 200);
  assert.equal(warn1.data.recorded, true);
  assert.equal(warn1.data.warningNumber, 1);
  assert.equal(warn1.data.penaltyApplied, 2);
  assert.equal(warn1.data.previousScore, 9);
  assert.equal(warn1.data.newScore, 7);

  // Rapid duplicate within 1500ms is deduplicated
  const warnDup = await api<{ recorded: boolean; deduplicated?: boolean }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Round 1: Unlock', idempotencyKey: 'tw-fast' },
  });
  assert.equal(warnDup.status, 200);
  assert.equal(warnDup.data.recorded, false);
  assert.equal(warnDup.data.deduplicated, true);

  // Backdate last warning slightly or wait >1.5s to issue Warning 2
  await new Promise((r) => setTimeout(r, 1560));
  const warn2 = await api<{
    recorded: boolean;
    warningNumber: number;
    eliminated: boolean;
    newScore: number;
  }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Round 1: Unlock', idempotencyKey: 'tw-2' },
  });
  assert.equal(warn2.data.recorded, true);
  assert.equal(warn2.data.warningNumber, 2);
  assert.equal(warn2.data.eliminated, false);
  assert.equal(warn2.data.newScore, 5);

  await new Promise((r) => setTimeout(r, 1560));
  const warn3 = await api<{
    recorded: boolean;
    warningNumber: number;
    eliminated: boolean;
    eliminationReason: string;
    newScore: number;
  }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Round 1: Unlock', idempotencyKey: 'tw-3' },
  });
  assert.equal(warn3.data.recorded, true);
  assert.equal(warn3.data.warningNumber, 3);
  assert.equal(warn3.data.eliminated, true);
  assert.equal(warn3.data.eliminationReason, 'TAB_SWITCH_LIMIT_REACHED');
  assert.equal(warn3.data.newScore, 3);

  // Further submissions blocked for eliminated team
  const blockedSubmit = await api<{ code: string }>('/api/unlock/answer', {
    method: 'POST',
    token: t1Token,
    body: { questionId: q2Id, answer: 'BAD_3', idempotencyKey: 'after-elim' },
  });
  assert.equal(blockedSubmit.status, 403);
  assert.equal(blockedSubmit.data.code, 'TEAM_ELIMINATED');

  // 13. Admin violations panel & per-team disciplinary history reflect exact records
  const violRes = await api<{
    kpis: {
      totalTabWarnings: number;
      teamsEliminatedByWarnings: number;
      totalQuestionRetries: number;
      totalPointsDeducted: number;
    };
  }>('/api/admin/violations', { token: adminToken });
  assert.equal(violRes.status, 200);
  assert.equal(violRes.data.kpis.totalTabWarnings, 3);
  assert.equal(violRes.data.kpis.teamsEliminatedByWarnings, 1);
  assert.equal(violRes.data.kpis.totalQuestionRetries, 1);
  assert.equal(violRes.data.kpis.totalPointsDeducted, 7);

  const profile = await api<{
    disciplinaryHistory: {
      tabWarningCount: number;
      retryCount: number;
      pointsDeducted: number;
      currentPoints: number;
      eliminationReason: string;
    };
  }>(`/api/admin/teams/${t1Reg.data.team.id}`, { token: adminToken });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.disciplinaryHistory.tabWarningCount, 3);
  assert.equal(profile.data.disciplinaryHistory.retryCount, 1);
  assert.equal(profile.data.disciplinaryHistory.pointsDeducted, 7);
  assert.equal(profile.data.disciplinaryHistory.currentPoints, 3);
  assert.equal(profile.data.disciplinaryHistory.eliminationReason, 'TAB_SWITCH_LIMIT_REACHED');

  // 14. Admin Pause/Resume timer check & Audited Reinstatement
  const pauseRes = await api('/api/admin/event/pause', { method: 'POST', token: adminToken });
  assert.equal(pauseRes.status, 200);
  const pausedLb = await api<{ event: { pausedAt: string | null; status: string; elapsedMs: number } }>('/api/leaderboard');
  assert.equal(pausedLb.data.event.status, 'PAUSED');
  assert.ok(pausedLb.data.event.pausedAt);

  const resumeRes = await api('/api/admin/event/resume', { method: 'POST', token: adminToken });
  assert.equal(resumeRes.status, 200);

  const reinstateMissingReason = await api(`/api/admin/recovery/${t1Reg.data.team.id}/reinstate-tab-elimination`, {
    method: 'POST',
    token: adminToken,
    body: { resetWarningsTo: 2 },
  });
  assert.equal(reinstateMissingReason.status, 400);

  const reinstateOk = await api<{ ok: boolean; state: string; tabWarningCount: number }>(
    `/api/admin/recovery/${t1Reg.data.team.id}/reinstate-tab-elimination`,
    {
      method: 'POST',
      token: adminToken,
      body: { resetWarningsTo: 2, reason: 'Verified OS notification popup caused accidental blur' },
    }
  );
  assert.equal(reinstateOk.status, 200);
  assert.equal(reinstateOk.data.state, 'UNLOCK_ACTIVE');
  assert.equal(reinstateOk.data.tabWarningCount, 2);

  // 15. Resetting warnings to 0/3 cleanly updates Leaderboard, Violations, and refunds tab penalties
  const resetZeroRes = await api<{ ok: boolean; state: string; tabWarningCount: number }>(
    `/api/admin/recovery/${t1Reg.data.team.id}/reset-warnings`,
    {
      method: 'POST',
      token: adminToken,
      body: { resetTo: 0, reason: 'Admin cleared all tab warnings for Team 1' },
    }
  );
  assert.equal(resetZeroRes.status, 200);
  assert.equal(resetZeroRes.data.state, 'UNLOCK_ACTIVE');
  assert.equal(resetZeroRes.data.tabWarningCount, 0);

  const lbAfterReset = await api<{
    teams: Array<{ teamId: string; state: string; tabWarningCount?: number; eliminationReason?: string | null; qualificationStatus: string }>;
  }>('/api/leaderboard');
  const lbT1 = lbAfterReset.data.teams.find((x) => x.teamId === t1Reg.data.team.id);
  assert.ok(lbT1);
  assert.equal(lbT1.state, 'UNLOCK_ACTIVE');
  assert.equal(lbT1.tabWarningCount, 0);
  assert.equal(lbT1.eliminationReason, null);
  assert.equal(lbT1.qualificationStatus, 'PENDING');

  const violAfterReset = await api<{
    kpis: { totalTabWarnings: number; teamsEliminatedByWarnings: number };
  }>('/api/admin/violations', { token: adminToken });
  assert.equal(violAfterReset.data.kpis.totalTabWarnings, 0);
  assert.equal(violAfterReset.data.kpis.teamsEliminatedByWarnings, 0);

  // Also verify team can accrue fresh Warning 1/3 after reset without UNIQUE constraint error
  const freshWarn1 = await api<{ recorded: boolean; warningNumber: number }>('/api/team/tab-warning', {
    method: 'POST',
    token: t1Token,
    body: { relevantRound: 'Round 1: Unlock', idempotencyKey: 'tw-fresh-1' },
  });
  assert.equal(freshWarn1.status, 200);
  assert.equal(freshWarn1.data.recorded, true);
  assert.equal(freshWarn1.data.warningNumber, 1);

  // 16. Solving a particular Round 2 question in Team Recovery auto-completes previous questions cleanly
  const t1Tasks = await api<{ allTasksAdmin: Array<{ id: string; code: string }> }>(
    `/api/admin/teams/${t1Reg.data.team.id}`,
    { token: adminToken }
  );
  const targetT05 = t1Tasks.data.allTasksAdmin.find((t) => t.code === 'T05')!;
  const solveUpToT05 = await api<{ ok: boolean; completedThrough: string; tasksInBatch: number }>(
    `/api/admin/recovery/${t1Reg.data.team.id}/tasks-complete-up-to`,
    {
      method: 'POST',
      token: adminToken,
      body: { taskId: targetT05.id, reason: 'Advance team through T05' },
    }
  );
  assert.equal(solveUpToT05.status, 200);
  assert.equal(solveUpToT05.data.completedThrough, 'T05');
  assert.equal(solveUpToT05.data.tasksInBatch, 5);

  const afterT05 = await api<{ team: { completedTasksCount: number; state: string; fragmentsCount: number } }>(
    '/api/team/state',
    { token: t1Token }
  );
  assert.equal(afterT05.data.team.completedTasksCount, 5);
  assert.equal(afterT05.data.team.state, 'BINGO_SEQUENTIAL');
  assert.ok(afterT05.data.team.fragmentsCount >= 1);

  // Solve past checkpoint through T12 -> auto-completes T01..T12 and advances to BINGO_OPEN
  const targetT12 = t1Tasks.data.allTasksAdmin.find((t) => t.code === 'T12')!;
  const solveUpToT12 = await api<{ ok: boolean; tasksInBatch: number }>(
    `/api/admin/recovery/${t1Reg.data.team.id}/tasks-complete-up-to`,
    {
      method: 'POST',
      token: adminToken,
      body: { taskId: targetT12.id, reason: 'Advance through T12' },
    }
  );
  assert.equal(solveUpToT12.status, 200);
  assert.equal(solveUpToT12.data.tasksInBatch, 12);

  const afterT12 = await api<{ team: { completedTasksCount: number; state: string; qualificationStatus: string } }>(
    '/api/team/state',
    { token: t1Token }
  );
  assert.equal(afterT12.data.team.completedTasksCount, 12);
  assert.equal(afterT12.data.team.state, 'BINGO_OPEN');
  assert.equal(afterT12.data.team.qualificationStatus, 'QUALIFIED');

  // 17. Global Round Restart for ALL teams cleanly resets every team and leaderboard
  const restartR2All = await api<{ ok: boolean; round: number; affectedTeams: number }>(
    '/api/admin/recovery/all-teams/round-restart',
    {
      method: 'POST',
      token: adminToken,
      body: { round: 2, reason: 'Restart Round 2 for everyone after power blip' },
    }
  );
  assert.equal(restartR2All.status, 200);
  assert.equal(restartR2All.data.round, 2);
  assert.equal(restartR2All.data.affectedTeams, 2);

  const lbAfterGlobalR2 = await api<{
    teams: Array<{ teamId: string; state: string; tasksCompleted: number; tabWarningCount?: number }>;
  }>('/api/leaderboard');
  assert.equal(lbAfterGlobalR2.data.teams.length, 2);
  for (const row of lbAfterGlobalR2.data.teams) {
    assert.equal(row.state, 'BINGO_SEQUENTIAL');
    assert.equal(row.tasksCompleted, 0);
    assert.equal(row.tabWarningCount, 0);
  }

  const restartR3All = await api<{ ok: boolean; round: number }>('/api/admin/recovery/all-teams/round-restart', {
    method: 'POST',
    token: adminToken,
    body: { round: 3, reason: 'Practice finale Reveal for all teams' },
  });
  assert.equal(restartR3All.status, 200);
  const t1R3 = await api<{ team: { state: string; fragmentsCount: number } }>('/api/team/state', { token: t1Token });
  assert.equal(t1R3.data.team.state, 'REVEAL_ACTIVE');
  assert.equal(t1R3.data.team.fragmentsCount, 16);
});
