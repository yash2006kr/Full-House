import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4';

export type EventStatus = 'DRAFT' | 'READY' | 'RUNNING' | 'PAUSED' | 'ENDED';
export type EventDisplayStatus =
  | 'REGISTRATION OPEN'
  | 'UPCOMING'
  | 'READY TO START'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED';

export type StaffRole = 'SUPER_ADMIN' | 'EVENT_ADMIN' | 'STATION_VOLUNTEER';

export interface TeamTokenPayload {
  kind: 'team';
  teamId: string;
  eventId: string;
  sessionId: string;
  iat: number;
  exp: number;
}

export interface StaffTokenPayload {
  kind: 'staff';
  staffId: string;
  eventId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  assignedStationId: string | null;
  iat: number;
  exp: number;
}

export interface QrTokenPayload {
  kind: 'qr_verify';
  jti: string;
  eventId: string;
  teamId: string;
  taskId: string;
  iat: number;
  exp: number;
}

export type AuthTokenPayload = TeamTokenPayload | StaffTokenPayload | QrTokenPayload;

export const DEFAULT_BRANDING = {
  title: 'FULL HOUSE',
  tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
  supportingTagline: 'A Festive Cyber-Detective Bingo & Poster Reveal Challenge',
  subtitle: 'Christmas Fest 2026',
  institution: 'Don Bosco Institute of Technology',
  department: 'Department of Computer Science & Engineering (AI & ML)',
  association: 'In association with AWS Student Builders Group',
  eventDate: '10 December 2026',
  startTime: '10:00 AM IST',
  scheduleSummary: '10 December 2026 | 10:00 AM – 01:00 PM IST',
  venue: 'Main Seminar Hall & Engineering Quadrangle',
  workingVenueNote: 'Keep this portal open on your primary device. Do not switch tabs during active rounds.',
  coordinator: 'Department Event Committee',
  incidentBriefing: 'Solve Round 1 riddles to unlock the 5×5 Bingo board, complete technical & station tasks, and reassemble the 16-fragment poster!',
  rulesSummary: [
    'All teams use their registered Team Leader Email and the Common 4-Digit Event Access Code.',
    'Complete Round 1 sequential riddles to reveal the 5-character Grid Passcode.',
    'Complete Technical tasks and physical Station checks audited by volunteers in Round 2.',
    'Tab switching or window changes during active rounds deduct points; 3 warnings result in elimination.',
  ],
  timezone: 'Asia/Kolkata',
  schedule: [
    { time: '09:30 AM', activity: 'Team Check-in & Device Verification', notes: 'Distribute common access code' },
    { time: '10:00 AM', activity: 'Official Competition Start', notes: 'Round 1 Code Unlock' },
    { time: '11:30 AM', activity: 'Checkpoint 1 Evaluation', notes: 'Top teams qualify for Open Bingo' },
    { time: '01:00 PM', activity: 'Poster Reveal & Winner Verification', notes: 'Host confirms official winner' },
  ],
};

export const DEFAULT_TIMERS = {
  totalDurationMinutes: 180,
  checkpointDeadlineMinutes: 90,
  round1LabelDurationMin: 30,
  round2LabelDurationMin: 120,
  round3LabelDurationMin: 30,
  scheduledStartAt: '2026-12-10T10:00:00+05:30',
};

export const DEFAULT_GAMEPLAY = {
  eliminationCount: 10,
  minTeamsForDefaultElimination: 20,
  allowEliminationOverride: true,
  allowFragmentRotation: false,
  allowPuzzleHints: false,
  stopSubmissionsAfterWinner: true,
  sequentialTechnicalCount: 5,
  sameFragmentMappingAllTeams: true,
  winnerPolicyMode: 'DIGITAL_FIRST_VALID' as const,
  checkpoint2: {
    enabled: false,
    triggerMode: 'ON_25_COMPLETE' as const,
    rankingRule: 'ELAPSED_TIME_25' as const,
    eliminationCount: 5,
    approvedByOrganizer: false,
  },
  penalties: {
    tabSwitchPenaltyPoints: 2,
    questionRetryPenaltyPoints: 1,
    maxTabWarnings: 3,
    allowNegativeScore: false,
    penaltiesAffectPublicPoints: true,
    tabMonitoringEnabled: true,
    applyRetryPenaltyInRound1: true,
    applyRetryPenaltyInRound2: true,
    publicShowWarningCount: true,
    penaltyPolicyConfirmed: true,
  },
};

