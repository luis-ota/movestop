BEGIN;

CREATE SCHEMA leaderboard;
REVOKE ALL ON SCHEMA leaderboard FROM PUBLIC;
GRANT USAGE ON SCHEMA leaderboard TO movestop_leaderboard_app;

CREATE TABLE leaderboard.accounts (
  id uuid PRIMARY KEY,
  issuer text NOT NULL CHECK (issuer = 'https://accounts.google.com'),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 255),
  nickname text CHECK (length(nickname) BETWEEN 1 AND 24),
  opted_in_at timestamptz,
  UNIQUE (issuer, subject),
  CHECK ((nickname IS NULL) = (opted_in_at IS NULL))
);

CREATE TABLE leaderboard.sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES leaderboard.accounts(id),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON leaderboard.sessions (expires_at);

CREATE TABLE leaderboard.login_attempts (
  state_hash text PRIMARY KEY,
  verifier text NOT NULL,
  nonce text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON leaderboard.login_attempts (expires_at);

CREATE TABLE leaderboard.matches (
  id uuid PRIMARY KEY,
  winner_id uuid NOT NULL REFERENCES leaderboard.accounts(id),
  loser_id uuid NOT NULL REFERENCES leaderboard.accounts(id),
  winner_skin text NOT NULL,
  loser_skin text NOT NULL,
  completed_at timestamptz NOT NULL,
  CHECK (winner_id <> loser_id)
);
CREATE INDEX ON leaderboard.matches (winner_id, completed_at DESC, id DESC);
CREATE INDEX ON leaderboard.matches (loser_id, completed_at DESC, id DESC);

GRANT SELECT (id, issuer, subject, nickname, opted_in_at),
  INSERT (id, issuer, subject), UPDATE (nickname, opted_in_at)
  ON leaderboard.accounts TO movestop_leaderboard_app;
GRANT SELECT, INSERT, DELETE ON leaderboard.sessions, leaderboard.login_attempts TO movestop_leaderboard_app;
-- PostgreSQL requires UPDATE on at least one column to take a row lock.
GRANT UPDATE (expires_at) ON leaderboard.sessions TO movestop_leaderboard_app;
GRANT SELECT, INSERT ON leaderboard.matches TO movestop_leaderboard_app;

COMMIT;
