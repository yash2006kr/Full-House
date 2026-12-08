import { buildLeaderboard, getAdminClient, handleOptions, jsonResponse } from '../_shared/platform.ts';

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const sb = getAdminClient();
    const payload = await buildLeaderboard(sb);
    return jsonResponse(req, 200, payload);
  } catch (err) {
    return jsonResponse(req, 500, { error: (err as Error).message || 'Failed to load leaderboard', code: 'INTERNAL_ERROR' });
  }
});
