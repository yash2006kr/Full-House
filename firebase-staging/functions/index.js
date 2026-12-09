import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { command } from './commands.js';
import { createDefaultPosterBuffer, slicePoster } from './poster.js';
import {
  brand,
  blankTeam,
  standings,
  workspace,
  generateBalancedStationRoutes,
  leaseAvailable,
  STATIONS,
} from './model.js';

initializeApp();
const db = getFirestore();
const hmacSecret = defineSecret('SERVER_HMAC_SECRET');
const opts = {
  region: 'asia-south1',
  maxInstances: 10,
  invoker: 'public',
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true',
};

function identity(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in required');
  return req.auth.uid;
}

async function admin(req) {
  const uid = identity(req);
  if ((await db.doc('staff/' + uid).get()).data()?.role !== 'admin') {
    throw new HttpsError('permission-denied', 'Administrator required');
  }
  return uid;
}

async function loadBank() {
  const custom = await db.doc('private/bank').get();
  if (custom.exists && custom.data()?.sets && Array.isArray(custom.data()?.tasks)) {
    return custom.data();
  }
  const load = async (name) => JSON.parse(await readFile(new URL('./private/' + name + '.json', import.meta.url), 'utf8'));
  return { sets: await load('sets'), tasks: [...(await load('technical')), ...(await load('physical'))] };
}

/**
 * Allows bootstrapping the very first admin ONLY when zero admin documents exist in Firestore
 * (and requires non-anonymous authenticated user, or emulator mode). Once one admin exists, rejects all calls.
 */
export const claimInitialAdmin = onCall(opts, async (req) => {
  const uid = identity(req);
  if (req.auth.token.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('permission-denied', 'Email/Password sign-in required for Administrator');
  }
  await db.runTransaction(async (tx) => {
    const existingAdmins = await tx.get(db.collection('staff').where('role', '==', 'admin').limit(1));
    if (!existingAdmins.empty) {
      throw new HttpsError('already-exists', 'An administrator already exists');
    }
    tx.set(db.doc('staff/' + uid), {
      role: 'admin',
      displayName: req.auth.token.name || req.auth.token.email || 'Event Administrator',
      email: req.auth.token.email || '',
      station: '*',
      createdAt: Date.now(),
    });
    const config = db.doc('private/config');
    if (!(await tx.get(config)).exists) {
      tx.create(config, {
        brand,
        policy: {
          graceMs: 300000,
          qrMs: 180000,
          taskPoints: 1,
          retryPenalty: 0,
          cp1ElimCount: 5,
          cp2ElimCount: 5,
          tabSwitchPenaltyPoints: 2,
          maxTabWarnings: 3,
          showPublicLeaderboard: false,
          tie: 'hold',
          incomplete: 'hold',
        },
        posterVersion: null,
      });
      tx.create(db.doc('private/roster'), { teams: [] });
    }
  });
  return { ok: true, role: 'admin', uid };
});

export const setupStaging = onCall(opts, async (req) => {
  await admin(req);
  await db.runTransaction(async (tx) => {
    const config = db.doc('private/config');
    if ((await tx.get(config)).exists) return;
    tx.create(config, {
      brand,
      policy: {
        graceMs: 300000,
        qrMs: 180000,
        taskPoints: 1,
        retryPenalty: 0,
        cp1ElimCount: 5,
        cp2ElimCount: 5,
        tabSwitchPenaltyPoints: 2,
        maxTabWarnings: 3,
        showPublicLeaderboard: false,
        tie: 'hold',
        incomplete: 'hold',
      },
      posterVersion: null,
    });
    tx.create(db.doc('private/roster'), { teams: [] });
  });
  return { ok: true };
});

export const eventCommand = onCall({ ...opts, secrets: [hmacSecret] }, async (req) => {
  const uid = identity(req);
  const input = req.data;
  if (!input || typeof input.action !== 'string') {
    throw new HttpsError('invalid-argument', 'Missing action');
  }
  const pepper =
    (process.env.FUNCTIONS_EMULATOR === 'true' && (process.env.SERVER_HMAC_SECRET || 'fullhouse-emulator-hmac-secret')) ||
    hmacSecret.value();
  const bank = ['prepare', 'roster'].includes(input.action) ? await loadBank() : null;
  try {
    return await db.runTransaction(async (tx) => {
      const writes = [];
      const adapter = {
        get: async (p) => (await tx.get(db.doc(p))).data() ?? null,
        set: (p, v) => writes.push(() => tx.set(db.doc(p), v)),
        update: (p, v) => writes.push(() => tx.update(db.doc(p), v)),
        del: (p) => writes.push(() => tx.delete(db.doc(p))),
      };
      const result = await command(
        adapter,
        {
          uid,
          ip: req.rawRequest?.ip || uid,
          anonymous: req.auth.token.firebase?.sign_in_provider === 'anonymous',
        },
        input,
        bank,
        Date.now(),
        (v) => createHmac('sha256', pepper).update(String(v)).digest('hex')
      );
      writes.forEach((write) => write());
      return result;
    });
  } catch (e) {
    throw new HttpsError('failed-precondition', e.message);
  }
});

