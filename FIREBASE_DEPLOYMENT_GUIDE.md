# FULL HOUSE — Firebase Backend Deployment & Account Seeding Guide (Phase D)

This guide covers installing dependencies, deploying Firestore rules/indexes, Storage rules, and Cloud Functions v2, plus seeding Admin/Volunteer staff accounts and your 30-team roster.

---

## 1. Prerequisites

- Node.js **22.x** installed (`node --version`) matching `"engines": { "node": "22" }` in [firebase-staging/functions/package.json](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/package.json).
- Firebase project configured with **Blaze Plan**, **Authentication** (Email/Password + Anonymous), **Firestore (`asia-south1`)**, **Storage**, and secret `TEAM_ACCESS_CODE` set (see [FIREBASE_SETUP_GUIDE.md](file:///c:/AWS_stuff/Full_House/FIREBASE_SETUP_GUIDE.md)).

---

## 2. Verify CLI Auth & Active Project

Run every Firebase CLI command with `npx -y firebase-tools@latest`:

```bash
npx -y firebase-tools@latest --version
npx -y firebase-tools@latest login
cd firebase-staging
npx -y firebase-tools@latest use <YOUR_PROJECT_ID>
```

---

## 3. Install Cloud Functions Dependencies & Verify Private Question Bank

> **Solution Sets Out of Git:** To keep private answer keys (`sets.json`, `technical.json`, `physical.json`) out of Git history, [firebase-staging/.gitignore](file:///c:/AWS_stuff/Full_House/firebase-staging/.gitignore) excludes `firebase-staging/functions/private/`. Before deploying Cloud Functions from a clean Git clone, make sure `firebase-staging/functions/private/sets.json`, `technical.json`, and `physical.json` are present locally in `firebase-staging/functions/private/` (they are already present in this workspace and uploaded cleanly during `firebase deploy --only functions`).

```bash
npm --prefix firebase-staging/functions install
```

Run the backend verification suite before deploying:

```bash
npm --prefix firebase-staging/functions test
```

All 5 tests in `firebase-staging/functions/test/competition.test.js` must pass.

---

## 4. Deploy Security Rules, Indexes, Storage Rules & Functions

Deploy Firestore rules, Firestore composite indexes, Storage rules, and all 6 Cloud Functions (`claimInitialAdmin`, `eventCommand`, `generateDefaultPoster`, `posterImage`, `publishPoster`, `setupStaging`) from inside `firebase-staging/`:

```bash
cd firebase-staging
npx -y firebase-tools@latest deploy --only firestore:rules,firestore:indexes,storage,functions
```

> **Note:** On first Cloud Functions deploy in a brand-new project, Firebase may prompt you to confirm enabling Google Cloud Artifact Registry, Cloud Build, and Eventarc APIs and granting secret access (`TEAM_ACCESS_CODE`) to the Functions service account. Type `y` to approve.

---

## 5. Seed Organizer Admin & Volunteer Staff Accounts

You have two supported paths to create staff users safely on Firebase Auth + `staff/{uid}`:

### Option A — Admin SDK Script (Recommended)
1. Download a **temporary** Firebase Service Account private key JSON from **Firebase Console -> Project Settings -> Service accounts -> Generate new private key**. Store it outside the Git repo (never commit it!).
2. Run [setup-accounts.mjs](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/scripts/setup-accounts.mjs):

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\outside-repo-service-account.json"
node firebase-staging/functions/scripts/setup-accounts.mjs --project <YOUR_PROJECT_ID> --admin-email "organizer@dbit.edu" --admin-password "<STRONG_ADMIN_PW>" --vol-password "<STRONG_VOL_PW>"
```

This creates:
- 1 Admin user (`role: "admin"`, `station: "*"`)
- 1 Roaming Volunteer (`volunteer-roam@fullhouse.local`, `station: "*"`)
- 12 Station Volunteers (`vol-f01@fullhouse.local` .. `vol-f12@fullhouse.local`, `station: "F01"`..`"F12"`)
- `private/config` defaults (`brand` with `Seminar Hall A-001`, `10 December 2026 | 10:00 AM – 01:00 PM IST`, `AWS STUDENT BUILDERS GROUP`, and `policy`)

Delete the downloaded service account JSON once seeding finishes.

### Option B — Browser Admin Bootstrap (Zero Service Account File)
1. In **Firebase Console -> Authentication -> Users**, click **Add user** and create an Admin email/password account.
2. Open your published `/admin` portal, sign in with that user, and call `claimInitialAdmin` via the Admin setup flow (only works once when zero `admin` documents exist in `staff`).

---

## 6. Seed Your 30 Registered Teams & Prepare Competition Run

1. Sign in at `<YOUR_APP_URL>/admin` using your Admin account.
2. Go to **Team Roster & Import** and upload your CSV/XLSX roster (all 30 teams with unique IDs, names, leader emails, and Round 1 question set `1`, `2`, or `3`), **or** paste CSV rows (`Team Name,leader@email,1`).
3. Go to **Poster & 16 Fragments**, upload your official event mystery poster image (`Upload Master Poster`) — or click **Generate Canonical Default** for rehearsal — and confirm all **16/16 unique tiles** preview cleanly without errors.
4. Click **Prepare New Event / Reset All Teams**, type `RESET`, and confirm. Every team starts cleanly in Round 1 (`UNLOCK`) with a fresh `runId`.

---

## 7. Optional: Deploy Frontend Directly to Firebase Hosting

If you also want to serve the built SPA from Firebase Hosting alongside or instead of Lovable:

```bash
npm --prefix client run build
cd firebase-staging
npx -y firebase-tools@latest deploy --only hosting
```

`firebase-staging/firebase.json` is already configured with `"public": "../client/dist"` and SPA rewrite `** -> /index.html`.
