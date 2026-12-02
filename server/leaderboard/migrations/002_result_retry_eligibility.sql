BEGIN;

-- A retry checks consent and sessions when the match happened, not when a
-- worker is finally able to write. No past nicknames or raw tokens are kept.
ALTER TABLE leaderboard.accounts ADD COLUMN closed_consents tstzmultirange NOT NULL DEFAULT '{}';
ALTER TABLE leaderboard.sessions ADD COLUMN revoked_at timestamptz;
ALTER TABLE leaderboard.sessions ALTER COLUMN created_at SET DEFAULT clock_timestamp();
CREATE INDEX ON leaderboard.sessions ((least(expires_at, revoked_at)));

GRANT SELECT (closed_consents), UPDATE (closed_consents) ON leaderboard.accounts TO movestop_leaderboard_app;
REVOKE UPDATE (expires_at) ON leaderboard.sessions FROM movestop_leaderboard_app;
GRANT UPDATE (revoked_at) ON leaderboard.sessions TO movestop_leaderboard_app;

COMMIT;