async function saveSlicedPoster(uid, imageBuffer, assignments) {
  const { tiles, width, height } = await slicePoster(imageBuffer);
  const version = randomUUID();
  const bucket = getStorage().bucket();
  const prefix = 'posters/' + version + '/';
  if (
    !Array.isArray(assignments) ||
    assignments.length !== 15 ||
    new Set(assignments).size !== 15 ||
    assignments.some((x) => !/^(T(0[1-9]|1[0-3])|F(0[1-9]|1[0-2]))$/.test(x))
  ) {
    throw new HttpsError('invalid-argument', 'Assign fifteen distinct tasks');
  }
  await bucket.file(prefix + 'master').save(imageBuffer, { contentType: 'image/png' });
  const manifest = await Promise.all(
    tiles.map(async ({ bytes, ...tile }, i) => {
      const path = prefix + tile.id + '.png';
      await bucket.file(path).save(bytes, { contentType: 'image/png' });
      return { ...tile, path, task: assignments[i] ?? null };
    })
  );
  await db.doc('posters/' + version).create({ version, width, height, tiles: manifest, uid, at: Date.now() });
  return { version, width, height };
}

export const publishPoster = onCall({ ...opts, memory: '1GiB', timeoutSeconds: 120 }, async (req) => {
  try {
    const uid = await admin(req);
    const encoded = req.data?.image;
    if (typeof encoded !== 'string' || encoded.length > 8000000) {
      throw new HttpsError('invalid-argument', 'Choose a PNG or JPEG under 6 MB');
    }
    const image = Buffer.from(encoded, 'base64');
    const DEFAULT_TASK_ASSIGNMENTS = [
      'T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08',
      'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07',
    ];
    const assignments = Array.isArray(req.data?.tasks) ? req.data.tasks : DEFAULT_TASK_ASSIGNMENTS;
    return await saveSlicedPoster(uid, image, assignments);
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', e?.message || 'Unable to publish poster');
  }
});

export const generateDefaultPoster = onCall({ ...opts, memory: '1GiB' }, async (req) => {
  try {
    const uid = await admin(req);
    const image = await createDefaultPosterBuffer();
    const DEFAULT_TASK_ASSIGNMENTS = [
      'T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08',
      'F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07',
    ];
    const assignments = Array.isArray(req.data?.tasks) ? req.data.tasks : DEFAULT_TASK_ASSIGNMENTS;
    const saved = await saveSlicedPoster(uid, image, assignments);
    await db.doc('private/config').set({ posterVersion: saved.version }, { merge: true });
    return saved;
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', e?.message || 'Unable to generate default poster');
  }
});

export const posterImage = onCall(opts, async (req) => {
  try {
    const uid = identity(req);
    const { version, tile, runId, team, sessionNonce } = req.data || {};
    const valid = (s) => typeof s === 'string' && /^[\w-]{1,100}$/.test(s);
    if (!valid(version) || !valid(tile)) throw new HttpsError('invalid-argument', 'Invalid image');
    const isAdmin = (await db.doc('staff/' + uid).get()).data()?.role === 'admin';
    if (!isAdmin) {
      if (!valid(runId) || !valid(team)) throw new HttpsError('permission-denied', 'Invalid scope');
      const base = 'runs/' + runId;
      const [ptr, run, lease, t] = await db.getAll(
        ...['event/current', base, base + '/leases/' + team, base + '/teams/' + team].map((p) => db.doc(p))
      );
      const leaseData = lease.data();
      const sessionMatches =
        !leaseData?.sessionHash ||
        (typeof sessionNonce === 'string' &&
          createHash('sha256').update(sessionNonce).digest('hex') === leaseData.sessionHash);
      if (
        ptr.data()?.runId !== runId ||
        run.data()?.posterVersion !== version ||
        leaseData?.uid !== uid ||
        !(leaseData?.until > Date.now()) ||
        !sessionMatches ||
        !(t.data()?.fragments?.includes(tile) || ['REVEAL', 'FINISHED'].includes(t.data()?.stage))
      ) {
        throw new HttpsError('permission-denied', 'Fragment unavailable');
      }
    }
    const poster = (await db.doc('posters/' + version).get()).data();
    if (!poster) throw new HttpsError('not-found', 'Poster unavailable');
    if (tile === 'manifest' && isAdmin) {
      return {
        version: poster.version,
        tiles: poster.tiles.map(({ id, row, col, hash: tileHash, task }) => ({
          id,
          row,
          col,
          hash: tileHash,
          task: task ?? null,
        })),
        width: poster.width,
        height: poster.height,
      };
    }
    const path = tile === 'master' && isAdmin ? 'posters/' + version + '/master' : poster.tiles.find((t) => t.id === tile)?.path;
    if (!path) throw new HttpsError('not-found', 'Tile unavailable');
    const [bytes] = await getStorage().bucket().file(path).download();
    return { image: bytes.toString('base64') };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('failed-precondition', e?.message || 'Unable to load poster image');
  }
});

