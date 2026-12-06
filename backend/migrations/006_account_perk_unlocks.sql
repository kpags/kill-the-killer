CREATE TABLE account_perk_unlocks (
  account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  perk_id text NOT NULL,
  PRIMARY KEY (account_id, perk_id)
);
