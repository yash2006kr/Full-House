import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullhouse-test-'));
process.env.DATA_DIR = tempDir;

const { initSchema, db } = await import('../src/db.js');
const { seedInitialEventIfEmpty } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { realtime } = await import('../src/realtime.js');
const { config } = await import('../src/config.js');

let server: http.Server;
let baseUrl = '';
let wsUrl = '';
let eventId = '';
let adminToken = '';
let volA004Token = '';
const teams: Array<{ id: string; teamCode: string; name: string; pin: string; token: string }> = [];

async function api<T>(urlPath: string, opts: { method?: string; token?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> {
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
  eventId = await seedInitialEventIfEmpty();
  const app = createApp();
  server = http.createServer(app);
  realtime.attach(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup lock on Windows
  }
});

test('Full House Competition Lifecycle, Security, Concurrency & Admin Recovery', async () => {
  // 1. Staff authentication (Admin & Volunteer)
  const adminLogin = await api<{ token: string }>('/api/auth/staff', {
    method: 'POST',
    body: { username: config.defaultEventAdminUser, password: config.defaultEventAdminPass },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.data.token;

  const volLogin = await api<{ token: string }>('/api/auth/staff', {
    method: 'POST',
    body: { username: 'vol_a004', password: config.defaultVolunteerPass },
  });
  assert.equal(volLogin.status, 200);
  volA004Token = volLogin.data.token;

  // 2. Generate 8 random teams via admin endpoint (requires >5 teams for default elimination)
  const genRes = await api<{ teams: Array<{ id: string; teamCode: string; name: string; pin: string }> }>(
    '/api/admin/teams/generate-rehearsal',
    { method: 'POST', token: adminToken, body: { count: 8 } }
  );
  assert.equal(genRes.status, 200);
  assert.equal(genRes.data.teams.length, 8);

  // Start event
  const startRes = await api<{ ok: boolean }>('/api/admin/event/start', { method: 'POST', token: adminToken });
  assert.equal(startRes.status, 200);

  // Authenticate all 8 teams
  for (const t of genRes.data.teams) {
    const badLogin = await api('/api/auth/team', {
      method: 'POST',
      body: { teamCode: t.teamCode, pin: '000000' },
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await api<{ token: string }>('/api/auth/team', {
      method: 'POST',
      body: { teamCode: t.teamCode, pin: t.pin },
    });
    assert.equal(okLogin.status, 200);
    teams.push({ ...t, token: okLogin.data.token });
  }

  // Subscribe to public leaderboard WebSocket to confirm live updates arrive
  const wsMessages: string[] = [];
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve) => ws.on('open', () => resolve()));
  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString()) as { type: string };
    wsMessages.push(parsed.type);
  });

  // 3. Round 1 Unlock validation for Team 0..2 (3 teams will reach checkpoint, 5 won't)
  const unlockAnswers = ['BYTE', '10', 'B', '4', 'AWS'];
  const unlockInfo = await api<{ dossiers?: unknown }>('/api/team/state', { token: teams[0].token });
  const t0State = unlockInfo.data as { round1: { dossiers: Array<{ id: string; order: number }> } };

  // Wrong answer must not advance
  const wrongDossier = await api<{ correct: boolean }>('/api/unlock/answer', {
    method: 'POST',
    token: teams[0].token,
    body: { questionId: t0State.round1.dossiers[0].id, answer: 'WRONG' },
  });
  assert.equal(wrongDossier.status, 200);
  assert.equal(wrongDossier.data.correct, false);

  // Premature code submission must fail with 409
  const earlyCode = await api('/api/unlock/code', {
    method: 'POST',
    token: teams[0].token,
    body: { code: 'B7X4K' },
  });
  assert.equal(earlyCode.status, 409);

  // Solve all 5 dossiers + unlock Round 2 for Teams 0, 1, 2
  for (let ti = 0; ti < 3; ti++) {
    for (let qi = 0; qi < 5; qi++) {
      const res = await api<{ correct: boolean; revealedChar: string }>('/api/unlock/answer', {
        method: 'POST',
        token: teams[ti].token,
        body: { questionId: t0State.round1.dossiers[qi].id, answer: unlockAnswers[qi] },
      });
      assert.equal(res.data.correct, true);
    }
    const wrongCode = await api('/api/unlock/code', {
      method: 'POST',
      token: teams[ti].token,
      body: { code: 'ZZZZZ' },
    });
    assert.equal(wrongCode.status, 400);

    const okCode = await api<{ unlocked: boolean }>('/api/unlock/code', {
      method: 'POST',
      token: teams[ti].token,
      body: { code: 'b7x4k' },
    });
    assert.equal(okCode.status, 200);
    assert.equal(okCode.data.unlocked, true);
  }

  // 4. Sequential task locking & direct locked task access denial
  const t0AfterUnlock = await api<{ round2: { tasks: Array<{ id: string; code: string; status: string; prompt: string | null }> } }>(
    '/api/team/state',
    { token: teams[0].token }
  );
  const t01 = t0AfterUnlock.data.round2.tasks.find((t) => t.code === 'T01')!;
  const t05 = t0AfterUnlock.data.round2.tasks.find((t) => t.code === 'T05')!;
  const f01 = t0AfterUnlock.data.round2.tasks.find((t) => t.code === 'F01')!;
  assert.equal(t01.status, 'AVAILABLE');
  assert.equal(t05.status, 'LOCKED');
  assert.equal(t05.prompt, null);

  // Direct API access to locked task must fail
  const lockedGet = await api(`/api/tasks/${t05.id}`, { token: teams[0].token });
  assert.equal(lockedGet.status, 409);
  const lockedPost = await api(`/api/tasks/${t05.id}/answer`, {
    method: 'POST',
    token: teams[0].token,
    body: { answer: '42' },
  });
  assert.equal(lockedPost.status, 409);

  // Participant cannot self-verify a physical task
  const selfPhys = await api(`/api/tasks/${f01.id}/answer`, {
    method: 'POST',
    token: teams[0].token,
    body: { answer: 'done' },
  });
  assert.equal(selfPhys.status, 403);

  // Complete T01..T10 sequentially for Teams 0, 1, 2
  const seqAnswers: Record<string, string> = {
    T01: 'HOUSE',
    T02: 'HELLO',
    T03: '7',
    T04: '18',
    T05: '42',
    T06: '300',
    T07: 'ALGORITHM',
    T08: 'HI',
    T09: 'UEFI',
    T10: 'HYPERTEXT TRANSFER PROTOCOL',
  };

  for (let ti = 0; ti < 3; ti++) {
    for (let s = 1; s <= 10; s++) {
      const code = `T${s < 10 ? '0' + s : s}`;
      const task = t0AfterUnlock.data.round2.tasks.find((t) => t.code === code)!;
      const ansRes = await api<{ correct: boolean; state: { team: { state: string } } }>(`/api/tasks/${task.id}/answer`, {
        method: 'POST',
        token: teams[ti].token,
        body: { answer: seqAnswers[code] },
      });
      assert.equal(ansRes.status, 200);
      assert.equal(ansRes.data.correct, true);
      if (s === 10) {
        assert.equal(ansRes.data.state.team.state, 'CHECKPOINT_WAIT');
      }
    }
  }

  // 5. Checkpoint preview, idempotent finalization & bottom-5 elimination
  const cpPreview = await api<{ rankings: Array<{ teamId: string; willEliminate: boolean }> }>('/api/admin/checkpoint/preview', {
    token: adminToken,
  });
  assert.equal(cpPreview.status, 200);
  assert.equal(cpPreview.data.rankings.filter((r) => r.willEliminate).length, 5);

  const cpFin = await api<{ ok: boolean }>('/api/admin/checkpoint/finalize', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Automated checkpoint test' },
  });
  assert.equal(cpFin.status, 200);

  // Duplicate finalization rejected
  const cpFinDup = await api('/api/admin/checkpoint/finalize', { method: 'POST', token: adminToken, body: {} });
  assert.equal(cpFinDup.status, 409);

  // Eliminated team (teams[7]) cannot submit
  const elimState = await api<{ team: { state: string } }>('/api/team/state', { token: teams[7].token });
  assert.equal(elimState.data.team.state, 'ELIMINATED');
  const elimSubmit = await api('/api/unlock/answer', {
    method: 'POST',
    token: teams[7].token,
    body: { questionId: t0State.round1.dossiers[0].id, answer: 'BYTE' },
  });
  assert.equal(elimSubmit.status, 403);

  // 6. Volunteer station scoping + duplicate approval safety + eliminated team denial
  const allAdminTasks = await api<{ tasks: Array<{ id: string; code: string; station_id: string }> }>('/api/admin/tasks', {
    token: adminToken,
  });
  const f01Admin = allAdminTasks.data.tasks.find((t) => t.code === 'F01')!; // Assigned to A004
  const f06Admin = allAdminTasks.data.tasks.find((t) => t.code === 'F06')!; // Assigned to SPORTS

  // Volunteer for A004 cannot approve SPORTS task F06
  const wrongStation = await api('/api/volunteer/approve', {
    method: 'POST',
    token: volA004Token,
    body: { teamId: teams[0].id, taskId: f06Admin.id, decision: 'APPROVED' },
  });
  assert.equal(wrongStation.status, 403);

  // Volunteer cannot approve eliminated team
  const elimVol = await api('/api/volunteer/approve', {
    method: 'POST',
    token: volA004Token,
    body: { teamId: teams[7].id, taskId: f01Admin.id, decision: 'APPROVED' },
  });
  assert.equal(elimVol.status, 409);

  // Approve F01 for Team 0 twice -> second returns duplicate=true and does not double-count
  const app1 = await api<{ ok: boolean; duplicate: boolean }>('/api/volunteer/approve', {
    method: 'POST',
    token: volA004Token,
    body: { teamId: teams[0].id, taskId: f01Admin.id, decision: 'APPROVED' },
  });
  assert.equal(app1.status, 200);
  assert.equal(app1.data.duplicate, false);

  const app2 = await api<{ ok: boolean; duplicate: boolean }>('/api/volunteer/approve', {
    method: 'POST',
    token: volA004Token,
    body: { teamId: teams[0].id, taskId: f01Admin.id, decision: 'APPROVED' },
  });
  assert.equal(app2.status, 200);
  assert.equal(app2.data.duplicate, true);

  // 7. Complete remaining tasks up to 24/25 for Team 0 & Team 1, verify final sealed fragment stays locked at 24!
  const postCpTasks = allAdminTasks.data.tasks.filter((t) => ['T11', 'T12', 'T13', 'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10', 'F11', 'F12'].includes(t.code));
  const postAnswers: Record<string, string> = { T11: '20', T12: '5', T13: '30' };

  // Complete all except T13 (which holds the sealed final fragment) -> 24/25
  for (const ti of [0, 1]) {
    for (const tk of postCpTasks) {
      if (tk.code === 'T13') continue;
      if (tk.code.startsWith('T')) {
        await api(`/api/tasks/${tk.id}/answer`, {
          method: 'POST',
          token: teams[ti].token,
          body: { answer: postAnswers[tk.code] },
        });
      } else {
        // Admin/volunteer override approval for fun tasks across stations
        await api('/api/volunteer/approve', {
          method: 'POST',
          token: adminToken,
          body: { teamId: teams[ti].id, taskId: tk.id, decision: 'APPROVED' },
        });
      }
    }
  }

  const state24 = await api<{ team: { completedTasksCount: number; fragmentsCount: number; state: string }; round3: { unlocked: boolean; fragments: Array<{ isFinalSealed: boolean }> } }>(
    '/api/team/state',
    { token: teams[0].token }
  );
  assert.equal(state24.data.team.completedTasksCount, 24);
  assert.equal(state24.data.team.fragmentsCount, 15);
  assert.equal(state24.data.round3.unlocked, false);

  // Unearned final fragment image must return 403
  const adminFrags = await api<{ fragments: Array<{ opaque_id: string; correct_slot: number; is_final_sealed: number }> }>(
    '/api/admin/fragments',
    { token: adminToken }
  );
  const sealedFrag = adminFrags.data.fragments.find((f) => f.is_final_sealed === 1)!;
  const unearnedRes = await api(`/api/fragments/${sealedFrag.opaque_id}/image`, { token: teams[0].token });
  assert.equal(unearnedRes.status, 403);

  // Complete 25th task (T13) for Team 0 and Team 1 -> 16th fragment unseals & REVEAL_ACTIVE
  const t13 = postCpTasks.find((t) => t.code === 'T13')!;
  for (const ti of [0, 1]) {
    const r25 = await api<{ state: { team: { state: string; fragmentsCount: number }; round3: { unlocked: boolean } } }>(`/api/tasks/${t13.id}/answer`, {
      method: 'POST',
      token: teams[ti].token,
      body: { answer: '30' },
    });
    assert.equal(r25.data.state.team.state, 'REVEAL_ACTIVE');
    assert.equal(r25.data.state.team.fragmentsCount, 16);
    assert.equal(r25.data.state.round3.unlocked, true);
  }

  // Earned fragment image now succeeds
  const earnedRes = await api(`/api/fragments/${sealedFrag.opaque_id}/image`, { token: teams[0].token });
  assert.equal(earnedRes.status, 200);

  // 8. Save placements & test wrong puzzle + concurrent winner submission
  const correctPlacements = adminFrags.data.fragments.map((f) => ({
    slotIndex: f.correct_slot,
    opaqueId: f.opaque_id,
  }));
  const wrongPlacements = adminFrags.data.fragments.map((f) => ({
    slotIndex: (f.correct_slot + 1) % 16,
    opaqueId: f.opaque_id,
  }));

  const saveRes = await api('/api/reveal/placements', {
    method: 'PUT',
    token: teams[0].token,
    body: { placements: wrongPlacements },
  });
  assert.equal(saveRes.status, 200);

  // Restore check
  const restored = await api<{ round3: { placements: Array<{ slotIndex: number }> } }>('/api/team/state', {
    token: teams[0].token,
  });
  assert.equal(restored.data.round3.placements.length, 16);

  // Wrong puzzle submission fails
  const wrongSub = await api<{ correct: boolean }>('/api/reveal/submit', {
    method: 'POST',
    token: teams[0].token,
    body: { placements: wrongPlacements },
  });
  assert.equal(wrongSub.status, 200);
  assert.equal(wrongSub.data.correct, false);

  // Concurrent valid submissions from Team 0 and Team 1 -> EXACTLY ONE winner
  const [sub0, sub1] = await Promise.all([
    api<{ correct?: boolean; isWinner?: boolean }>('/api/reveal/submit', {
      method: 'POST',
      token: teams[0].token,
      body: { placements: correctPlacements },
    }),
    api<{ correct?: boolean; isWinner?: boolean }>('/api/reveal/submit', {
      method: 'POST',
      token: teams[1].token,
      body: { placements: correctPlacements },
    }),
  ]);
  const winners = [sub0, sub1].filter((s) => s.status === 200 && s.data.isWinner === true);
  assert.equal(winners.length, 1);

  // 9. Admin Recovery & Audit + Points Recalculation + Leaderboard Privacy Check
  const reinstateRes = await api('/api/admin/recovery/' + teams[7].id + '/reinstate', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Misscored hardware delay' },
  });
  assert.equal(reinstateRes.status, 200);

  const reinstatedState = await api<{ team: { qualificationStatus: string; state: string } }>('/api/team/state', {
    token: teams[7].token,
  });
  assert.equal(reinstatedState.data.team.qualificationStatus, 'QUALIFIED');

  // Revoke & Rollback check on Team 2
  const revRes = await api(`/api/admin/recovery/${teams[2].id}/task-revoke`, {
    method: 'POST',
    token: adminToken,
    body: { taskId: t01.id, reason: 'Testing audit rollback' },
  });
  assert.equal(revRes.status, 200);

  const auditRes = await api<{ audit: Array<{ id: string; action: string; target_team_id: string }> }>('/api/admin/audit', {
    token: adminToken,
  });
  const revAudit = auditRes.data.audit.find((a) => a.action === 'RECOVERY_TASK_REVOKE' && a.target_team_id === teams[2].id)!;
  const rbRes = await api(`/api/admin/recovery/audit/${revAudit.id}/rollback`, { method: 'POST', token: adminToken });
  assert.equal(rbRes.status, 200);

  // Public leaderboard privacy & live update verification
  const lbRes = await api<{ winner: { teamId: string }; teams: Array<Record<string, unknown>> }>('/api/leaderboard');
  assert.equal(lbRes.status, 200);
  assert.ok(lbRes.data.winner);
  const lbStr = JSON.stringify(lbRes.data);
  assert.equal(lbStr.includes('pin_hash'), false);
  assert.equal(lbStr.includes('accepted_answers'), false);

  ws.close();
  assert.ok(wsMessages.includes('leaderboard:update'));
  assert.ok(wsMessages.includes('winner:declared'));
});
