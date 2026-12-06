import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { clampElo, eloChange } from '../shared/ranking.js'
import { matchCurrency, startingWallet } from '../shared/economy.js'
import { freeInventoryIds } from '../shared/inventory.js'
import { freePerkIds } from '../shared/perks.js'

const economyColumns = `users.ripc, users.kb, users.legacy_inventory, ARRAY(
  SELECT item_id FROM account_inventory_unlocks WHERE account_id = users.id ORDER BY item_id
) AS purchased_items, ARRAY(
  SELECT perk_id FROM account_perk_unlocks WHERE account_id = users.id ORDER BY perk_id
) AS purchased_perks`

export function accountEconomy(row) {
  return {
    wallet: { ripc: row.ripc ?? startingWallet.ripc, kb: row.kb ?? startingWallet.kb },
    unlockedItemIds: [...new Set([...freeInventoryIds, ...(row.purchased_items ?? [])])],
    unlockedPerkIds: [...new Set([...freePerkIds, ...(row.purchased_perks ?? [])])],
    legacyInventory: row.legacy_inventory === true,
  }
}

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
    for (const version of ['001_accounts', '002_username_symbols', '003_account_recovery_keys', '004_account_ranks',
      '005_account_economy', '006_account_perk_unlocks']) {
      const applied = await client.query('SELECT version FROM schema_migrations WHERE version = $1', [version])
      if (applied.rowCount) continue
      const migration = new URL('./migrations/' + version + '.sql', import.meta.url)
      await client.query(await readFile(migration, 'utf8'))
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version])
    }
  })
}

async function settleRankedResults(client, { matchId, modeId, players }) {
  const claimed = await client.query(`
    INSERT INTO ranked_matches (id, mode_id) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING
  `, [matchId, modeId])
  if (claimed.rowCount) {
    const byAccount = new Map(players.map((player) => [player.accountId, player]))
    const { rows } = await client.query(`
      SELECT id, elo FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE
    `, [[...byAccount.keys()]])
    if (rows.length !== players.length) throw new Error('A ranked match account is unavailable.')
    for (const { id, elo } of rows) {
      const player = byAccount.get(id)
      const after = clampElo(elo + eloChange(modeId, players.length, player))
      if (after !== elo) await client.query('UPDATE users SET elo = $2 WHERE id = $1', [id, after])
      await client.query(`
        INSERT INTO ranked_match_players
        (match_id, account_id, placement, score, kills, deaths, penalties, forfeited, elo_before, elo_after)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      `, [matchId, id, player.placement, player.score, player.kills, player.deaths, player.penalties, player.forfeited, elo, after])
    }
  }
  const { rows } = await client.query(`
    SELECT account_id AS "accountId", elo_before AS before, elo_after AS after
    FROM ranked_match_players WHERE match_id = $1 ORDER BY account_id
  `, [matchId])
  return rows
}

