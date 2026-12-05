import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const serverRootDir = path.resolve(moduleDir, '..');

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(serverRootDir, 'data');

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'fragments'), { recursive: true });
fs.mkdirSync(path.join(dataDir, 'posters'), { recursive: true });

const secretFile = path.join(dataDir, '.auth_secret');
let resolvedSecret = process.env.AUTH_SECRET || '';
if (!resolvedSecret) {
  if (fs.existsSync(secretFile)) {
    resolvedSecret = fs.readFileSync(secretFile, 'utf8').trim();
  } else {
    resolvedSecret = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretFile, resolvedSecret, { mode: 0o600 });
  }
}

export const config = {
  port: Number(process.env.PORT || 4000),
  dataDir,
  dbPath: process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(dataDir, 'fullhouse.sqlite'),
  fragmentsDir: path.join(dataDir, 'fragments'),
  postersDir: path.join(dataDir, 'posters'),
  authSecret: resolvedSecret,
  defaultSuperAdminUser: process.env.SUPER_ADMIN_USER || 'superadmin',
  defaultSuperAdminPass: process.env.SUPER_ADMIN_PASS || 'FullHouse@Super2026!',
  defaultEventAdminUser: process.env.EVENT_ADMIN_USER || 'admin',
  defaultEventAdminPass: process.env.EVENT_ADMIN_PASS || 'FullHouse@Admin2026!',
  defaultVolunteerPass: process.env.VOLUNTEER_PASS || 'FullHouse@Vol2026!',
  clientDistDir: path.resolve(serverRootDir, '..', 'client', 'dist'),
};
