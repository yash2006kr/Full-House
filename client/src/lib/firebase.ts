import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserSessionPersistence,
  connectAuthEmulator,
  getAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() || '',
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() || '',
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() || '',
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() || '',
  messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() || '',
  appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() || '',
};

const FUNCTIONS_REGION = (import.meta.env.VITE_FIREBASE_REGION as string | undefined)?.trim() || 'asia-south1';
const USE_EMULATOR = (import.meta.env.VITE_USE_FIREBASE_EMULATOR as string | undefined)?.trim() === 'true';
const APP_CHECK_KEY = (import.meta.env.VITE_FIREBASE_APP_CHECK_SITE_KEY as string | undefined)?.trim() || '';

export function isFirebaseConfigured(): boolean {
  if (USE_EMULATOR) return Boolean(firebaseConfig.projectId || 'full-house-staging');
  return Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId);
}

let appInst: FirebaseApp | null = null;
let authInst: Auth | null = null;
let dbInst: Firestore | null = null;
let fnInst: Functions | null = null;
let initialized = false;

function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  if (!isFirebaseConfigured()) return;

  const cfg = USE_EMULATOR && !firebaseConfig.apiKey
    ? {
        apiKey: 'demo-emulator-api-key',
        authDomain: `${firebaseConfig.projectId || 'full-house-staging'}.firebaseapp.com`,
        projectId: firebaseConfig.projectId || 'full-house-staging',
        storageBucket: `${firebaseConfig.projectId || 'full-house-staging'}.appspot.com`,
        messagingSenderId: '000000000000',
        appId: '1:000000000000:web:emulator',
      }
    : firebaseConfig;

  appInst = initializeApp(cfg);
  if (APP_CHECK_KEY && typeof window !== 'undefined' && !USE_EMULATOR) {
    initializeAppCheck(appInst, {
      provider: new ReCaptchaV3Provider(APP_CHECK_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  }

  authInst = getAuth(appInst);
  void setPersistence(authInst, browserSessionPersistence).catch(() => {});

  dbInst = getFirestore(appInst);
  fnInst = getFunctions(appInst, FUNCTIONS_REGION);

  if (USE_EMULATOR && typeof window !== 'undefined') {
    const host = window.location.hostname || '127.0.0.1';
    connectAuthEmulator(authInst, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(dbInst, host, 8080);
    connectFunctionsEmulator(fnInst, host, 5001);
  }
}

export function getFirebaseAuth(): Auth | null {
  ensureInitialized();
  return authInst;
}

export function getFirestoreDb(): Firestore | null {
  ensureInitialized();
  return dbInst;
}

export function getFirebaseFunctions(): Functions | null {
  ensureInitialized();
  return fnInst;
}

export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

const SESSION_NONCE_KEY = 'fh_blaze_session_nonce';

export function getTeamSessionNonce(): string | null {
  try {
    const val = sessionStorage.getItem(SESSION_NONCE_KEY);
    return val && val.length >= 16 ? val : null;
  } catch {
    return null;
  }
}

export function createTeamSessionNonce(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    sessionStorage.setItem(SESSION_NONCE_KEY, nonce);
  } catch {
    // ignore storage errors
  }
  return nonce;
}

export function clearTeamSessionNonce(): void {
  try {
    sessionStorage.removeItem(SESSION_NONCE_KEY);
  } catch {
    // ignore
  }
}

export class FunctionCallError extends Error {
  code: string;
  constructor(message: string, code = 'FUNCTION_ERROR') {
    super(message);
    this.code = code;
  }
}

function normalizeCallableError(err: unknown, contextLabel = 'Operation'): FunctionCallError {
  const opId = `OP-${Date.now().toString(36).slice(-5).toUpperCase()}`;
  if (err && typeof err === 'object') {
    const rec = err as { message?: string; code?: string; details?: unknown };
    const code = rec.code || 'FUNCTION_ERROR';
    let cleanMsg = (rec.message || '').replace(/^FirebaseError:\s*/i, '').trim();
    const isGenericInternal =
      !cleanMsg || cleanMsg.toLowerCase() === 'internal' || /^internal\s*\[\d+\]$/i.test(cleanMsg);
    if (code === 'functions/unauthenticated' || code === 'unauthenticated') {
      cleanMsg = `${contextLabel} failed: authentication required [${opId}]`;
    } else if (code === 'functions/permission-denied' || code === 'permission-denied') {
      cleanMsg = `${contextLabel} failed: administrator permission denied [${opId}]`;
    } else if (code === 'functions/not-found' || code === 'not-found') {
      cleanMsg = `${contextLabel} failed: requested backend function or resource unavailable — deploy Cloud Functions if recently added [${opId}]`;
    } else if (code === 'functions/deadline-exceeded' || code === 'deadline-exceeded') {
      cleanMsg = `${contextLabel} timed out — please retry [${opId}]`;
    } else if (isGenericInternal) {
      cleanMsg = `${contextLabel} failed: Cloud Run service error or network interruption [${opId}]`;
    } else {
      cleanMsg = `${contextLabel}: ${cleanMsg} [${opId}]`;
    }
    return new FunctionCallError(cleanMsg, code);
  }
  return new FunctionCallError(`${contextLabel} failed unexpectedly [${opId}]`);
}

export async function callCommand<T = Record<string, unknown>>(payload: Record<string, unknown>): Promise<T> {
  const fns = getFirebaseFunctions();
  if (!fns) {
    throw new FunctionCallError('Firebase is not configured. Check client environment variables.', 'NOT_CONFIGURED');
  }
  const fn = httpsCallable<Record<string, unknown>, T>(fns, 'eventCommand');
  const sessionNonce = typeof payload.sessionNonce === 'string' ? payload.sessionNonce : getTeamSessionNonce();
  try {
    const res = await fn({
      requestId: newRequestId(),
      ...(sessionNonce ? { sessionNonce } : {}),
      ...payload,
    });
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callSetupStaging(): Promise<{ ok: boolean }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<unknown, { ok: boolean }>(fns, 'setupStaging')({});
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callClaimInitialAdmin(): Promise<{ ok: boolean; role: string; uid: string }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<unknown, { ok: boolean; role: string; uid: string }>(fns, 'claimInitialAdmin')({});
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callPublishPoster(params: { image: string; tasks?: string[] }): Promise<{ version: string; width: number; height: number }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<typeof params, { version: string; width: number; height: number }>(fns, 'publishPoster')(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Poster upload');
  }
}

export async function callGenerateDefaultPoster(tasks?: string[]): Promise<{ version: string; width: number; height: number }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<{ tasks?: string[] }, { version: string; width: number; height: number }>(
      fns,
      'generateDefaultPoster'
    )(tasks ? { tasks } : {});
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Poster generation');
  }
}

export interface PosterManifestTile {
  id: string;
  row: number;
  col: number;
  hash?: string;
  task?: string | null;
}

export async function callPosterImage(params: {
  version: string;
  tile: string;
  runId?: string;
  team?: string;
}): Promise<{
  image?: string;
  tiles?: PosterManifestTile[];
  width?: number;
  height?: number;
  version?: string;
}> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  const sessionNonce = getTeamSessionNonce();
  try {
    const res = await httpsCallable<typeof params & { sessionNonce?: string }, {
      image?: string;
      tiles?: PosterManifestTile[];
      width?: number;
      height?: number;
      version?: string;
    }>(fns, 'posterImage')(sessionNonce ? { ...params, sessionNonce } : params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callGetAdminBank() {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<unknown, import('../types').AdminBankPayload>(fns, 'getAdminBank')({});
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callInspectTeam(runId: string, team: string) {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<{ runId: string; team: string }, import('../types').TeamWorkspace>(
      fns,
      'inspectTeam'
    )({ runId, team });
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err);
  }
}

export async function callImportRosterAndProvision(params: {
  teams: Array<{
    id: string;
    name: string;
    email: string;
    set: string;
    members?: string[];
    details?: Record<string, string>;
  }>;
  resetPasswords?: boolean;
}): Promise<{
  ok: boolean;
  count: number;
  credentials: Array<{ id: string; name: string; email: string; set: string; password: string }>;
}> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<
      typeof params,
      {
        ok: boolean;
        count: number;
        credentials: Array<{ id: string; name: string; email: string; set: string; password: string }>;
      }
    >(fns, 'importRosterAndProvision')(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Roster import');
  }
}

export async function callManageRosterTeam(params: {
  op: 'upsert' | 'delete';
  team?: {
    id: string;
    name: string;
    email: string;
    set: string;
    members?: string[];
  };
  teamIds?: string[];
  forceActiveRun?: boolean;
}): Promise<{ ok: boolean; password?: string | null; deletedCount?: number }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<typeof params, { ok: boolean; password?: string | null; deletedCount?: number }>(
      fns,
      'manageRosterTeam'
    )(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Team management');
  }
}

