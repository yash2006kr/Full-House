import http from 'node:http';
import { config } from './config.js';
import { initSchema } from './db.js';
import { seedInitialEventIfEmpty } from './seed.js';
import { realtime } from './realtime.js';
import { createApp } from './app.js';

async function main() {
  initSchema();
  await seedInitialEventIfEmpty();

  const app = createApp();
  const server = http.createServer(app);
  realtime.attach(server);

  server.listen(config.port, () => {
    console.log(`[FULL HOUSE] Server listening on http://localhost:${config.port}`);
    console.log(`[FULL HOUSE] WebSocket hub ready on ws://localhost:${config.port}/ws`);
    console.log(`[FULL HOUSE] Super Admin login: ${config.defaultSuperAdminUser} / ${config.defaultSuperAdminPass}`);
    console.log(`[FULL HOUSE] Event Admin login: ${config.defaultEventAdminUser} / ${config.defaultEventAdminPass}`);
    console.log(`[FULL HOUSE] Volunteer accounts: vol_a004, vol_sh, vol_library, vol_sports, vol_cafeteria (pass: ${config.defaultVolunteerPass})`);
  });
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
