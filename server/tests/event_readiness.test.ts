import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullhouse-readiness-'));
process.env.DATA_DIR = tempDir;

const { initSchema, db } = await import('../src/db.js');
const { seedInitialEventIfEmpty } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { realtime } = await import('../src/realtime.js');
const { config } = await import('../src/config.js');
const { signToken } = await import('../src/security.js');

let server: http.Server;
let baseUrl = '';
let adminToken = '';
let volA004Token = '';
let volRoamToken = '';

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

test('Event Readiness: Compact opaque QR codes, Checkpoint 1 elimination/qualification & duplicate finalize guard', async () => {
  const adminLogin = await api<{ token: string }>('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: config.defaultAdminAccessCode },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.data.token;

  const volA004 = await api<{ token: string }>('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: 'VOL-A004' },
  });
  assert.equal(volA004.status, 200);
  volA004Token = volA004.data.token;

  const volRoam = await api<{ token: string }>('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: 'VOL-ROAM' },
  });
  assert.equal(volRoam.status, 200);
  volRoamToken = volRoam.data.token;

  // Create 3 teams
  const importRes = await api<{ created: Array<{ id: string; leaderEmail: string; name: string }> }>(
    '/api/admin/teams/import-structured',
    {
      method: 'POST',
      token: adminToken,
      body: {
        rows: [
          { name: 'Readiness Alpha', leaderEmail: 'alpha-ready@dbit.edu', members: ['A1'] },
          { name: 'Readiness Beta', leaderEmail: 'beta-ready@dbit.edu', members: ['B1'] },
          { name: 'Readiness Gamma', leaderEmail: 'gamma-ready@dbit.edu', members: ['C1'] },
        ],
      },
    }
  );
  assert.equal(importRes.status, 200);
  assert.equal(importRes.data.created.length, 3);

  await api('/api/admin/event/start', { method: 'POST', token: adminToken, body: { forceOverride: true } });

  const teamTokens: Array<{ id: string; name: string; token: string }> = [];
  for (const row of importRes.data.created) {
    const login = await api<{ token: string }>('/api/auth/team', {
      method: 'POST',
      body: { leaderEmail: row.leaderEmail, accessCode: config.defaultCommonTeamAccessCode },
    });
    assert.equal(login.status, 200);
    teamTokens.push({ id: row.id, name: row.name, token: login.data.token });
  }

  // Unlock Round 2 for Team 0 & Team 1 cleanly
  for (let ti = 0; ti < 2; ti++) {
    const stateRes = await api<{ round1: { dossiers: Array<{ id: string }> } }>('/api/team/state', {
      token: teamTokens[ti].token,
    });
    assert.equal(stateRes.status, 200);
    const ev = db.prepare('SELECT id FROM events LIMIT 1').get() as { id: string };
    const qs = db
      .prepare('SELECT id, accepted_answers_json, code_character FROM unlock_questions WHERE event_id = ? AND set_number = (SELECT unlock_set_number FROM teams WHERE id = ?) ORDER BY question_order ASC')
      .all(ev.id, teamTokens[ti].id) as Array<{ id: string; accepted_answers_json: string; code_character: string }>;
    let code = '';
    for (const q of qs) {
      const accepted = JSON.parse(q.accepted_answers_json) as string[];
      await api('/api/unlock/answer', {
        method: 'POST',
        token: teamTokens[ti].token,
        body: { questionId: q.id, answer: accepted[0] },
      });
      code += q.code_character;
    }
    const unlock = await api<{ unlocked: boolean }>('/api/unlock/code', {
      method: 'POST',
      token: teamTokens[ti].token,
      body: { code },
    });
    assert.equal(unlock.data.unlocked, true);
  }

  // Complete T01..T10 for Team 0 -> reaches CHECKPOINT_WAIT, and T01 for Team 1 so ranking order is deterministic
  const ev = db.prepare('SELECT id FROM events LIMIT 1').get() as { id: string };
  const seqTasks = db
    .prepare('SELECT id, accepted_answers_json FROM tasks WHERE event_id = ? AND sequential_order IS NOT NULL ORDER BY sequential_order ASC')
    .all(ev.id) as Array<{ id: string; accepted_answers_json: string }>;
  for (const tk of seqTasks) {
    const ans = (JSON.parse(tk.accepted_answers_json) as string[])[0];
    const sub = await api('/api/tasks/' + tk.id + '/answer', {
      method: 'POST',
      token: teamTokens[0].token,
      body: { answer: ans },
    });
    assert.equal(sub.status, 200);
  }
  const t01Ans = (JSON.parse(seqTasks[0].accepted_answers_json) as string[])[0];
  await api('/api/tasks/' + seqTasks[0].id + '/answer', {
    method: 'POST',
    token: teamTokens[1].token,
    body: { answer: t01Ans },
  });

  const team0BeforeCp = await api<{ team: { state: string } }>('/api/team/state', { token: teamTokens[0].token });
  assert.equal(team0BeforeCp.data.team.state, 'CHECKPOINT_WAIT');

  // Finalize Checkpoint 1 eliminating bottom 1 team (Gamma)
  const cpFinalize = await api('/api/admin/checkpoint/finalize', {
    method: 'POST',
    token: adminToken,
    body: { eliminationCountOverride: 1, reason: 'Live readiness test cutoff' },
  });
  assert.equal(cpFinalize.status, 200);

  // Duplicate Checkpoint 1 finalization MUST return 409 ALREADY_FINALIZED
  const cpDup = await api<{ code: string }>('/api/admin/checkpoint/finalize', {
    method: 'POST',
    token: adminToken,
    body: { eliminationCountOverride: 1 },
  });
  assert.equal(cpDup.status, 409);
  assert.equal(cpDup.data.code, 'ALREADY_FINALIZED');

  // Team 0 transitions from CHECKPOINT_WAIT to BINGO_OPEN with QUALIFIED status
  const team0AfterCp = await api<{ team: { state: string; qualificationStatus: string }; event: { checkpointStatus: string; branding: { title: string } } }>(
    '/api/team/state',
    { token: teamTokens[0].token }
  );
  assert.equal(team0AfterCp.data.team.state, 'BINGO_OPEN');
  assert.equal(team0AfterCp.data.team.qualificationStatus, 'QUALIFIED');
  assert.equal(team0AfterCp.data.event.checkpointStatus, 'FINALIZED');
  assert.ok(team0AfterCp.data.event.branding.title);

  // Team 2 (Gamma) becomes ELIMINATED
  const team2AfterCp = await api<{ team: { state: string; qualificationStatus: string } }>('/api/team/state', {
    token: teamTokens[2].token,
  });
  assert.equal(team2AfterCp.data.team.state, 'ELIMINATED');

  // Request QR token for F06 (SPORTS) -> VOL-A004 gets WRONG_STATION, VOL-ROAM gets APPROVED
  const f06 = db.prepare("SELECT id FROM tasks WHERE event_id = ? AND code = 'F06'").get(ev.id) as { id: string };
  const qrF06Res = await api<{ qrToken: string; taskCode: string }>(`/api/tasks/${f06.id}/qr-token`, {
    method: 'POST',
    token: teamTokens[0].token,
  });
  assert.equal(qrF06Res.status, 200);
  assert.match(qrF06Res.data.qrToken, /^FH1:[A-Z2-9]{20}$/);
  assert.equal(qrF06Res.data.qrToken.length, 24);

  const wrongStation = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrF06Res.data.qrToken },
  });
  assert.equal(wrongStation.status, 403);
  assert.equal(wrongStation.data.outcome, 'WRONG_STATION');

  const roamApproved = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volRoamToken,
    body: { qrToken: qrF06Res.data.qrToken },
  });
  assert.equal(roamApproved.status, 200);
  assert.equal(roamApproved.data.outcome, 'APPROVED');

  // Verify F01 -> VOL-A004 gets APPROVED, repeat -> ALREADY_VERIFIED
  const f01 = db.prepare("SELECT id FROM tasks WHERE event_id = ? AND code = 'F01'").get(ev.id) as { id: string };
  const qrRes = await api<{ qrToken: string; taskCode: string }>(`/api/tasks/${f01.id}/qr-token`, {
    method: 'POST',
    token: teamTokens[0].token,
  });
  assert.equal(qrRes.status, 200);
  assert.match(qrRes.data.qrToken, /^FH1:[A-Z2-9]{20}$/);

  const goodScan = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrRes.data.qrToken },
  });
  assert.equal(goodScan.status, 200);
  assert.equal(goodScan.data.outcome, 'APPROVED');

  const repeatScan = await api<{ outcome: string; alreadyVerified: boolean }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrRes.data.qrToken },
  });
  assert.equal(repeatScan.status, 200);
  assert.equal(repeatScan.data.outcome, 'ALREADY_VERIFIED');
  assert.equal(repeatScan.data.alreadyVerified, true);

  // Also test consumed token rejected if completion was revoked (ALREADY_USED enforcement)
  db.prepare('UPDATE task_completions SET revoked = 1 WHERE team_id = ? AND task_id = ?').run(teamTokens[0].id, f01.id);
  const reusedScan = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrRes.data.qrToken },
  });
  assert.equal(reusedScan.status, 409);
  assert.equal(reusedScan.data.outcome, 'ALREADY_USED');

  // Verify backward-compatible legacy JWT token format still decodes cleanly
  const f02 = db.prepare("SELECT id FROM tasks WHERE event_id = ? AND code = 'F02'").get(ev.id) as { id: string };
  const legacyJti = 'legacy-jti-test-01';
  db.prepare(`
    INSERT INTO qr_verification_tokens (id, event_id, team_id, task_id, token_jti, expires_at, created_at)
    VALUES ('qrt_legacy_01', ?, ?, ?, ?, ?, ?)
  `).run(ev.id, teamTokens[0].id, f02.id, legacyJti, new Date(Date.now() + 180_000).toISOString(), new Date().toISOString());
  const legacyJwt = signToken({ kind: 'qr_verify', jti: legacyJti, eventId: ev.id, teamId: teamTokens[0].id, taskId: f02.id }, 180);
  const legacyScan = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volRoamToken,
    body: { qrToken: legacyJwt },
  });
  assert.equal(legacyScan.status, 200);
  assert.equal(legacyScan.data.outcome, 'APPROVED');
});