export const DEFAULT_SCORING_RULES = {
  unlockQuestionPoints: 10,
  unlockCompleteBonus: 15,
  technicalTaskPoints: 20,
  funTaskPoints: 15,
  checkpointFinishBonus: 25,
  round2CompleteBonus: 40,
  winnerBonus: 100,
  timeBonusEnabled: false,
  timeBonusMaxPoints: 50,
};

export const DEFAULT_FEEDBACK = {
  enabled: true,
  mandatory: false,
  title: 'Event Feedback',
  questions: [
    { id: 'overall', label: 'How was your overall FULL HOUSE experience?', type: 'rating' as const, required: true },
    { id: 'highlight', label: 'Favorite challenge or moment?', type: 'text' as const, required: false },
  ],
};

export const DEFAULT_TECH_WARZ = {
  topQualifiersCount: 8,
  stages: [],
};

function getEnv(name: string): string {
  const val = Deno.env.get(name);
  return val ? val.trim() : '';
}

export function getAuthSecret(): string {
  return getEnv('FH_AUTH_SECRET') || getEnv('SUPABASE_SERVICE_ROLE_KEY') || 'dev-fallback-configure-fh-auth-secret';
}

export function buildCorsHeaders(req: Request): Record<string, string> {
  const allowedRaw = getEnv('FH_ALLOWED_ORIGINS');
  const origin = req.headers.get('origin') || '*';
  let allowOrigin = '*';
  if (allowedRaw && allowedRaw !== '*') {
    const list = allowedRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.includes(origin)) allowOrigin = origin;
    else if (list.length > 0) allowOrigin = list[0];
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-fh-token, x-fh-route',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  };
}

export function jsonResponse(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function handleOptions(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req) });
  }
  return null;
}

export function getRoutePath(req: Request, functionName: string): string {
  const headerRoute = req.headers.get('x-fh-route');
  if (headerRoute) return headerRoute.startsWith('/') ? headerRoute : `/${headerRoute}`;
  const url = new URL(req.url);
  const pathOverride = url.searchParams.get('path');
  if (pathOverride) return pathOverride.startsWith('/') ? pathOverride : `/${pathOverride}`;
  const prefix = `/functions/v1/${functionName}`;
  const altPrefix = `/${functionName}`;
  let p = url.pathname;
  if (p.startsWith(prefix)) p = p.slice(prefix.length);
  else if (p.startsWith(altPrefix)) p = p.slice(altPrefix.length);
  return p ? (p.startsWith('/') ? p : `/${p}`) : '/';
}

export function getAdminClient(): SupabaseClient {
  const url = getEnv('SUPABASE_URL');
  const key = getEnv('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in Edge Function secrets');
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ============================================================================
// WebCrypto Security Helpers (HMAC Tokens, SHA-256, PBKDF2, AES-256-GCM)
// ============================================================================

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return bytesToHex(new Uint8Array(buf));
}

