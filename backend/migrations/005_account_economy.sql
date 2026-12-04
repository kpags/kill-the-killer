ALTER TABLE users
  ADD COLUMN ripc integer NOT NULL DEFAULT 500 CHECK (ripc >= 0),
  ADD COLUMN kb integer NOT NULL DEFAULT 5 CHECK (kb >= 0),
  ADD COLUMN legacy_inventory boolean NOT NULL DEFAULT true;

ALTER TABLE users ALTER COLUMN legacy_inventory SET DEFAULT false;

CREATE TABLE account_inventory_unlocks (
  account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id text NOT NULL,
  PRIMARY KEY (account_id, item_id)
);

CREATE TABLE match_currency_rewards (
  match_id uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ripc integer NOT NULL CHECK (ripc >= 0),
  kb integer NOT NULL CHECK (kb >= 0),
  PRIMARY KEY (match_id, account_id)
);
