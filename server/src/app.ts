import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { participantRouter } from './routes/participant.js';
import { volunteerRouter } from './routes/volunteer.js';
import { adminRouter } from './routes/admin.js';
import { recoveryRouter } from './routes/recovery.js';
import { leaderboardRouter } from './routes/leaderboard.js';

export function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(cors());
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', participantRouter);
  app.use('/api/volunteer', volunteerRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/admin/recovery', recoveryRouter);
  app.use('/api/leaderboard', leaderboardRouter);

  // Serve built React frontend in production
  if (fs.existsSync(config.clientDistDir)) {
    app.use(express.static(config.clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(config.clientDistDir, 'index.html'));
    });
  }

  return app;
}
