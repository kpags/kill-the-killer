import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { crc32, deflateSync } from 'node:zlib'
import test from 'node:test'
import { WebSocket } from 'ws'
import { createLobbyServer } from '../server/lobby.js'
import { createParkSession } from '../server/parkSession.js'
import { hostPageExitCode } from '../shared/lobbyRules.js'
import { areas, areasFor, constrain } from '../shared/park.js'
import { artHeight, artWidth } from '../shared/parkActivity.js'

function createGameWithPlayersInMain(players, random, modeId, startedAt) {
  const game = createParkSession(players, random, modeId, startedAt)
  const positions = [[130, 290], [215, 311], [338, 290]]
  for (const [index, actor] of [...game.players.values()].entries()) {
    const [x, y] = positions[index]
    Object.assign(actor, { area: 0, x, y })
  }
  return game
}

function createBotEncounter(players, _random, modeId, startedAt) {
  const game = createParkSession(players, () => 0, modeId, startedAt)
  game.npcs.clear()
  game.walkers.length = 0
  const [host, ...others] = game.players.values()
  const bot = others.find((actor) => actor.isBot)
  const guests = others.filter((actor) => !actor.isBot)
  game.targetOrder = [bot.id, host.id, ...guests.map(({ id }) => id)]
  Object.assign(host, { area: 0, x: 215, y: 295 })
  Object.assign(bot, { area: 0, x: 200, y: 295 })
  for (const guest of guests) Object.assign(guest, { area: 1, x: 200, y: 295 })
  return game
}

async function setup(context, { autoLoadMap = true, guestAccounts = [], ownedPerks = {}, ...options } = {}) {
  const authenticate = async (cookie) => {
    if (!cookie?.startsWith('test-account=')) return null
    const username = decodeURIComponent(cookie.slice('test-account='.length))
    return { id: username, username, expiresAt: Date.now() + 60_000, unlockedPerkIds: ownedPerks[username],
      ...(guestAccounts.includes(username) && { isGuest: true }) }
  }
  const server = createLobbyServer({ port: 0, host: '127.0.0.1', reconnectGraceMs: 500, authenticate, ...options })
  context.after(() => new Promise((resolve) => {
    for (const socket of server.clients) socket.terminate()
    server.close(resolve)
  }))
  await once(server, 'listening')
  const url = `ws://127.0.0.1:${server.address().port}/ws`

  let nextAccount = 0
  return async function connect(username = `Player ${++nextAccount}`) {
    const headers = username ? { Cookie: 'test-account=' + encodeURIComponent(username) } : {}
    const socket = new WebSocket(url, { headers })
    const messages = []
    let requestId = 0
    let loadingId
    let room
    socket.on('message', (event) => {
      const message = JSON.parse(event.toString())
      messages.push(message)
      if (message.type !== 'room') return
      room = message.room
      if (autoLoadMap && room.phase === 'loading' && room.loadingId !== loadingId) {
        loadingId = room.loadingId
        socket.send(JSON.stringify({ type: 'map_ready', requestId: ++requestId, loadingId }))
      }
    })
    await once(socket, 'open')

    async function waitFor(predicate, timeout = 2000) {
      let index = messages.findIndex(predicate)
      while (index < 0) {
        await once(socket, 'message', { signal: AbortSignal.timeout(timeout) })
        index = messages.findIndex(predicate)
      }
      return messages.splice(0, index + 1).at(-1)
    }

    return {
      socket,
      username,
      reconnect: () => connect(username),
      waitFor,
      async command(type, attributes) {
        const id = ++requestId
        socket.send(JSON.stringify({ type, requestId: id, ...attributes }))
        const result = await waitFor((message) => message.type === 'result' && message.requestId === id)
        if (type === 'start' && autoLoadMap && !result.error) {
          while (room?.phase !== 'park') await once(socket, 'message', { signal: AbortSignal.timeout(2000) })
        }
        return result
      },
    }
  }
}

test('guest players can join Chill and reconnect, while Ranked joins and room changes are denied', async (context) => {
  const guestName = 'Guest-12345678'
  const connect = await setup(context, { guestAccounts: [guestName] })
  const [rankedHost, chillHost, guest] = await Promise.all([connect(), connect(), connect(guestName)])
  const ranked = await rankedHost.command('create')
  assert.equal((await rankedHost.command('set_room_type', { roomType: 'ranked' })).error, undefined)
  const { rooms: [rankedEntry] } = await rankedHost.command('list_rooms')
  const chill = await chillHost.command('create')
  const { rooms } = await guest.command('list_rooms')
  assert.deepEqual(rooms.map(({ roomType }) => roomType), ['chill'])
  assert.match((await guest.command('join', { code: ranked.room.code })).error, /only play in Chill/)
  assert.match((await guest.command('join_public', { roomId: rankedEntry.id })).error, /only play in Chill/)

  const publicJoin = await guest.command('join_public', { roomId: rooms[0].id })
  assert.equal(publicJoin.room.slots[1].isGuest, true)
  assert.equal(publicJoin.room.slots[1].rankId, undefined)
  assert.equal(publicJoin.room.slots[0].isGuest, undefined)
  assert.equal((await guest.command('leave')).error, undefined)

  assert.equal((await chillHost.command('set_visibility', { isPublic: false })).error, undefined)
  assert.deepEqual((await guest.command('list_rooms')).rooms, [])
  const privateJoin = await guest.command('join', { code: chill.room.code })
  assert.equal(privateJoin.playerId, privateJoin.room.slots[1].id)
  guest.socket.close()
  await chillHost.waitFor(({ room }) => room?.slots[1]?.connected === false)
  assert.match((await chillHost.command('set_room_type', { roomType: 'ranked' })).error, /only play in Chill/)
  const restored = await guest.reconnect()
  const resumed = await restored.command('resume', { token: privateJoin.token })
  assert.equal(resumed.playerId, privateJoin.playerId)
  assert.equal(resumed.room.slots[1].isGuest, true)
  assert.equal((await restored.command('leave')).error, undefined)
  assert.equal((await chillHost.command('set_room_type', { roomType: 'ranked' })).error, undefined)
})

test('a guest can host Chill with a registered player and bot and equip the normal item loadout', async (context) => {
  const guestName = 'Guest-89ABCDEF'
  const connect = await setup(context, {
    guestAccounts: [guestName],
    createGame: (...arguments_) => {
      const match = createParkSession(...arguments_)
      assert.equal(match.ranking, undefined)
      return match
    },
    settleRankedMatch: () => assert.fail('A guest match must never settle Ranked results'),
  })
  const [guest, player] = await Promise.all([connect(guestName), connect()])
  const inventory = ['butterfly_knife', 'pistol', 'flashbang', 'tear_gas']
  const perks = ['gomu_gomu', 'athletic']
  const created = await guest.command('create', { inventory, perks })
  assert.equal(created.room.roomType, 'chill')
  assert.match((await guest.command('set_room_type', { roomType: 'ranked' })).error, /only play in Chill/)
  const joined = await player.command('join', { code: created.room.code })
  assert.equal((await guest.command('add_bot', { index: 2 })).error, undefined)
  await ready(guest, created.playerId)
  await ready(player, joined.playerId)
  assert.equal((await guest.command('start')).error, undefined)
  const { state } = await guest.waitFor(({ type }) => type === 'park')
  assert.deepEqual(state.inventory, inventory)
  assert.deepEqual(state.perks, perks)
  assert.equal(state.rankResult, undefined)
  assert.equal((await guest.command('equip_item', { itemId: 'pistol' })).error, undefined)
})