export async function callSaveAdminBank(params: {
  sets: Record<string, Array<{ id: string; prompt: string; hint?: string; answers: string[]; char: string }>>;
  technical: Array<{ id: string; title: string; prompt: string; code?: string; multiline?: boolean; answers: string[] }>;
  physical: Array<{ id: string; title: string; prompt: string; station: string; stationOrder?: number }>;
}): Promise<{ ok: boolean }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<typeof params, { ok: boolean }>(fns, 'saveAdminBank')(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Save question bank');
  }
}

export async function callManageVolunteer(params: {
  op: 'create' | 'update' | 'revokeSession' | 'resetPassword' | 'delete';
  staffUid?: string;
  email?: string;
  displayName?: string;
  station?: string;
  role?: 'volunteer' | 'disabled';
  password?: string;
}): Promise<{ ok: boolean; uid?: string; password?: string }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<typeof params, { ok: boolean; uid?: string; password?: string }>(
      fns,
      'manageVolunteer'
    )(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Volunteer management');
  }
}

export async function callManageAccessCode(params: {
  op: 'get' | 'set' | 'generate';
  code?: string;
  allowDuringRunning?: boolean;
}): Promise<{
  code: string;
  updatedAt: number;
  history: Array<{ action: string; code: string; at: number; by: string }>;
}> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<
      typeof params,
      {
        code: string;
        updatedAt: number;
        history: Array<{ action: string; code: string; at: number; by: string }>;
      }
    >(fns, 'manageAccessCode')(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Access code management');
  }
}

export async function callTeamLogin(params: {
  email: string;
  accessCode: string;
  runId?: string | null;
  sessionNonce: string;
}): Promise<{ ok: boolean; customToken: string; teamId: string; teamName: string; runId: string }> {
  const fns = getFirebaseFunctions();
  if (!fns) throw new FunctionCallError('Firebase not configured');
  try {
    const res = await httpsCallable<
      typeof params,
      { ok: boolean; customToken: string; teamId: string; teamName: string; runId: string }
    >(fns, 'teamLogin')(params);
    return res.data;
  } catch (err) {
    throw normalizeCallableError(err, 'Team sign-in');
  }
}
