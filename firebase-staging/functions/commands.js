import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  brand,
  blankTeam,
  standings,
  workspace,
  ranking,
  elapsed,
  shuffled,
  checkBoard,
  currentTasks,
  finishTask,
  leaseAvailable,
  generateBalancedStationRoutes,
  DEFAULT_STATION_ORDER,
  requireState as need,
} from './model.js';

const digest = (v) => createHash('sha256').update(v).digest('hex');
const norm = (s) => String(s).trim().replace(/\r\n/g, '\n').toLowerCase();
const safeId = (s) => typeof s === 'string' && /^[\w-]{1,100}$/.test(s);
export const requestIdValid = safeId;

const QR_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomShortQr(len = 16) {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += QR_ALPHA[bytes[i] % QR_ALPHA.length];
  }
  return out;
}

function buildPublicEventSummary(run) {
  return {
    runId: run.runId,
    shortCode: run.shortCode || run.runId.slice(0, 8).toUpperCase(),
    status: run.status,
    event: run.event || brand,
    startedAt: run.startedAt ?? null,
    pausedAt: run.pausedAt ?? null,
    pausedMs: run.pausedMs ?? 0,
    cp1: Boolean(run.cp1),
    cp2: Boolean(run.cp2),
    cp2Started: run.cp2Started ?? null,
    cp2StartedAt: run.cp2StartedAt ?? null,
    posterVersion: run.posterVersion ?? null,
    awards: Array.isArray(run.awards) ? run.awards : [],
    policySummary: {
      cp1ElimCount: run.policy?.cp1ElimCount ?? 5,
      cp2ElimCount: run.policy?.cp2ElimCount ?? 5,
      tabSwitchPenaltyPoints: run.policy?.tabSwitchPenaltyPoints ?? 2,
      maxTabWarnings: run.policy?.maxTabWarnings ?? 3,
      qrMs: run.policy?.qrMs ?? 180000,
      showPublicLeaderboard: run.policy?.showPublicLeaderboard !== false,
    },
    updatedAt: Date.now(),
  };
}