export const getAdminBank = onCall(opts, async (req) => {
  await admin(req);
  const bank = await loadBank();
  return {
    sets: bank.sets,
    technical: bank.tasks.filter((t) => t.id.startsWith('T')),
    physical: bank.tasks.filter((t) => t.id.startsWith('F')),
    stations: STATIONS,
    unlockCodes: { '1': 'FISH9', '2': 'BEAR2', '3': 'KITE5' },
  };
});

export const inspectTeam = onCall(opts, async (req) => {
  await admin(req);
  const { runId, team } = req.data || {};
  if (typeof runId !== 'string' || typeof team !== 'string' || !/^[\w-]{1,100}$/.test(runId) || !/^[\w-]{1,100}$/.test(team)) {
    throw new HttpsError('invalid-argument', 'Valid runId and team ID required');
  }
  const [snap, snapRows, auditRows] = await Promise.all([
    db.doc(`runs/${runId}/teams/${team}`).get(),
    db.collection(`runs/${runId}/snapshots`).where('team', '==', team).get(),
    db.collection(`runs/${runId}/audit`).where('team', '==', team).get(),
  ]);
  if (!snap.exists) throw new HttpsError('not-found', 'Team workspace not found in active run');
  const snapshots = snapRows.docs
    .map((d) => {
      const data = d.data();
      return { id: data.id || d.id, team: data.team, label: data.label || 'Snapshot', at: data.at || 0, by: data.by || '' };
    })
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 20);
  const teamAudit = auditRows.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, 40);
  return { ...snap.data(), snapshots, teamAudit };
});

export const importRosterAndProvision = onCall({ ...opts, timeoutSeconds: 120 }, async (req) => {
  const uid = await admin(req);
  const rows = req.data?.teams;
  const resetPasswords = Boolean(req.data?.resetPasswords);
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) {
    throw new HttpsError('invalid-argument', 'Provide between 1 and 100 team rows');
  }
  const safeId = (s) => typeof s === 'string' && /^[\w-]{1,100}$/.test(s);
  const cleaned = rows.map((r, idx) => ({
    id: String(r.id || r.team_id || `FH${String(idx + 1).padStart(3, '0')}`).trim(),
    name: String(r.name || r.team_name || '').trim(),
    email: String(r.email || r.login_email || r.leader_email || '').trim().toLowerCase(),
    set: String(r.set || String((idx % 3) + 1)).trim(),
    members: Array.isArray(r.members) ? r.members.map((m) => String(m).trim()).filter(Boolean) : [],
    details: r.details && typeof r.details === 'object' ? r.details : {},
  }));
  if (
    !cleaned.every(
      (t) => safeId(t.id) && t.name.length > 0 && t.name.length <= 120 && /^\S+@\S+\.\S+$/.test(t.email) && ['1', '2', '3'].includes(t.set)
    ) ||
    new Set(cleaned.map((t) => t.id)).size !== cleaned.length ||
    new Set(cleaned.map((t) => t.email)).size !== cleaned.length
  ) {
    throw new HttpsError('invalid-argument', 'Duplicate or invalid team ID, team name, or login email detected');
  }

  const auth = getAuth();
  const credentials = [];
  const rosterTeams = [];
  for (const t of cleaned) {
    let user;
    let tempPassword = null;
    try {
      user = await auth.getUserByEmail(t.email);
      if (resetPasswords) {
        tempPassword = `FH-${t.id.toUpperCase()}-${randomInt(1000, 9999)}`;
        await auth.updateUser(user.uid, { password: tempPassword, displayName: t.name, emailVerified: true });
      } else {
        await auth.updateUser(user.uid, { displayName: t.name, emailVerified: true });
      }
    } catch {
      tempPassword = `FH-${t.id.toUpperCase()}-${randomInt(1000, 9999)}`;
      user = await auth.createUser({ email: t.email, password: tempPassword, displayName: t.name, emailVerified: true });
    }
    await db.doc(`teamAccounts/${user.uid}`).set({
      teamId: t.id,
      teamName: t.name,
      email: t.email,
      set: t.set,
      updatedAt: Date.now(),
    });
    rosterTeams.push({
      id: t.id,
      name: t.name,
      email: t.email,
      set: t.set,
      uid: user.uid,
      members: t.members,
      details: t.details,
    });
    credentials.push({ id: t.id, name: t.name, email: t.email, set: t.set, password: tempPassword || '(unchanged)' });
  }
  await db.doc('private/roster').set({ teams: rosterTeams, updatedAt: Date.now(), updatedBy: uid });
  await syncPreparedRunRoster(rosterTeams);
  await db.collection('adminAudit').doc(randomUUID()).set({
    uid,
    action: 'importRosterAndProvision',
    count: rosterTeams.length,
    at: Date.now(),
  });
  return { ok: true, count: rosterTeams.length, credentials };
});

