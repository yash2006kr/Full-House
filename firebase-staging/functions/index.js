import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { createHash, createHmac, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { command } from './commands.js';
import { createDefaultPosterBuffer, slicePoster } from './poster.js';
import { brand, STATIONS } from './model.js';

initializeApp();
const db = getFirestore();
const hmacSecret = defineSecret('SERVER_HMAC_SECRET');
const opts = {
  region: 'asia-south1',
  maxInstances: 10,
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

export const publishPoster = onCall({ ...opts, memory: '1GiB' }, async (req) => {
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
  const snap = await db.doc(`runs/${runId}/teams/${team}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Team workspace not found in active run');
  return snap.data();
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
  await db.collection('adminAudit').doc(randomUUID()).set({
    uid,
    action: 'importRosterAndProvision',
    count: rosterTeams.length,
    at: Date.now(),
  });
  return { ok: true, count: rosterTeams.length, credentials };
});
