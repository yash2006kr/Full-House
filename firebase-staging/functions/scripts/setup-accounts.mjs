/**
 * Admin SDK Bootstrap Script for FULL HOUSE (Emulator or Firebase Staging/Production)
 * Creates Firebase Auth users (Admin + Roaming/Station Volunteers), staff/{uid} role docs,
 * private/config defaults, and a sample/real roster if requested.
 *
 * Usage:
 *   # Against local Firebase Emulators:
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
 *     node scripts/setup-accounts.mjs --project full-house-staging
 */
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { brand } from '../model.js';

const args = process.argv.slice(2);
function getArg(name, fallback = '') {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
}

const projectId = getArg('project', process.env.GCLOUD_PROJECT || 'full-house-staging');
const adminEmail = getArg('admin-email', process.env.FH_ADMIN_EMAIL || 'admin@fullhouse.local');
const adminPassword = getArg('admin-password', process.env.FH_ADMIN_PASSWORD || 'FullHouseAdmin#2026');
const volPassword = getArg('vol-password', process.env.FH_VOL_PASSWORD || 'FullHouseVol#2026');
const seedDemoRoster = args.includes('--seed-demo-roster');

const isEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST);
initializeApp(isEmulator ? { projectId } : { credential: applicationDefault(), projectId });

const auth = getAuth();
const db = getFirestore();

async function ensureUser(email, password, displayName, role, station = '*') {
  let user;
  try {
    user = await auth.getUserByEmail(email);
    await auth.updateUser(user.uid, { password, displayName });
  } catch {
    user = await auth.createUser({ email, password, displayName, emailVerified: true });
  }
  await db.doc(`staff/${user.uid}`).set({ role, displayName, email, station, updatedAt: Date.now() });
  return { uid: user.uid, email, role, station };
}

const staffCreated = [];
staffCreated.push(await ensureUser(adminEmail, adminPassword, 'Event Administrator', 'admin', '*'));
staffCreated.push(await ensureUser('volunteer-roam@fullhouse.local', volPassword, 'Roaming Station Volunteer', 'volunteer', '*'));
for (let i = 1; i <= 12; i++) {
  const code = `F${String(i).padStart(2, '0')}`;
  staffCreated.push(
    await ensureUser(`vol-${code.toLowerCase()}@fullhouse.local`, volPassword, `Station ${code} Volunteer`, 'volunteer', code)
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
      tie: 'hold',
      incomplete: 'hold',
    },
  },
  { merge: true }
);

if (seedDemoRoster) {
  const demoTeams = Array.from({ length: 30 }, (_, idx) => {
    const n = idx + 1;
    return {
      id: `team-${String(n).padStart(2, '0')}`,
      name: `Team ${String(n).padStart(2, '0')}`,
      email: `team${String(n).padStart(2, '0')}@dbit.edu`,
      set: String((idx % 3) + 1),
      members: [`Leader ${n}`, `Member ${n}B`],
    };
  });
  await db.doc('private/roster').set({ teams: demoTeams });
  console.log(`Seeded 30 sample teams into private/roster`);
} else {
  const rosterSnap = await db.doc('private/roster').get();
  if (!rosterSnap.exists) {
    await db.doc('private/roster').set({ teams: [] });
  }
}

console.log(JSON.stringify({ ok: true, projectId, staffCount: staffCreated.length }, null, 2));
