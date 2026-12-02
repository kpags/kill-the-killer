ALTER TABLE users
  DROP CONSTRAINT users_username_check,
  ADD CONSTRAINT users_username_check CHECK (username COLLATE "C" ~ '^[!-~]{1,20}$');
