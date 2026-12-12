# FULL HOUSE — Firebase Blaze Deployment Guide (`full-house-event-2026`)

> [!IMPORTANT]
> Remote verification of `full-house-event-2026` could not be completed automatically from this session because the local Firebase CLI OAuth token returned `Authentication Error: Your credentials are no longer valid. Please run firebase login --reauth` and no `.firebaserc` file was bound yet. Follow Steps 1–4 below before live deployment.

## 1. Verify Blaze Billing & Link Project
1. Re-authenticate Firebase CLI locally:
   ```bash
   firebase login --reauth
   ```
2. Open [Firebase Console](https://console.firebase.google.com/project/full-house-event-2026/overview) and confirm the plan badge reads **Blaze (Pay as you go)** linked to an active Google Cloud Billing account (Project ID: `full-house-event-2026`).
3. Create `firebase-staging/.firebaserc` (gitignored):
   ```json
   {
     "projects": {
       "default": "full-house-event-2026"
     }
   }
   ```
4. Enable **Firebase Authentication** (`Email/Password` provider), **Cloud Firestore** (`asia-south1`), **Cloud Storage** (`asia-south1`), and **Secret Manager API** in Google Cloud Console.

## 2. Configure Required Secret Manager Secret
> `TEAM_ACCESS_CODE` is obsolete and must **not** be recreated. Only `SERVER_HMAC_SECRET` is required.

```bash
cd firebase-staging
firebase functions:secrets:set SERVER_HMAC_SECRET --project full-house-event-2026
```

## 3. Deploy Backend Services (`asia-south1`)
```bash
cd firebase-staging
npm --prefix functions install
firebase deploy --only firestore:rules,firestore:indexes,storage,functions --project full-house-event-2026
```
Confirm all 6 Gen 2 functions deploy to `asia-south1`:
- `claimInitialAdmin`, `setupStaging`, `eventCommand`, `publishPoster`, `generateDefaultPoster`, `posterImage`.

## 4. Provision Accounts & Seed Initial Run
Using an outside-repo Google Cloud Service Account JSON:
```bash
set GOOGLE_APPLICATION_CREDENTIALS=C:\path\outside-repo\service-account.json
node firebase-staging/functions/scripts/setup-accounts.mjs --project full-house-event-2026 --seed-demo-roster
```
Credentials are written strictly locally to gitignored `firebase-staging/functions/private/organizer-credentials.csv`.

## 5. Frontend Deployment (Vercel)
The React/Vite frontend in `client/` is hosted directly on **Vercel** via the existing GitHub repository (see [VERCEL_DEPLOYMENT.md](VERCEL_DEPLOYMENT.md)). Configure **only public Firebase Web SDK** environment variables (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID=full-house-event-2026-8f7b6`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_REGION=asia-south1`) on a **Preview Deployment** first, and add the Vercel domain to **Firebase Authentication → Settings → Authorized domains**. Never put Admin SDK credentials or `SERVER_HMAC_SECRET` in Vercel env vars.
