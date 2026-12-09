/**
 * Admin SDK Bootstrap Script for FULL HOUSE (Firebase Blaze: Auth + Firestore + Cloud Functions + Cloud Storage)
 * Provisions:
 *  - Event Administrator + Roaming Volunteer + 12 Station Volunteers (F01..F12) -> staff/{uid}
 *  - 30 Individual Team Email/Password Auth accounts (Option 1B, no shared 4-digit PIN) -> teamAccounts/{uid}
 *  - private/config defaults & private/roster
 *  - Exports gitignored functions/private/organizer-credentials.csv
 *
 * Usage (Firebase Emulator):
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *     node scripts/setup-accounts.mjs --project demo-fullhouse --seed-demo-roster
 */
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { brand } from '../model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fnRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
function getArg(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const projectId = getArg('project', process.env.GCLOUD_PROJECT || 'full-house-event-2026');
const adminEmail = getArg('admin-email', process.env.FH_ADMIN_EMAIL || 'admin@fullhouse.local');
const adminPassword = getArg('admin-password', process.env.FH_ADMIN_PASSWORD || 'FullHouseAdmin#2026');
const volPassword = getArg('vol-password', process.env.FH_VOL_PASSWORD || 'FullHouseVol#2026');
const seedDemoRoster = args.includes('--seed-demo-roster');

const isEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST);
initializeApp(isEmulator ? { projectId } : { credential: applicationDefault(), projectId });

const auth = getAuth();
const db = getFirestore();

async function ensureAuthUser(email, password, displayName) {
  let user;
  try {
    user = await auth.getUserByEmail(email);
    await auth.updateUser(user.uid, { password, displayName, emailVerified: true });
  } catch {
    user = await auth.createUser({ email, password, displayName, emailVerified: true });
  }
  return user;
}

async function ensureStaff(email, password, displayName, role, station = '*') {
  const user = await ensureAuthUser(email, password, displayName);
  await db.doc(`staff/${user.uid}`).set({ role, displayName, email, station, updatedAt: Date.now() });
  return { uid: user.uid, email, password, role, station };
}

const staffCreated = [];
staffCreated.push(await ensureStaff(adminEmail, adminPassword, 'Event Administrator', 'admin', '*'));
staffCreated.push(await ensureStaff('volunteer-roam@fullhouse.local', volPassword, 'Roaming Station Volunteer', 'volunteer', '*'));
const stations = ['Library', 'Sports', 'A001', 'SH1', 'A004', 'Cafeteria'];
for (const station of stations) {
  staffCreated.push(
    await ensureStaff(`vol-${station.toLowerCase()}@fullhouse.local`, volPassword, `${station} Station Volunteer`, 'volunteer', station)
  );
}

await db.doc('private/config').set(
  {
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
      maxAttempts: 150,
      tie: 'hold',
      incomplete: 'hold',
    },
  },
  { merge: true }
);

const teamCredRows = [];
const customRosterPath = path.join(fnRoot, 'private/roster.json');
let teamsToSeed = [];

if (fs.existsSync(customRosterPath)) {
  teamsToSeed = JSON.parse(fs.readFileSync(customRosterPath, 'utf8'));
} else if (seedDemoRoster) {
  teamsToSeed = Array.from({ length: 30 }, (_, idx) => {
    const n = idx + 1;
    const pad = String(n).padStart(2, '0');
    return {
      id: `team-${pad}`,
      name: `Team ${pad}`,
      email: `team${pad}@dbit.fullhouse`,
      set: String((idx % 3) + 1),
      members: [`Leader ${pad}`, `Member ${pad}B`],
    };
  });
}

if (teamsToSeed.length > 0) {
  const sanitizedRoster = [];
  for (const r of teamsToSeed) {
    const email = String(r.email || '').trim().toLowerCase();
    const pw = r.password || `FH-${String(r.id).toUpperCase()}-${randomInt(1000, 9999)}`;
    const u = await ensureAuthUser(email, pw, r.name);
    await db.doc(`teamAccounts/${u.uid}`).set({
      teamId: r.id,
      teamName: r.name,
      email,
      set: String(r.set || '1'),
      updatedAt: Date.now(),
    });
    sanitizedRoster.push({
      id: r.id,
      name: r.name,
      email,
      set: String(r.set || '1'),
      uid: u.uid,
      members: Array.isArray(r.members) ? r.members : [],
    });
    teamCredRows.push({ teamId: r.id, set: String(r.set || '1'), email, password: pw });
  }
  await db.doc('private/roster').set({ teams: sanitizedRoster, updatedAt: Date.now() });
} else {
  const rosterSnap = await db.doc('private/roster').get();
  if (!rosterSnap.exists) {
    await db.doc('private/roster').set({ teams: [] });
  }
}

const privateDir = path.join(fnRoot, 'private');
fs.mkdirSync(privateDir, { recursive: true });
const csvLines = [
  'ROLE,TEAM_ID,SET_OR_STATION,EMAIL,PASSWORD',
  ...staffCreated.map((s) => `${s.role},,${s.station},${s.email},${s.password}`),
  ...teamCredRows.map((t) => `team,${t.teamId},${t.set},${t.email},${t.password}`),
].join('\n');
fs.writeFileSync(path.join(privateDir, 'organizer-credentials.csv'), csvLines);

console.log(
  JSON.stringify(
    {
      ok: true,
      projectId,
      staffCount: staffCreated.length,
      teamAccountsProvisioned: teamCredRows.length,
      csvExport: 'firebase-staging/functions/private/organizer-credentials.csv',
    },
    null,
    2
  )
);