const QR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateShortQrCode(length = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = 'FH1:';
  for (let i = 0; i < length; i++) {
    out += QR_ALPHABET[bytes[i] % QR_ALPHABET.length];
  }
  return out;
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    key,
    256
  );
  return `pbkdf2:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifySecret(secret: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split(':');
  if (parts.length === 3 && parts[0] === 'pbkdf2') {
    const salt = hexToBytes(parts[1]);
    const expectedHex = parts[2];
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
    const derived = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
      key,
      256
    );
    return timingSafeEqualStr(bytesToHex(new Uint8Array(derived)), expectedHex);
  }
  if (parts.length === 2 && parts[0] === 'sha256') {
    return timingSafeEqualStr(await sha256Hex(secret), parts[1]);
  }
  return false;
}

async function getAesKey(): Promise<CryptoKey> {
  const rawHash = await crypto.subtle.digest('SHA-256', encoder.encode(`fh-aes-key:${getAuthSecret()}`));
  return await crypto.subtle.importKey('raw', rawHash, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptServerSecret(plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getAesKey();
  const encBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(plaintext));
  const full = new Uint8Array(encBuf);
  const cipher = full.slice(0, full.length - 16);
  const tag = full.slice(full.length - 16);
  return `${bytesToHex(iv)}:${bytesToHex(tag)}:${bytesToHex(cipher)}`;
}

export async function decryptServerSecret(ciphertext: string | null | undefined): Promise<string | null> {
  if (!ciphertext) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 3) return null;
  try {
    const iv = hexToBytes(parts[0]);
    const tag = hexToBytes(parts[1]);
    const cipher = hexToBytes(parts[2]);
    const combined = new Uint8Array(cipher.length + tag.length);
    combined.set(cipher, 0);
    combined.set(tag, cipher.length);
    const key = await getAesKey();
    const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, combined);
    return decoder.decode(dec);
  } catch {
    return null;
  }
}

async function getHmacKey(): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    'raw',
    encoder.encode(getAuthSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signToken(
  payload: Omit<TeamTokenPayload, 'iat' | 'exp'> | Omit<StaffTokenPayload, 'iat' | 'exp'> | Omit<QrTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 60 * 60 * 12
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const full = { ...payload, iat: nowSec, exp: nowSec + ttlSeconds };
  const encodedPayload = toBase64Url(encoder.encode(JSON.stringify(full)));
  const sigBuf = await crypto.subtle.sign('HMAC', await getHmacKey(), encoder.encode(encodedPayload));
  const sig = toBase64Url(new Uint8Array(sigBuf));
  return `${encodedPayload}.${sig}`;
}

export async function verifyToken<T extends AuthTokenPayload>(token: string): Promise<T | null> {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const sigBuf = await crypto.subtle.sign('HMAC', await getHmacKey(), encoder.encode(body));
    const expected = toBase64Url(new Uint8Array(sigBuf));
    if (!timingSafeEqualStr(sig, expected)) return null;
    const parsed = JSON.parse(decoder.decode(fromBase64Url(body))) as T;
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function extractFhToken(req: Request): string | null {
  const custom = req.headers.get('x-fh-token');
  if (custom && custom.trim()) return custom.trim();
  const auth = req.headers.get('authorization');
  if (auth && auth.startsWith('Bearer ')) {
    const tok = auth.slice(7).trim();
    // Ignore Supabase anon/publishable JWT/key when caller uses x-fh-token absence
    if (tok && tok.split('.').length === 2) return tok;
  }
  return null;
}

export async function requireTeamAuth(req: Request, sb: SupabaseClient): Promise<{ ok: true; auth: TeamTokenPayload; team: any } | { ok: false; status: number; error: string; code: string }> {
  const tok = extractFhToken(req);
  if (!tok) return { ok: false, status: 401, error: 'Team session required.', code: 'UNAUTHORIZED' };
  const payload = await verifyToken<TeamTokenPayload>(tok);
  if (!payload || payload.kind !== 'team') {
    return { ok: false, status: 401, error: 'Invalid or expired team session.', code: 'UNAUTHORIZED' };
  }
  const { data: sess } = await sb
    .from('team_sessions')
    .select('id, revoked')
    .eq('id', payload.sessionId)
    .maybeSingle();
  if (!sess || sess.revoked) {
    return { ok: false, status: 401, error: 'Session revoked by administrator.', code: 'SESSION_REVOKED' };
  }
  const { data: team } = await sb.from('teams').select('*').eq('id', payload.teamId).maybeSingle();
  if (!team) return { ok: false, status: 401, error: 'Team no longer exists.', code: 'UNAUTHORIZED' };
  return { ok: true, auth: payload, team };
}

export async function requireStaffAuth(
  req: Request,
  sb: SupabaseClient,
  allowedRoles?: StaffRole[]
): Promise<{ ok: true; auth: StaffTokenPayload; staff: any } | { ok: false; status: number; error: string; code: string }> {
  const tok = extractFhToken(req);
  if (!tok) return { ok: false, status: 401, error: 'Staff authorization required.', code: 'UNAUTHORIZED' };
  const payload = await verifyToken<StaffTokenPayload>(tok);
  if (!payload || payload.kind !== 'staff') {
    return { ok: false, status: 401, error: 'Invalid or expired staff token.', code: 'UNAUTHORIZED' };
  }
  const { data: staff } = await sb
    .from('staff_users')
    .select('*')
    .eq('id', payload.staffId)
    .maybeSingle();
  if (!staff || !staff.active || staff.deleted_at) {
    return { ok: false, status: 403, error: 'Staff account inactive or revoked', code: 'STAFF_SESSION_INVALID' };
  }
  if (allowedRoles && !allowedRoles.includes(staff.role as StaffRole)) {
    return { ok: false, status: 403, error: 'Insufficient role permissions.', code: 'FORBIDDEN' };
  }
  return { ok: true, auth: payload, staff };
}

// ============================================================================
// Event & Settings Helpers
// ============================================================================

export async function ensureDefaultEvent(sb: SupabaseClient): Promise<any> {
  const { data: existing } = await sb
    .from('events')
    .select('*')
    .eq('is_demo', false)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing) return existing;

  const { data: created, error } = await sb
    .from('events')
    .upsert(
      {
        slug: 'full-house-live',
        name: 'FULL HOUSE',
        status: 'DRAFT',
        is_demo: false,
      },
      { onConflict: 'slug', ignoreDuplicates: true }
    )
    .select('*')
    .maybeSingle();

  let eventRow = created;
  if (!eventRow) {
    const { data: fallback, error: fbErr } = await sb
      .from('events')
      .select('*')
      .eq('slug', 'full-house-live')
      .maybeSingle();
    if (fbErr || !fallback) throw error || fbErr || new Error('Failed to create default event');
    eventRow = fallback;
  }

  await sb.from('event_settings').upsert(
    {
      event_id: eventRow.id,
      branding_json: DEFAULT_BRANDING,
      timers_json: DEFAULT_TIMERS,
      gameplay_json: DEFAULT_GAMEPLAY,
      feedback_json: DEFAULT_FEEDBACK,
      scoring_mode: 'OFFICIAL_SRS',
      scoring_rules_json: DEFAULT_SCORING_RULES,
      tech_warz_enabled: false,
      tech_warz_config_json: DEFAULT_TECH_WARZ,
      leaderboard_visible: true,
    },
    { onConflict: 'event_id', ignoreDuplicates: true }
  );

  return eventRow;
}

export async function getEventSettings(sb: SupabaseClient, eventId: string) {
  const { data: row } = await sb.from('event_settings').select('*').eq('event_id', eventId).maybeSingle();
  const gameplay = {
    ...DEFAULT_GAMEPLAY,
    ...(row?.gameplay_json || {}),
    checkpoint2: { ...DEFAULT_GAMEPLAY.checkpoint2, ...(row?.gameplay_json?.checkpoint2 || {}) },
    penalties: { ...DEFAULT_GAMEPLAY.penalties, ...(row?.gameplay_json?.penalties || {}), maxTabWarnings: 3 },
  };
  return {
    branding: { ...DEFAULT_BRANDING, ...(row?.branding_json || {}) },
    timers: { ...DEFAULT_TIMERS, ...(row?.timers_json || {}) },
    gameplay,
    feedback: { ...DEFAULT_FEEDBACK, ...(row?.feedback_json || {}) },
    scoringMode: (row?.scoring_mode || 'OFFICIAL_SRS') as 'OFFICIAL_SRS' | 'POINTS_BASED',
    scoringRules: { ...DEFAULT_SCORING_RULES, ...(row?.scoring_rules_json || {}) },
    techWarzEnabled: Boolean(row?.tech_warz_enabled),
    techWarzConfig: { ...DEFAULT_TECH_WARZ, ...(row?.tech_warz_config_json || {}) },
    leaderboardVisible: row ? Boolean(row.leaderboard_visible) : true,
    posterPath: row?.poster_path || null,
  };
}

export function computeEffectiveElapsedMs(event: any, teamTimeExtensionMs = 0, referenceIso?: string | null): number {
  if (!event.started_at) return 0;
  const startMs = new Date(event.started_at).getTime();
  let endMs = referenceIso ? new Date(referenceIso).getTime() : Date.now();
  if (!referenceIso && event.status === 'PAUSED' && event.paused_at) {
    endMs = new Date(event.paused_at).getTime();
  }
  if (!referenceIso && event.status === 'ENDED' && event.ended_at) {
    endMs = new Date(event.ended_at).getTime();
  }
  const activePausedMs = Number(event.total_paused_ms || 0);
  const raw = endMs - startMs - activePausedMs;
  return Math.max(0, raw - teamTimeExtensionMs);
}

export function computeRemainingMs(event: any, settings: any, teamTimeExtensionMs = 0): number {
  const totalMs = (settings.timers.totalDurationMinutes || 180) * 60_000;
  if (!event.started_at) return totalMs;
  if (event.status === 'ENDED') return 0;
  return Math.max(0, totalMs - computeEffectiveElapsedMs(event, teamTimeExtensionMs));
}

export function computeDisplayMeta(event: any, settings: any): { displayStatus: EventDisplayStatus; countdownToStartMs: number } {
  const schedIso = settings.timers.scheduledStartAt;
  const schedMs = schedIso ? new Date(schedIso).getTime() : 0;
  const nowMs = Date.now();
  const countdownToStartMs = !event.started_at && schedMs > nowMs ? schedMs - nowMs : 0;
  let displayStatus: EventDisplayStatus = 'READY TO START';
  if (event.status === 'ENDED') displayStatus = 'COMPLETED';
  else if (event.status === 'PAUSED') displayStatus = 'PAUSED';
  else if (event.status === 'RUNNING') displayStatus = 'RUNNING';
  else if (event.status === 'DRAFT') displayStatus = 'REGISTRATION OPEN';
  else if (countdownToStartMs > 15 * 60_000) displayStatus = 'UPCOMING';
  return { displayStatus, countdownToStartMs };
}

export function normalizeText(val: string, rules: { trim?: boolean; caseInsensitive?: boolean } = {}): string {
  let out = String(val ?? '');
  if (rules.trim !== false) out = out.trim().replace(/\s+/g, ' ');
  if (rules.caseInsensitive !== false) out = out.toUpperCase();
  return out;
}

export function validateSubmittedAnswer(
  submitted: string,
  accepted: string[],
  validationType: string,
  rules: { trim?: boolean; caseInsensitive?: boolean; numericTolerance?: number } = {}
): boolean {
  if (validationType === 'PHYSICAL') return false;
  if (validationType === 'NUMERIC') {
    const subNum = Number(String(submitted).trim());
    if (Number.isNaN(subNum)) return false;
    const tol = typeof rules.numericTolerance === 'number' ? rules.numericTolerance : 0;
    return accepted.some((a) => {
      const n = Number(String(a).trim());
      return !Number.isNaN(n) && Math.abs(subNum - n) <= tol;
    });
  }
  const norm = normalizeText(submitted, rules);
  if (!norm) return false;
  return accepted.some((a) => normalizeText(a, rules) === norm);
}

export async function recordActivity(
  sb: SupabaseClient,
  eventId: string,
  teamId: string | null,
  eventType: string,
  summary: string,
  metadata: Record<string, unknown> = {}
) {
  await sb.from('team_activity').insert({
    event_id: eventId,
    team_id: teamId,
    event_type: eventType,
    summary,
    metadata_json: metadata,
  });
}

export async function recordAudit(
  sb: SupabaseClient,
  params: {
    eventId: string;
    actorId: string | null;
    actorRole: string;
    actorName: string;
    action: string;
    targetTeamId?: string | null;
    reason?: string | null;
    beforeState?: unknown;
    afterState?: unknown;
    rollbackData?: unknown;
  }
): Promise<string | null> {
  const { data } = await sb
    .from('audit_logs')
    .insert({
      event_id: params.eventId,
      actor_id: params.actorId,
      actor_role: params.actorRole,
      actor_name: params.actorName,
      action: params.action,
      target_team_id: params.targetTeamId ?? null,
      reason: params.reason ?? null,
      before_state: params.beforeState ?? null,
      after_state: params.afterState ?? null,
      rollback_data: params.rollbackData ?? null,
    })
    .select('id')
    .maybeSingle();
  return data?.id || null;
}

export async function broadcastRealtime(sb: SupabaseClient, type: string, payload: Record<string, unknown> = {}) {
  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') || '').replace(/\/+$/, '');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (supabaseUrl && serviceRoleKey) {
      const resp = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
        method: 'POST',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messages: [
            {
              topic: 'fullhouse:live',
              event: type,
              payload,
              private: false,
            },
          ],
        }),
      });
      await resp.body?.cancel();
      if (resp.ok) return;
    }

    const channel = sb.channel('fullhouse:live');
    if (typeof (channel as unknown as { httpSend?: (e: string, p: Record<string, unknown>) => Promise<unknown> }).httpSend === 'function') {
      await (channel as unknown as { httpSend: (e: string, p: Record<string, unknown>) => Promise<unknown> }).httpSend(type, payload);
    } else {
      await channel.send({ type: 'broadcast', event: type, payload });
    }
    await sb.removeChannel(channel);
  } catch {
    // Non-fatal in Edge Runtime; postgres_changes + client reconnect still cover delivery
  }
}

export async function computeTeamPoints(sb: SupabaseClient, eventId: string, teamId: string, allowNegative = false): Promise<{ total: number; penaltiesDeducted: number }> {
  const { data: rows } = await sb
    .from('point_ledger')
    .select('delta, reason_type')
    .eq('event_id', eventId)
    .eq('team_id', teamId);
  let total = 0;
  let penaltiesDeducted = 0;
  for (const r of rows || []) {
    const d = Number(r.delta || 0);
    total += d;
    if (d < 0 && (r.reason_type === 'TAB_SWITCH_PENALTY' || r.reason_type === 'QUESTION_RETRY_PENALTY')) {
      penaltiesDeducted += Math.abs(d);
    }
  }
  return {
    total: allowNegative ? total : Math.max(0, total),
    penaltiesDeducted,
  };
}

export async function buildPublicInfo(sb: SupabaseClient) {
  const ev = await ensureDefaultEvent(sb);
  const settings = await getEventSettings(sb, ev.id);
  const meta = computeDisplayMeta(ev, settings);
  const { count: teamCount } = await sb
    .from('teams')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', ev.id);

  return {
    serverTime: new Date().toISOString(),
    event: {
      id: ev.id,
      name: ev.name,
      status: ev.status,
      displayStatus: meta.displayStatus,
      countdownToStartMs: meta.countdownToStartMs,
      checkpointStatus: ev.checkpoint_status,
      checkpoint2Status: ev.checkpoint2_status,
      startedAt: ev.started_at,
      pausedAt: ev.paused_at,
      totalPausedMs: Number(ev.total_paused_ms || 0),
      elapsedMs: computeEffectiveElapsedMs(ev),
      remainingMs: computeRemainingMs(ev, settings),
      winnerTeamId: ev.winner_team_id,
      teamCount: teamCount || 0,
      penalties: settings.gameplay.penalties,
      branding: settings.branding,
      timers: settings.timers,
    },
  };
}

export async function buildLeaderboard(sb: SupabaseClient) {
  const ev = await ensureDefaultEvent(sb);
  const settings = await getEventSettings(sb, ev.id);
  const meta = computeDisplayMeta(ev, settings);

  const [
    { data: teams },
    { data: completions },
    { data: tasks },
    { data: unlockAttempts },
    { data: fragmentUnlocks },
    { data: placements },
    { data: ledger },
    { data: scans },
    { data: activity },
  ] = await Promise.all([
    sb.from('teams').select('*').eq('event_id', ev.id).order('created_at', { ascending: true }),
    sb.from('task_completions').select('team_id, task_id, completed_at, completed_by_type, revoked').eq('revoked', false),
    sb.from('tasks').select('id, code, title, category, station_id').eq('event_id', ev.id),
    sb.from('unlock_attempts').select('team_id, question_id, is_correct').eq('is_correct', true),
    sb.from('fragment_unlocks').select('team_id, fragment_id'),
    sb.from('puzzle_placements').select('team_id, slot_index'),
    sb.from('point_ledger').select('team_id, delta').eq('event_id', ev.id),
    sb.from('volunteer_scan_logs').select('*').eq('event_id', ev.id).eq('outcome', 'APPROVED').order('created_at', { ascending: false }).limit(20),
    sb.from('team_activity').select('id, event_type, summary, created_at, team_id').eq('event_id', ev.id).order('created_at', { ascending: false }).limit(25),
  ]);

  const taskMap = new Map((tasks || []).map((t: any) => [t.id, t]));
  const teamMap = new Map((teams || []).map((t: any) => [t.id, t]));

  const compByTeam = new Map<string, any[]>();
  for (const c of completions || []) {
    if (!taskMap.has(c.task_id)) continue;
    const arr = compByTeam.get(c.team_id) || [];
    arr.push(c);
    compByTeam.set(c.team_id, arr);
  }
  const unlockByTeam = new Map<string, number>();
  for (const u of unlockAttempts || []) unlockByTeam.set(u.team_id, (unlockByTeam.get(u.team_id) || 0) + 1);

  const fragByTeam = new Map<string, number>();
  for (const f of fragmentUnlocks || []) fragByTeam.set(f.team_id, (fragByTeam.get(f.team_id) || 0) + 1);

  const placeByTeam = new Map<string, number>();
  for (const p of placements || []) placeByTeam.set(p.team_id, (placeByTeam.get(p.team_id) || 0) + 1);

  const pointsByTeam = new Map<string, number>();
  for (const l of ledger || []) pointsByTeam.set(l.team_id, (pointsByTeam.get(l.team_id) || 0) + Number(l.delta || 0));

  const ranked = (teams || []).map((t: any) => {
    const tComps = compByTeam.get(t.id) || [];
    let tech = 0;
    let fun = 0;
    for (const c of tComps) {
      const task = taskMap.get(c.task_id);
      if (task?.category === 'TECHNICAL') tech++;
      else fun++;
    }
    const totalTasks = tComps.length;
    const frags = fragByTeam.get(t.id) || 0;
    const placed = placeByTeam.get(t.id) || 0;
    const unlockCount = Math.min(5, unlockByTeam.get(t.id) || 0);
    const ptsRaw = pointsByTeam.get(t.id) || 0;
    const points = settings.gameplay.penalties.allowNegativeScore ? ptsRaw : Math.max(0, ptsRaw);

    let puzzleStatus: 'LOCKED' | 'UNLOCKED' | 'IN_PROGRESS' | 'COMPLETED' = 'LOCKED';
    if (t.state === 'FINISHED') puzzleStatus = 'COMPLETED';
    else if (t.state === 'REVEAL_ACTIVE' || placed > 0) puzzleStatus = placed > 0 ? 'IN_PROGRESS' : 'UNLOCKED';

    const progressPct = Math.min(100, Math.round(((unlockCount + totalTasks + (t.state === 'FINISHED' ? 4 : Math.floor(placed / 4))) / 34) * 100));

    return {
      rank: 0,
      teamId: t.id,
      teamName: t.name,
      state: t.state,
      currentRound: t.state,
      unlockCompleted: unlockCount,
      tasksCompleted: totalTasks,
      techCompleted: tech,
      funCompleted: fun,
      fragmentsCount: frags,
      puzzleStatus,
      progressPct,
      points,
      qualificationStatus: t.qualification_status,
      checkpoint2Status: t.checkpoint2_status,
      checkpointElapsedMs: t.checkpoint_reached_at ? computeEffectiveElapsedMs(ev, Number(t.time_extension_ms || 0), t.checkpoint_reached_at) : null,
      checkpointRank: t.checkpoint_rank,
      checkpoint2Rank: t.checkpoint2_rank,
      tabWarningCount: t.tab_warning_count,
      eliminationReason: t.elimination_reason,
      finishedAt: t.finished_at,
      isWinner: ev.winner_team_id === t.id,
      approvalHistory: [],
    };
  });

  ranked.sort((a, b) => {
    if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;
    if (a.state === 'ELIMINATED' && b.state !== 'ELIMINATED') return 1;
    if (b.state === 'ELIMINATED' && a.state !== 'ELIMINATED') return -1;
    if (a.finishedAt && b.finishedAt) return new Date(a.finishedAt).getTime() - new Date(b.finishedAt).getTime();
    if (a.finishedAt) return -1;
    if (b.finishedAt) return 1;
    if (b.tasksCompleted !== a.tasksCompleted) return b.tasksCompleted - a.tasksCompleted;
    if (b.points !== a.points) return b.points - a.points;
    if (b.unlockCompleted !== a.unlockCompleted) return b.unlockCompleted - a.unlockCompleted;
    return a.teamName.localeCompare(b.teamName);
  });
  ranked.forEach((row, idx) => {
    row.rank = idx + 1;
  });

  const winnerRow = ev.winner_team_id ? teamMap.get(ev.winner_team_id) : null;

  return {
    serverTime: new Date().toISOString(),
    visible: settings.leaderboardVisible,
    event: {
      id: ev.id,
      name: ev.name,
      isDemo: false,
      status: ev.status,
      displayStatus: meta.displayStatus,
      countdownToStartMs: meta.countdownToStartMs,
      checkpointStatus: ev.checkpoint_status,
      checkpoint2Status: ev.checkpoint2_status,
      checkpoint2Enabled: Boolean(settings.gameplay.checkpoint2?.enabled),
      startedAt: ev.started_at,
      pausedAt: ev.paused_at,
      totalPausedMs: Number(ev.total_paused_ms || 0),
      totalDurationMinutes: settings.timers.totalDurationMinutes,
      elapsedMs: computeEffectiveElapsedMs(ev),
      remainingMs: computeRemainingMs(ev, settings),
      scheduledStartAt: settings.timers.scheduledStartAt,
      publicShowWarningCount: settings.gameplay.penalties.publicShowWarningCount,
      scoringMode: settings.scoringMode,
      branding: {
        title: settings.branding.title,
        tagline: settings.branding.tagline,
        supportingTagline: settings.branding.supportingTagline,
        subtitle: settings.branding.subtitle,
        department: settings.branding.department,
        association: settings.branding.association,
        venue: settings.branding.venue,
      },
    },
    winner: winnerRow
      ? {
          teamId: winnerRow.id,
          teamName: winnerRow.name,
          wonAt: ev.won_at || winnerRow.finished_at || new Date().toISOString(),
          elapsedMs: computeEffectiveElapsedMs(ev, Number(winnerRow.time_extension_ms || 0), ev.won_at || winnerRow.finished_at),
          confirmedByHost: Boolean(ev.winner_confirmed_by_host),
        }
      : null,
    teams: ranked,
    recentQrScans: (scans || []).map((s: any) => ({
      id: s.id,
      teamName: s.team_name || 'Team',
      taskCode: s.task_code || 'TASK',
      taskTitle: s.task_title || 'Verification',
      stationName: null,
      scannedAt: s.created_at,
    })),
    recentActivity: (activity || []).map((a: any) => ({
      id: a.id,
      eventType: a.event_type,
      summary: a.summary,
      createdAt: a.created_at,
      teamName: a.team_id ? teamMap.get(a.team_id)?.name || null : null,
    })),
  };
}
