import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fullhouse-test3-'));
process.env.DATA_DIR = tempDir;

const { initSchema, db } = await import('../src/db.js');
const { seedInitialEventIfEmpty } = await import('../src/seed.js');
const { createApp } = await import('../src/app.js');
const { realtime } = await import('../src/realtime.js');
const { config } = await import('../src/config.js');
const { getTeamMonitorSnapshot } = await import('../src/engine.js');

let server: http.Server;
let baseUrl = '';
let wsUrl = '';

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
  wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  assert.ok(eventId);
});

after(async () => {
  server.closeAllConnections?.();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  try {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // ignore Windows file lock
  }
});

test('30-Team Readiness Monitor, WebSocket Presence Tracking, & All 3 Riddle Sets (FISH9, BEAR2, KITE5)', async () => {
  const adminLogin = await api<{ token: string }>('/api/auth/admin', {
    method: 'POST',
    body: { accessCode: config.defaultAdminAccessCode },
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.data.token;

  // Verify pre-start authoritative status is NEVER RUNNING
  const pubBefore = await api<{ event: { status: string; displayStatus: string } }>('/api/event/public-info');
  assert.equal(pubBefore.data.event.status, 'READY');
  assert.notEqual(pubBefore.data.event.displayStatus, 'RUNNING');

  // 1. Import 30 teams
  const rows30 = Array.from({ length: 30 }, (_, idx) => ({
    name: `Team ${String(idx + 1).padStart(2, '0')}`,
    leaderEmail: `team${idx + 1}@dbit.edu`,
    members: ['Lead', 'Teammate'],
  }));

  const impRes = await api<{
    report: { importedCount: number };
    created: Array<{ id: string; teamCode: string; name: string; leaderEmail: string }>;
  }>('/api/admin/teams/import-structured', {
    method: 'POST',
    token: adminToken,
    body: { rows: rows30 },
  });
  assert.equal(impRes.status, 200);
  assert.equal(impRes.data.report.importedCount, 30);

  // Verify balanced 10/10/10 distribution across Sets 1, 2, 3
  const monInit = await api<{
    summary: { totalRegistered: number; loggedIn: number; ready: number; notLoggedIn: number };
    teams: Array<{ teamId: string; unlockSetNumber: number }>;
  }>('/api/admin/monitor', { token: adminToken });
  assert.equal(monInit.data.summary.totalRegistered, 30);
  assert.equal(monInit.data.summary.loggedIn, 0);
  assert.equal(monInit.data.summary.notLoggedIn, 30);
  const set1Count = monInit.data.teams.filter((t) => t.unlockSetNumber === 1).length;
  const set2Count = monInit.data.teams.filter((t) => t.unlockSetNumber === 2).length;
  const set3Count = monInit.data.teams.filter((t) => t.unlockSetNumber === 3).length;
  assert.equal(set1Count, 10);
  assert.equal(set2Count, 10);
  assert.equal(set3Count, 10);

  // Connect admin WebSocket to watch live monitor pushes
  const adminMonitorUpdates: number[] = [];
  const adminWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(adminToken)}`);
  await new Promise<void>((resolve) => adminWs.on('open', () => resolve()));
  adminWs.on('message', (raw) => {
    const pkt = JSON.parse(raw.toString()) as { type: string; payload?: { summary?: { ready?: number } } };
    if (pkt.type === 'admin:monitor' && pkt.payload?.summary) {
      adminMonitorUpdates.push(pkt.payload.summary.ready ?? 0);
    }
  });

  // Ensure first 3 teams specifically test Set 1, Set 2, Set 3 via pre-start manual assignment
  for (let i = 0; i < 3; i++) {
    const reassign = await api(`/api/admin/teams/${impRes.data.created[i].id}/unlock-set`, {
      method: 'PUT',
      token: adminToken,
      body: { setNumber: i + 1 },
    });
    assert.equal(reassign.status, 200);
  }

  // 2. Log in 10 teams with the single Common Team Access Code + connect their WebSockets
  const loggedTeams: Array<{ id: string; token: string; ws: WebSocket; setNum: number }> = [];
  try {
  for (let i = 0; i < 10; i++) {
    const t = impRes.data.created[i];
    const login = await api<{ token: string }>('/api/auth/team', {
      method: 'POST',
      body: { leaderEmail: t.leaderEmail, accessCode: config.defaultCommonTeamAccessCode },
    });
    assert.equal(login.status, 200);
    const st = await api<{ team: { unlockSetNumber: number } }>('/api/team/state', { token: login.data.token });
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(login.data.token)}`);
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    loggedTeams.push({ id: t.id, token: login.data.token, ws, setNum: st.data.team.unlockSetNumber });
  }

  // 3. Mark 7 teams READY FOR ROUND 1
  for (let i = 0; i < 7; i++) {
    const r = await api<{ ok: boolean; ready: boolean }>('/api/team/readiness', {
      method: 'POST',
      token: loggedTeams[i].token,
      body: { ready: true },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.ready, true);
  }

  const monAfter7 = await api<{
    summary: { totalRegistered: number; loggedIn: number; online: number; ready: number; offline: number; notLoggedIn: number };
  }>('/api/admin/monitor', { token: adminToken });
  assert.equal(monAfter7.data.summary.loggedIn, 10);
  assert.equal(monAfter7.data.summary.online, 10);
  assert.equal(monAfter7.data.summary.ready, 7);
  assert.equal(monAfter7.data.summary.notLoggedIn, 20);

  // 4. Disconnect 1 READY team -> presence updates to OFFLINE while readiness stays preserved
  loggedTeams[0].ws.close();
  await new Promise((r) => setTimeout(r, 80));
  const monAfterDrop = await api<{
    summary: { online: number; ready: number; offline: number };
    teams: Array<{ teamId: string; presence: string; round1Ready: boolean }>;
  }>('/api/admin/monitor', { token: adminToken });
  assert.equal(monAfterDrop.data.summary.online, 9);
  assert.equal(monAfterDrop.data.summary.offline, 1);
  assert.equal(monAfterDrop.data.summary.ready, 7);
  const droppedTeam = monAfterDrop.data.teams.find((t) => t.teamId === loggedTeams[0].id)!;
  assert.equal(droppedTeam.presence, 'OFFLINE');
  assert.equal(droppedTeam.round1Ready, true);

  // Reconnect dropped team
  const reWs = new WebSocket(`${wsUrl}?token=${encodeURIComponent(loggedTeams[0].token)}`);
  await new Promise<void>((resolve) => reWs.on('open', () => resolve()));
  loggedTeams[0].ws = reWs;

  const monAfterReconn = await api<{
    summary: { online: number; ready: number; offline: number };
  }>('/api/admin/monitor', { token: adminToken });
  assert.equal(monAfterReconn.data.summary.online, 10);
  assert.equal(monAfterReconn.data.summary.offline, 0);

  // 5. Start event -> readiness & set reassignments lock (409)
  const startRes = await api('/api/admin/event/start', { method: 'POST', token: adminToken });
  assert.equal(startRes.status, 200);

  const lockedReadyToggle = await api('/api/team/readiness', {
    method: 'POST',
    token: loggedTeams[0].token,
    body: { ready: false },
  });
  assert.equal(lockedReadyToggle.status, 409);

  const lockedSetEdit = await api(`/api/admin/teams/${loggedTeams[0].id}/unlock-set`, {
    method: 'PUT',
    token: adminToken,
    body: { setNumber: 2 },
  });
  assert.equal(lockedSetEdit.status, 409);

  // 6. Test all 3 Riddle Code Game sets (15 questions) & derived codes FISH9, BEAR2, KITE5
  const riddleExpectations: Record<number, { answers: string[]; wrongQ4: string; code: string; hintsPresent: boolean[] }> = {
    1: {
      answers: ['FIRE', 'ICE', 'SPONGE', 'H', '9'],
      wrongQ4: '8',
      code: 'FISH9',
      hintsPresent: [true, false, false, true, true],
    },
    2: {
      answers: ['BOTTLE', 'EGG', 'APPLE', 'R', '2'],
      wrongQ4: '18',
      code: 'BEAR2',
      hintsPresent: [true, false, false, true, true],
    },
    3: {
      answers: ['KEYBOARD', 'INK', 'TREE', 'E', '5'],
      wrongQ4: '5',
      code: 'KITE5',
      hintsPresent: [true, false, false, true, true],
    },
  };

  for (let ti = 0; ti < 3; ti++) {
    const team = loggedTeams[ti];
    const spec = riddleExpectations[ti + 1];
    assert.equal(team.setNum, ti + 1);

    for (let qi = 0; qi < 5; qi++) {
      const st = await api<{ round1: { dossiers: Array<{ id: string; order: number; unlocked: boolean; hint: string | null }> } }>(
        '/api/team/state',
        { token: team.token }
      );
      const q = st.data.round1.dossiers[qi];
      assert.equal(q.unlocked, true);
      assert.equal(Boolean(q.hint), spec.hintsPresent[qi]);
      if (qi < 4) {
        assert.equal(st.data.round1.dossiers[qi + 1].unlocked, false);
      }

      // Raw arithmetic number on Q4 must be rejected (must be converted letter)
      if (qi === 3) {
        const rawNumRes = await api<{ correct: boolean }>('/api/unlock/answer', {
          method: 'POST',
          token: team.token,
          body: { questionId: q.id, answer: spec.wrongQ4 },
        });
        assert.equal(rawNumRes.data.correct, false);
      }

      const okRes = await api<{ correct: boolean; revealedChar: string }>('/api/unlock/answer', {
        method: 'POST',
        token: team.token,
        body: { questionId: q.id, answer: spec.answers[qi] },
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.data.correct, true);

      // Re-submitting solved question returns alreadySolved=true and never alters character
      const reSubmit = await api<{ alreadySolved: boolean; revealedChar: string }>('/api/unlock/answer', {
        method: 'POST',
        token: team.token,
        body: { questionId: q.id, answer: 'SOMETHING_ELSE' },
      });
      assert.equal(reSubmit.data.alreadySolved, true);
      assert.equal(reSubmit.data.revealedChar, okRes.data.revealedChar);
    }

    // Wrong code rejected; exact code unlocks Round 2
    const wrongCode = await api('/api/unlock/code', {
      method: 'POST',
      token: team.token,
      body: { code: 'XXXXX' },
    });
    assert.equal(wrongCode.status, 400);

    const okCode = await api<{ unlocked: boolean }>('/api/unlock/code', {
      method: 'POST',
      token: team.token,
      body: { code: spec.code },
    });
    assert.equal(okCode.status, 200);
    assert.equal(okCode.data.unlocked, true);
  }

  assert.ok(adminMonitorUpdates.length > 0);

  // 7. Verify Unified Test Team Generation (Team A..Team AD inside active event) & Safe Selective/Bulk Deletion
  const genRes = await api<{
    ok: boolean;
    createdCount: number;
    teams: Array<{ id: string; name: string; leaderEmail: string; teamCode: string }>;
  }>('/api/admin/teams/generate-test-teams', {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(genRes.status, 201);
  assert.equal(genRes.data.createdCount, 30);
  assert.equal(genRes.data.teams[0].name, 'Team A');
  assert.equal(genRes.data.teams[25].name, 'Team Z');
  assert.equal(genRes.data.teams[26].name, 'Team AA');
  assert.equal(genRes.data.teams[29].name, 'Team AD');

  // Duplicate generation rejected with 409 when all 30 already exist
  const genDup = await api('/api/admin/teams/generate-test-teams', {
    method: 'POST',
    token: adminToken,
  });
  assert.equal(genDup.status, 409);

  // Public live leaderboard now includes ALL 60 teams (30 regular + 30 test teams)
  const lbAll60 = await api<{ teams: Array<{ teamName: string }> }>('/api/leaderboard');
  assert.equal(lbAll60.data.teams.length, 60);
  assert.equal(lbAll60.data.teams.some((x) => x.teamName === 'Team A'), true);
  assert.equal(lbAll60.data.teams.some((x) => x.teamName === 'Team AD'), true);

  // Generated test team signs in with the exact same Common 4-Digit Team Access Code
  const testTeamLogin = await api<{ token: string; team: { id: string; name: string } }>('/api/auth/team', {
    method: 'POST',
    body: { leaderEmail: genRes.data.teams[0].leaderEmail, accessCode: config.defaultCommonTeamAccessCode },
  });
  assert.equal(testTeamLogin.status, 200);
  assert.equal(testTeamLogin.data.team.name, 'Team A');

  // Teams with active competition state/history require explicit override when deleting
  const teamAId = genRes.data.teams[0].id;
  const teamBId = genRes.data.teams[1].id;
  const blockedDelete = await api<{ code: string }>('/api/admin/teams/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { teamIds: [teamAId, teamBId] },
  });
  assert.equal(blockedDelete.status, 409);
  assert.equal(blockedDelete.data.code, 'TEAMS_HAVE_HISTORY');

  // Delete ONLY Team A and Team B with explicit override -> 58 remain
  const delTwo = await api<{ ok: boolean; deletedCount: number }>('/api/admin/teams/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { teamIds: [teamAId, teamBId], forceDeleteWithHistory: true, reason: 'Delete Team A and Team B' },
  });
  assert.equal(delTwo.status, 200);
  assert.equal(delTwo.data.deletedCount, 2);

  const lbAfterTwo = await api<{ teams: Array<{ teamName: string }> }>('/api/leaderboard');
  assert.equal(lbAfterTwo.data.teams.length, 58);
  assert.equal(lbAfterTwo.data.teams.some((x) => x.teamName === 'Team A'), false);
  assert.equal(lbAfterTwo.data.teams.some((x) => x.teamName === 'Team B'), false);
  assert.equal(lbAfterTwo.data.teams.some((x) => x.teamName === 'Team C'), true);

  // Delete remaining 28 test teams -> 30 original regular teams remain intact on monitor & leaderboard
  const remainingTestIds = genRes.data.teams.slice(2).map((x) => x.id);
  const delRest = await api<{ ok: boolean; deletedCount: number }>('/api/admin/teams/bulk-delete', {
    method: 'POST',
    token: adminToken,
    body: { teamIds: remainingTestIds, forceDeleteWithHistory: true, reason: 'Cleanup remaining 28 test teams' },
  });
  assert.equal(delRest.status, 200);
  assert.equal(delRest.data.deletedCount, 28);

  const monAfterDel = await api<{ summary: { totalRegistered: number } }>('/api/admin/monitor', { token: adminToken });
  assert.equal(monAfterDel.data.summary.totalRegistered, 30);
  const lbAfterRest = await api<{ teams: Array<{ teamName: string }> }>('/api/leaderboard');
  assert.equal(lbAfterRest.data.teams.length, 30);
  } finally {
    try { adminWs.close(); } catch { /* ignore */ }
    for (const t of loggedTeams) {
      try { t.ws.close(); } catch { /* ignore */ }
    }
    await new Promise((r) => setTimeout(r, 80));
  }
});
