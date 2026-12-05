import { Router } from 'express';
import { getPrimaryEvent, getPublicLeaderboard } from '../engine.js';

export const leaderboardRouter = Router();

leaderboardRouter.get('/', (_req, res) => {
  const event = getPrimaryEvent();
  res.json(getPublicLeaderboard(event.id));
});
