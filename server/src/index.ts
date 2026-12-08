import http from 'node:http';
import { config } from './config.js';
import { initSchema } from './db.js';
import { seedInitialEventIfEmpty } from './seed.js';
import { realtime } from './realtime.js';
import { createApp } from './app.js';
import { getTeamMonitorSnapshot } from './engine.js';

async function main() {
  initSchema();
  await seedInitialEventIfEmpty();

  realtime.onTeamPresenceChange((eventId, teamId, connected) => {
    realtime.broadcastAdmin('admin:monitor', getTeamMonitorSnapshot(eventId));
    realtime.broadcastAdmin('admin:presence', { eventId, teamId, connected });
  });

  const app = createApp();
  const server = http.createServer(app);
  realtime.attach(server);

  server.listen(config.port, () => {
    console.log(`[FULL HOUSE] Server listening on http://localhost:${config.port}`);
    console.log(`[FULL HOUSE] WebSocket hub ready on ws://localhost:${config.port}/ws`);
    console.log(`[FULL HOUSE] Super Admin Access Code: ${config.defaultSuperAdminAccessCode}`);
    console.log(`[FULL HOUSE] Event Admin Access Code: ${config.defaultAdminAccessCode}`);
    console.log(`[FULL HOUSE] Volunteer Access Codes: VOL-A004, VOL-SH01, VOL-LIB1, VOL-SPT1, VOL-CAF1, VOL-ROAM`);
  });
}

main().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