async function syncPreparedRunRoster(rosterTeams) {
  const currentRunPtr = (await db.doc('event/current').get()).data();
  const runId = currentRunPtr?.runId;
  if (!runId) return;
  const runRef = db.doc(`runs/${runId}`);
  const runSnap = await runRef.get();
  if (!runSnap.exists) return;
  const run = runSnap.data();
  if (run.status !== 'PREPARED') return;

  const bankSnap = await db.doc(`runs/${runId}/private/bank`).get();
  const runBank = bankSnap.exists ? bankSnap.data() : await loadBank();
  const existingTeamsSnap = await db.collection(`runs/${runId}/teams`).get();
  const existingIds = new Set(existingTeamsSnap.docs.map((d) => d.id));
  const nextIds = new Set(rosterTeams.map((t) => t.id));
  const routes = generateBalancedStationRoutes(Math.max(1, rosterTeams.length));

  const batch = db.batch();
  batch.set(db.doc(`runs/${runId}/private/roster`), { teams: rosterTeams, updatedAt: Date.now() });
  rosterTeams.forEach((row, idx) => {
    if (!existingIds.has(row.id)) {
      const team = blankTeam(runId, { ...row, stationOrder: routes[idx] });
      batch.set(db.doc(`runs/${runId}/teams/${row.id}`), workspace(team, run, runBank));
      batch.set(db.doc(`runs/${runId}/standings/${row.id}`), standings(team));
    }
  });
  for (const oldId of existingIds) {
    if (!nextIds.has(oldId)) {
      batch.delete(db.doc(`runs/${runId}/teams/${oldId}`));
      batch.delete(db.doc(`runs/${runId}/standings/${oldId}`));
    }
  }
  await batch.commit();
}