test('a guest name is editable by its owner and lasts for the current room and match', async (context) => {
  const guestName = 'Guest-76543210'
  const displayName = 'Nova!@#$%&12345'
  let matchName
  const connect = await setup(context, {
    guestAccounts: [guestName],
    createGame(players, ...options) {
      matchName = players.find(({ isGuest }) => isGuest)?.name
      return createParkSession(players, ...options)
    },
  })
  const [host, guest] = await Promise.all([connect(), connect(guestName)])
  const created = await host.command('create')
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal(joined.room.slots[1].name, guestName)

  for (const name of ['', `${displayName}a`, 'Nova 1', 'Nova\n']) {
    assert.match((await guest.command('rename', { playerId: joined.playerId, name })).error, /without spaces/)
  }
  assert.ok((await host.command('rename', { playerId: joined.playerId, name: displayName })).error)
  assert.ok((await guest.command('rename', { playerId: created.playerId, name: displayName })).error)
  assert.ok((await host.command('rename', { playerId: created.playerId, name: displayName })).error)

  assert.equal((await guest.command('rename', { playerId: joined.playerId, name: displayName })).error, undefined)
  await host.waitFor(({ room }) => room?.slots[1]?.name === displayName)
  guest.socket.close()
  await host.waitFor(({ room }) => room?.slots[1]?.connected === false)
  const restored = await guest.reconnect()
  const resumed = await restored.command('resume', { token: joined.token })
  assert.equal(resumed.room.slots[1].name, displayName)

  await ready(host, created.playerId)
  await ready(restored, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.equal(matchName, displayName)
  assert.equal((await restored.command('leave')).error, undefined)
  const nextRoom = await restored.command('create')
  assert.equal(nextRoom.room.slots[0].name, guestName)
})

async function readyRoom(host, guests, { ranked = false, mapId, modeId } = {}) {
  const created = await host.command('create')
  if (ranked) assert.equal((await host.command('set_room_type', { roomType: 'ranked' })).error, undefined)
  if (mapId) assert.equal((await host.command('select_map', { mapId })).error, undefined)
  if (modeId) assert.equal((await host.command('select_mode', { modeId })).error, undefined)
  const joined = []
  for (const guest of guests) joined.push(await guest.command('join', { code: created.room.code }))
  await ready(host, created.playerId)
  for (const [index, guest] of guests.entries()) await ready(guest, joined[index].playerId)
  return [created, ...joined]
}

test('map loading locks the room and waits for each online human to confirm the current attempt', async (context) => {
  let startedAt
  const connect = await setup(context, {
    autoLoadMap: false,
    reconnectGraceMs: 50,
    createGame(players, random, modeId, now, mapId) {
      startedAt = now
      return createParkSession(players, random, modeId, now, mapId)
    },
  })
  const [host, guest, viewer] = await Promise.all([connect(), connect(), connect()])
  const [created, joined] = await readyRoom(host, [guest], { mapId: 'city', modeId: 'Hitman' })
  await host.command('start')
  const { room: { loadingId, selectedMapId, loadingProgress } } = await guest.waitFor((message) => message.room?.phase === 'loading')
  assert.equal(selectedMapId, 'city')
  assert.deepEqual([loadingProgress.ready, loadingProgress.total], [0, 2])
  assert.deepEqual((await viewer.command('list_rooms')).rooms, [])
  assert.match((await viewer.command('join', { code: created.room.code })).error, /loading/)
  assert.match((await host.command('select_map', { mapId: 'park' })).error, /loading/)
  await guest.command('map_ready', { loadingId })
  await guest.command('map_ready', { loadingId })
  await host.command('map_ready', { loadingId: 'old' })
  assert.equal(startedAt, undefined)

  guest.socket.close()
  await host.waitFor(({ room }) => room?.loadingId === loadingId && room.slots[1]?.connected === false)
  await delay(100)
  const reconnected = await guest.reconnect()
  assert.equal((await reconnected.command('resume', { token: joined.token })).room.loadingId, loadingId)
  await host.command('map_ready', { loadingId })
  assert.equal(startedAt, undefined)
  const beforeStart = performance.now()
  await reconnected.command('map_ready', { loadingId })
  const { state } = await host.waitFor((message) => message.type === 'park')
  assert.ok(startedAt >= beforeStart)
  assert.equal(state.mapId, 'city')
  assert.ok(state.matchEndsAt > state.serverTime)
})

test('failed map load returns the full roster to the lobby and ignores messages from the failed attempt', async (context) => {
  const connect = await setup(context, { autoLoadMap: false })
  const [host, first, second] = await Promise.all([connect(), connect(), connect()])
  const [created] = await readyRoom(host, [first, second])
  await host.command('start')
  const { room: { loadingId } } = await first.waitFor((message) => message.room?.phase === 'loading')
  await second.command('map_ready', { loadingId })
  await host.command('map_failed', { loadingId })
  for (const client of [host, first, second]) {
    const { room } = await client.waitFor(({ room }) => room?.phase === 'lobby' && room.startError)
    assert.match(room.startError, /could not load/)
    assert.equal(room.code, created.room.code)
    assert.equal(room.hostId, created.playerId)
    assert.equal(room.slots.filter(Boolean).length, 3)
  }
  await host.command('start')
  const { room: retried } = await first.waitFor(({ room }) => room?.phase === 'loading' && room.loadingId !== loadingId)
  await host.command('map_failed', { loadingId })
  await first.command('map_ready', { loadingId })
  await host.command('map_ready', { loadingId: retried.loadingId })
  await second.command('map_ready', { loadingId: retried.loadingId })
  const { room: waiting } = await second.waitFor(({ room }) => room?.loadingId === retried.loadingId && room.loadingProgress?.ready === 2)
  assert.equal(waiting.phase, 'loading')
  await first.command('map_ready', { loadingId: retried.loadingId })
  await second.waitFor(({ type }) => type === 'park')
})

test('map load timeout returns all six human players to the lobby even when enough are ready', async (context) => {
  const connect = await setup(context, { autoLoadMap: false, mapLoadTimeoutMs: 250 })
  const [host, ...guests] = await Promise.all(Array.from({ length: 6 }, () => connect()))
  const [created] = await readyRoom(host, guests)
  await host.command('start')
  const { room: { loadingId } } = await guests.at(-1).waitFor((message) => message.room?.phase === 'loading')
  await Promise.all([host, ...guests.slice(0, -1)].map((client) => client.command('map_ready', { loadingId })))
  for (const client of [host, ...guests]) {
    const { room } = await client.waitFor(({ room }) => room?.startError)
    assert.equal(room.phase, 'lobby')
    assert.equal(room.code, created.room.code)
    assert.equal(room.slots.filter(Boolean).length, 6)
    assert.match(room.startError, /too long to load/)
  }
})

test('Ranked stop votes enforce host authority, freeze actions and time, and resume on a tie', async (context) => {
  let game
  const connect = await setup(context, {
    settleMatch() { assert.fail('Stopping should skip match settlement.') },
    createGame(...args) {
      game = createParkSession(...args)
      return game
    },
  })
  const [host, guest] = await Promise.all([connect(), connect()])
  const [, joined] = await readyRoom(host, [guest], { ranked: true, modeId: 'Hitman' })
  await host.command('start')
  assert.match((await guest.command('leave')).error, /Only host can initiate/)
  assert.match((await guest.command('begin_stop_vote')).error, /Only host can initiate/)
  assert.match((await host.command('leave')).error, /Start a vote/)
  assert.equal((await host.command('begin_stop_vote')).error, undefined)
  const { state: paused } = await guest.waitFor((message) => message.state?.stopVote)
  const voteId = paused.stopVote.id
  assert.deepEqual([paused.stopVote.stop, paused.stopVote.continue, paused.stopVote.choice], [1, 0, undefined])
  const resumed = await guest.reconnect()
  await resumed.command('resume', { token: joined.token })
  assert.match((await resumed.command('cast_stop_vote', { voteId: 'old', choice: 'continue' })).error, /closed/)
  assert.match((await resumed.command('interact')).error, /paused/)
  resumed.socket.send(JSON.stringify({ type: 'game_input', x: 1, y: 0, sprint: true }))
  const { state: frozen } = await resumed.waitFor((message) => message.state?.stopVote?.remainingMs < paused.stopVote.remainingMs)
  assert.equal(frozen.serverTime, paused.serverTime)
  assert.deepEqual(frozen.actors, paused.actors)
  assert.equal((await resumed.command('cast_stop_vote', { voteId, choice: 'continue' })).error, undefined)
  const { state: running } = await host.waitFor((message) => message.state && !message.state.stopVote
    && message.state.serverTime >= paused.serverTime)
  assert.equal(running.matchEndsAt, paused.matchEndsAt)
  assert.ok(game.pausedMs > 0)
  await host.command('begin_stop_vote')
  const { state: next } = await resumed.waitFor((message) => message.state?.stopVote?.id !== voteId && message.state?.stopVote)
  await resumed.command('cast_stop_vote', { voteId: next.stopVote.id, choice: 'stop' })
  for (const player of [host, resumed]) {
    assert.match((await player.waitFor((message) => message.type === 'room_closed')).reason, /stopped by vote/)
  }
  assert.equal(game.result, null)
  assert.equal(game.ranking.settlement, undefined)
})

test('the stop vote settles on timeout with uncast votes excluded', async (context) => {
  const connect = await setup(context, { stopVoteMs: 100, settleRankedMatch: async () => [] })
  const [host, guest] = await Promise.all([connect(), connect()])
  await readyRoom(host, [guest], { ranked: true })
  await host.command('start')
  await host.command('begin_stop_vote')
  assert.match((await guest.waitFor((message) => message.type === 'room_closed')).reason, /stopped by vote/)
})

test('a stop ballot survives reconnect grace and drops when the voter leaves the match', async (context) => {
  const connect = await setup(context, { reconnectGraceMs: 300, settleRankedMatch: async () => [] })
  const [host, guest, third] = await Promise.all([connect(), connect(), connect()])
  const [, joined] = await readyRoom(host, [guest, third], { ranked: true })
  await host.command('start')
  await host.command('begin_stop_vote')
  const { state: { stopVote } } = await guest.waitFor((message) => message.state?.stopVote)
  await guest.command('cast_stop_vote', { voteId: stopVote.id, choice: 'stop' })
  const reconnect = await guest.reconnect()
  assert.equal((await reconnect.command('resume', { token: joined.token })).error, undefined)
  const { state: active } = await reconnect.waitFor((message) => message.state?.stopVote)
  assert.equal(active.stopVote.choice, 'stop')
  await reconnect.command('cast_stop_vote', { voteId: stopVote.id, choice: 'continue' })
  await host.command('cast_stop_vote', { voteId: stopVote.id, choice: 'continue' })
  reconnect.socket.close()
  const { state: dropped } = await third.waitFor((message) => message.state?.stopVote?.continue === 1
    && message.state.combatFeed.some(({ kind }) => kind === 'player-left'))
  assert.equal(dropped.stopVote.stop, 0)
  const afterGrace = await guest.reconnect()
  assert.equal((await afterGrace.command('resume', { token: joined.token })).code, 'SESSION_ENDED')
  await third.command('cast_stop_vote', { voteId: stopVote.id, choice: 'stop' })
  const { state: resumed } = await host.waitFor((message) => message.state && !message.state.stopVote
    && message.state.serverTime >= active.serverTime)
  assert.equal(resumed.matchEnded, false)
})

test('room authentication rejects anonymous upgrades and room tokens from a different account', async (context) => {
  const connect = await setup(context)
  await assert.rejects(connect(null), /401/)
  const alice = await connect('Alice')
  const bob = await connect('Bob')
  const created = await alice.command('create', { username: 'SomeoneElse' })
  assert.equal(created.room.slots[0].name, 'Alice')
  assert.equal((await bob.command('resume', { token: created.token })).code, 'SESSION_ENDED')
  const aliceReloaded = await alice.reconnect()
  assert.equal((await aliceReloaded.command('resume', { token: created.token })).playerId, created.playerId)
})

test('the lobby disconnects accounts when their API sessions are revoked', async (context) => {
  let authorized = true
  const authenticate = async (cookie) => authorized && cookie
    ? { id: 'alice', username: 'Alice', expiresAt: Date.now() + 60_000 }
    : null
  const connect = await setup(context, { authenticate, authRefreshMs: 40 })
  const client = await connect()
  assert.equal((await client.command('create')).error, undefined)
  const closed = once(client.socket, 'close')
  authorized = false
  assert.equal((await closed)[0], 4401)
})

async function ready(client, playerId) {
  assert.equal((await client.command('set_ready', { playerId, ready: true })).error, undefined)
}

test('the public room list reflects mode, occupancy and visibility without exposing invite codes', async (context) => {
  const connect = await setup(context)
  const host = await connect('Host')
  const guest = await connect('Guest')
  const visitor = await connect('Visitor')
  const viewer = await connect('Viewer')
  assert.deepEqual((await viewer.command('list_rooms')).rooms, [])

  const created = await host.command('create')
  assert.equal(created.room.isPublic, true)
  const [entry] = (await viewer.command('list_rooms')).rooms
  assert.ok(entry.id)
  assert.deepEqual(entry, { id: entry.id, hostName: 'Host', playerCount: 1, modeId: 'last_man_standing', roomType: 'chill' })
  const joined = await guest.command('join_public', { roomId: entry.id })
  assert.equal(joined.room.code, created.room.code)
  assert.match((await guest.command('set_visibility', { isPublic: false })).error, /Only the host/)
  assert.match((await host.command('set_visibility', { isPublic: 'false' })).error, /Choose public or private/)

  await host.command('set_visibility', { isPublic: false })
  await guest.waitFor(({ room }) => room?.isPublic === false)
  assert.deepEqual((await viewer.command('list_rooms')).rooms, [])
  assert.match((await visitor.command('join_public', { roomId: entry.id })).error, /no longer available/)
  const invited = await visitor.command('join', { code: created.room.code })
  assert.equal(invited.room.isPublic, false)

  await host.command('set_visibility', { isPublic: true })
  await host.command('select_mode', { modeId: 'Hitman' })
  for (const index of [3, 4, 5]) assert.equal((await host.command('add_bot', { index })).error, undefined)
  assert.deepEqual((await viewer.command('list_rooms')).rooms, [{ ...entry, playerCount: 6, modeId: 'Hitman' }])
  assert.match((await viewer.command('join_public', { roomId: entry.id })).error, /room is full/)

  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  await ready(visitor, invited.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.deepEqual((await viewer.command('list_rooms')).rooms, [])
  assert.match((await viewer.command('join_public', { roomId: entry.id })).error, /no longer available/)
})

test('Ranked is host-selected and human-only, including bot removal and public listings', async (context) => {
  const connect = await setup(context)
  const host = await connect('Host')
  const guest = await connect('Guest')
  const otherHostTab = await connect('Host')
  const created = await host.command('create')
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal(created.room.roomType, 'chill')
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.match((await guest.command('set_room_type', { roomType: 'ranked' })).error, /Only the host/)
  await host.command('add_bot', { index: 2 })
  assert.match((await host.command('set_room_type', { roomType: 'ranked' })).error, /Confirm removal/)
  assert.equal((await guest.command('list_rooms')).rooms[0].playerCount, 3)
  assert.equal((await host.command('set_room_type', { roomType: 'ranked', removeBots: true })).error, undefined)
  const { room } = await guest.waitFor(({ room }) => room?.roomType === 'ranked')
  assert.equal(room.slots[2], null)
  assert.deepEqual(room.slots.filter(Boolean).map(({ ready }) => ready), [false, false])
  assert.equal((await guest.command('list_rooms')).rooms[0].roomType, 'ranked')
  assert.match((await otherHostTab.command('join', { code: created.room.code })).error, /already in this Ranked room/)
  assert.match((await host.command('add_bot', { index: 2 })).error, /Bots cannot join/)
  assert.equal((await host.command('set_room_type', { roomType: 'chill' })).error, undefined)
  assert.equal((await host.command('add_bot', { index: 2 })).error, undefined)
})

test('human room slots share their saved rank ID and refresh on entry, account recheck, and reconnect', async (context) => {
  const ranks = new Map([['Host', 'unpaid_intern'], ['Guest', 'ceo_of_death']])
  const connect = await setup(context, {
    authRefreshMs: 100,
    async authenticate(cookie) {
      const username = decodeURIComponent(cookie.split('=')[1])
      return { id: username, username, expiresAt: Date.now() + 60_000, rankId: ranks.get(username) }
    },
  })
  const host = await connect('Host')
  ranks.set('Host', 'junior_eliminator')
  const created = await host.command('create', { rankId: 'ceo_of_death' })
  assert.equal(created.room.slots[0].rankId, 'junior_eliminator')
  const guest = await connect('Guest')
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal(joined.room.slots[1].rankId, 'ceo_of_death')
  assert.equal(Object.hasOwn(joined.room.slots[0], 'elo'), false)
  assert.equal(Object.hasOwn((await guest.command('list_rooms')).rooms[0], 'rankId'), false)
  await host.command('add_bot', { index: 2 })
  const { room } = await guest.waitFor(({ room }) => room?.slots[2]?.isBot)
  assert.equal(Object.hasOwn(room.slots[2], 'rankId'), false)
  ranks.set('Host', 'senior_problem_solver')
  await guest.waitFor(({ room }) => room?.slots[0]?.rankId === 'senior_problem_solver')

  guest.socket.close()
  ranks.set('Guest', 'chief_elimination_officer')
  const reconnected = await guest.reconnect()
  const resumed = await reconnected.command('resume', { token: joined.token })
  assert.equal(resumed.room.slots[1].rankId, 'chief_elimination_officer')
})

test('Ranked sends private saved results, restores them on reconnect, and closes after the results deadline', {
  timeout: 8500,
}, async (context) => {
  const attempts = []
  const logs = []
  const connect = await setup(context, {
    rankReturnMs: 500,
    logger: { error: (...details) => logs.push(details) },
    async settleMatch(match) {
      attempts.push(match)
      if (attempts.length === 1) throw new Error('Temporary failure')
      return {
        ranks: match.players.map(({ accountId }) => ({ accountId, before: 690, after: accountId === 'Host' ? 710 : 683 })),
        awards: match.players.map(({ accountId }) => ({ accountId, ripc: accountId === 'Host' ? 420 : 240, kb: 0 })),
      }
    },
    createGame(players, random, modeId, startedAt) {
      const game = createParkSession(players, random, modeId, startedAt)
      game.matchEndsAt = startedAt + 100
      return game
    },
  })
  const host = await connect('Host')
  const created = await host.command('create')
  await host.command('set_room_type', { roomType: 'ranked' })
  await host.command('select_mode', { modeId: 'Hitman' })
  assert.match((await host.command('start')).error, /Invite another human/)
  const guest = await connect('Guest')
  const joined = await guest.command('join', { code: created.room.code })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const winner = await host.waitFor(({ state }) => state?.result)
  assert.equal(winner.state.rankResult, undefined)
  const end = await host.waitFor(({ state }) => state?.rankResult?.after === 710, 4000)
  assert.equal(end.state.rankResult.before, 690)
  assert.deepEqual(end.state.rankResult.currency, { ripc: 420, kb: 0 })
  assert.equal(attempts.length, 2)
  assert.equal(attempts[0].matchId, attempts[1].matchId)
  assert.equal(logs.length, 1)
  const guestEnd = await guest.waitFor(({ state }) => state?.rankResult?.after === 683, 4000)
  assert.equal(guestEnd.state.rankResult.endsAt, end.state.rankResult.endsAt)
  assert.deepEqual(guestEnd.state.rankResult.currency, { ripc: 240, kb: 0 })
  const reconnected = await guest.reconnect()
  assert.equal((await reconnected.command('resume', { token: joined.token })).error, undefined)
  const resumed = await reconnected.waitFor(({ state }) => state?.rankResult)
  assert.deepEqual(resumed.state.rankResult, guestEnd.state.rankResult)
  assert.equal((await host.command('leave')).error, undefined)
  await reconnected.waitFor(({ type }) => type === 'room_closed', 3000)
})

test('Chill sanitizes locked loadouts, skips currency for early leavers and shows the winner their reward', { timeout: 8500 }, async (context) => {
  const submitted = []
  const connect = await setup(context, {
    guestAccounts: ['Guest'], rankReturnMs: 400,
    async settleMatch(match) {
      submitted.push(match)
      return { ranks: [], awards: [{ accountId: 'Host', ripc: 220, kb: 0 }] }
    },
  })
  const [host, guest] = await Promise.all([connect('Host'), connect('Guest')])
  const loadout = ['butterfly_knife', 'pistol', 'tear_gas', 'rock']
  const created = await host.command('create', { inventory: loadout })
  const joined = await guest.command('join', { code: created.room.code, inventory: loadout })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const { state } = await host.waitFor(({ type }) => type === 'park')
  assert.deepEqual(state.inventory, ['fist', 'poisoned_blowgun', 'smoke', 'rock'])
  assert.deepEqual((await guest.waitFor(({ type }) => type === 'park')).state.inventory, loadout)
  assert.equal((await guest.command('leave')).error, undefined)
  const end = await host.waitFor(({ state }) => state?.rankResult?.currency, 4000)
  assert.equal(end.state.rankResult.ranked, false)
  assert.deepEqual(end.state.rankResult.currency, { ripc: 220, kb: 0 })
  assert.equal(submitted.length, 1)
  assert.deepEqual(submitted[0].players, [{ accountId: 'Host', isGuest: false, rewardPlacement: 1, kills: 0 }])
})

test('one server runs City and Park rooms independently and resumes City on reconnect', async (context) => {
  const connect = await setup(context)
  const cityHost = await connect()
  const created = await cityHost.command('create')
  assert.equal(created.room.selectedMapId, 'park')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal((await cityHost.command('select_map', { mapId: 'city' })).error, undefined)
  assert.equal((await cityHost.command('select_mode', { modeId: 'Hitman' })).error, undefined)
  await ready(cityHost, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await cityHost.command('start')).error, undefined)

  const parkHost = await connect()
  const park = await parkHost.command('create')
  await ready(parkHost, park.playerId)
  assert.equal((await parkHost.command('add_bot', { index: 1 })).error, undefined)
  assert.equal((await parkHost.command('start')).error, undefined)
  assert.equal((await parkHost.waitFor(({ state }) => state?.mapId)).state.mapId, 'park')
  assert.equal((await guest.waitFor(({ state }) => state?.mapId)).state.mapId, 'city')
  const replacement = await guest.reconnect()
  const resumed = await replacement.command('resume', { token: joined.token })
  assert.equal(resumed.room.selectedMapId, 'city')
  const { state } = await replacement.waitFor(({ state }) => state?.mapId)
  assert.equal(state.mapId, 'city')
  assert.equal(state.actors.find(({ id }) => id === joined.playerId).mapId, 'city')
})

test('City Art uploads are restricted to the activity and published separately from gameplay snapshots', async (context) => {
  const connect = await setup(context, {
    createGame(players, random, modeId, startedAt, mapId) {
      const game = createParkSession(players, random, modeId, startedAt, mapId)
      const city = areasFor(mapId)
      const area = city.findIndex(({ id }) => id === 'art')
      const spot = city[area].spots.find(({ type }) => type.sub === 'art')
      const [left, , width] = spot.rect
      for (const actor of game.players.values()) {
        Object.assign(actor, { area }, constrain(city[area], left + width / 2, spot.y))
      }
      return game
    },
  })
  const host = await connect('Painter')
  const guest = await connect('Viewer')
  const created = await host.command('create')
  const joined = await guest.command('join', { code: created.room.code })
  await host.command('select_map', { mapId: 'city' })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.match((await guest.command('gallery_art')).error, /Open Art Painting/)
  await host.command('interact')
  await guest.command('interact')
  assert.deepEqual((await guest.command('gallery_art')).art, [])
  assert.match((await host.command('upload_art', { index: 0, chunk: 'aaaa', final: true })).error, /canvas image/)

  function pngChunk(type, data = Buffer.alloc(0)) {
    const chunk = Buffer.alloc(data.length + 12)
    chunk.writeUInt32BE(data.length)
    chunk.write(type, 4)
    data.copy(chunk, 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
    return chunk
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(artWidth)
  header.writeUInt32BE(artHeight, 4)
  header[8] = 8
  const image = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc((artWidth + 1) * artHeight))),
    pngChunk('IEND'),
  ]).toString('base64')
  assert.equal((await host.command('upload_art', { index: 0, chunk: image.slice(0, 32), final: false })).error, undefined)
  await host.command('interact')
  await host.command('interact')
  assert.match((await host.command('upload_art', { index: 1, chunk: image.slice(32), final: true })).error, /uploaded/)
  assert.equal((await host.command('upload_art', { index: 0, chunk: image.slice(0, 32), final: false })).error, undefined)
  assert.equal((await host.command('upload_art', { index: 1, chunk: image.slice(32), final: true })).error, undefined)
  const { state } = await guest.waitFor(({ state }) => state?.artRevision === 1)
  assert.equal(state.art, undefined)
  assert.deepEqual((await guest.command('gallery_art', { after: 0 })).art, [{ id: 1, artist: 'Painter', image }])
  assert.deepEqual((await guest.command('gallery_art', { after: 1 })).art, [])
})