// Transaction adapter queues writes until all Firestore reads have completed.
export async function command(tx, actor, input, bank, now, hmacDigest) {
  const { uid, ip } = actor;
  const { action, runId, requestId } = input;
  const hmac = (v) => (typeof hmacDigest === 'function' ? hmacDigest(v) : digest(v));
  need(uid && safeId(requestId), 'Authentication and request ID required');

  const current = await tx.get('event/current');
  const staff = await tx.get('staff/' + uid);
  const admin = staff?.role === 'admin';
  const roster = await tx.get('private/roster');
  const config = await tx.get('private/config');
  need(roster && config, 'Organizer setup required');

  const adminActions = [
    'prepare',
    'start',
    'pause',
    'resume',
    'end',
    'revoke',
    'startCP2',
    'preview',
    'confirm',
    'configure',
    'updateBrand',
    'roster',
    'staff',
    'selectPoster',
    'adjustScore',
    'reinstate',
    'applyState',
    'rebalanceSets',
    'reopenTask',
    'adminCompleteTask',
    'adjustWarnings',
    'resetTeamRound',
    'resetTeam',
    'clearPuzzle',
    'repairFragments',
    'globalRestartRound',
    'revokeAllSessions',
    'solveThroughTask',
    'resetRetries',
    'saveSnapshot',
    'restoreSnapshot',
    'revokeScan',
    'updateTeamRoute',
    'extendTime',
  ];
  if (adminActions.includes(action)) {
    need(admin, 'Administrator required');
  }

  if (action === 'prepare') {
    const receipt = 'private/reset/commands/' + digest(uid + requestId);
    const previous = await tx.get(receipt);
    if (previous) return previous;
    need(input.confirm === true && (current?.runId ?? null) === runId, 'Confirm reset against the current run');
    const teams = roster.teams;
    need(
      teams.length > 0 && teams.length <= 100 && teams.every((t) => bank.sets[t.set]?.length === 5),
      'Check roster and question assignments'
    );
    const id = randomUUID();
    const shortCode = id.replace(/-/g, '').slice(0, 8).toUpperCase();
    const base = 'runs/' + id;
    if (current) {
      tx.update('runs/' + current.runId, { status: 'ARCHIVED', archivedAt: now });
    }
    const run = {
      runId: id,
      shortCode,
      event: config.brand || brand,
      status: 'PREPARED',
      startedAt: null,
      pausedAt: null,
      pausedMs: 0,
      cp1: false,
      cp2: false,
      cp2Started: null,
      cp2StartedAt: null,
      posterVersion: config.posterVersion ?? null,
      policy: config.policy,
      awards: [],
      createdAt: now,
    };
    tx.set(base, run);
    tx.set(base + '/private/roster', roster);
    tx.set(base + '/private/bank', { sets: bank.sets, tasks: bank.tasks });
    const routes = generateBalancedStationRoutes(teams.length);
    for (let i = 0; i < teams.length; i++) {
      const row = teams[i];
      const team = blankTeam(id, { ...row, stationOrder: row.stationOrder || routes[i] });
      tx.set(base + '/teams/' + row.id, workspace(team, run, bank));
      tx.set(base + '/standings/' + row.id, standings(team));
    }
    tx.set('event/current', buildPublicEventSummary(run));
    tx.set(base + '/audit/' + requestId, { action, uid, at: now, previousRun: runId });
    tx.set(receipt, { runId: id });
    return { runId: id };
  }

  if (action === 'roster') {
    const rows = input.teams;
    need(Array.isArray(rows) && rows.length > 0 && rows.length <= 100, 'Supply 1–100 team rows');
    const teams = rows.map((t) => ({
      id: t.id,
      name: String(t.name || '').trim(),
      email: String(t.email || '').trim().toLowerCase(),
      set: String(t.set || '1'),
      members: Array.isArray(t.members) ? t.members.map((m) => String(m).trim()).filter(Boolean) : [],
    }));
    need(
      teams.every(
        (t) =>
          safeId(t.id) &&
          t.name.length > 0 &&
          t.name.length <= 120 &&
          /^\S+@\S+\.\S+$/.test(t.email) &&
          bank.sets[t.set]?.length === 5
      ) &&
        new Set(teams.map((t) => t.id)).size === teams.length &&
        new Set(teams.map((t) => t.email)).size === teams.length,
      'Invalid or duplicate team'
    );
    tx.set('private/roster', { teams });
    tx.set('adminAudit/' + requestId, { uid, action, at: now, count: teams.length });
    return { ok: true, count: teams.length };
  }

  if (action === 'configure') {
    const p = input.policy;
    need(p && ['hold', 'team-id'].includes(p.tie) && ['hold', 'rank-last'].includes(p.incomplete), 'Choose an explicit cutoff policy');
    for (const k of ['graceMs', 'taskPoints', 'retryPenalty', 'qrMs']) {
      need(Number.isSafeInteger(p[k]) && p[k] >= 0, 'Invalid ' + k);
    }
    need(p.graceMs >= 60000 && p.graceMs <= 86400000 && p.qrMs >= 30000 && p.qrMs <= 3600000, 'Invalid expiry');
    const cp1ElimCount = Number.isInteger(p.cp1ElimCount) && p.cp1ElimCount >= 0 ? p.cp1ElimCount : 5;
    const cp2ElimCount = Number.isInteger(p.cp2ElimCount) && p.cp2ElimCount >= 0 ? p.cp2ElimCount : 5;
    const tabSwitchPenaltyPoints = Number.isInteger(p.tabSwitchPenaltyPoints) && p.tabSwitchPenaltyPoints >= 0 ? p.tabSwitchPenaltyPoints : 2;
    const maxTabWarnings = Number.isInteger(p.maxTabWarnings) && p.maxTabWarnings >= 1 ? p.maxTabWarnings : 3;
    const maxAttempts = Number.isInteger(p.maxAttempts) && p.maxAttempts >= 5 ? p.maxAttempts : 150;
    const normalizedPolicy = {
      ...p,
      cp1ElimCount,
      cp2ElimCount,
      tabSwitchPenaltyPoints,
      maxTabWarnings,
      maxAttempts,
      showPublicLeaderboard: p.showPublicLeaderboard !== false,
    };
    const activeRun = current?.runId ? await tx.get('runs/' + current.runId) : null;
    tx.update('private/config', { policy: normalizedPolicy });
    if (activeRun && ['PREPARED', 'RUNNING', 'PAUSED'].includes(activeRun.status)) {
      const updatedRun = { ...activeRun, policy: normalizedPolicy };
      tx.update('runs/' + current.runId, { policy: normalizedPolicy });
      tx.set('event/current', buildPublicEventSummary(updatedRun));
    }
    tx.set('adminAudit/' + requestId, { uid, action, at: now });
    return { ok: true };
  }

  if (action === 'updateBrand') {
    const nextBrand = { ...brand, ...(config.brand || {}), ...(input.brand || {}) };
    tx.update('private/config', { brand: nextBrand });
    if (current?.runId) {
      const activeRun = await tx.get('runs/' + current.runId);
      if (activeRun) {
        const updatedRun = { ...activeRun, event: nextBrand };
        tx.update('runs/' + current.runId, { event: nextBrand });
        tx.set('event/current', buildPublicEventSummary(updatedRun));
      }
    }
    tx.set('adminAudit/' + requestId, { uid, action, at: now });
    return { ok: true, brand: nextBrand };
  }

  if (action === 'staff') {
    need(safeId(input.staffUid) && input.staffUid !== uid && ['volunteer', 'disabled'].includes(input.role), 'Invalid volunteer');
    const prior = await tx.get('staff/' + input.staffUid);
    need(prior?.role !== 'admin', 'Cannot modify administrator');
    tx.set('staff/' + input.staffUid, {
      role: input.role,
      station: String(input.station || '*'),
      displayName: String(input.displayName || prior?.displayName || 'Station Volunteer'),
      email: String(input.email || prior?.email || ''),
    });
    tx.set('adminAudit/' + requestId, { uid, action, at: now, staffUid: input.staffUid });
    return { ok: true };
  }

  if (action === 'selectPoster') {
    const posterDoc = await tx.get('posters/' + input.version);
    need(safeId(input.version) && posterDoc?.tiles?.length === 16, 'Validated poster required');
    tx.update('private/config', { posterVersion: input.version });
    if (current?.runId) {
      const activeRun = await tx.get('runs/' + current.runId);
      if (activeRun && activeRun.status === 'PREPARED') {
        const updatedRun = { ...activeRun, posterVersion: input.version };
        tx.update('runs/' + current.runId, { posterVersion: input.version });
        tx.set('event/current', buildPublicEventSummary(updatedRun));
      }
    }
    return { ok: true };
  }

  need(current && runId === current.runId, 'EVENT_RUN_MISMATCH');
  const base = 'runs/' + runId;
  const run = await tx.get(base);
  const members = (await tx.get(base + '/private/roster')).teams;
  bank = await tx.get(base + '/private/bank');
  const receipt = base + '/commands/' + digest(uid + '|' + requestId);
  const record = (type, extra = {}) => tx.set(base + '/audit/' + randomUUID(), { action: type, uid, at: now, ...extra });
  const result = (value) => {
    tx.set(receipt, { action, value });
    return value;
  };
  const syncPublic = (nextRun) => tx.set('event/current', buildPublicEventSummary(nextRun));

  const requestNonce = typeof input.sessionNonce === 'string' ? input.sessionNonce : '';
  const requestSessionHash = requestNonce.length >= 16 && requestNonce.length <= 256 ? digest(requestNonce) : null;

  if (action === 'login') {
    need(!staff && !actor.anonymous, 'Sign in with your team email and password');
    need(requestSessionHash, 'Valid browser session identifier required');
    const limitKey = base + '/loginLimits/' + hmac(ip || uid);
    const limit = await tx.get(limitKey);
    if (limit && limit.until > now && limit.count >= 20) {
      return { error: 'Too many attempts. Try again in one minute.' };
    }
    const acct = await tx.get('teamAccounts/' + uid);
    const row = acct?.teamId ? members.find((t) => t.id === acct.teamId) : null;
    if (!row) {
      tx.set(limitKey, {
        until: limit?.until > now ? limit.until : now + 60000,
        count: limit?.until > now ? limit.count + 1 : 1,
      });
      record('login-rejected', { reason: 'UNREGISTERED_TEAM_ACCOUNT' });
      return { error: 'This account is not mapped to an active competition team' };
    }
    const path = base + '/leases/' + row.id;
    const lease = await tx.get(path);
    if (!leaseAvailable(lease, uid, requestSessionHash, now)) {
      record('login-rejected', { team: row.id });
      return { error: 'Team is already signed in on another device' };
    }
    tx.set(path, {
      uid,
      sessionHash: requestSessionHash,
      until: now + run.policy.graceMs,
      lastSeen: now,
      teamName: row.name,
    });
    tx.set(base + '/identities/' + uid, { team: row.id });
    record('login', { team: row.id });
    return { team: row.id, teamName: row.name, runId };
  }

  const isTeam = !adminActions.includes(action) && action !== 'scan';
  let team = null;
  if (isTeam) {
    need(safeId(input.team), 'Team required');
    const lease = await tx.get(base + '/leases/' + input.team);
    need(
      lease?.uid === uid &&
        lease.until > now &&
        (!lease.sessionHash || (requestSessionHash && lease.sessionHash === requestSessionHash)),
      'Team session expired, revoked, or open in another tab'
    );
    team = await tx.get(base + '/teams/' + input.team);
    need(team, 'Team workspace missing');
  }
  if (action === 'scan') need(staff?.role === 'volunteer' || admin, 'UNAUTHORIZED');

  const seen = await tx.get(receipt);
  if (seen) {
    need(seen.action === action, 'Request ID already used');
    return seen.value;
  }

  const save = (t) => {
    t.lastActivity = now;
    tx.set(base + '/teams/' + t.id, workspace(t, run, bank));
    tx.set(base + '/standings/' + t.id, standings(t));
  };

  if (action === 'heartbeat') {
    tx.update(base + '/leases/' + team.id, { until: now + run.policy.graceMs, lastSeen: now });
    return { ok: true };
  }

  if (action === 'release' || action === 'revoke') {
    const id = team?.id || input.team;
    need(safeId(id), 'Invalid team');
    const lease = await tx.get(base + '/leases/' + id);
    if (lease) {
      if (action === 'release') {
        need(
          lease.uid === uid && (!lease.sessionHash || lease.sessionHash === requestSessionHash),
          'Active device session mismatch'
        );
      }
      tx.del(base + '/leases/' + id);
      tx.del(base + '/identities/' + lease.uid);
    }
    record(action, { team: id });
    return result({ ok: true });
  }

  const poster = run.posterVersion ? await tx.get('posters/' + run.posterVersion) : null;

  if (action === 'start') {
    need(run.status === 'PREPARED' && poster?.tiles?.length === 16, 'Prepared run with validated poster required');
    const teams = await Promise.all(members.map((m) => tx.get(base + '/teams/' + m.id)));
    const nextRun = { ...run, status: 'RUNNING', startedAt: now };
    for (const t of teams) {
      if (t) tx.set(base + '/teams/' + t.id, workspace(t, nextRun, bank));
    }
    tx.update(base, { status: 'RUNNING', startedAt: now });
    syncPublic(nextRun);
    record(action);
    return result({ ok: true });
  }

  if (action === 'ready') {
    need(run.status === 'PREPARED', 'Run already started');
    team.ready = Boolean(input.ready ?? true);
    save(team);
    return result({ ok: true, ready: team.ready });
  }

  if (action === 'pause' || action === 'resume') {
    need(run.status === (action === 'pause' ? 'RUNNING' : 'PAUSED'), 'Invalid timer transition');
    const patch =
      action === 'pause'
        ? { status: 'PAUSED', pausedAt: now }
        : { status: 'RUNNING', pausedAt: null, pausedMs: (run.pausedMs || 0) + now - run.pausedAt };
    const nextRun = { ...run, ...patch };
    tx.update(base, patch);
    syncPublic(nextRun);
    record(action);
    return result({ ok: true });
  }

  if (action === 'end') {
    need(['PREPARED', 'RUNNING', 'PAUSED'].includes(run.status), 'Event must be prepared, running, or paused to end');
    const teams = await Promise.all(members.map((m) => tx.get(base + '/teams/' + m.id)));
    for (const t of teams) {
      if (!t) continue;
      if (t.stage !== 'ELIMINATED' && t.stage !== 'FINISHED') {
        t.stage = 'EXPIRED';
        save(t);
      }
    }
    const nextRun = { ...run, status: 'COMPLETED', endedAt: now };
    tx.update(base, { status: 'COMPLETED', endedAt: now });
    syncPublic(nextRun);
    record('end', { reason: String(input.reason || 'Admin ended event') });
    return result({ ok: true, status: 'COMPLETED' });
  }

  if (action === 'adjustScore') {
    need(safeId(input.team), 'Team required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const delta = Number(input.delta || 0);
    need(Number.isSafeInteger(delta) && Math.abs(delta) <= 1000, 'Invalid score adjustment');
    target.score = Math.max(0, (target.score || 0) + delta);
    save(target);
    record(action, { team: target.id, delta, reason: String(input.reason || 'Admin adjustment') });
    return result({ ok: true, score: target.score });
  }

  if (action === 'rebalanceSets') {
    need(run.status === 'PREPARED', 'Rebalance Riddle Sets is available before Round 1 starts');
    const updatedRoster = roster.teams.map((m, idx) => ({ ...m, set: String((idx % 3) + 1) }));
    tx.set('private/roster', { ...roster, teams: updatedRoster, updatedAt: now });
    tx.set(base + '/private/roster', { ...roster, teams: updatedRoster, updatedAt: now });
    for (const m of updatedRoster) {
      const t = await tx.get(base + '/teams/' + m.id);
      if (t) {
        t.set = m.set;
        save(t);
      }
    }
    record(action, { count: updatedRoster.length });
    return result({ ok: true, count: updatedRoster.length });
  }

  if (action === 'reopenTask') {
    need(safeId(input.team) && safeId(input.task), 'Team and task ID required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const taskId = input.task;
    need(Array.isArray(target.completed) && target.completed.includes(taskId), 'Task is not currently completed');
    target.completed = target.completed.filter((id) => id !== taskId);
    if (target.taskCompletedAt && typeof target.taskCompletedAt === 'object') {
      const nextCompletedAt = { ...target.taskCompletedAt };
      delete nextCompletedAt[taskId];
      target.taskCompletedAt = nextCompletedAt;
    }
    const pts = run.policy?.taskPoints ?? 1;
    target.score = Math.max(0, (target.score || 0) - pts);
    const tile = poster?.tiles?.find((x) => x.task === taskId);
    if (tile && Array.isArray(target.fragments)) {
      target.fragments = target.fragments.filter((fid) => fid !== tile.id);
    }
    if (target.completed.length < 13) {
      target.cp1At = null;
      target.cp1Elapsed = null;
      if (target.stage !== 'ELIMINATED') target.stage = 'SEQUENTIAL';
    } else if (target.completed.length < 25) {
      target.cp2At = null;
      target.cp2Elapsed = null;
      if (target.stage !== 'ELIMINATED') target.stage = run.cp1 ? 'OPEN' : 'CP1_WAIT';
    }
    save(target);
    record(action, { team: target.id, task: taskId, reason: String(input.reason || 'Admin task reopen') });
    return result({ ok: true, stage: target.stage, completedCount: target.completed.length });
  }

  if (action === 'revokeScan') {
    need(safeId(input.team) && safeId(input.task), 'Team and task required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const taskId = input.task;
    if (Array.isArray(target.completed) && target.completed.includes(taskId)) {
      target.completed = target.completed.filter((id) => id !== taskId);
      if (target.taskCompletedAt && typeof target.taskCompletedAt === 'object') {
        const nextCompletedAt = { ...target.taskCompletedAt };
        delete nextCompletedAt[taskId];
        target.taskCompletedAt = nextCompletedAt;
      }
      const pts = run.policy?.taskPoints ?? 1;
      target.score = Math.max(0, (target.score || 0) - pts);
      const tile = poster?.tiles?.find((x) => x.task === taskId);
      if (tile && Array.isArray(target.fragments)) {
        target.fragments = target.fragments.filter((fid) => fid !== tile.id);
      }
      if (target.completed.length < 25) {
        target.cp2At = null;
        target.cp2Elapsed = null;
        if (target.stage !== 'ELIMINATED') target.stage = run.cp1 ? 'OPEN' : 'CP1_WAIT';
      }
      save(target);
    }
    if (safeId(input.scanId)) {
      const scanDoc = await tx.get(base + '/scans/' + input.scanId);
      if (scanDoc) {
        tx.update(base + '/scans/' + input.scanId, { revoked: true, revokedAt: now, revokedBy: uid });
      }
    }
    record(action, { team: target.id, task: taskId, scanId: input.scanId || null, reason: String(input.reason || 'Admin QR approval revoked') });
    return result({ ok: true });
  }

  if (action === 'updateTeamRoute') {
    need(safeId(input.team), 'Team required');
    const order = input.stationOrder;
    need(
      Array.isArray(order) &&
        order.length === DEFAULT_STATION_ORDER.length &&
        new Set(order).size === DEFAULT_STATION_ORDER.length &&
        order.every((s) => DEFAULT_STATION_ORDER.includes(s)),
      'Provide a valid 6-station permutation'
    );
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    target.stationOrder = order;
    save(target);
    record(action, { team: target.id, stationOrder: order });
    return result({ ok: true, stationOrder: order });
  }

  if (action === 'extendTime') {
    need(safeId(input.team), 'Team required');
    const deltaMs = Number(input.deltaMs || 0);
    need(Number.isSafeInteger(deltaMs) && Math.abs(deltaMs) <= 3600000, 'Time adjustment must be within ±60 minutes');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const prevBonus = target.timeBonusMs || 0;
    target.timeBonusMs = prevBonus + deltaMs;
    if (target.cp2Elapsed !== null) {
      target.cp2Elapsed = Math.max(0, target.cp2Elapsed - deltaMs);
    }
    save(target);
    record(action, {
      team: target.id,
      deltaMs,
      previousValue: prevBonus,
      newValue: target.timeBonusMs,
      reason: String(input.reason || 'Admin time adjustment'),
    });
    return result({ ok: true, timeBonusMs: target.timeBonusMs });
  }

  if (action === 'adminCompleteTask') {
    need(safeId(input.team) && safeId(input.task), 'Team and task ID required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const task = bank.tasks.find((t) => t.id === input.task);
    need(task, 'Task not found');
    need(!target.completed.includes(task.id), 'Task already completed');
    const prevStage = target.stage;
    const prevCount = target.completed.length;
    finishTask(target, run, task, now, poster);
    save(target);
    record(action, {
      team: target.id,
      task: task.id,
      previousValue: { stage: prevStage, completed: prevCount },
      newValue: { stage: target.stage, completed: target.completed.length },
      reason: String(input.reason || 'Admin task recovery completion'),
    });
    return result({ ok: true, stage: target.stage, completedCount: target.completed.length });
  }

  if (action === 'adjustWarnings') {
    need(safeId(input.team), 'Team required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const nextWarnings = Number(input.warnings);
    need(Number.isSafeInteger(nextWarnings) && nextWarnings >= 0 && nextWarnings <= 20, 'Warnings must be 0–20');
    const prevWarnings = target.warnings || 0;
    target.warnings = nextWarnings;
    if (target.stage === 'ELIMINATED' && String(target.eliminationReason || '').includes('warnings') && nextWarnings < (run.policy?.maxTabWarnings ?? 3)) {
      target.stage = target.completed.length >= 25 && run.cp2 ? 'REVEAL' : target.completed.length >= 13 && run.cp1 ? 'OPEN' : target.solved.length >= 5 ? 'SEQUENTIAL' : 'UNLOCK';
      target.eliminationReason = null;
    }
    save(target);
    record(action, {
      team: target.id,
      previousValue: prevWarnings,
      newValue: nextWarnings,
      reason: String(input.reason || 'Admin warning adjustment'),
    });
    return result({ ok: true, warnings: target.warnings, stage: target.stage });
  }

  if (action === 'resetTeamRound') {
    need(safeId(input.team) && [1, 2, 3].includes(Number(input.round)), 'Team and round (1, 2, or 3) required');
    const roundNum = Number(input.round);
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const prevStage = target.stage;
    if (roundNum === 1) {
      target.solved = [];
      target.stage = 'UNLOCK';
      target.completed = [];
      target.taskCompletedAt = {};
      target.fragments = [];
      target.board = [];
      target.cp1At = null;
      target.cp1Elapsed = null;
      target.cp2At = null;
      target.cp2Elapsed = null;
      target.finishedAt = null;
      target.place = null;
      target.eliminationReason = null;
      target.retries = 0;
      target.attempts = 0;
    } else if (roundNum === 2) {
      target.completed = [];
      target.taskCompletedAt = {};
      target.fragments = [];
      target.board = [];
      target.cp1At = null;
      target.cp1Elapsed = null;
      target.cp2At = null;
      target.cp2Elapsed = null;
      target.finishedAt = null;
      target.place = null;
      target.eliminationReason = null;
      target.stage = target.solved.length >= 5 ? 'SEQUENTIAL' : 'UNLOCK';
    } else {
      need(poster?.tiles?.length === 16, 'Validated 16-tile poster required for Round 3 reset');
      const allTileIds = poster.tiles.map((x) => x.id);
      target.board = shuffled(allTileIds);
      target.boardRevision = (target.boardRevision || 0) + 1;
      target.fragments = [...allTileIds];
      target.finishedAt = null;
      target.place = null;
      target.eliminationReason = null;
      target.stage = 'REVEAL';
    }
    save(target);
    record(action, {
      team: target.id,
      round: roundNum,
      previousValue: prevStage,
      newValue: target.stage,
      reason: String(input.reason || `Admin Round ${roundNum} reset`),
    });
    return result({ ok: true, stage: target.stage });
  }

  if (action === 'resetTeam') {
    need(safeId(input.team), 'Team required');
    const member = members.find((m) => m.id === input.team);
    need(member, 'Team not found in run roster');
    const prev = await tx.get(base + '/teams/' + input.team);
    const fresh = blankTeam(runId, { ...member, stationOrder: prev?.stationOrder || DEFAULT_STATION_ORDER });
    save(fresh);
    record(action, {
      team: fresh.id,
      previousValue: prev?.stage || null,
      newValue: fresh.stage,
      reason: String(input.reason || 'Admin single-team full reset'),
    });
    return result({ ok: true, stage: fresh.stage });
  }

  if (action === 'clearPuzzle') {
    need(safeId(input.team) && poster?.tiles?.length === 16, 'Team and validated poster required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const allTileIds = poster.tiles.map((x) => x.id);
    target.board = shuffled(allTileIds);
    target.boardRevision = (target.boardRevision || 0) + 1;
    if (target.stage === 'FINISHED') target.stage = 'REVEAL';
    target.finishedAt = null;
    save(target);
    record(action, { team: target.id, reason: String(input.reason || 'Admin puzzle board reshuffle') });
    return result({ ok: true, boardRevision: target.boardRevision });
  }

  if (action === 'repairFragments') {
    need(safeId(input.team) && poster?.tiles?.length === 16, 'Team and validated poster required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const prevCount = (target.fragments || []).length;
    const repaired = [];
    for (const tid of target.completed || []) {
      const tile = poster.tiles.find((x) => x.task === tid);
      if (tile && !repaired.includes(tile.id)) repaired.push(tile.id);
    }
    if ((target.completed || []).length >= 25) {
      const sealed = poster.tiles.find((x) => !x.task);
      if (sealed && !repaired.includes(sealed.id)) repaired.push(sealed.id);
    }
    target.fragments = repaired;
    save(target);
    record(action, {
      team: target.id,
      previousValue: prevCount,
      newValue: repaired.length,
      reason: String(input.reason || 'Admin fragment repair'),
    });
    return result({ ok: true, fragmentsCount: repaired.length });
  }

  if (action === 'resetRetries') {
    need(safeId(input.team), 'Team required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const prev = { retries: target.retries || 0, attempts: target.attempts || 0 };
    target.retries = 0;
    target.attempts = 0;
    save(target);
    record(action, { team: target.id, previousValue: prev, newValue: { retries: 0, attempts: 0 }, reason: String(input.reason || 'Admin retry reset') });
    return result({ ok: true });
  }

  if (action === 'solveThroughTask') {
    need(safeId(input.team) && safeId(input.task), 'Team and target task ID required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const idx = bank.tasks.findIndex((t) => t.id === input.task);
    need(idx >= 0, 'Task not found');
    const prevCount = target.completed.length;
    for (let i = 0; i <= idx; i++) {
      const task = bank.tasks[i];
      if (!target.completed.includes(task.id)) {
        finishTask(target, run, task, now, poster);
      }
    }
    save(target);
    record(action, { team: target.id, task: input.task, previousValue: prevCount, newValue: target.completed.length, reason: String(input.reason || 'Admin solve through task') });
    return result({ ok: true, completedCount: target.completed.length, stage: target.stage });
  }

  if (action === 'saveSnapshot') {
    need(safeId(input.team), 'Team required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    const snapId = randomUUID();
    tx.set(base + '/snapshots/' + snapId, {
      id: snapId,
      team: target.id,
      label: String(input.label || `${target.stage} (${target.completed.length}/25)`),
      state: target,
      at: now,
      by: uid,
    });
    record(action, { team: target.id, snapshotId: snapId, reason: String(input.reason || 'Admin snapshot created') });
    return result({ ok: true, snapshotId: snapId });
  }

  if (action === 'restoreSnapshot') {
    need(safeId(input.team) && safeId(input.snapshotId), 'Team and snapshot ID required');
    const snap = await tx.get(base + '/snapshots/' + input.snapshotId);
    need(snap && snap.team === input.team && snap.state, 'Snapshot not found for this team');
    save(snap.state);
    record(action, { team: input.team, snapshotId: input.snapshotId, reason: String(input.reason || 'Admin snapshot restored') });
    return result({ ok: true, stage: snap.state.stage });
  }

  if (action === 'revokeAllSessions') {
    for (const m of members) {
      const lease = await tx.get(base + '/leases/' + m.id);
      if (lease) {
        tx.del(base + '/leases/' + m.id);
        tx.del(base + '/identities/' + lease.uid);
      }
    }
    record(action, { reason: String(input.reason || 'Admin revoked all active sessions') });
    return result({ ok: true });
  }

  if (action === 'globalRestartRound') {
    const round = Number(input.round);
    need([1, 2, 3].includes(round), 'Round 1, 2, or 3 required');
    const teams = await Promise.all(members.map((m) => tx.get(base + '/teams/' + m.id)));
    const addedPausedMs = run.status === 'PAUSED' && run.pausedAt !== null && run.pausedAt !== undefined
      ? Math.max(0, now - run.pausedAt)
      : 0;
    const basePausedMs = (run.pausedMs || 0) + addedPausedMs;
    const resumePatch = {
      status: 'RUNNING',
      pausedAt: null,
      pausedMs: basePausedMs,
      endedAt: null,
    };
    let updated = 0;
    for (const t of teams) {
      if (!t) continue;
      if (round === 1) {
        t.solved = [];
        t.completed = [];
        t.taskCompletedAt = {};
        t.fragments = [];
        t.board = [];
        t.cp1At = null;
        t.cp1Elapsed = null;
        t.cp2At = null;
        t.cp2Elapsed = null;
        t.finishedAt = null;
        t.place = null;
        t.eliminationReason = null;
        t.retries = 0;
        t.attempts = 0;
        t.stage = 'UNLOCK';
        save(t);
        updated++;
      } else if (
        round === 2 &&
        (t.stage !== 'ELIMINATED' || String(t.eliminationReason || '').includes('Checkpoint'))
      ) {
        t.completed = [];
        t.taskCompletedAt = {};
        t.fragments = [];
        t.board = [];
        t.cp1At = null;
        t.cp1Elapsed = null;
        t.cp2At = null;
        t.cp2Elapsed = null;
        t.finishedAt = null;
        t.place = null;
        t.eliminationReason = null;
        t.stage = t.solved.length >= 5 ? 'SEQUENTIAL' : 'UNLOCK';
        save(t);
        updated++;
      } else if (
        round === 3 &&
        ['CHECKPOINT_2_COMPLETE', 'REVEAL', 'FINISHED'].includes(t.stage) &&
        poster?.tiles?.length === 16
      ) {
        const allTileIds = poster.tiles.map((x) => x.id);
        t.board = shuffled(allTileIds);
        t.boardRevision = (t.boardRevision || 0) + 1;
        t.fragments = [...allTileIds];
        t.finishedAt = null;
        t.place = null;
        t.eliminationReason = null;
        t.stage = 'REVEAL';
        save(t);
        updated++;
      }
    }
    if (round === 1) {
      const nextRun = { ...run, ...resumePatch, cp1: false, cp2: false, cp2Started: null, cp2StartedAt: null, awards: [] };
      tx.update(base, { ...resumePatch, cp1: false, cp2: false, cp2Started: null, cp2StartedAt: null, awards: [] });
      syncPublic(nextRun);
    } else if (round === 2) {
      const nextRun = { ...run, ...resumePatch, cp1: false, cp2: false, cp2Started: null, cp2StartedAt: null, awards: [] };
      tx.update(base, { ...resumePatch, cp1: false, cp2: false, cp2Started: null, cp2StartedAt: null, awards: [] });
      syncPublic(nextRun);
    } else if (round === 3) {
      const cp2Flag = updated > 0 ? true : run.cp2;
      const nextRun = { ...run, ...resumePatch, cp2: cp2Flag, awards: [] };
      tx.update(base, { ...resumePatch, cp2: cp2Flag, awards: [] });
      syncPublic(nextRun);
    }
    record(action, { round, updated, reason: String(input.reason || `Global Round ${round} restart`) });
    return result({ ok: true, updated });
  }

  if (action === 'reinstate') {
    need(safeId(input.team), 'Team required');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    need(target.stage === 'ELIMINATED', 'Team is not eliminated');
    const restoreStage =
      target.completed.length >= 25 && run.cp2
        ? 'REVEAL'
        : target.completed.length >= 25
          ? 'CHECKPOINT_2_COMPLETE'
          : target.completed.length >= 13 && run.cp1
            ? 'OPEN'
            : target.completed.length >= 13
              ? 'CP1_WAIT'
              : target.solved.length >= 5
                ? 'SEQUENTIAL'
                : 'UNLOCK';
    target.stage = restoreStage;
    target.eliminationReason = null;
    save(target);
    record(action, { team: target.id, restoreStage, reason: String(input.reason || 'Admin reinstatement') });
    return result({ ok: true, stage: restoreStage });
  }

  if (action === 'applyState') {
    need(safeId(input.team), 'Team required');
    const allowedStages = ['UNLOCK', 'SEQUENTIAL', 'CP1_WAIT', 'OPEN', 'CHECKPOINT_2_COMPLETE', 'REVEAL'];
    const nextStage = String(input.stage || '');
    need(allowedStages.includes(nextStage), 'Valid recovery stage required (use Reinstate for ELIMINATED or Puzzle Submit for FINISHED)');
    const target = await tx.get(base + '/teams/' + input.team);
    need(target, 'Team not found');
    need(target.stage !== 'ELIMINATED', 'Reinstate the eliminated team before changing stage');
    const prevStage = target.stage;
    if (nextStage === 'OPEN' && !run.cp1) {
      need(input.overrideCheckpoint === true, 'Checkpoint 1 has not been confirmed yet (enable checkpoint override to force OPEN)');
    }
    if (nextStage === 'SEQUENTIAL' && (!Array.isArray(target.solved) || target.solved.length < 5)) {
      const set = bank.sets[target.set];
      if (Array.isArray(set) && set.length === 5) {
        target.solved = set.map((q) => q.char);
      }
    }
    if (nextStage === 'REVEAL') {
      need(poster?.tiles?.length === 16, 'Validated 16-tile poster required for Round 3 REVEAL');
      if (!run.cp2) {
        need(input.overrideCheckpoint === true, 'Checkpoint 2 has not been confirmed yet (enable checkpoint override to force REVEAL)');
      }
      const allTileIds = poster.tiles.map((x) => x.id);
      if (!Array.isArray(target.board) || target.board.length !== 16) {
        target.board = shuffled(allTileIds);
        target.boardRevision = (target.boardRevision || 0) + 1;
      }
      target.fragments = [...allTileIds];
    }
    target.stage = nextStage;
    target.eliminationReason = null;
    save(target);
    record(action, {
      team: target.id,
      previousValue: prevStage,
      newValue: nextStage,
      reason: String(input.reason || 'Admin Level 3 state transition'),
    });
    return result({ ok: true, stage: target.stage });
  }

  if (action === 'startCP2') {
    need(['RUNNING', 'PAUSED'].includes(run.status), 'Event must be running or paused');
    need(run.cp1 && !run.cp2 && run.cp2Started === null, 'Checkpoint 2 unavailable');
    const cp2Started = elapsed(run, now);
    const nextRun = { ...run, cp2Started, cp2StartedAt: now };
    tx.update(base, { cp2Started, cp2StartedAt: now });
    syncPublic(nextRun);
    record(action, { cp2Started });
    return result({ ok: true });
  }

  if (action === 'preview' || action === 'confirm') {
    need(['RUNNING', 'PAUSED'].includes(run.status), 'Start the event first before running checkpoints');
    const n = input.number;
    need(n === 1 ? !run.cp1 : n === 2 && run.cp1 && !run.cp2, 'Checkpoint unavailable');
    const teams = await Promise.all(members.map((m) => tx.get(base + '/teams/' + m.id)));
    const override = {};
    if (Number.isInteger(input.elimCount) && input.elimCount >= 0) override.elimCount = input.elimCount;
    if (['hold', 'rank-last'].includes(input.incomplete)) override.incomplete = input.incomplete;
    if (['hold', 'team-id'].includes(input.tie)) override.tie = input.tie;
    if (input.allowPartialAdvance === true) override.allowPartialAdvance = true;
    const preview = ranking(teams, n, run.policy, override);
    const revision = digest(JSON.stringify(preview.rows));
    if (action === 'preview') return { ...preview, totalActive: preview.rows.length, revision };
    need(input.revision === revision && !preview.blocked, 'Refresh preview or resolve incomplete teams / cutoff tie');
    for (const row of preview.rows) {
      const t = teams.find((x) => x.id === row.id);
      if (!t) continue;
      if (n === 1) t.cp1Rank = row.rank;
      else t.cp2Rank = row.rank;
      if (!row.qualified) {
        t.stage = 'ELIMINATED';
        t.eliminationReason = `Eliminated at Checkpoint ${n} cutoff.`;
      } else if (n === 1) {
        if (t.completed.length >= 13 || t.stage === 'CP1_WAIT') {
          t.stage = 'OPEN';
        }
      } else {
        t.stage = 'REVEAL';
        const allTileIds = poster.tiles.map((x) => x.id);
        t.board = shuffled(allTileIds);
        t.boardRevision = (t.boardRevision || 0) + 1;
        t.fragments = [...allTileIds];
        t.eliminationReason = null;
      }
      save(t);
    }
    const nextPolicy =
      override.elimCount !== undefined
        ? { ...run.policy, [n === 1 ? 'cp1ElimCount' : 'cp2ElimCount']: preview.elimCount }
        : run.policy;
    const addedPausedMs = run.status === 'PAUSED' && run.pausedAt !== null && run.pausedAt !== undefined
      ? Math.max(0, now - run.pausedAt)
      : 0;
    const statusPatch = run.status === 'PAUSED'
      ? { status: 'RUNNING', pausedAt: null, pausedMs: (run.pausedMs || 0) + addedPausedMs }
      : {};
    const nextRun = { ...run, ...statusPatch, ['cp' + n]: true, policy: nextPolicy };
    tx.update(base, { ...statusPatch, ['cp' + n]: true, ...(override.elimCount !== undefined ? { policy: nextPolicy } : {}) });
    syncPublic(nextRun);
    record(action, { number: n, elimCount: preview.elimCount, rows: preview.rows });
    return result({ ok: true, elimCount: preview.elimCount });
  }

  need(run.status === 'RUNNING' || (run.status === 'COMPLETED' && action === 'submit'), 'Event is not running');

  if (action === 'warning') {
    need(team.stage !== 'ELIMINATED' && team.stage !== 'FINISHED', 'Team inactive');
    const maxWarnings = run.policy?.maxTabWarnings ?? 3;
    const penalty = run.policy?.tabSwitchPenaltyPoints ?? 2;
    team.warnings = (team.warnings || 0) + 1;
    team.score = Math.max(0, (team.score || 0) - penalty);
    const eliminated = team.warnings >= maxWarnings;
    if (eliminated) {
      team.stage = 'ELIMINATED';
      team.eliminationReason = 'TAB_SWITCH_LIMIT_REACHED';
    }
    tx.set(base + '/warnings/' + randomUUID(), {
      team: team.id,
      teamName: team.name,
      warningNumber: team.warnings,
      penaltyApplied: penalty,
      eliminated,
      at: now,
    });
    save(team);
    record('tab-warning', { team: team.id, warningNumber: team.warnings, eliminated });
    return result({ ok: true, warnings: team.warnings, maxWarnings, eliminated, penaltyApplied: penalty, score: team.score });
  }

  if (action === 'answer' || action === 'unlock') {
    need(team.stage !== 'ELIMINATED' && team.stage !== 'FINISHED', 'Team cannot submit in current stage');
    need(typeof input.answer === 'string' && input.answer.length <= 2000, 'Invalid answer');
    const maxAttempts = run.policy?.maxAttempts ?? 150;
    need((team.attempts || 0) < maxAttempts, 'Maximum submission attempts reached for this run');
    team.attempts = (team.attempts || 0) + 1;
    let correct = false;
    let revealedChar = null;
    if (team.stage === 'UNLOCK') {
      const set = bank.sets[team.set];
      if (action === 'unlock') {
        need(team.solved.length === 5, 'Solve all five first');
        correct = norm(input.answer) === norm(set.map((q) => q.char).join(''));
        if (correct) team.stage = 'SEQUENTIAL';
      } else {
        const q = set[team.solved.length];
        need(q && input.task === q.id, 'Question unavailable');
        correct = q.answers.some((a) => norm(a) === norm(input.answer));
        if (correct) {
          team.solved.push(q.char);
          revealedChar = q.char;
        }
      }
    } else {
      const task = currentTasks(team, run, bank).find((t) => t.id === input.task);
      need(action === 'answer' && task?.answers, 'Technical task unavailable');
      correct = task.answers.some((a) => norm(a) === norm(input.answer));
      if (correct) finishTask(team, run, task, now, poster);
    }
    if (!correct) {
      team.retries = (team.retries || 0) + 1;
      team.score = Math.max(0, (team.score || 0) - (run.policy.retryPenalty || 0));
    }
    tx.set(base + '/attempts/' + hmac(uid + requestId), {
      team: team.id,
      teamName: team.name,
      task: input.task || 'unlock',
      at: now,
      answer: input.answer,
      correct,
    });
    save(team);
    return result({ correct, revealedChar, stage: team.stage, score: team.score, retries: team.retries });
  }

  if (action === 'qr') {
    const task = currentTasks(team, run, bank).find((t) => t.id === input.task);
    need(task?.station, 'Physical task unavailable');
    const shortRun = run.shortCode || runId.replace(/-/g, '').slice(0, 8).toUpperCase();
    const token = randomShortQr(16);
    const latest = base + '/issued/' + team.id + '_' + task.id;
    const old = await tx.get(latest);
    if (old) tx.update(base + '/tokens/' + old.hash, { replaced: true });
    const hash = hmac(token);
    const until = now + run.policy.qrMs;
    tx.set(base + '/tokens/' + hash, {
      team: team.id,
      teamName: team.name,
      task: task.id,
      taskTitle: task.title || task.id,
      station: task.station,
      until,
      used: false,
      replaced: false,
    });
    tx.set(latest, { hash });
    return result({
      token: `FH1:${shortRun}.${token}`,
      until,
      task: task.id,
      taskTitle: task.title || task.id,
      station: task.station,
    });
  }

  if (action === 'scan') {
    const raw = String(input.token || '').trim();
    const cleaned = raw.startsWith('FH1:') ? raw.slice(4) : raw;
    const [version, value] = cleaned.split('.');
    const shortRun = run.shortCode || runId.replace(/-/g, '').slice(0, 8).toUpperCase();
    const versionMatches = version === shortRun || version === runId;
    const path = base + '/tokens/' + hmac(value || '');
    const token = versionMatches ? await tx.get(path) : null;
    let outcome = !value
      ? 'INVALID'
      : !versionMatches
        ? 'EVENT_RUN_MISMATCH'
        : !token
          ? 'INVALID'
          : !admin && staff.station !== token.station && staff.station !== '*'
            ? 'UNAUTHORIZED'
            : token.used
              ? 'ALREADY_APPROVED'
              : token.replaced || token.until <= now
                ? 'EXPIRED'
                : 'APPROVED';
    let teamName = token?.teamName ?? null;
    let taskTitle = token?.taskTitle ?? null;
    if (outcome === 'APPROVED') {
      const t = await tx.get(base + '/teams/' + token.team);
      const task = t ? currentTasks(t, run, bank).find((x) => x.id === token.task) : null;
      if (t) teamName = t.name;
      if (task) taskTitle = task.title || task.id;
      if (!t || t.stage === 'ELIMINATED' || t.stage === 'EXPIRED') {
        outcome = 'INVALID';
      } else if (t.completed.includes(token.task)) {
        outcome = 'ALREADY_APPROVED';
      } else if (!task) {
        outcome = 'INVALID';
      } else {
        finishTask(t, run, task, now, poster);
        save(t);
        tx.update(path, { used: true, usedAt: now, usedBy: uid });
      }
    }
    tx.set(base + '/scans/' + digest(uid + requestId), {
      uid,
      volunteerName: staff?.displayName || 'Volunteer',
      at: now,
      outcome,
      team: token?.team ?? null,
      teamName,
      task: token?.task ?? null,
      taskTitle,
      station: token?.station ?? null,
    });
    return result({
      outcome,
      team: token?.team ?? null,
      teamName,
      task: token?.task ?? null,
      taskTitle,
    });
  }

  if (action === 'board' || action === 'submit') {
    need(team.stage === 'REVEAL', 'Refresh your puzzle');
    const ids = poster.tiles.map((t) => t.id);
    if (action === 'board') {
      need(checkBoard(input.board, ids), 'Invalid arrangement');
      team.board = input.board;
      team.boardRevision = (team.boardRevision || 0) + 1;
    } else {
      if (Array.isArray(input.board)) {
        need(checkBoard(input.board, ids), 'Invalid arrangement');
        team.board = input.board;
        team.boardRevision = (team.boardRevision || 0) + 1;
      } else {
        need(input.revision === team.boardRevision, 'Refresh your puzzle');
      }
      const correct = ids.every((id, i) => id === team.board[i]);
      if (!correct) {
        if (Array.isArray(input.board)) save(team);
        return result({
          correct: false,
          alignedCount: ids.filter((id, i) => id === team.board[i]).length,
          boardRevision: team.boardRevision,
        });
      }
      team.finishedAt = now;
      team.stage = 'FINISHED';
      if (run.awards.length < 2) {
        team.place = run.awards.length + 1;
        const nextAwards = [
          ...run.awards,
          {
            team: team.id,
            name: team.name,
            rank: team.place,
            at: now,
            posterVersion: run.posterVersion,
          },
        ];
        const nextStatus = team.place === 2 ? 'COMPLETED' : run.status;
        const nextRun = { ...run, awards: nextAwards, status: nextStatus };
        tx.update(base, { awards: nextAwards, ...(team.place === 2 ? { status: 'COMPLETED' } : {}) });
        syncPublic(nextRun);
      }
      tx.set(base + '/submissions/' + team.id, {
        team: team.id,
        name: team.name,
        at: now,
        rank: team.place,
        posterVersion: run.posterVersion,
        status: 'VALIDATED',
      });
    }
    save(team);
    return result({
      correct: action === 'submit',
      ok: true,
      place: team.place,
      boardRevision: team.boardRevision,
    });
  }

  throw new Error('Unknown command');
}