export const manageRosterTeam = onCall({ ...opts, timeoutSeconds: 60 }, async (req) => {
  const uid = await admin(req);
  const { op, team, teamIds, forceActiveRun } = req.data || {};
  const safeId = (s) => typeof s === 'string' && /^[\w-]{1,100}$/.test(s);
  const auth = getAuth();
  const rosterRef = db.doc('private/roster');
  const rosterSnap = await rosterRef.get();
  const existing = Array.isArray(rosterSnap.data()?.teams) ? rosterSnap.data().teams : [];
  const currentRunPtr = (await db.doc('event/current').get()).data();
  const activeRun = currentRunPtr?.runId ? (await db.doc(`runs/${currentRunPtr.runId}`).get()).data() : null;
  const runIsActive = Boolean(activeRun && ['RUNNING', 'PAUSED'].includes(activeRun.status));

  if (op === 'upsert') {
    const t = team || {};
    const id = String(t.id || '').trim();
    const name = String(t.name || '').trim();
    const email = String(t.email || '').trim().toLowerCase();
    const set = String(t.set || '1').trim();
    const members = Array.isArray(t.members) ? t.members.map((m) => String(m).trim()).filter(Boolean) : [];
    const details = t.details && typeof t.details === 'object' ? t.details : {};
    if (!safeId(id) || !name || name.length > 120 || !/^\S+@\S+\.\S+$/.test(email) || !['1', '2', '3'].includes(set)) {
      throw new HttpsError('invalid-argument', 'Valid team ID, team name, login email, and Round 1 set (1–3) required');
    }
    const conflict = existing.find((x) => x.id !== id && (x.email === email || x.name.toLowerCase() === name.toLowerCase()));
    if (conflict) {
      throw new HttpsError('already-exists', `Another team (${conflict.id}) already uses that name or login email`);
    }
    const prev = existing.find((x) => x.id === id);
    let user;
    let tempPassword = null;
    try {
      if (prev?.uid) {
        user = await auth.updateUser(prev.uid, { email, displayName: name, emailVerified: true });
      } else {
        user = await auth.getUserByEmail(email);
        await auth.updateUser(user.uid, { displayName: name, emailVerified: true });
      }
    } catch {
      tempPassword = `FH-${id.toUpperCase()}-${randomInt(1000, 9999)}`;
      user = await auth.createUser({ email, password: tempPassword, displayName: name, emailVerified: true });
    }
    await db.doc(`teamAccounts/${user.uid}`).set({ teamId: id, teamName: name, email, set, updatedAt: Date.now() });
    const nextRow = { id, name, email, set, uid: user.uid, members, details };
    const nextRoster = prev ? existing.map((x) => (x.id === id ? nextRow : x)) : [...existing, nextRow];
    await rosterRef.set({ teams: nextRoster, updatedAt: Date.now(), updatedBy: uid });
    await syncPreparedRunRoster(nextRoster);
    await db.collection('adminAudit').doc(randomUUID()).set({
      uid,
      action: prev ? 'editTeam' : 'addTeam',
      team: id,
      at: Date.now(),
    });
    return { ok: true, team: nextRow, password: tempPassword };
  }

  if (op === 'delete') {
    const idsToDelete = Array.isArray(teamIds) ? teamIds.filter((x) => safeId(x)) : [];
    if (idsToDelete.length === 0) throw new HttpsError('invalid-argument', 'Select at least one team to delete');
    if (runIsActive && !forceActiveRun) {
      throw new HttpsError('failed-precondition', 'Active run in progress — confirm override to delete teams');
    }
    const idSet = new Set(idsToDelete);
    const toRemove = existing.filter((x) => idSet.has(x.id));
    for (const r of toRemove) {
      if (r.uid) {
        await db.doc(`teamAccounts/${r.uid}`).delete().catch(() => {});
        await auth.deleteUser(r.uid).catch(() => {});
      }
      if (currentRunPtr?.runId) {
        await db.doc(`runs/${currentRunPtr.runId}/leases/${r.id}`).delete().catch(() => {});
      }
    }
    const nextRoster = existing.filter((x) => !idSet.has(x.id));
    await rosterRef.set({ teams: nextRoster, updatedAt: Date.now(), updatedBy: uid });
    await syncPreparedRunRoster(nextRoster);
    await db.collection('adminAudit').doc(randomUUID()).set({
      uid,
      action: 'deleteTeams',
      teamIds: idsToDelete,
      at: Date.now(),
    });
    return { ok: true, deletedCount: toRemove.length, remainingCount: nextRoster.length };
  }

  throw new HttpsError('invalid-argument', 'Unsupported roster operation');
});

export const saveAdminBank = onCall({ ...opts, timeoutSeconds: 60 }, async (req) => {
  const uid = await admin(req);
  const { sets, technical, physical } = req.data || {};
  if (!sets || typeof sets !== 'object' || !Array.isArray(technical) || !Array.isArray(physical)) {
    throw new HttpsError('invalid-argument', 'Provide sets, technical, and physical task arrays');
  }
  for (const s of ['1', '2', '3']) {
    if (!Array.isArray(sets[s]) || sets[s].length < 5) {
      throw new HttpsError('invalid-argument', `Round 1 Set ${s} must contain 5 questions`);
    }
  }
  const tasks = [...technical, ...physical];
  const payload = { sets, tasks, updatedAt: Date.now(), updatedBy: uid };
  await db.doc('private/bank').set(payload);
  const current = (await db.doc('event/current').get()).data();
  if (current?.runId) {
    await db.doc(`runs/${current.runId}/private/bank`).set(payload);
  }
  await db.collection('adminAudit').doc(randomUUID()).set({
    uid,
    action: 'saveAdminBank',
    at: Date.now(),
  });
  return { ok: true };
});

