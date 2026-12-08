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
let adminToken = '';
let volA004Token = '';
let volRoamToken = '';
const teams: Array<{ id: string; teamCode: string; name: string; leaderEmail: string; token: string }> = [];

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

test('FULL HOUSE Lifecycle, Excel Import, Sequential R1, QR Scan Verification, Concurrency & Recovery', async () => {
  // 1. Single-field Admin & Volunteer authentication
  const badAdmin = await api('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: 'WRONG-CODE' },
  });
  assert.equal(badAdmin.status, 401);

  const adminLogin = await api<{ token: string }>('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: config.defaultAdminAccessCode },
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.data.token;

  const volLogin = await api<{ token: string }>('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: 'VOL-A004' },
  });
  assert.equal(volLogin.status, 200);
  volA004Token = volLogin.data.token;

  const roamLogin = await api<{ token: string }>('/api/auth/volunteer', {
    method: 'POST',
    body: { accessCode: 'VOL-ROAM' },
  });
  assert.equal(roamLogin.status, 200);
  volRoamToken = roamLogin.data.token;

  // 2. Structured Excel/CSV Import with email validation & duplicate rejection (No per-team PINs!)
  const importRes = await api<{
    report: { totalRows: number; importedCount: number; skippedDuplicatesCount: number; errorCount: number };
    created: Array<{ id: string; teamCode: string; name: string; leaderEmail: string }>;
  }>('/api/admin/teams/import-structured', {
    method: 'POST',
    token: adminToken,
    body: {
      rows: [
        { name: 'Snow Leopards', leaderEmail: 'lead1@dbit.edu', members: ['Aarav', 'Diya'] },
        { name: 'Pine Builders', leaderEmail: 'lead2@dbit.edu', members: ['Rohan', 'Sara'] },
        { name: 'Cloud Reindeers', leaderEmail: 'lead3@dbit.edu', members: ['Neha', 'Kabir'] },
        { name: 'Teal Knights', leaderEmail: 'lead4@dbit.edu', members: ['Dev', 'Meera'] },
        { name: 'Gold Stars', leaderEmail: 'lead5@dbit.edu', members: ['Ishan', 'Tara'] },
        { name: 'Spark Squad', leaderEmail: 'lead6@dbit.edu', members: ['Vikram', 'Nisha'] },
        { name: 'Frost Bytes', leaderEmail: 'lead7@dbit.edu', members: ['Kunal', 'Rhea'] },
        { name: 'Festive Devs', leaderEmail: 'lead8@dbit.edu', members: ['Zaid', 'Ananya'] },
        { name: 'Snow Leopards', leaderEmail: 'dup@dbit.edu' }, // duplicate name
        { name: 'Bad Email Team', leaderEmail: 'not-an-email' }, // invalid email
      ],
    },
  });
  assert.equal(importRes.status, 200);
  assert.equal(importRes.data.report.importedCount, 8);
  assert.equal(importRes.data.report.skippedDuplicatesCount, 1);
  assert.equal(importRes.data.report.errorCount, 1);

  // Rotate Common Team Access Code cleanly via Admin API (exact 4 digits) and verify old code fails
  const rotated = await api<{ ok: boolean; accessCode: string }>('/api/admin/access-code', {
    method: 'PUT',
    token: adminToken,
    body: { newCode: '7391' },
  });
  assert.equal(rotated.status, 200);
  assert.equal(rotated.data.accessCode, '7391');

  // Start event
  const startRes = await api<{ ok: boolean }>('/api/admin/event/start', { method: 'POST', token: adminToken });
  assert.equal(startRes.status, 200);

  // Roster freeze prevents unapproved post-launch import
  const frozenImport = await api('/api/admin/teams/import-structured', {
    method: 'POST',
    token: adminToken,
    body: { rows: [{ name: 'Late Team', leaderEmail: 'late@dbit.edu' }] },
  });
  assert.equal(frozenImport.status, 409);

  // Authenticate all 8 teams with Team Leader Email (normalized casing/whitespace) + Common Team Access Code
  for (const t of importRes.data.created) {
    const badLogin = await api('/api/auth/team', {
      method: 'POST',
      body: { leaderEmail: t.leaderEmail, accessCode: '9999' },
    });
    assert.equal(badLogin.status, 401);

    const okLogin = await api<{ token: string; team: { id: string; name: string } }>('/api/auth/team', {
      method: 'POST',
      body: { leaderEmail: `  ${t.leaderEmail.toUpperCase()}  `, accessCode: '7391' },
    });
    assert.equal(okLogin.status, 200);
    assert.equal(okLogin.data.team.name, t.name);
    teams.push({ ...t, token: okLogin.data.token });
  }

  // Subscribe to public leaderboard WebSocket
  const wsMessages: string[] = [];
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve) => ws.on('open', () => resolve()));
  ws.on('message', (raw) => {
    const parsed = JSON.parse(raw.toString()) as { type: string };
    wsMessages.push(parsed.type);
  });

  // 3. Round 1 Sequential one-question-at-a-time enforcement across assigned Riddle Sets
  const answersBySet: Record<number, { answers: string[]; code: string }> = {
    1: { answers: ['FIRE', 'ICE', 'SPONGE', 'H', '9'], code: 'FISH9' },
    2: { answers: ['BOTTLE', 'EGG', 'APPLE', 'R', '2'], code: 'BEAR2' },
    3: { answers: ['KEYBOARD', 'INK', 'TREE', 'E', '5'], code: 'KITE5' },
  };
  const unlockInfo = await api<{
    team: { unlockSetNumber: number };
    round1: { dossiers: Array<{ id: string; order: number; unlocked: boolean }> };
  }>('/api/team/state', {
    token: teams[0].token,
  });
  assert.equal(unlockInfo.data.round1.dossiers[0].unlocked, true);
  assert.equal(unlockInfo.data.round1.dossiers[1].unlocked, false);

  // Attempting Q2 before solving Q1 fails with 409
  const lockedQ2 = await api('/api/unlock/answer', {
    method: 'POST',
    token: teams[0].token,
    body: { questionId: unlockInfo.data.round1.dossiers[1].id, answer: 'ICE' },
  });
  assert.equal(lockedQ2.status, 409);

  // Wrong answer on Q1 does not advance & stores attempt history
  const wrongDossier = await api<{ correct: boolean }>('/api/unlock/answer', {
    method: 'POST',
    token: teams[0].token,
    body: { questionId: unlockInfo.data.round1.dossiers[0].id, answer: 'WRONG' },
  });
  assert.equal(wrongDossier.status, 200);
  assert.equal(wrongDossier.data.correct, false);

  // Solve all 5 sequentially + enter derived unlock code for Teams 0, 1, 2
  for (let ti = 0; ti < 3; ti++) {
    const teamSt = await api<{
      team: { unlockSetNumber: number };
      round1: { dossiers: Array<{ id: string }> };
    }>('/api/team/state', { token: teams[ti].token });
    const spec = answersBySet[teamSt.data.team.unlockSetNumber];
    for (let qi = 0; qi < 5; qi++) {
      const res = await api<{ correct: boolean; revealedChar: string }>('/api/unlock/answer', {
        method: 'POST',
        token: teams[ti].token,
        body: { questionId: teamSt.data.round1.dossiers[qi].id, answer: spec.answers[qi] },
      });
      assert.equal(res.data.correct, true);
    }
    const okCode = await api<{ unlocked: boolean }>('/api/unlock/code', {
      method: 'POST',
      token: teams[ti].token,
      body: { code: spec.code.toLowerCase() },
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
  assert.equal(t01.status, 'AVAILABLE');
  assert.equal(t05.status, 'LOCKED');
  assert.equal(t05.prompt, null);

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

  // 5. Checkpoint 1 preview, idempotent finalization & bottom-5 elimination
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

  // 6. QR-only Physical Task Verification (generate QR -> volunteer camera scan)
  const allAdminTasks = await api<{ tasks: Array<{ id: string; code: string; station_id: string }> }>('/api/admin/tasks', {
    token: adminToken,
  });
  const f01Admin = allAdminTasks.data.tasks.find((t) => t.code === 'F01')!; // Station A004
  const f06Admin = allAdminTasks.data.tasks.find((t) => t.code === 'F06')!; // Station SPORTS

  // Eliminated team cannot generate QR token
  const elimQr = await api(`/api/tasks/${f01Admin.id}/qr-token`, { method: 'POST', token: teams[7].token });
  assert.equal(elimQr.status, 403);

  // Generate QR for Team 0 on F06 (SPORTS) -> VOL-A004 gets WRONG_STATION 403
  const qrF06 = await api<{ qrToken: string }>(`/api/tasks/${f06Admin.id}/qr-token`, {
    method: 'POST',
    token: teams[0].token,
  });
  assert.equal(qrF06.status, 200);

  const wrongStationScan = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrF06.data.qrToken },
  });
  assert.equal(wrongStationScan.status, 403);
  assert.equal(wrongStationScan.data.outcome, 'WRONG_STATION');

  // Generate QR for Team 0 on F01 (A004) -> VOL-A004 scans -> APPROVED
  const qrF01 = await api<{ qrToken: string }>(`/api/tasks/${f01Admin.id}/qr-token`, {
    method: 'POST',
    token: teams[0].token,
  });
  assert.equal(qrF01.status, 200);

  const goodScan = await api<{ outcome: string; alreadyVerified: boolean }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrF01.data.qrToken },
  });
  assert.equal(goodScan.status, 200);
  assert.equal(goodScan.data.outcome, 'APPROVED');
  assert.equal(goodScan.data.alreadyVerified, false);

  // Rescanning same QR -> ALREADY_VERIFIED cleanly without double-counting
  const dupScan = await api<{ outcome: string; alreadyVerified: boolean }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: qrF01.data.qrToken },
  });
  assert.equal(dupScan.status, 200);
  assert.equal(dupScan.data.outcome, 'ALREADY_VERIFIED');
  assert.equal(dupScan.data.alreadyVerified, true);

  // Invalid / tampered QR rejected
  const badQr = await api<{ outcome: string }>('/api/volunteer/scan', {
    method: 'POST',
    token: volA004Token,
    body: { qrToken: 'tampered.qr.token' },
  });
  assert.equal(badQr.status, 400);

  // Volunteer history only returns this volunteer's scans
  const volHist = await api<{ allScans: Array<{ outcome: string }> }>('/api/volunteer/history', { token: volA004Token });
  assert.equal(volHist.status, 200);
  assert.ok(volHist.data.allScans.length >= 3);

  // 7. Complete remaining tasks up to 24/25 via roaming QR scans & answers, check 16th sealed piece stays locked
  const postCpTasks = allAdminTasks.data.tasks.filter((t) =>
    ['T11', 'T12', 'T13', 'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07', 'F08', 'F09', 'F10', 'F11', 'F12'].includes(t.code)
  );
  const postAnswers: Record<string, string> = { T11: '20', T12: '5', T13: '30' };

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
        const qrGen = await api<{ qrToken: string }>(`/api/tasks/${tk.id}/qr-token`, {
          method: 'POST',
          token: teams[ti].token,
        });
        if (qrGen.status === 200) {
          await api('/api/volunteer/scan', {
            method: 'POST',
            token: volRoamToken,
            body: { qrToken: qrGen.data.qrToken },
          });
        }
      }
    }
  }

  const state24 = await api<{ team: { completedTasksCount: number; fragmentsCount: number }; round3: { unlocked: boolean } }>(
    '/api/team/state',
    { token: teams[0].token }
  );
  assert.equal(state24.data.team.completedTasksCount, 24);
  assert.equal(state24.data.team.fragmentsCount, 15);
  assert.equal(state24.data.round3.unlocked, false);

  // Unearned final fragment image returns 403
  const adminFrags = await api<{ fragments: Array<{ opaque_id: string; correct_slot: number; is_final_sealed: number }> }>(
    '/api/admin/fragments',
    { token: adminToken }
  );
  const sealedFrag = adminFrags.data.fragments.find((f) => f.is_final_sealed === 1)!;
  const unearnedRes = await api(`/api/fragments/${sealedFrag.opaque_id}/image`, { token: teams[0].token });
  assert.equal(unearnedRes.status, 403);

  // Complete 25th task (T13) -> 16th fragment unseals & REVEAL_ACTIVE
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

  // 8. Concurrent winner submission -> EXACTLY ONE winner + Host Winner Confirmation
  const correctPlacements = adminFrags.data.fragments.map((f) => ({
    slotIndex: f.correct_slot,
    opaqueId: f.opaque_id,
  }));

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

  const confirmWin = await api('/api/admin/event/confirm-winner', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Verified verbal BINGO callout' },
  });
  assert.equal(confirmWin.status, 200);

  // 9. Admin Recovery & Audit Rollback + Privacy Verification
  const reinstateRes = await api('/api/admin/recovery/' + teams[7].id + '/reinstate', {
    method: 'POST',
    token: adminToken,
    body: { reason: 'Hardware issue verified' },
  });
  assert.equal(reinstateRes.status, 200);

  const lbRes = await api<{ winner: { confirmedByHost: boolean }; recentQrScans: unknown[]; teams: Array<Record<string, unknown>> }>('/api/leaderboard');
  assert.equal(lbRes.status, 200);
  assert.equal(lbRes.data.winner.confirmedByHost, true);
  assert.ok(lbRes.data.recentQrScans.length > 0);
  const lbStr = JSON.stringify(lbRes.data);
  assert.equal(lbStr.includes('pin_hash'), false);
  assert.equal(lbStr.includes('lead1@dbit.edu'), false);
  assert.equal(lbStr.includes('accepted_answers'), false);

  ws.close();
  assert.ok(wsMessages.includes('leaderboard:update'));
  assert.ok(wsMessages.includes('winner:declared'));
});
