-- NON-PRODUCTION STAGING / LOCAL TEST SEED ONLY
-- Do NOT execute automatically against production competition databases.
-- Ensures an empty competition event row exists without demo teams or leaked passwords.

INSERT INTO events (slug, name, status, is_demo)
VALUES ('full-house-live', 'FULL HOUSE', 'DRAFT', FALSE)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO event_settings (event_id, scoring_mode, leaderboard_visible)
SELECT id, 'OFFICIAL_SRS', TRUE
FROM events
WHERE slug = 'full-house-live'
ON CONFLICT (event_id) DO NOTHING;
