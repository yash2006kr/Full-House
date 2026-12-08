-- FULL HOUSE Competition Platform — Migration 003
-- Ensure explicit PostgreSQL role grants for service_role (Edge Functions)
-- and read-only grants for anon/authenticated on public RLS-protected views/tables.

GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO postgres, service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON TABLES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON SEQUENCES TO postgres, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT ALL PRIVILEGES ON ROUTINES TO postgres, service_role;

GRANT SELECT ON public_leaderboard_teams TO anon, authenticated, service_role;
GRANT SELECT ON events, event_settings, event_results, team_presence, team_readiness, checkpoints, notifications TO anon, authenticated;
