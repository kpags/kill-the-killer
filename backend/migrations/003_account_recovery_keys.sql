ALTER TABLE users ADD COLUMN account_key_hash text CHECK (account_key_hash ~ '^[0-9a-f]{64}$');

DROP TABLE password_resets;
