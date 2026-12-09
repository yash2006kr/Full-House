# FULL HOUSE — Firebase Setup Guide (Phase B)

Follow these step-by-step instructions to create and configure your Firebase project before deploying backend functions or connecting the frontend.

> **Important:** Nothing has been deployed to a live remote Firebase project by this repository yet. All tests so far ran locally against Node and the Firebase Emulator Suite. Run the steps below on your Firebase account when ready for staging or live production.

---

## Step 1: Create the Firebase Project

1. Open [Firebase Console](https://console.firebase.google.com/) and sign in with your organizer Google account.
2. Click **Create a project** (or **Add project**).
3. Enter a project name such as `full-house-event-2026` (note your globally unique Project ID, e.g., `full-house-event-2026`).
4. Disable Google Analytics if not needed (recommended for simplicity during a single-day college event), then click **Create project**.
5. **Upgrade Billing Plan to Blaze (Pay-as-you-go):** Cloud Functions v2 (`nodejs22`) and Secret Manager require the **Blaze plan** (there is a generous free tier, and a 30-team 3-hour event typically costs negligible cents, though you can also set a Rs. 500 / \$5 budget alert in Google Cloud Billing). Click **Upgrade** in the bottom-left sidebar of Firebase Console.

---

## Step 2: Register the Web Application

1. On the Firebase Project Overview page, click the **Web (`</>`)** icon.
2. Enter nickname `FULL HOUSE Web App` (you do not have to enable Firebase Hosting right here unless you want Firebase Hosting instead of/alongside Lovable).
3. Click **Register app**.
4. Copy the generated `firebaseConfig` fields — you will need these **public** values for Lovable / `client/.env`:
   - `apiKey` -> `VITE_FIREBASE_API_KEY`
   - `authDomain` -> `VITE_FIREBASE_AUTH_DOMAIN`
   - `projectId` -> `VITE_FIREBASE_PROJECT_ID`
   - `storageBucket` -> `VITE_FIREBASE_STORAGE_BUCKET`
   - `messagingSenderId` -> `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `appId` -> `VITE_FIREBASE_APP_ID`
5. Never place Firebase Admin service account JSON files or `TEAM_ACCESS_CODE` inside any `VITE_*` variable.

---

## Step 3: Enable Firebase Authentication Providers

1. In Firebase Console left menu, go to **Build -> Authentication** and click **Get started**.
2. Open the **Sign-in method** tab and enable BOTH providers:
   - **Email/Password**: Toggle **Enable** -> **Save** (used strictly for Organizers/Admins and Station/Roaming Volunteers).
   - **Anonymous**: Toggle **Enable** -> **Save** (used strictly for Participant team login combined with server-side team email, shared 4-digit access PIN verification, and per-run atomic lease lock).

---

## Step 4: Create Cloud Firestore Database (Region Near India)

1. Go to **Build -> Firestore Database** -> **Create database**.
2. Choose **Standard edition**.
3. Select Location: **`asia-south1 (Mumbai)`** (matches Cloud Functions region `asia-south1` defined in `firebase-staging/functions/index.js` for lowest latency in Bengaluru / India).
4. Start in **Production mode** -> **Create**.

---

## Step 5: Enable Cloud Storage

1. Go to **Build -> Storage** -> **Get started**.
2. Keep the same location (**`asia-south1 (Mumbai)`** or default multi-region compatible with your Firestore/Functions project) -> **Done**.

---

## Step 6: Configure Secret Manager (`TEAM_ACCESS_CODE`)

The shared 4-digit participant team PIN is read on the server via `defineSecret('TEAM_ACCESS_CODE')` in [firebase-staging/functions/index.js](file:///c:/AWS_stuff/Full_House/firebase-staging/functions/index.js).

Using the Firebase CLI (`npx -y firebase-tools@latest`), log in and store the secret:

```bash
npx -y firebase-tools@latest login
npx -y firebase-tools@latest use <YOUR_PROJECT_ID> --alias staging
npx -y firebase-tools@latest functions:secrets:set TEAM_ACCESS_CODE
```

When prompted, type your 4-digit event code (for example `1225` or the day-of-event code chosen by organizers) and press **Enter**. Do **not** put this 4-digit PIN inside any frontend file.

---

## Step 7: Optional Firebase App Check (Recommended Before Live Event)

1. Go to **Build -> App Check** -> **Apps** -> select your Web App.
2. Register **reCAPTCHA v3** (or **reCAPTCHA Enterprise**) using a site key created in Google Cloud / reCAPTCHA Admin for your Lovable & Firebase Hosting domains.
3. Paste the public reCAPTCHA **Site Key** into `VITE_FIREBASE_APP_CHECK_SITE_KEY` in Lovable.
4. Keep **Enforce** OFF during initial smoke testing, then toggle **Enforce** ON for Cloud Functions once verified.

---

## Step 8: Authenticate Firebase CLI & Initialize `.firebaserc`

From the `firebase-staging/` directory:

```bash
cd firebase-staging
cp .firebaserc.example .firebaserc
```

Edit `.firebaserc` to replace `YOUR_DEDICATED_STAGING_PROJECT_ID` with your actual Firebase Project ID, or run:

```bash
npx -y firebase-tools@latest use <YOUR_PROJECT_ID> --add
```