export function createAccounts(pool) {
  function purchase(accountId, id, { currency, value }, perk) {
    return transaction(pool, async (client) => {
      const lock = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [accountId])
      if (!lock.rowCount) return null
      const { rows: [account] } = await client.query(`SELECT ${economyColumns} FROM users WHERE id = $1`, [accountId])
      const owned = perk ? account.purchased_perks : account.purchased_items
      if (value == null || owned.includes(id)) return { economy: accountEconomy(account), chargedAmount: 0 }
      if (account[currency] < value) return null
      account[currency] -= value
      await client.query('UPDATE users SET ripc = $2, kb = $3 WHERE id = $1', [accountId, account.ripc, account.kb])
      const insert = perk ? 'INSERT INTO account_perk_unlocks (account_id, perk_id) VALUES ($1, $2)'
        : 'INSERT INTO account_inventory_unlocks (account_id, item_id) VALUES ($1, $2)'
      await client.query(insert, [accountId, id])
      owned.push(id)
      return { economy: accountEconomy(account), chargedAmount: value }
    })
  }

  return {
    async check() {
      await pool.query('SELECT 1')
    },
    async register(username, email, passwordHash, accountKeyHash) {
      await pool.query('INSERT INTO users (id, username, email, password_hash, account_key_hash) VALUES ($1, $2, $3, $4, $5)',
        [randomUUID(), username, email, passwordHash, accountKeyHash])
    },
    async findUser(username) {
      const result = await pool.query(`
        SELECT id, username, password_hash, ${economyColumns} FROM users WHERE lower(username) = lower($1)
      `, [username])
      return result.rows[0]
    },
    async createSession(user, tokenHash, expiresAt, initialKeyHash, previousTokenHash) {
      return transaction(pool, async (client) => {
        // Serialize first-time key issuance and check that the verified password is still current.
        const { rows: [verified] } = await client.query(`
          SELECT account_key_hash FROM users WHERE id = $1 AND password_hash = $2 FOR UPDATE
        `, [user.id, user.password_hash])
        if (!verified) return null
        const keyIssued = verified.account_key_hash === null
        if (keyIssued) {
          await client.query('UPDATE users SET account_key_hash = $2 WHERE id = $1', [user.id, initialKeyHash])
        }
        if (previousTokenHash) {
          await client.query('DELETE FROM auth_sessions WHERE token_hash = $1', [previousTokenHash])
        }
        await client.query('INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)',
          [user.id, tokenHash, expiresAt])
        return { keyIssued }
      })
    },
    async findSession(tokenHash) {
      const result = await pool.query(`
        SELECT users.id, users.username, users.elo, auth_sessions.expires_at, ${economyColumns}
        FROM auth_sessions JOIN users ON users.id = auth_sessions.user_id
        WHERE auth_sessions.token_hash = $1 AND auth_sessions.expires_at > now()
      `, [tokenHash])
      return result.rows[0]
    },
    async deleteSession(tokenHash) {
      await pool.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash])
    },
    purchaseItem(accountId, itemId, price) {
      return purchase(accountId, itemId, price, false)
    },
    purchasePerk(accountId, perkId, price) {
      return purchase(accountId, perkId, price, true)
    },
    async settleRankedMatch(match) {
      return transaction(pool, (client) => settleRankedResults(client, match))
    },
    async settleMatch({ matchId, modeId, roomType, players }) {
      return transaction(pool, async (client) => {
        const ranks = roomType === 'ranked' ? await settleRankedResults(client, { matchId, modeId, players }) : []
        const finishers = new Map(players.filter(({ rewardPlacement }) => rewardPlacement != null)
          .map((player) => [player.accountId, player]))
        const awards = []
        if (finishers.size) {
          const { rows } = await client.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
            [[...finishers.keys()]])
          for (const { id } of rows) {
            const { rewardPlacement, kills } = finishers.get(id)
            const { ripc, kb } = matchCurrency(modeId, roomType, { placement: rewardPlacement, kills })
            const receipt = await client.query(`
              INSERT INTO match_currency_rewards (match_id, account_id, ripc, kb) VALUES ($1, $2, $3, $4)
              ON CONFLICT (match_id, account_id) DO NOTHING
            `, [matchId, id, ripc, kb])
            if (receipt.rowCount) {
              await client.query('UPDATE users SET ripc = ripc + $2, kb = kb + $3 WHERE id = $1', [id, ripc, kb])
            }
          }
          const receipts = await client.query(`
            SELECT account_id AS "accountId", ripc, kb FROM match_currency_rewards WHERE match_id = $1
          `, [matchId])
          awards.push(...receipts.rows)
        }
        return { ranks, awards }
      })
    },
    async completeReset(email, accountKeyHash, passwordHash, replacementKeyHash) {
      return transaction(pool, async (client) => {
        const { rows: [user] } = await client.query(`
          SELECT id FROM users WHERE lower(email) = $1 AND account_key_hash = $2 FOR UPDATE
        `, [email, accountKeyHash])
        if (!user) return false
        await client.query('UPDATE users SET password_hash = $2, account_key_hash = $3 WHERE id = $1',
          [user.id, passwordHash, replacementKeyHash])
        await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [user.id])
        return true
      })
    },
    async pruneExpired() {
      await pool.query('DELETE FROM auth_sessions WHERE expires_at <= now()')
    },
  }
}
