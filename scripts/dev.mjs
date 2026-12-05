import { spawn } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const server = spawn(npmCmd, ['--prefix', 'server', 'run', 'dev'], {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
});

const client = spawn(npmCmd, ['--prefix', 'client', 'run', 'dev'], {
  cwd: root,
  stdio: 'inherit',
  shell: isWin,
});

function shutdown() {
  server.kill();
  client.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