export const manageVolunteer = onCall({ ...opts, timeoutSeconds: 60 }, async (req) => {
  const uid = await admin(req);
  const { op, staffUid, email, displayName, station, role, password } = req.data || {};
  const auth = getAuth();

  if (op === 'create') {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(displayName || 'Station Volunteer').trim();
    const cleanStation = String(station || '*').trim();
    const pw = String(password || `FullHouseVol#${randomInt(1000, 9999)}`);
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail) || pw.length < 6) {
      throw new HttpsError('invalid-argument', 'Valid email and password (6+ chars) required');
    }
    let user;
    try {
      user = await auth.getUserByEmail(cleanEmail);
      await auth.updateUser(user.uid, { password: pw, displayName: cleanName, disabled: false, emailVerified: true });
    } catch {
      user = await auth.createUser({ email: cleanEmail, password: pw, displayName: cleanName, emailVerified: true });
    }
    await db.doc(`staff/${user.uid}`).set({
      role: 'volunteer',
      displayName: cleanName,
      email: cleanEmail,
      station: cleanStation,
      updatedAt: Date.now(),
    });
    await db.collection('adminAudit').doc(randomUUID()).set({ uid, action: 'createVolunteer', targetUid: user.uid, at: Date.now() });
    return { ok: true, uid: user.uid, password: pw };
  }

  if (typeof staffUid !== 'string' || !staffUid || staffUid === uid) {
    throw new HttpsError('invalid-argument', 'Valid volunteer UID required');
  }
  const staffRef = db.doc(`staff/${staffUid}`);
  const prior = (await staffRef.get()).data();
  if (prior?.role === 'admin') {
    throw new HttpsError('permission-denied', 'Cannot modify administrator account here');
  }

  if (op === 'update') {
    const nextRole = role === 'disabled' ? 'disabled' : 'volunteer';
    const nextStation = String(station || prior?.station || '*').trim();
    const nextName = String(displayName || prior?.displayName || 'Volunteer').trim();
    await auth.updateUser(staffUid, { disabled: nextRole === 'disabled', displayName: nextName });
    if (nextRole === 'disabled') {
      await auth.revokeRefreshTokens(staffUid);
    }
    await staffRef.set(
      {
        role: nextRole,
        station: nextStation,
        displayName: nextName,
        email: prior?.email || '',
        updatedAt: Date.now(),
      },
      { merge: true }
    );
    await db.collection('adminAudit').doc(randomUUID()).set({ uid, action: 'updateVolunteer', targetUid: staffUid, role: nextRole, station: nextStation, at: Date.now() });
    return { ok: true };
  }

  if (op === 'revokeSession') {
    await auth.revokeRefreshTokens(staffUid);
    await db.collection('adminAudit').doc(randomUUID()).set({ uid, action: 'revokeVolunteerSession', targetUid: staffUid, at: Date.now() });
    return { ok: true };
  }

  if (op === 'resetPassword') {
    const pw = String(password || `FullHouseVol#${randomInt(1000, 9999)}`);
    if (pw.length < 6) throw new HttpsError('invalid-argument', 'Password must be at least 6 characters');
    await auth.updateUser(staffUid, { password: pw });
    await auth.revokeRefreshTokens(staffUid);
    await db.collection('adminAudit').doc(randomUUID()).set({ uid, action: 'resetVolunteerPassword', targetUid: staffUid, at: Date.now() });
    return { ok: true, password: pw };
  }

  if (op === 'delete') {
    await auth.revokeRefreshTokens(staffUid).catch(() => {});
    await auth.deleteUser(staffUid).catch(() => {});
    await staffRef.delete();
    await db.collection('adminAudit').doc(randomUUID()).set({ uid, action: 'deleteVolunteer', targetUid: staffUid, at: Date.now() });
    return { ok: true };
  }

  throw new HttpsError('invalid-argument', 'Unsupported volunteer operation');
});

function hashStr(v) {
  return createHash('sha256').update(String(v)).digest('hex');
}

function safeCodeEquals(a, b) {
  const ha = createHash('sha256').update(String(a || '')).digest();
  const hb = createHash('sha256').update(String(b || '')).digest();
  return timingSafeEqual(ha, hb);
}