test('only the host can kick another lobby player or bot and the kicked session cannot resume', { timeout: 5000 }, async (context) => {
  const connect = await setup(context)
  const host = await connect()
  const created = await host.command('create')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal((await host.command('add_bot', { index: 2 })).error, undefined)
  const bot = (await guest.waitFor(({ room }) => room?.slots[2]?.isBot)).room.slots[2]
  assert.match((await guest.command('kick', { playerId: bot.id })).error, /Only the host/)
  assert.match((await host.command('kick', { playerId: created.playerId })).error, /cannot be kicked/)
  assert.equal((await host.command('kick', { playerId: bot.id })).error, undefined)
  await guest.waitFor(({ room }) => room?.slots[2] === null)
  assert.equal((await host.command('kick', { playerId: joined.playerId })).error, undefined)
  assert.match((await guest.waitFor(({ type }) => type === 'room_closed')).reason, /host kicked you/)
  assert.equal((await host.command('add_bot', { index: 1 })).error, undefined)
  const replacement = await guest.reconnect()
  assert.equal((await replacement.command('resume', { token: joined.token })).code, 'SESSION_ENDED')
})

test('a human departure is announced and the last remaining player wins in either mode', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { createGame: createGameWithPlayersInMain, reconnectGraceMs: 150 })
  for (const modeId of ['Hitman', 'last_man_standing']) {
    const host = await connect()
    const created = await host.command('create')
    const guest = await connect()
    const joined = await guest.command('join', { code: created.room.code })
    assert.equal((await host.command('select_mode', { modeId })).error, undefined)
    await ready(host, created.playerId)
    await ready(guest, joined.playerId)
    assert.equal((await host.command('start')).error, undefined)
    const first = await guest.waitFor(({ type }) => type === 'park')
    const leavingHostColor = first.state.actors.find(({ id }) => id === created.playerId).color
    if (modeId === 'Hitman') {
      host.socket.close()
      await guest.waitFor(({ room }) => room?.slots[0]?.connected === false)
    } else {
      assert.equal((await host.command('leave')).error, undefined)
    }
    const newHost = await guest.waitFor(({ room }) => room?.hostId === joined.playerId)
    assert.equal(newHost.room.slots[0], null)
    const { state } = await guest.waitFor(({ state }) => state?.result)
    assert.equal(state.result.winners[0].id, joined.playerId)
    assert.deepEqual(state.combatFeed.map(({ kind, actor }) => ({ kind, actor })), [
      { kind: 'player-left', actor: { name: host.username, color: leavingHostColor } },
    ])
  }
})

