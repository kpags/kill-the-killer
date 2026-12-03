ALTER TABLE users ADD COLUMN elo integer NOT NULL DEFAULT 1 CHECK (elo BETWEEN 1 AND 850);

CREATE TABLE ranked_matches (
  id uuid PRIMARY KEY,
  mode_id text NOT NULL CHECK (mode_id IN ('Hitman', 'last_man_standing')),
  settled_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ranked_match_players (
  match_id uuid NOT NULL REFERENCES ranked_matches(id),
  account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  placement integer NOT NULL,
  score integer NOT NULL,
  kills integer NOT NULL,
  deaths integer NOT NULL,
  penalties integer NOT NULL,
  forfeited boolean NOT NULL,
  elo_before integer NOT NULL,
  elo_after integer NOT NULL,
  PRIMARY KEY (match_id, account_id)
);

CREATE INDEX ranked_match_players_account_idx ON ranked_match_players (account_id);