export const manageAccessCode = onCall({ ...opts, timeoutSeconds: 60 }, async (req) => {
  const opId = 'ACC-' + randomUUID().slice(0, 6).toUpperCase();
  try {
    const uid = await admin(req);
    const { op, code, allowDuringRunning } = req.data || {};
    const ref = db.doc('private/accessCode');
    const snap = await ref.get();
    const now = Date.now();
    const existing = snap.exists ? snap.data() : { code: '2026', updatedAt: now, updatedBy: 'system', history: [] };

    if (op === 'get') {
      return {
        code: existing.code,
        updatedAt: existing.updatedAt || now,
        history: Array.isArray(existing.history) ? existing.history : [],
      };
    }

    const currentPtr = (await db.doc('event/current').get()).data();
    const activeRun = currentPtr?.runId ? (await db.doc(`runs/${currentPtr.runId}`).get()).data() : null;
    if (activeRun?.status === 'RUNNING' && !allowDuringRunning) {
      throw new HttpsError(
        'failed-precondition',
        'Cannot change the shared Event Access Code while the event is RUNNING without explicit confirmation.'
      );
    }

    let nextCode = '';
    if (op === 'generate') {
      nextCode = String(randomInt(1000, 9999));
    } else if (op === 'set') {
      nextCode = String(code || '').trim().toUpperCase();
      if (nextCode.length < 4 || nextCode.length > 16 || !/^[A-Z0-9-]+$/.test(nextCode)) {
        throw new HttpsError('invalid-argument', 'Access code must be 4–16 alphanumeric characters');
      }
    } else {
      throw new HttpsError('invalid-argument', 'Unsupported access code operation');
    }

    const history = [
      {
        action: op === 'generate' ? 'GENERATED' : 'CUSTOM_SET',
        code: nextCode,
        at: now,
        by: uid,
      },
      ...(Array.isArray(existing.history) ? existing.history : []),
    ].slice(0, 20);

    await ref.set({ code: nextCode, updatedAt: now, updatedBy: uid, history });
    await db.collection('adminAudit').doc(randomUUID()).set({
      uid,
      action: op === 'generate' ? 'generateAccessCode' : 'setAccessCode',
      at: now,
    });
    console.info(JSON.stringify({ opId, fn: 'manageAccessCode', op, uid, ok: true }));
    return { code: nextCode, updatedAt: now, history };
  } catch (err) {
    console.error(JSON.stringify({ opId, fn: 'manageAccessCode', code: err?.code || 'INTERNAL', message: err?.message || 'Error' }));
    if (err instanceof HttpsError) throw err;
    throw new HttpsError('internal', `Access code operation failed [${opId}]`);
  }
});