test('room memberships carry validated perk slots into matches and retain them on resume', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { guestAccounts: ['Guest'], ownedPerks: { Buyer: ['antidote', 'helmet'] } })
  const host = await connect()
  const created = await host.command('create', { perks: ['gas_mask', 'athletic', 'helmet'] })
  const guest = await connect('Guest')
  const joined = await guest.command('join', { code: created.room.code, perks: ['invalid', 'gomu_gomu'] })
  const buyer = await connect('Buyer')
  const buyerRoom = await buyer.command('join', { code: created.room.code, perks: ['helmet', 'athletic'] })
  assert.equal(joined.room.slots[0].perks, undefined)
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  await ready(buyer, buyerRoom.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.deepEqual((await host.waitFor(({ type }) => type === 'park')).state.perks, ['gas_mask', null])
  assert.deepEqual((await guest.waitFor(({ type }) => type === 'park')).state.perks, [null, 'gomu_gomu'])
  assert.deepEqual((await buyer.waitFor(({ type }) => type === 'park')).state.perks, ['helmet', null])
  const resumed = await guest.reconnect()
  assert.equal((await resumed.command('resume', { token: joined.token, perks: ['antidote', 'helmet'] })).error, undefined)
  assert.deepEqual((await resumed.waitFor(({ type }) => type === 'park')).state.perks, [null, 'gomu_gomu'])
})

