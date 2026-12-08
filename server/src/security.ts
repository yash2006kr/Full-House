import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from './config.js';
import { db } from './db.js';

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

const QR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateShortQrCode(length = 20): string {
  const bytes = crypto.randomBytes(length);
  let out = 'FH1:';
  for (let i = 0; i < length; i++) {
    out += QR_ALPHABET[bytes[i] % QR_ALPHABET.length];
  }
  return out;
}

declare global {
  namespace Express {
    interface Request {
      teamAuth?: TeamTokenPayload;
      staffAuth?: StaffTokenPayload;
    }
  }
}

export function hashSecret(secret: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(secret, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(secret: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const derived = crypto.scryptSync(secret, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function hmacLookup(value: string): string {
  return crypto.createHmac('sha256', config.authSecret).update(value).digest('hex');
}

function deriveEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(`fh-aes-key:${config.authSecret}`).digest();
}

export function encryptServerSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptServerSecret(ciphertext: string | null | undefined): string | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 3) return null;
  try {
    const iv = Buffer.from(parts[0], 'hex');
    const tag = Buffer.from(parts[1], 'hex');
    const data = Buffer.from(parts[2], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function generateFourDigitCommonCode(): string {
  return crypto.randomInt(1000, 10000).toString();
}

export function randomId(prefix = ''): string {
  return `${prefix}${crypto.randomUUID()}`;
}

export function randomOpaqueToken(bytes = 12): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function generateTeamCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 200; attempt++) {
    const part1 = Array.from(crypto.randomBytes(4))
      .map((b) => chars[b % chars.length])
      .join('');
    const candidate = `FH-${part1}`;
    const exists = db.prepare('SELECT id FROM teams WHERE team_code = ?').get(candidate);
    if (!exists) return candidate;
  }
  return `FH-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

/**
 * Generates a cryptographically random 4-digit numeric access code (0000–9999)
 * guaranteed unique among all teams in the event. Preserves leading zeros.
 */
export function generateUniqueFourDigitPin(eventId: string): string {
  for (let attempt = 0; attempt < 500; attempt++) {
    const code = crypto.randomInt(0, 10000).toString().padStart(4, '0');
    const pinHmac = hmacLookup(`team_pin:${eventId}:${code}`);
    const exists = db
      .prepare('SELECT id FROM teams WHERE event_id = ? AND pin_hmac = ?')
      .get(eventId, pinHmac);
    if (!exists) {
      return code;
    }
  }
  throw new Error('Unable to allocate unique 4-digit team code');
}

export function generateVolunteerAccessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const body = Array.from(crypto.randomBytes(6))
    .map((b) => chars[b % chars.length])
    .join('');
  return `VOL-${body}`;
}

export function signToken(
  payload:
    | Omit<TeamTokenPayload, 'iat' | 'exp'>
    | Omit<StaffTokenPayload, 'iat' | 'exp'>
    | Omit<QrTokenPayload, 'iat' | 'exp'>,
  ttlSeconds = 60 * 60 * 16
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.authSecret)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyToken(token: string): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', config.authSecret)
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token : null;
  return queryToken;
}

export function requireTeamAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || payload.kind !== 'team') {
    res.status(401).json({ error: 'Invalid team session token', code: 'UNAUTHORIZED' });
    return;
  }
  const session = db
    .prepare('SELECT id, revoked FROM team_sessions WHERE id = ? AND team_id = ?')
    .get(payload.sessionId, payload.teamId) as { id: string; revoked: number } | undefined;

  if (!session || session.revoked === 1) {
    res.status(401).json({ error: 'Session revoked or expired. Please sign in again.', code: 'SESSION_REVOKED' });
    return;
  }

  db.prepare('UPDATE team_sessions SET last_seen_at = ? WHERE id = ?').run(new Date().toISOString(), payload.sessionId);
  db.prepare('UPDATE teams SET last_heartbeat_at = ? WHERE id = ?').run(new Date().toISOString(), payload.teamId);

  req.teamAuth = payload;
  next();
}

export function requireStaffAuth(allowedRoles: StaffRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Staff authentication required', code: 'UNAUTHORIZED' });
      return;
    }
    const payload = verifyToken(token);
    if (!payload || payload.kind !== 'staff') {
      res.status(401).json({ error: 'Invalid staff token', code: 'UNAUTHORIZED' });
      return;
    }
    const staff = db
      .prepare('SELECT id, role, active, deleted_at, assigned_station_id, display_name FROM staff_users WHERE id = ?')
      .get(payload.staffId) as
      | { id: string; role: StaffRole; active: number; deleted_at: string | null; assigned_station_id: string | null; display_name: string }
      | undefined;

    if (!staff) {
      res.status(401).json({ error: 'Staff session no longer valid — please sign in again.', code: 'STAFF_SESSION_INVALID' });
      return;
    }
    if (staff.active !== 1 || staff.deleted_at) {
      res.status(403).json({ error: 'Staff account inactive or revoked', code: 'FORBIDDEN' });
      return;
    }
    if (!allowedRoles.includes(staff.role)) {
      res.status(403).json({ error: 'Insufficient role permissions', code: 'FORBIDDEN' });
      return;
    }
    req.staffAuth = {
      ...payload,
      role: staff.role,
      assignedStationId: staff.assigned_station_id,
      displayName: staff.display_name,
    };
    next();
  };
}

// Sliding-window in-memory rate limiter
const rateBuckets = new Map<string, number[]>();

export function checkRateLimit(bucketKey: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const timestamps = (rateBuckets.get(bucketKey) || []).filter((t) => t > cutoff);
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(bucketKey, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  rateBuckets.set(bucketKey, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

export function rateLimitMiddleware(maxRequests: number, windowMs: number, keyPrefix: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const identity = req.teamAuth?.teamId || req.staffAuth?.staffId || req.ip || 'anon';
    const result = checkRateLimit(`${keyPrefix}:${identity}`, maxRequests, windowMs);
    if (!result.allowed) {
      res.status(429).json({
        error: `Too many attempts. Please wait ${result.retryAfterSec}s before retrying.`,
        code: 'RATE_LIMITED',
        retryAfterSec: result.retryAfterSec,
      });
      return;
    }
    next();
  };
}
