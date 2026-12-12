# FULL HOUSE — Lovable Setup & Frontend Publishing Guide (Phases A, C & E)

Follow this guide to connect this repository to **Lovable**, wire your **public Firebase Web config** (no Supabase/Lovable Cloud!), verify in staging, and publish your live URL.

---

## Phase A: Connect This Repository to Lovable

Lovable works best with a clean Vite + React + TypeScript repository connected via GitHub:

1. Ensure your latest commit on branch **`feat/lovable-firebase-rebuild`** is pushed to GitHub (`git push -u origin feat/lovable-firebase-rebuild`), OR merge **`feat/lovable-firebase-rebuild`** into your Lovable-tracked branch only **after** you are ready to leave the Vercel/Supabase rollback intact on a tag/branch (for example, keep a `rollback-supabase-vercel` branch at commit `6b83fef`!).
2. Open [lovable.dev](https://lovable.dev/) and sign in with GitHub.
3. Click **Import from GitHub** / **Connect GitHub repository** (depending on your Lovable workspace UI) and select `FULL_HOUSE` (root or `client/` directory).
   - **Important note on project root:** In this repository, the React/Vite app lives in `client/` (`client/package.json`, `client/vite.config.ts`, `client/src/`). When configuring Lovable build/preview settings or importing via Lovable:
     - **Build command:** `npm --prefix client run build` (or run from `client/` working directory with `npm install && npm run build`)
     - **Output directory:** `client/dist`
     - **Do NOT enable Lovable Cloud / Lovable Supabase.** Tell Lovable explicitly if prompted: *"Use the existing Firebase SDK in `client/src/lib/firebase.ts`; do not add Lovable Cloud or Supabase."*
   - **If direct GitHub subfolder import isn't supported in your Lovable plan:** Create a blank React + Vite + Tailwind + TypeScript project in Lovable, connect it to a new/synced GitHub repo, copy the contents of `client/` (`package.json`, `index.html`, `vite.config.ts`, `public/`, `src/`), and push to that repo so Lovable syncs them cleanly.

---

## Phase C: Configure Public Firebase Environment Variables in Lovable

In your Lovable project **Settings -> Environment Variables** (used at Vite build time), add the public keys copied in [FIREBASE_SETUP_GUIDE.md](file:///c:/AWS_stuff/Full_House/FIREBASE_SETUP_GUIDE.md):

| Variable | Value | Secret? |
| :--- | :--- | :--- |
| `VITE_FIREBASE_API_KEY` | From Firebase Web App config | Public (Client OK) |
| `VITE_FIREBASE_AUTH_DOMAIN` | `<project-id>.firebaseapp.com` | Public |
| `VITE_FIREBASE_PROJECT_ID` | `<project-id>` | Public |
| `VITE_FIREBASE_STORAGE_BUCKET` | `<project-id>.firebasestorage.app` | Public |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Numeric sender ID | Public |
| `VITE_FIREBASE_APP_ID` | `1:...:web:...` | Public |
| `VITE_FIREBASE_REGION` | `asia-south1` | Public |
| `VITE_FIREBASE_APP_CHECK_SITE_KEY` | *(Optional reCAPTCHA v3 site key)* | Public |

Do **NOT** set `VITE_USE_FIREBASE_EMULATOR=true` in staging or production builds.  
Do **NOT** place `TEAM_ACCESS_CODE` or any Firebase Admin JSON keys anywhere in Lovable env vars.

### Firebase Auth Authorized Domains Check
After Lovable assigns your preview and published domains (e.g., `your-app.lovable.app` and any custom domain):
1. Open **Firebase Console -> Authentication -> Settings -> Authorized domains**.
2. Click **Add domain** and add your `.lovable.app` URL (and custom domain if configured) so email/password & anonymous auth succeed without domain errors.

---

## Phase E: Staging Preview, Production Publish & Verification

1. **Deploy Firebase backend first** using [FIREBASE_DEPLOYMENT_GUIDE.md](file:///c:/AWS_stuff/Full_House/FIREBASE_DEPLOYMENT_GUIDE.md) (rules, indexes, Storage rules, Cloud Functions, staff accounts).
2. In Lovable, click **Preview** / **Staging Publish** to test against a dedicated staging Firebase project first.
3. Open `<STAGING_URL>/admin` -> sign in -> import test teams -> click **Generate Canonical Default** (or upload your master poster) -> **Prepare New Event / Reset All Teams** -> **Start Event**.
4. Test with **at least two real phones** (one iPhone Safari + one Android Chrome):
   - Team login on Phone 1 works; Team login on Phone 2 with same team is rejected.
   - Participant Round 1 -> Round 2 (`T01`–`T10`) -> Admin Checkpoint 1 confirms -> Phone 1 updates automatically without reload.
   - Volunteer scans consecutive participant QR SVGs (`Request Verification QR` & `Enlarge QR`).
   - Checkpoint 2 -> single 4×4 matrix puzzle swap & submit -> Leaderboard awards 1st Winner & 2nd Runner-Up.
5. Once verified, click **Publish** in Lovable for your production URL (and bind custom domain if used).
6. Run one final **Prepare New Event / Reset All Teams** cleanly before participants enter **Seminar Hall A-001**!