test('Start requires two occupied slots and every human connected and ready', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { reconnectGraceMs: 3000 })
  const host = await connect()
  const created = await host.command('create')
  await ready(host, created.playerId)
  assert.match((await host.command('start')).error, /Add a bot or invite/)

  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.match((await host.command('start')).error, /connected and ready/)
  await ready(guest, joined.playerId)
  guest.socket.close()
  await host.waitFor(({ room }) => room?.slots[1]?.connected === false)
  assert.match((await host.command('start')).error, /connected and ready/)
  const replacement = await guest.reconnect()
  assert.equal((await replacement.command('resume', { token: joined.token })).error, undefined)
  assert.equal((await host.command('start')).error, undefined)
  const { state } = await replacement.waitFor(({ type }) => type === 'park')
  assert.ok(state.matchEndsAt - state.serverTime <= 180_000 && state.matchEndsAt - state.serverTime > 179_000)
})

test('a timed Hitman tie broadcasts all winners and closes the room after the victory', { timeout: 6500 }, async (context) => {
  const connect = await setup(context, {
    createGame(players, random, modeId, startedAt) {
      const game = createParkSession(players, random, modeId, startedAt)
      game.matchEndsAt = startedAt + 200
      return game
    },
  })
  const host = await connect()
  const created = await host.command('create')
  await host.command('select_mode', { modeId: 'Hitman' })
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  await host.command('add_bot', { index: 2 })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const [hostEnd, guestEnd] = await Promise.all([
    host.waitFor(({ state }) => state?.result),
    guest.waitFor(({ state }) => state?.result),
  ])
  assert.deepEqual(hostEnd.state.result, guestEnd.state.result)
  assert.deepEqual(hostEnd.state.result.winners.map(({ name }) => name), ['Player 1', 'Player 2', 'Bot3'])
  assert.equal(hostEnd.state.matchEnded, true)
  assert.match((await guest.command('equip_item', { itemId: 'rock' })).error, /match has ended/)
  await Promise.all([
    host.waitFor(({ type }) => type === 'room_closed', 4000),
    guest.waitFor(({ type }) => type === 'room_closed', 4000),
  ])
})

test('rooms use account names and enforce slot and bot rename permissions', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { availableMapIds: ['park', 'quiet_lane'] })
  const host = await connect()
  const created = await host.command('create')
  const { code, selectedMapId } = created.room
  assert.match(code, /^[A-Z0-9]{6}$/)
  assert.equal(created.room.slots[0].name, 'Player 1')
  assert.equal(selectedMapId, 'park')
  assert.equal(created.room.slots.length, 6)
  for (const index of [2, 4]) assert.equal((await host.command('add_bot', { index })).error, undefined)

  const guest = await connect()
  assert.match((await guest.command('join', { code: '#bad' })).error, /six-character/)
  const joined = await guest.command('join', { code: code.toLowerCase() })
  const bot = joined.room.slots[2]
  assert.equal(joined.room.slots[1].name, 'Player 2')
  assert.equal(bot.ready, true)
  assert.equal(joined.room.slots.some((seat) => seat?.token), false)

  assert.match((await guest.command('add_bot', { index: 3 })).error, /Only the host/)
  assert.match((await guest.command('select_map', { mapId: 'park' })).error, /Only the host/)
  assert.match((await host.command('select_map', { mapId: 'missing' })).error, /unavailable/)
  assert.equal((await host.command('select_map', { mapId: 'quiet_lane' })).error, undefined)
  await guest.waitFor(({ room }) => room?.selectedMapId === 'quiet_lane')
  assert.match((await host.command('rename', { playerId: joined.playerId, name: 'Other' })).error, /Only the host can edit bot names/)
  assert.match((await guest.command('rename', { playerId: bot.id, name: 'Other' })).error, /Only the host/)
  assert.match((await host.command('set_ready', { playerId: bot.id, ready: false })).error, /only change/)
  assert.match((await host.command('rename', { playerId: bot.id, name: 'Bad name!' })).error, /letters/)
  assert.equal((await host.command('rename', { playerId: bot.id, name: 'Trail Bot' })).error, undefined)
  assert.match((await guest.command('rename', { playerId: joined.playerId, name: 'Guest2' })).error, /Only the host/)
  assert.equal((await guest.command('set_ready', { playerId: joined.playerId, ready: true })).error, undefined)
  const updated = await host.waitFor(({ room }) => room?.slots[1]?.ready)
  assert.equal(updated.room.slots[1].name, guest.username)
  assert.equal(updated.room.slots[2].name, 'Trail Bot')

  const third = await connect()
  assert.equal((await third.command('join', { code })).room.slots[3].name, 'Player 3')
  const contenders = await Promise.all([connect(), connect()])
  const results = await Promise.all(contenders.map((client) => client.command('join', { code })))
  assert.equal(results.filter((item) => item.error === 'This room is full.').length, 1)
  assert.equal(results.find((item) => item.room).room.slots[5].name, contenders[results.findIndex((item) => item.room)].username)
  await guest.command('leave')
  const waiting = contenders[results.findIndex((item) => item.error)]
  const refill = await waiting.command('join', { code })
  assert.equal(refill.room.slots[1].name, waiting.username)

  await host.command('leave')
  const closed = await third.waitFor(({ type }) => type === 'room_closed')
  assert.match(closed.reason, /host left/)
  assert.match((await guest.command('join', { code })).error, /not found/)
})

