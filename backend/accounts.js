import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'

async function transaction(pool, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function migrateAccounts(pool) {
  await transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(157520241)')
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY)')
    for (const version of ['001_accounts', '002_username_symbols']) {
      const applied = await client.query('SELECT version FROM schema_migrations WHERE version = $1', [version])
      if (applied.rowCount) continue
      const migration = new URL('./migrations/' + version + '.sql', import.meta.url)
      await client.query(await readFile(migration, 'utf8'))
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version])
    }
  })
}

export function createAccounts(pool) {
  return {
    async check() {
      await pool.query('SELECT 1')
    },
    async register(username, email, passwordHash) {
      await pool.query('INSERT INTO users (id, username, email, password_hash) VALUES ($1, $2, $3, $4)',
        [randomUUID(), username, email, passwordHash])
    },
    async findUser(username) {
      const result = await pool.query('SELECT id, username, password_hash FROM users WHERE lower(username) = lower($1)',
        [username])
      return result.rows[0]
    },
    async createSession(user, tokenHash, expiresAt) {
      // Lock the user while checking the verified hash so a concurrent reset cannot leave an old login valid.
      const result = await pool.query(`
        WITH verified AS (
          SELECT id FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE
        )
        INSERT INTO auth_sessions (user_id, token_hash, expires_at)
        SELECT id, $3, $4 FROM verified
      `, [user.id, user.password_hash, tokenHash, expiresAt])
      return result.rowCount === 1
    },
    async findSession(tokenHash) {
      const result = await pool.query(`
        SELECT users.id, users.username, auth_sessions.expires_at
        FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
        WHERE auth_sessions.token_hash = $1 AND auth_sessions.expires_at > now()
      `, [tokenHash])
      return result.rows[0]
    },
    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash])
    },
    async createReset(email, tokenHash, expiresAt) {
      const result = await pool.query(`
        WITH recipient AS (
          SELECT id FROM users WHERE lower(email) = $1 FOR UPDATE
        )
        INSERT INTO password_resets (user_id, token_hash, expires_at)
        SELECT id, $2, $3 FROM recipient
        ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at
      `, [email, tokenHash, expiresAt])
      return result.rowCount === 1
    },
    async deleteReset(tokenHash) {
      await pool.query('DELETE FROM password_resets WHERE token_hash = $1', [tokenHash])
    },
    async completeReset(email, tokenHash, passwordHash) {
      return transaction(pool, async (client) => {
        const { rows: [user] } = await client.query('SELECT id FROM users WHERE lower(email) = $1 FOR UPDATE', [email])
        if (!user) return false
        const token = await client.query(`
          DELETE FROM password_resets WHERE user_id = $1 AND token_hash = $2 AND expires_at > now()
        `, [user.id, tokenHash])
        if (!token.rowCount) return false
        await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, passwordHash])
        await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [user.id])
        return true
      })
    },
    async pruneExpired() {
      await pool.query('DELETE FROM auth_sessions WHERE expires_at <= now()')
      await pool.query('DELETE FROM password_resets WHERE expires_at <= now()')
    },
  }
}
