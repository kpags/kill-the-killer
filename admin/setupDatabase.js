import pg from 'pg'

async function provision() {
  const ownerUrl = new URL(process.env.DATABASE_URL)
  const adminUrl = new URL(process.env.ADMIN_DATABASE_URL)
  const role = decodeURIComponent(adminUrl.username)
  const password = decodeURIComponent(adminUrl.password)

  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role) || role.startsWith('pg_')
    || role === decodeURIComponent(ownerUrl.username) || password.length < 16 || password.startsWith('replace_with_')
    || ownerUrl.pathname !== adminUrl.pathname || ownerUrl.host !== adminUrl.host) {
    throw new Error('Use a separate AdminJS database login with a password of at least 16 characters, targeting the game database.')
  }

  const pool = new pg.Pool({ connectionString: ownerUrl.href })
  try {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(157520242)')
      const { rows: [existingRole] } = await client.query(`
        SELECT shobj_description(oid, 'pg_authid') AS description
        FROM pg_roles WHERE rolname = $1
      `, [role])
      if (existingRole && existingRole.description !== 'Kill the Killer AdminJS login') {
        throw new Error('ADMIN_DATABASE_URL must identify a new login or one previously provisioned by this command.')
      }

      const { rows: [{ quotedPassword }] } = await client.query('SELECT quote_literal($1::text) AS "quotedPassword"', [password])
      const identifier = `"${role}"`
      if (!existingRole) {
        await client.query(`CREATE ROLE ${identifier} NOLOGIN`)
        await client.query(`COMMENT ON ROLE ${identifier} IS 'Kill the Killer AdminJS login'`)
      }
      await client.query(`
        ALTER ROLE ${identifier} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${quotedPassword}
      `)

      await client.query(`
        CREATE SCHEMA IF NOT EXISTS ktk_admin;
        REVOKE ALL ON SCHEMA ktk_admin FROM PUBLIC;
        CREATE TABLE IF NOT EXISTS ktk_admin.sessions (
          sid varchar PRIMARY KEY,
          sess json NOT NULL,
          expire timestamp(6) NOT NULL
        );
        CREATE INDEX IF NOT EXISTS admin_sessions_expire_idx ON ktk_admin.sessions (expire);

        CREATE OR REPLACE FUNCTION ktk_admin.set_player_password(target_id uuid, new_hash text)
        RETURNS boolean
        LANGUAGE sql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
          WITH updated AS (
            UPDATE public.users SET password_hash = new_hash
            WHERE id = target_id AND new_hash ~ '^[a-f0-9]{32}:[a-f0-9]{64}$'
            RETURNING id
          ), revoked AS (
            DELETE FROM public.auth_sessions WHERE user_id IN (SELECT id FROM updated)
          )
          SELECT EXISTS (SELECT 1 FROM updated);
        $$;
        REVOKE ALL ON FUNCTION ktk_admin.set_player_password(uuid, text) FROM PUBLIC;
      `)
      await client.query(`
        GRANT USAGE ON SCHEMA public, ktk_admin TO ${identifier};
        GRANT SELECT (id, username, email, elo, created_at), UPDATE (username, email) ON public.users TO ${identifier};
        GRANT SELECT ON public.ranked_matches, public.ranked_match_players TO ${identifier};
        GRANT SELECT, INSERT, UPDATE, DELETE ON ktk_admin.sessions TO ${identifier};
        GRANT EXECUTE ON FUNCTION ktk_admin.set_player_password(uuid, text) TO ${identifier};
      `)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } finally {
    await pool.end()
  }
}

try {
  await provision()
  console.log('Admin database access is ready.')
} catch (error) {
  // Connection and SQL errors can include credentials from the provisioning statements.
  console.error(error.code || error instanceof TypeError
    ? 'Could not provision AdminJS access. Check DATABASE_URL, ADMIN_DATABASE_URL, and database owner permissions.'
    : error.message)
  process.exitCode = 1
}