test('Actions wheel commands broadcast the same chosen clip and stop on movement', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { createGame: createGameWithPlayersInMain })
  const host = await connect()
  const created = await host.command('create')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const playerIn = ({ state }) => state?.actors.find(({ id }) => id === created.playerId)

  assert.match((await host.command('play_action', { action: 'idle' })).error, /unavailable/)
  for (const action of ['phone', 'talk', 'dance', 'scream']) {
    assert.equal((await host.command('play_action', { action })).error, undefined)
    const selected = await guest.waitFor((message) => playerIn(message)?.pose.startsWith(`${action}-`))
    const actor = playerIn(selected)
    assert.match(actor.pose, /-(one|two|three)$/)
    assert.equal(actor.oneShot, undefined)
    const own = await host.waitFor((message) => playerIn(message)?.actionStartedAt === actor.actionStartedAt && message.state?.mode === 'action')
    assert.equal(playerIn(own).pose, actor.pose)
  }

  host.socket.send(JSON.stringify({ type: 'game_input', x: 1, y: 0, sprint: false }))
  const update = await guest.waitFor((message) => playerIn(message)?.pose === 'walk')
  assert.equal(playerIn(update).actionStartedAt, undefined)
})

test('the penalty clip reaches the penalized player and stays private even from their assigned hunter', { timeout: 5000 }, async (context) => {
  const connect = await setup(context, { createGame: createGameWithPlayersInMain })
  const host = await connect()
  const created = await host.command('create')
  const guests = []
  for (let index = 0; index < 2; index++) {
    const client = await connect()
    const { playerId } = await client.command('join', { code: created.room.code })
    guests.push({ client, playerId })
  }
  await ready(host, created.playerId)
  await Promise.all(guests.map(({ client, playerId }) => ready(client, playerId)))
  assert.equal((await host.command('start')).error, undefined)
  const inGame = ({ type }) => type === 'park'
  const states = await Promise.all(guests.map(({ client }) => client.waitFor(inGame)))
  const hunterIndex = states.findIndex(({ state }) => state.target?.name === 'Player 1')
  assert.ok(hunterIndex >= 0)
  const initial = (await host.waitFor(inGame)).state
  const own = initial.actors.find(({ id }) => id === created.playerId)
  const playerIds = new Set([created.playerId, ...guests.map(({ playerId }) => playerId)])
  const victim = initial.actors.find(({ id, x, y }) => !playerIds.has(id) && Math.hypot(x - own.x, y - own.y) <= 19)
  assert.ok(victim)

  assert.equal((await host.command('attack', { actorId: victim.id })).error, undefined)
  const hunter = guests[hunterIndex].client
  const bystander = guests[1 - hunterIndex].client
  const seesGlow = ({ state }) =>
    state?.actors.find(({ id }) => id === created.playerId)?.penaltyGlowUntil > state?.serverTime
  const [ownPenalty, hunterView, bystanderView] = await Promise.all([
    host.waitFor(({ state }) => state?.penaltySounds?.length),
    hunter.waitFor(seesGlow),
    bystander.waitFor(seesGlow),
  ])
  assert.equal(ownPenalty.state.penaltySounds[0].expiresAt, ownPenalty.state.penaltyUntil)
  for (const { state } of [hunterView, bystanderView]) {
    assert.equal(state.penaltyUntil, undefined)
    assert.equal(state.penaltySounds, undefined)
  }
  const audio = ({ type, sounds }) => type === 'park_sounds' && sounds.some(({ kind }) => kind === 'kill')
  const [hunterAudio, bystanderAudio] = await Promise.all([hunter.waitFor(audio), bystander.waitFor(audio)])
  assert.deepEqual(hunterAudio.sounds, bystanderAudio.sounds)
  assert.deepEqual(hunterAudio.sounds.map(({ kind }) => kind), ['kill'])
  const resumed = await host.reconnect()
  assert.equal((await resumed.command('resume', { token: created.token })).error, undefined)
  const restored = await resumed.waitFor(({ state }) => state?.penaltySounds?.length)
  assert.deepEqual(restored.state.penaltySounds, ownPenalty.state.penaltySounds)
})

async function approach(client, playerId, victimId) {
  let game = await client.waitFor(({ type }) => type === 'park')
  for (let tick = 0; tick < 80; tick++) {
    const actor = game.state.actors.find(({ id }) => id === playerId)
    const victim = game.state.actors.find(({ id }) => id === victimId)
    const dx = victim.x - actor.x
    const dy = victim.y - actor.y
    if (Math.hypot(dx, dy) <= 8) {
      client.socket.send(JSON.stringify({ type: 'game_input', x: 0, y: 0, sprint: false }))
      return
    }
    client.socket.send(JSON.stringify({ type: 'game_input',
      x: Math.abs(dx) > 4 ? Math.sign(dx) : 0,
      y: Math.abs(dy) > 4 ? Math.sign(dy) : 0, sprint: false }))
    game = await client.waitFor(({ type }) => type === 'park')
  }
  assert.fail('Could not move the test player within attack range')
}

test('combat broadcasts the same winner and returns all players home three seconds later', { timeout: 12_000 }, async (context) => {
  const connect = await setup(context, { reconnectGraceMs: 3000, createGame: createGameWithPlayersInMain })
  const host = await connect()
  const created = await host.command('create')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.match((await host.command('attack', { actorId: joined.playerId })).error, /Unknown room command/)
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.match((await guest.command('spectate_area', { area: 1 })).error, /not spectating/)
  assert.match((await host.command('attack', { actorId: joined.playerId })).error, /20 pixels/)
  await approach(host, created.playerId, joined.playerId)
  assert.equal((await host.command('attack', { actorId: joined.playerId })).error, undefined)
  const hostDeath = await host.waitFor(({ state }) => state?.actors.some(({ id, life }) => id === joined.playerId && life === 'dying'))
  const guestDeath = await guest.waitFor(({ state }) => state?.life === 'dying')
  const corpse = hostDeath.state.actors.find(({ id }) => id === joined.playerId)
  const ownCorpse = guestDeath.state.actors.find(({ id }) => id === joined.playerId)
  assert.deepEqual(corpse.combat, ownCorpse.combat)
  assert.equal(corpse.vanishesAt, ownCorpse.vanishesAt)
  assert.equal(corpse.pose, 'death')
  assert.equal(hostDeath.state.killFlashAt, corpse.combat.startedAt)
  assert.equal(guestDeath.state.killFlashAt, undefined)
  assert.equal(hostDeath.state.victimCue, undefined)
  assert.equal(hostDeath.state.combatFeedback[0].kind, 'target-killed')
  assert.deepEqual(guestDeath.state.victimCue, { kind: 'killed', startedAt: corpse.combat.startedAt, killerName: 'Player 1' })
  assert.equal(guestDeath.state.combatFeedback, undefined)
  assert.match((await guest.command('interact')).error, /cannot interact/)
  assert.match((await guest.command('attack', { actorId: created.playerId })).error, /cannot attack/)
  guest.socket.close()
  const replacement = await guest.reconnect()
  assert.equal((await replacement.command('resume', { token: joined.token })).error, undefined)
  const recovered = await replacement.waitFor(({ state }) => state?.life === 'dying')
  assert.equal(recovered.state.actors.find(({ id }) => id === joined.playerId).vanishesAt, corpse.vanishesAt)
  assert.deepEqual(recovered.state.victimCue, guestDeath.state.victimCue)
  const screamsIn = ({ state }) => state?.actors.filter(({ pose }) => pose.startsWith('scream-')) ?? []
  const [hostPanic, guestPanic] = await Promise.all([
    host.waitFor((message) => screamsIn(message).length > 0),
    replacement.waitFor((message) => screamsIn(message).length > 0),
  ])
  assert.deepEqual(screamsIn(hostPanic), screamsIn(guestPanic))
  const crowdAudio = ({ type, sounds }) => type === 'park_sounds' && sounds.some(({ kind }) => kind === 'crowd-reaction')
  const [hostCrowd, guestCrowd] = await Promise.all([host.waitFor(crowdAudio), replacement.waitFor(crowdAudio)])
  assert.deepEqual(hostCrowd.sounds, guestCrowd.sounds)
  assert.ok(screamsIn(hostPanic).every(({ actionStartedAt }) => actionStartedAt === corpse.combat.endsAt + 1000))
  const [hostEnd, end] = await Promise.all([
    host.waitFor(({ state }) => state?.result, 4000),
    replacement.waitFor(({ state }) => state?.spectating && state.result, 4000),
  ])
  const winnerShownAt = performance.now()
  assert.equal(end.state.result.winners[0].id, created.playerId)
  assert.deepEqual(hostEnd.state.result, end.state.result)
  assert.equal(hostEnd.state.serverTime, end.state.serverTime)
  assert.ok(end.state.serverTime >= corpse.combat.startedAt + 3300)
  assert.equal(end.state.victimCue, undefined)
  assert.ok(end.state.actors.some(({ id }) => id === created.playerId))
  assert.ok(end.state.actors.every(({ id }) => id !== joined.playerId))
  assert.equal((await replacement.command('spectate_area', { area: 5 })).error, undefined)
  assert.equal((await replacement.waitFor(({ state }) => state?.area === 5)).state.spectating, true)
  replacement.socket.close()
  const spectator = await guest.reconnect()
  await spectator.command('resume', { token: joined.token })
  const recoveredSpectator = await spectator.waitFor(({ state }) => state?.spectating && state.area === 5)
  assert.equal(recoveredSpectator.state.result.winners[0].id, created.playerId)
  const closed = ({ type }) => type === 'room_closed'
  const finished = await Promise.all([host.waitFor(closed, 4000), spectator.waitFor(closed, 4000)])
  assert.ok(performance.now() - winnerShownAt >= 2950)
  assert.ok(finished.every(({ reason }) => reason === undefined))
  assert.equal((await spectator.command('resume', { token: joined.token })).code, 'SESSION_ENDED')
  assert.equal((await host.command('create')).error, undefined)
})