export const teamLogin = onCall({ ...opts, secrets: [hmacSecret], timeoutSeconds: 60 }, async (req) => {
  const opId = 'LOG-' + randomUUID().slice(0, 6).toUpperCase();
  try {
    const { email, accessCode, runId, sessionNonce } = req.data || {};
    const cleanedEmail = String(email || '').trim().toLowerCase();
    const cleanedCode = String(accessCode || '').trim().toUpperCase();
    const nonce = typeof sessionNonce === 'string' ? sessionNonce : '';

    if (!/^\S+@\S+\.\S+$/.test(cleanedEmail) || !cleanedCode) {
      throw new HttpsError('invalid-argument', 'Enter your registered team leader email and the event access code.');
    }
    if (nonce.length < 16 || nonce.length > 256) {
      throw new HttpsError('invalid-argument', 'Valid browser session identifier required.');
    }

    const pepper =
      (process.env.FUNCTIONS_EMULATOR === 'true' && (process.env.SERVER_HMAC_SECRET || 'fullhouse-emulator-hmac-secret')) ||
      hmacSecret.value();
    const ip = req.rawRequest?.ip || 'unknown';
    const rateKey = createHmac('sha256', pepper).update(`${ip}|${cleanedEmail}`).digest('hex');
    const limitRef = db.doc(`private/loginLimits/items/${rateKey}`);
    const now = Date.now();

    const limitSnap = await limitRef.get();
    const limitData = limitSnap.exists ? limitSnap.data() : null;
    if (limitData?.lockedUntil && limitData.lockedUntil > now) {
      const waitSec = Math.ceil((limitData.lockedUntil - now) / 1000);
      throw new HttpsError('resource-exhausted', `Too many failed login attempts. Try again in ${waitSec}s.`);
    }

    const [rosterSnap, codeSnap, ptrSnap] = await db.getAll(
      db.doc('private/roster'),
      db.doc('private/accessCode'),
      db.doc('event/current')
    );

    const storedCode = String(codeSnap.exists ? codeSnap.data()?.code || '2026' : '2026').trim().toUpperCase();
    const teams = Array.isArray(rosterSnap.data()?.teams) ? rosterSnap.data().teams : [];
    const teamRow = teams.find((t) => String(t.email || '').trim().toLowerCase() === cleanedEmail);

    const recordFailure = async (msg) => {
      const windowExpired = !limitData?.windowStart || now - limitData.windowStart > 300000;
      const count = (windowExpired ? 0 : limitData?.count || 0) + 1;
      const lockedUntil = count >= 6 ? now + 120000 : null;
      await limitRef.set({ windowStart: windowExpired ? now : limitData.windowStart, count, lockedUntil, updatedAt: now });
      throw new HttpsError('permission-denied', lockedUntil ? 'Too many incorrect attempts. Login temporarily locked for 2 minutes.' : msg);
    };

    if (!safeCodeEquals(cleanedCode, storedCode)) {
      await recordFailure('Invalid event access code.');
    }
    if (!teamRow) {
      await recordFailure('Team leader email not found in the registered 30-team roster.');
    }

    const targetRunId = (typeof runId === 'string' && runId) || ptrSnap.data()?.runId || null;
    if (!targetRunId) {
      throw new HttpsError('failed-precondition', 'No active competition run is prepared yet. Wait for the organizer to prepare the event.');
    }

    const auth = getAuth();
    let uid = teamRow.uid;
    if (!uid) {
      try {
        const u = await auth.getUserByEmail(cleanedEmail);
        uid = u.uid;
      } catch {
        const u = await auth.createUser({ email: cleanedEmail, displayName: teamRow.name, emailVerified: true });
        uid = u.uid;
      }
    }
    await db.doc(`teamAccounts/${uid}`).set(
      {
        teamId: teamRow.id,
        teamName: teamRow.name,
        email: cleanedEmail,
        set: String(teamRow.set || '1'),
        updatedAt: now,
      },
      { merge: true }
    );

    const customToken = await auth.createCustomToken(uid, { role: 'participant', teamId: teamRow.id });
    const sessionHash = hashStr(nonce);
    const base = `runs/${targetRunId}`;
    await db.runTransaction(async (tx) => {
      const runDoc = await tx.get(db.doc(base));
      if (!runDoc.exists) {
        throw new HttpsError('failed-precondition', 'Active event run not found.');
      }
      const run = runDoc.data();
      if (!['PREPARED', 'RUNNING', 'PAUSED', 'COMPLETED'].includes(run.status)) {
        throw new HttpsError('failed-precondition', 'This competition run is archived.');
      }
      const leaseRef = db.doc(`${base}/leases/${teamRow.id}`);
      const identRef = db.doc(`${base}/identities/${uid}`);
      const teamRef = db.doc(`${base}/teams/${teamRow.id}`);
      const runRosterRef = db.doc(`${base}/private/roster`);
      const runBankRef = db.doc(`${base}/private/bank`);
      const [leaseSnap, identSnap, teamSnap, runRosterSnap, runBankSnap] = await tx.getAll(
        leaseRef,
        identRef,
        teamRef,
        runRosterRef,
        runBankRef
      );
      const lease = leaseSnap.exists ? leaseSnap.data() : null;
      const otherLease = identSnap.exists ? identSnap.data() : null;

      if (!leaseAvailable(lease, uid, sessionHash, now)) {
        throw new HttpsError('already-exists', 'This team is already signed in on another device. Ask the admin to revoke the active session if needed.');
      }
      if (otherLease && otherLease.team !== teamRow.id && otherLease.until > now) {
        throw new HttpsError('already-exists', 'This device is bound to another team session.');
      }
      if (!teamSnap.exists) {
        if (run.status !== 'PREPARED') {
          throw new HttpsError('failed-precondition', 'Team workspace is not initialized in the active run.');
        }
        const existingRunTeams = Array.isArray(runRosterSnap.data()?.teams) ? runRosterSnap.data().teams : [];
        const routes = generateBalancedStationRoutes(existingRunTeams.length + 1);
        const routeOrder = routes[existingRunTeams.length];
        const freshTeam = blankTeam(targetRunId, { ...teamRow, stationOrder: routeOrder });
        const runBank = runBankSnap.exists ? runBankSnap.data() : await loadBank();
        tx.set(teamRef, workspace(freshTeam, run, runBank));
        tx.set(db.doc(`${base}/standings/${teamRow.id}`), standings(freshTeam));
        if (!existingRunTeams.some((x) => x.id === teamRow.id)) {
          tx.set(runRosterRef, { teams: [...existingRunTeams, teamRow], updatedAt: now });
        }
      }

      const until = now + (run.policy?.graceMs || 300000);
      tx.set(leaseRef, { uid, sessionHash, until, lastSeen: now, teamName: teamRow.name });
      tx.set(identRef, { team: teamRow.id, sessionHash, until });
      tx.set(db.doc(`${base}/audit/${randomUUID()}`), {
        action: 'teamLogin',
        uid,
        team: teamRow.id,
        at: now,
      });
    });

    await limitRef.delete().catch(() => {});
    console.info(JSON.stringify({ opId, fn: 'teamLogin', teamId: teamRow.id, runId: targetRunId, ok: true }));
    return { ok: true, customToken, teamId: teamRow.id, teamName: teamRow.name, runId: targetRunId };
  } catch (err) {
    console.error(JSON.stringify({ opId, fn: 'teamLogin', code: err?.code || 'INTERNAL', message: err?.message || 'Error' }));
    if (err instanceof HttpsError) throw err;
    throw new HttpsError('internal', `Team sign-in failed unexpectedly [${opId}]`);
  }
});
