import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fnRoot = path.resolve(__dirname, '..');
const stagingRoot = path.resolve(fnRoot, '..');
const repoRoot = path.resolve(stagingRoot, '..');
const clientReq = createRequire(path.join(repoRoot, 'client/package.json'));
const stagingReq = createRequire(path.join(stagingRoot, 'package.json'));

const { initializeApp, deleteApp } = clientReq('firebase/app');
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword, signOut } = clientReq('firebase/auth');
const { getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, updateDoc } = clientReq('firebase/firestore');
const { getFunctions, connectFunctionsEmulator, httpsCallable } = clientReq('firebase/functions');
const { chromium } = stagingReq('playwright-core');

function findChromeExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const localAppData = process.env.LOCALAPPDATA || '';
  const pwRoot = path.join(localAppData, 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    const dirs = fs.readdirSync(pwRoot).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const d of dirs) {
      const candidate = path.join(pwRoot, d, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error('Chromium binary not found');
}

const HOSTING_URL = 'http://127.0.0.1:5005';
const PROJECT_ID = 'demo-fullhouse';
const setsBank = JSON.parse(fs.readFileSync(path.join(fnRoot, 'private/sets.json'), 'utf8'));
const techBank = JSON.parse(fs.readFileSync(path.join(fnRoot, 'private/technical.json'), 'utf8'));
const csvRows = fs.readFileSync(path.join(fnRoot, 'private/organizer-credentials.csv'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => {
    const [role, teamId, setOrStation, email, password] = l.split(',');
    return { role, teamId, setOrStation, email, password };
  });

const adminCred = csvRows.find((r) => r.role === 'admin');
const roamVolCred = csvRows.find((r) => r.role === 'volunteer' && r.setOrStation === '*');
const f01VolCred = csvRows.find((r) => r.role === 'volunteer' && r.setOrStation === 'F01');
const f02VolCred = csvRows.find((r) => r.role === 'volunteer' && r.setOrStation === 'F02');
const team1Cred = csvRows.find((r) => r.teamId === 'team-01');
const team2Cred = csvRows.find((r) => r.teamId === 'team-02');
const team3Cred = csvRows.find((r) => r.teamId === 'team-03');
assert.ok(adminCred && roamVolCred && f01VolCred && f02VolCred && team1Cred && team2Cred && team3Cred);

function makeClient(name) {
  const app = initializeApp(
    {
      apiKey: 'demo-emulator-api-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      projectId: PROJECT_ID,
      storageBucket: `${PROJECT_ID}.appspot.com`,
      messagingSenderId: '000000000000',
      appId: '1:000000000000:web:emulator',
    },
    name
  );
  const auth = getAuth(app);
  const db = getFirestore(app);
  const fns = getFunctions(app, 'asia-south1');
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectFunctionsEmulator(fns, '127.0.0.1', 5001);
  const cmd = (payload) => httpsCallable(fns, 'eventCommand')({ requestId: `${Date.now()}_${Math.random().toString(36).slice(2)}`, ...payload }).then((r) => r.data);
  const posterImg = (payload) => httpsCallable(fns, 'posterImage')(payload).then((r) => r.data);
  const genPoster = () => httpsCallable(fns, 'generateDefaultPoster')({}).then((r) => r.data);
  return { app, auth, db, fns, cmd, posterImg, genPoster };
}

async function expectRejected(fn, label) {
  let failed = false;
  try {
    await fn();
  } catch {
    failed = true;
  }
  assert.ok(failed, `Expected rejection for: ${label}`);
}

console.log('\n=== PHASE 1: Blaze Cloud Functions Gen 2 + Cloud Storage + Default-Deny Rules Proof ===');
const adminC = makeClient('b-admin');
const t1C = makeClient('b-t1');
const t1DupC = makeClient('b-t1-dup');
const t2C = makeClient('b-t2');
const volC = makeClient('b-vol');
const anonC = makeClient('b-anon');

await signInWithEmailAndPassword(adminC.auth, adminCred.email, adminCred.password);
const posterRes = await adminC.genPoster();
assert.ok(posterRes.version);
await adminC.cmd({ action: 'selectPoster', version: posterRes.version });
const prepRes = await adminC.cmd({ action: 'prepare', confirm: true, runId: null });
const runId1 = prepRes.runId;
await adminC.cmd({ action: 'start', runId: runId1 });

const manifest = await adminC.posterImg({ version: posterRes.version, tile: 'manifest' });
assert.equal(manifest.tiles.length, 16);
assert.equal(new Set(manifest.tiles.map((t) => t.hash)).size, 16);
const masterImg = await adminC.posterImg({ version: posterRes.version, tile: 'master' });
assert.ok(masterImg.image && masterImg.image.length > 100);

// Default-deny Firestore checks
await signInWithEmailAndPassword(t1C.auth, team1Cred.email, team1Cred.password);
await expectRejected(() => getDoc(doc(anonC.db, 'runs', runId1, 'teams', 'team-01')), 'unauth read team-01');
await expectRejected(() => getDoc(doc(t1C.db, 'private', 'roster')), 'team read private/roster');
await expectRejected(() => getDoc(doc(t1C.db, 'posters', posterRes.version)), 'team read poster manifest');
await expectRejected(() => getDoc(doc(t1C.db, 'runs', runId1, 'private', 'bank')), 'team read run private/bank');
await expectRejected(() => setDoc(doc(t1C.db, 'event', 'current'), { status: 'PAUSED' }), 'team direct write event/current');
await expectRejected(() => updateDoc(doc(t1C.db, 'runs', runId1, 'teams', 'team-01'), { score: 999 }), 'team direct write score');

// Single active session via Option 1B Email/Password + sessionNonce
const t1Nonce = 'blaze-nonce-device-1-abcdef012345';
const login1 = await t1C.cmd({ action: 'login', runId: runId1, sessionNonce: t1Nonce });
assert.equal(login1.team, 'team-01');

await signInWithEmailAndPassword(t1DupC.auth, team1Cred.email, team1Cred.password);
const dupNonce = 'blaze-nonce-device-2-abcdef012345';
const dupRes = await t1DupC.cmd({ action: 'login', runId: runId1, sessionNonce: dupNonce });
assert.match(dupRes.error || '', /another device/i);
await expectRejected(
  () => t1DupC.cmd({ action: 'heartbeat', runId: runId1, team: 'team-01', sessionNonce: dupNonce }),
  'second device heartbeat bypass'
);
await signOut(t1DupC.auth);

// Refresh with same sessionNonce restores cleanly
const refreshRes = await t1C.cmd({ action: 'login', runId: runId1, sessionNonce: t1Nonce });
assert.equal(refreshRes.team, 'team-01');

// Poster fragment gated in Cloud Storage via posterImage callable
await expectRejected(
  () => t1C.posterImg({ version: posterRes.version, tile: manifest.tiles[0].id, runId: runId1, team: 'team-01', sessionNonce: t1Nonce }),
  'unearned poster fragment'
);

// Round 1 wrong retry + 5 clues + unlock + sequential T01..T10
const wrongR1 = await t1C.cmd({ action: 'answer', runId: runId1, team: 'team-01', task: 'Q1', answer: 'water', sessionNonce: t1Nonce });
assert.equal(wrongR1.correct, false);
assert.equal(wrongR1.retries, 1);

const set1Qs = setsBank['1'];
let unlockStr = '';
for (const q of set1Qs) {
  unlockStr += q.char;
  const r = await t1C.cmd({ action: 'answer', runId: runId1, team: 'team-01', task: q.id, answer: q.answers[0], sessionNonce: t1Nonce });
  assert.equal(r.correct, true);
  assert.equal(r.revealedChar, q.char);
}
const unlockRes = await t1C.cmd({ action: 'unlock', runId: runId1, team: 'team-01', answer: unlockStr, sessionNonce: t1Nonce });
assert.equal(unlockRes.stage, 'SEQUENTIAL');

// Skip T01 -> T03 rejected
await expectRejected(
  () => t1C.cmd({ action: 'answer', runId: runId1, team: 'team-01', task: 'T03', answer: techBank[2].answers[0], sessionNonce: t1Nonce }),
  'skip T01 to T03'
);

for (let i = 0; i < 10; i++) {
  const t = techBank[i];
  const r = await t1C.cmd({ action: 'answer', runId: runId1, team: 'team-01', task: t.id, answer: t.answers[0], sessionNonce: t1Nonce });
  assert.equal(r.correct, true);
}
const t1AfterCp1 = (await getDoc(doc(t1C.db, 'runs', runId1, 'teams', 'team-01'))).data();
assert.equal(t1AfterCp1.stage, 'CP1_WAIT');

// Earned fragment readable from Cloud Storage via posterImage, unearned still denied
const earnedTile = t1AfterCp1.fragments[0];
const tilePng = await t1C.posterImg({ version: posterRes.version, tile: earnedTile, runId: runId1, team: 'team-01', sessionNonce: t1Nonce });
assert.ok(tilePng.image && tilePng.image.length > 50);

// Admin confirms CP1 (set cp1ElimCount=29, cp2ElimCount=0 temporarily for 1-team Phase 1 fast-forward; 30-team split is unit-tested in competition.test.js)
await adminC.cmd({
  action: 'configure',
  policy: { graceMs: 300000, qrMs: 180000, taskPoints: 1, retryPenalty: 0, cp1ElimCount: 29, cp2ElimCount: 0, tabSwitchPenaltyPoints: 2, maxTabWarnings: 3, maxAttempts: 150, tie: 'team-id', incomplete: 'rank-last' },
});
const cp1Prev = await adminC.cmd({ action: 'preview', runId: runId1, number: 1 });
assert.equal(cp1Prev.blocked, false);
await adminC.cmd({ action: 'confirm', runId: runId1, number: 1, revision: cp1Prev.revision });

// Volunteer QR verification outcomes (UNAUTHORIZED station F02 -> APPROVED station F01 -> ALREADY_APPROVED)
const qrRes = await t1C.cmd({ action: 'qr', runId: runId1, team: 'team-01', task: 'F01', sessionNonce: t1Nonce });
await signInWithEmailAndPassword(volC.auth, f02VolCred.email, f02VolCred.password);
assert.equal((await volC.cmd({ action: 'scan', runId: runId1, token: qrRes.token })).outcome, 'UNAUTHORIZED');
await signInWithEmailAndPassword(volC.auth, f01VolCred.email, f01VolCred.password);
assert.equal((await volC.cmd({ action: 'scan', runId: runId1, token: qrRes.token })).outcome, 'APPROVED');
assert.equal((await volC.cmd({ action: 'scan', runId: runId1, token: qrRes.token })).outcome, 'ALREADY_APPROVED');

// CP2 Start + Independent Timer Freeze + Winner/Runner-Up
await adminC.cmd({ action: 'startCP2', runId: runId1 });
for (let i = 10; i < 13; i++) {
  await t1C.cmd({ action: 'answer', runId: runId1, team: 'team-01', task: techBank[i].id, answer: techBank[i].answers[0], sessionNonce: t1Nonce });
}
await signInWithEmailAndPassword(volC.auth, roamVolCred.email, roamVolCred.password);
for (let i = 2; i <= 12; i++) {
  const fId = `F${String(i).padStart(2, '0')}`;
  const q = await t1C.cmd({ action: 'qr', runId: runId1, team: 'team-01', task: fId, sessionNonce: t1Nonce });
  assert.equal((await volC.cmd({ action: 'scan', runId: runId1, token: q.token })).outcome, 'APPROVED');
}
const cp2Prev = await adminC.cmd({ action: 'preview', runId: runId1, number: 2 });
await adminC.cmd({ action: 'confirm', runId: runId1, number: 2, revision: cp2Prev.revision });

const orderedIds = manifest.tiles.map((t) => t.id);
const badOrder = [orderedIds[1], orderedIds[0], ...orderedIds.slice(2)];
await t1C.cmd({ action: 'board', runId: runId1, team: 'team-01', board: badOrder, revision: 0, sessionNonce: t1Nonce });
const badSub = await t1C.cmd({ action: 'submit', runId: runId1, team: 'team-01', revision: 1, sessionNonce: t1Nonce });
assert.equal(badSub.correct, false);

await t1C.cmd({ action: 'board', runId: runId1, team: 'team-01', board: orderedIds, revision: 1, sessionNonce: t1Nonce });
const win1 = await t1C.cmd({ action: 'submit', runId: runId1, team: 'team-01', revision: 2, sessionNonce: t1Nonce });
assert.equal(win1.correct, true);
assert.equal(win1.place, 1);

console.log('PHASE 1 PASSED! Cloud Functions Gen 2, Cloud Storage, Secret Manager HMAC, Option 1B auth, CP1/CP2 & Winner verified.');
await Promise.all([signOut(t1C.auth), signOut(volC.auth), signOut(adminC.auth)]);
await Promise.all([deleteApp(adminC.app), deleteApp(t1C.app), deleteApp(t1DupC.app), deleteApp(t2C.app), deleteApp(volC.app), deleteApp(anonC.app)]);

console.log('\n=== PHASE 2: Headless Chromium Blaze Hosted UI E2E & Mobile Viewport Check ===');
const browser = await chromium.launch({ executablePath: findChromeExecutable(), headless: true });
const pageErrors = [];
const consoleErrors = [];
const attachWatchers = (page, tag) => {
  page.on('pageerror', (err) => pageErrors.push(`[${tag}] pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[${tag}] console.error: ${msg.text()}`);
  });
};

const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const adminPage = await adminCtx.newPage();
attachWatchers(adminPage, 'admin');
await adminPage.goto(`${HOSTING_URL}/admin`, { waitUntil: 'domcontentloaded' });
await adminPage.fill('input[type="email"]', adminCred.email);
await adminPage.fill('input[type="password"]', adminCred.password);
await adminPage.click('button[type="submit"]');
await adminPage.waitForSelector('[data-testid="admin-monitor-toolbar"]', { timeout: 15000 });

for (const label of [
  'Checkpoints (1 & 2)',
  'Team Roster & Import',
  'Poster & 16 Fragments',
  'Volunteers & QR Scans',
  'Settings, CSV & Audits',
  'Live Team Monitor',
]) {
  await adminPage.locator('aside button', { hasText: label }).click();
  await adminPage.waitForTimeout(250);
}
await adminPage.locator('aside button', { hasText: 'Poster & 16 Fragments' }).click();
await adminPage.waitForSelector('img[alt*="Poster"]', { timeout: 15000 });
await adminPage.locator('aside button', { hasText: 'Live Team Monitor' }).click();

// Prepare Fresh Run #2 & Start Event
await adminPage.click('button:has-text("Prepare New Event")');
await adminPage.fill('input[placeholder*="RESET"]', 'RESET');
await adminPage.click('button:has-text("Confirm Reset & Prepare Run")');
await adminPage.waitForTimeout(1500);
await adminPage.click('button:has-text("Start Event")');
await adminPage.waitForSelector('button:has-text("Pause Event")', { timeout: 15000 });
console.log('Admin Prepare New Run + Start Event + All 6 Sidebar Tabs verified.');

// Participant Team 02 Option 1B login -> Reload -> Duplicate device blocked -> Round 1 -> T01 -> Cloud Storage Fragment
const p1Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p1Page = await p1Ctx.newPage();
attachWatchers(p1Page, 'team02-mobile');
await p1Page.goto(`${HOSTING_URL}/`, { waitUntil: 'domcontentloaded' });
await p1Page.click('button:has-text("Team Login")');
await p1Page.fill('#fh-leader-email', team2Cred.email);
await p1Page.fill('#fh-team-password', team2Cred.password);
await p1Page.click('button:has-text("Enter Competition Portal")');
await p1Page.waitForSelector('text=Team 02', { timeout: 15000 });
await p1Page.waitForSelector('text=Question 1 of 5', { timeout: 15000 });

await p1Page.reload({ waitUntil: 'domcontentloaded' });
await p1Page.waitForSelector('text=Question 1 of 5', { timeout: 15000 });
console.log('Team 02 Option 1B login + page refresh restoration verified.');

const p2Ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p2Page = await p2Ctx.newPage();
attachWatchers(p2Page, 'team02-dup');
await p2Page.goto(`${HOSTING_URL}/`, { waitUntil: 'domcontentloaded' });
await p2Page.click('button:has-text("Team Login")');
await p2Page.fill('#fh-leader-email', team2Cred.email);
await p2Page.fill('#fh-team-password', team2Cred.password);
await p2Page.click('button:has-text("Enter Competition Portal")');
await p2Page.waitForSelector('text=already signed in on another device', { timeout: 15000 });
await p2Ctx.close();
console.log('Second device simultaneous Team 02 rejection verified.');

const set2Qs = setsBank['2'];
await p1Page.fill('input[placeholder*="Type your answer"]', 'wrongguess');
await p1Page.click('button:has-text("Submit Answer")');
await p1Page.waitForSelector('text=Incorrect answer', { timeout: 10000 });

let unlockCode2 = '';
for (const q of set2Qs) {
  unlockCode2 += q.char;
  await p1Page.fill('input[placeholder*="Type your answer"]', q.answers[0]);
  await p1Page.click('button:has-text("Submit Answer")');
  await p1Page.waitForTimeout(350);
}
await p1Page.waitForSelector('input[aria-label="Five-character unlock code"]', { timeout: 15000 });
await p1Page.fill('input[aria-label="Five-character unlock code"]', unlockCode2);
await p1Page.click('button:has-text("Unlock Round 2")');
await p1Page.waitForSelector('text=Round 2 — BINGO MAYHEM', { timeout: 15000 });

await p1Page.click('button:has-text("T01")');
await p1Page.waitForSelector(`text=${techBank[0].title}`, { timeout: 10000 });
await p1Page.fill('input[placeholder*="Enter your answer"]', techBank[0].answers[0]);
await p1Page.click('button:has-text("Submit Answer")');
await p1Page.waitForSelector('img[alt*="Poster"], img[alt*="fragment"]', { timeout: 15000 });
console.log('Team 02 Round 1 retry + 5 clues + Unlock + T01 + Cloud Storage Fragment reveal verified.');

const volCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
const volPage = await volCtx.newPage();
attachWatchers(volPage, 'volunteer-mobile');
await volPage.goto(`${HOSTING_URL}/volunteer`, { waitUntil: 'domcontentloaded' });
await volPage.fill('input[type="email"]', roamVolCred.email);
await volPage.fill('input[type="password"]', roamVolCred.password);
await volPage.click('button[type="submit"]');
await volPage.waitForSelector('text=Scanner-Only Mode', { timeout: 15000 });
await volCtx.close();

const lbCtx = await browser.newContext({ viewport: { width: 320, height: 568 } });
const lbPage = await lbCtx.newPage();
attachWatchers(lbPage, 'leaderboard-320');
for (const route of ['/', '/leaderboard', '/volunteer', '/admin']) {
  for (const vp of [{ width: 320, height: 568 }, { width: 375, height: 812 }, { width: 430, height: 932 }]) {
    await lbPage.setViewportSize(vp);
    await lbPage.goto(`${HOSTING_URL}${route}`, { waitUntil: 'domcontentloaded' });
    await lbPage.waitForTimeout(300);
    const overflow = await lbPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.ok(!overflow, `Horizontal overflow at ${vp.width}px on ${route}`);
  }
}
await lbCtx.close();
await p1Ctx.close();
await adminCtx.close();
await browser.close();

assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join(' | ')}`);
assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join(' | ')}`);
console.log('\nALL BLAZE CLOUD FUNCTIONS, STORAGE, SECURITY & CHROMIUM E2E CHECKS PASSED WITH ZERO ERRORS!');