test('Hitman reconnect during death recovers the five-second respawn and a green-boundary spawn', { timeout: 12_000 }, async (context) => {
  const connect = await setup(context, { reconnectGraceMs: 3000, createGame: createGameWithPlayersInMain })
  const host = await connect()
  const created = await host.command('create')
  await host.command('select_mode', { modeId: 'Hitman' })
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  await approach(host, created.playerId, joined.playerId)
  assert.equal((await host.command('attack', { actorId: joined.playerId })).error, undefined)
  const death = await guest.waitFor(({ state }) => state?.life === 'dying')
  assert.ok(death.state.respawnMs > 4000 && death.state.respawnMs <= 5000)
  const startedAt = death.state.actors.find(({ id }) => id === joined.playerId).combat.startedAt
  assert.deepEqual(death.state.victimCue, { kind: 'killed', startedAt, killerName: 'Player 1' })
  const search = await host.waitFor(({ state }) => state?.targetReadyAt)
  assert.equal(search.state.target, null)
  assert.equal(search.state.targetReadyAt, startedAt + 3000)
  host.socket.close()
  const resumedHunter = await host.reconnect()
  assert.equal((await resumedHunter.command('resume', { token: created.token })).error, undefined)
  const resumedSearch = await resumedHunter.waitFor(({ state }) => state?.targetReadyAt)
  assert.equal(resumedSearch.state.targetReadyAt, search.state.targetReadyAt)
  assert.equal(resumedSearch.state.target, null)
  guest.socket.close()
  const replacement = await guest.reconnect()
  await replacement.command('resume', { token: joined.token })
  const restored = await replacement.waitFor(({ state }) => state?.life === 'dying')
  assert.ok(restored.state.respawnMs > 0)
  assert.deepEqual(restored.state.victimCue, death.state.victimCue)
  const waiting = await replacement.waitFor(({ state }) => state?.life === 'respawning', 4000)
  assert.equal(waiting.state.spectating, false)
  replacement.socket.close()
  const respawning = await guest.reconnect()
  await respawning.command('resume', { token: joined.token })
  const recoveredWait = await respawning.waitFor(({ state }) => state?.life === 'respawning')
  assert.ok(recoveredWait.state.respawnMs > 0)
  const noTarget = await resumedHunter.waitFor(({ state }) => state?.serverTime >= startedAt + 3000)
  assert.equal(noTarget.state.targetReadyAt, undefined)
  assert.equal(noTarget.state.target, null)
  const respawned = await respawning.waitFor(({ state }) => state?.life === 'alive', 4000)
  assert.ok(respawned.state.serverTime - startedAt >= 5000)
  assert.equal(respawned.state.respawnMs, 0)
  assert.equal(respawned.state.victimCue, undefined)
  assert.equal(respawned.state.result, null)
  const actor = respawned.state.actors.find(({ id }) => id === joined.playerId)
  const point = constrain(areas[respawned.state.area], actor.x, actor.y)
  assert.ok(Math.abs(point.x - actor.x) < 0.11 && Math.abs(point.y - actor.y) < 0.11)
  assert.equal(actor.pose, 'idle')
  assert.equal(actor.generation, 1)
  assert.equal(respawned.state.stamina, 100)
  assert.equal(respawned.state.profile, 33)
  const nextTarget = await resumedHunter.waitFor(({ state }) => state?.target)
  assert.equal(nextTarget.state.target.name, 'Player 2')
})

test('reconnecting a stunned killer preserves the shared stun deadline and target', { timeout: 10_000 }, async (context) => {
  const connect = await setup(context, { reconnectGraceMs: 3000, createGame: createGameWithPlayersInMain })
  const host = await connect()
  const created = await host.command('create')
  const members = []
  for (let index = 0; index < 2; index++) {
    const client = await connect()
    const joined = await client.command('join', { code: created.room.code })
    members.push({ client, ...joined })
  }
  await ready(host, created.playerId)
  await Promise.all(members.map(({ client, playerId }) => ready(client, playerId)))
  assert.equal((await host.command('start')).error, undefined)
  for (const member of members) {
    member.game = await member.client.waitFor(({ type }) => type === 'park')
  }
  const killer = members.find(({ game }) => game.state.target.name === 'Player 1')
  assert.ok(killer)
  await approach(host, created.playerId, killer.playerId)
  assert.equal((await host.command('stun', { actorId: killer.playerId })).error, undefined)
  const pre = await killer.client.waitFor(({ state }) => state?.actors.some(({ id, pose }) => id === killer.playerId && pose === 'pre-stun'))
  const reaction = pre.state.actors.find(({ id }) => id === killer.playerId)
  assert.deepEqual(pre.state.victimCue, { kind: 'stunned', startedAt: reaction.combat.startedAt,
    holdUntil: reaction.combat.endsAt + 3000 })
  killer.client.socket.close()
  const replacement = await killer.client.reconnect()
  await replacement.command('resume', { token: killer.token })
  const stun = await replacement.waitFor(({ state }) => state?.actors.some(({ id, pose }) => id === killer.playerId && pose === 'stun'))
  const stunned = stun.state.actors.find(({ id }) => id === killer.playerId)
  assert.equal(stunned.combat.startedAt, reaction.combat.endsAt)
  assert.equal(stunned.combat.endsAt, reaction.combat.endsAt + 3000)
  assert.deepEqual(stun.state.victimCue, pre.state.victimCue)
  assert.deepEqual(stun.state.target, pre.state.target)
  assert.match((await replacement.command('interact')).error, /cannot interact/)
  replacement.socket.send(JSON.stringify({ type: 'game_input', x: 1, y: 0, sprint: true }))
  const still = await replacement.waitFor(({ state }) => state?.actors.some(({ id, pose }) => id === killer.playerId && pose === 'stun'))
  const same = still.state.actors.find(({ id }) => id === killer.playerId)
  assert.equal(same.x, stunned.x)
  assert.equal(same.y, stunned.y)
  const recovered = await replacement.waitFor(({ state }) => state?.actors.some(({ id, pose }) => id === killer.playerId && pose === 'idle'), 4000)
  assert.ok(recovered.state.serverTime >= stunned.combat.endsAt)
  assert.deepEqual(recovered.state.victimCue, pre.state.victimCue)
  const faded = await replacement.waitFor(({ state }) => state?.serverTime >= stunned.combat.endsAt + 300)
  assert.equal(faded.state.victimCue, undefined)
  assert.deepEqual(recovered.state.target, pre.state.target)
})

test('mode selection is host-only, synchronized, and restored on join and reconnect', { timeout: 5000 }, async (context) => {
  const connect = await setup(context)
  const host = await connect()
  const created = await host.command('create')
  assert.equal(created.room.selectedModeId, 'last_man_standing')
  assert.equal(created.room.slots.length, 6)

  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.equal(joined.room.selectedModeId, 'last_man_standing')
  assert.match((await guest.command('select_mode', { modeId: 'Hitman' })).error, /Only the host/)
  await host.command('set_ready', { playerId: created.playerId, ready: true })
  await guest.command('set_ready', { playerId: joined.playerId, ready: true })

  for (const modeId of ['Hitman', 'last_man_standing', 'Hitman']) {
    assert.equal((await host.command('select_mode', { modeId })).error, undefined)
    const update = await guest.waitFor(({ type, room }) => type === 'room' && room.selectedModeId === modeId)
    assert.equal(update.room.slots[0].ready, true)
    assert.equal(update.room.slots[1].ready, true)
  }
  for (const modeId of [undefined, null, 42, {}, [], 'missing', 'hitman', '__proto__', 'toString']) {
    assert.match((await host.command('select_mode', { modeId })).error, /unavailable/)
  }

  const lateGuest = await connect()
  const lateJoined = await lateGuest.command('join', { code: created.room.code })
  assert.equal(lateJoined.room.selectedModeId, 'Hitman')
  assert.equal(lateJoined.room.slots[0].ready, true)
  assert.equal(lateJoined.room.slots[1].ready, true)
  await host.waitFor(({ room }) => room?.slots[2]?.id === lateJoined.playerId)

  guest.socket.close()
  await host.waitFor(({ room }) => room?.slots[1]?.connected === false)
  await host.command('select_mode', { modeId: 'last_man_standing' })
  const replacement = await guest.reconnect()
  const restored = await replacement.command('resume', { token: joined.token })
  assert.equal(restored.room.selectedModeId, 'last_man_standing')
  assert.equal(restored.room.slots[1].ready, true)

  assert.match((await host.command('start')).error, /connected and ready/)
  await ready(lateGuest, lateJoined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  assert.match((await host.command('select_mode', { modeId: 'Hitman' })).error, /only available in the lobby/)
  await host.command('leave')
  assert.equal((await host.command('create')).room.selectedModeId, 'last_man_standing')
})

test('a reconnect restores membership until the disconnect grace expires', { timeout: 5000 }, async (context) => {
  const connect = await setup(context)
  const host = await connect()
  const created = await host.command('create')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  guest.socket.close()
  await host.waitFor(({ room }) => room?.slots[1]?.connected === false)
  const replacement = await guest.reconnect()
  const restored = await replacement.command('resume', { token: joined.token })
  assert.equal(restored.playerId, joined.playerId)
  assert.equal(restored.room.slots[1].connected, true)
  assert.equal(restored.room.slots[1].name, 'Player 2')

  replacement.socket.close()
  await host.waitFor(({ type, room }) => type === 'room' && room.slots[1]?.connected === false)
  await host.waitFor(({ type, room }) => type === 'room' && room.slots[1] === null)
  const newGuest = await guest.reconnect()
  assert.equal((await newGuest.command('resume', { token: joined.token })).code, 'SESSION_ENDED')
  await newGuest.command('join', { code: created.room.code })
  host.socket.close()
  await newGuest.waitFor(({ type }) => type === 'room_closed')
})

test('an intentional host page exit closes both lobby and loading rooms without waiting for reconnect', async (context) => {
  const connect = await setup(context, { autoLoadMap: false, reconnectGraceMs: 15_000 })
  for (const loading of [false, true]) {
    const [host, member] = await Promise.all([connect(), connect()])
    const [created, joined] = await readyRoom(host, [member])
    if (loading) {
      assert.equal((await host.command('start')).error, undefined)
      await member.waitFor(({ room }) => room?.phase === 'loading')
    }
    host.socket.close(hostPageExitCode)
    assert.match((await member.waitFor(({ type }) => type === 'room_closed')).reason, /host left/)
    assert.equal((await member.command('resume', { token: joined.token })).code, 'SESSION_ENDED')
    assert.match((await member.command('join', { code: created.room.code })).error, /not found/)
    assert.deepEqual((await member.command('list_rooms')).rooms, [])
    const restored = await host.reconnect()
    assert.equal((await restored.command('resume', { token: created.token })).code, 'SESSION_ENDED')
  }
})

test('host Start opens Park for the current roster and reconnect recovers the same actor', { timeout: 5000 }, async (context) => {
  const connect = await setup(context)
  const host = await connect()
  const created = await host.command('create')
  assert.equal(created.room.selectedMapId, 'park')
  assert.equal(created.room.phase, 'lobby')
  assert.match((await host.command('select_map', { mapId: 'game_modes' })).error, /unavailable/)
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  assert.match((await guest.command('start')).error, /Only the host/)
  await host.command('add_bot', { index: 2 })
  const roster = await guest.waitFor(({ room }) => room?.slots.filter(Boolean).length === 3)
  const playerIds = new Set(roster.room.slots.filter(Boolean).map(({ id }) => id))
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  const hostStart = new Promise((resolve) => {
    const captureStart = (event) => {
      const message = JSON.parse(event.toString())
      if (message.type !== 'park') return
      host.socket.off('message', captureStart)
      resolve(message)
    }
    host.socket.on('message', captureStart)
  })
  assert.equal((await host.command('start')).error, undefined)
  const game = await guest.waitFor(({ type }) => type === 'park')
  const hostGame = await hostStart
  assert.notEqual(hostGame.state.area, game.state.area)
  const players = game.state.actors.filter(({ id }) => playerIds.has(id))
  const npcs = game.state.actors.filter(({ id }) => !playerIds.has(id))
  assert.deepEqual(players.map(({ id }) => id), [joined.playerId])
  assert.deepEqual(hostGame.state.actors.filter(({ id }) => playerIds.has(id)).map(({ id }) => id), [created.playerId])
  const area = areas[game.state.area]
  assert.equal(npcs.filter(({ pose }) => pose === 'walk').length, area.walkingNpcs)
  const [original] = players
  const direction = original.x < (area.left + area.right) / 2 ? 1 : -1
  guest.socket.send(JSON.stringify({ type: 'game_input', x: direction, y: 0, sprint: false }))
  const moved = await guest.waitFor(({ state }) =>
    state?.actors.some(({ id, x }) => id === joined.playerId && (x - original.x) * direction > 0))
  assert.equal(moved.state.area, game.state.area)
  const stranger = await connect()
  assert.match((await stranger.command('join', { code: created.room.code })).error, /already started/)
  guest.socket.close()
  const replacement = await guest.reconnect()
  const resumed = await replacement.command('resume', { token: joined.token })
  assert.equal(resumed.room.phase, 'park')
  const restored = await replacement.waitFor(({ type }) => type === 'park')
  const actor = restored.state.actors.find(({ id }) => id === joined.playerId)
  assert.equal(actor.color, original.color)
  assert.equal(restored.state.area, game.state.area)
  assert.ok((actor.x - original.x) * direction > 0)
  host.socket.close(hostPageExitCode)
  await replacement.waitFor(({ room }) => room?.hostId === joined.playerId)
  await replacement.waitFor(({ state }) => state?.combatFeed.some(({ kind }) => kind === 'player-left'))
})

test('a solo player can complete Last Man Standing against an Add Bot opponent', { timeout: 12_000 }, async (context) => {
  const connect = await setup(context, { createGame: createBotEncounter })
  const host = await connect()
  const created = await host.command('create')
  assert.equal((await host.command('add_bot', { index: 1 })).error, undefined)
  assert.match((await host.command('start')).error, /connected and ready/)
  await ready(host, created.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const death = await host.waitFor(({ state }) => state?.life === 'dying', 3000)
  assert.equal(death.state.victimCue.killerName, 'Bot2')
  const bot = death.state.actors.find(({ id }) => id !== created.playerId)
  assert.equal(bot.pose, 'kill')
  const final = await host.waitFor(({ state }) => state?.result, 5000)
  assert.equal(final.state.result.winners[0].id, bot.id)
  await host.waitFor(({ type }) => type === 'room_closed', 4000)
  assert.match((await host.command('join', { code: created.room.code })).error, /not found/)
})

test('a mixed room syncs bot combat and does not let a client take over the bot seat', { timeout: 6000 }, async (context) => {
  const connect = await setup(context, { createGame: createBotEncounter })
  const host = await connect()
  const created = await host.command('create')
  const guest = await connect()
  const joined = await guest.command('join', { code: created.room.code })
  await host.command('add_bot', { index: 2 })
  const { room } = await guest.waitFor(({ room }) => room?.slots[2]?.isBot)
  const bot = room.slots[2]
  const stranger = await connect()
  assert.equal((await stranger.command('resume', { token: bot.id })).code, 'SESSION_ENDED')
  await ready(host, created.playerId)
  await ready(guest, joined.playerId)
  assert.equal((await host.command('start')).error, undefined)
  const spoofedAttack = await guest.command('attack', { playerId: bot.id, actorId: created.playerId })
  assert.match(spoofedAttack.error, /model is unavailable/)
  const [death, guestView] = await Promise.all([
    host.waitFor(({ state }) => state?.life === 'dying', 3000),
    guest.waitFor(({ state }) => state?.playerList.some(({ name, eliminated }) => name === 'Player 1' && eliminated), 3000),
  ])
  assert.equal(death.state.victimCue.killerName, bot.name)
  assert.equal(guestView.state.result, null)
  assert.ok(guestView.state.actors.every(({ id }) => id !== bot.id))
})
