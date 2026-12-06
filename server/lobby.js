import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { WebSocket, WebSocketServer } from 'ws'
import { capacity, compareMaps, guestNameError, guestRoomError, hostPageExitCode, normalizeGuestName, normalizeInviteCode,
  normalizePlayerName, roomStartError, roomTypes } from '../shared/lobbyRules.js'
import { rankAnimationMs, rankExitMs } from '../shared/ranking.js'
import { playableMapIds } from '../shared/park.js'
import { winnerDisplayMs } from '../shared/combat.js'
import { createParkSession, interactInPark, lockFiringRangeInPark, parkView, playParkAction, setParkInput,
  shootBasketballInPark, stepPark, stopParkInput } from './parkSession.js'
import { advanceParkCombat, attackInPark, equipParkItem, removeParkPlayer, spectateInPark, startParkItemSkill,
  stopParkItemSkill, stunInPark } from './parkCombat.js'
import { useSmokeInPark, useUtilityInPark } from './parkSmoke.js'
import { normalizeInventorySlots, unlockedInventorySlots } from '../shared/inventory.js'
import { normalizePerkSlots, unlockedPerkSlots } from '../shared/perks.js'
import { readParkArt, uploadParkArt } from './parkArt.js'
import { matchResults, rankedMatchResults, trackMatch, trackRankedMatch } from './parkRanking.js'
import { resolveParkDeparture } from './parkMatch.js'

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const modeIds = Object.keys(JSON.parse(readFileSync(new URL('../data/game_modes.json', import.meta.url), 'utf8')))
const mapDirectory = new URL('../data/maps/', import.meta.url)
const mapIds = readdirSync(mapDirectory, { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
  .flatMap((entry) => {
    const id = entry.name.slice(0, -5)
    const definition = JSON.parse(readFileSync(new URL(entry.name, mapDirectory), 'utf8'))
    return definition.id === id && definition.areas ? [id] : []
  })
  .sort(compareMaps)

export function createLobbyServer({
  port = 8787,
  host = '0.0.0.0',
  allowedOrigins = [],
  reconnectGraceMs = 10_000,
  availableMapIds = mapIds,
  createGame = createParkSession,
  authenticate = async () => null,
  settleMatch,
  settleRankedMatch,
  rankReturnMs = rankExitMs,
  logger = console,
  authRefreshMs = 30_000,
  mapLoadTimeoutMs = 120_000,
  stopVoteMs = 15_000,
} = {}) {
  const rooms = new Map()
  const sessions = new Map()
  const settlementRetries = new Set()
  let closing = false

  function acceptsOrigin(origin, hostHeader) {
    if (!origin || allowedOrigins.includes(origin)) return true
    try {
      const url = new URL(origin)
      return ['http:', 'https:'].includes(url.protocol) && url.host === hostHeader
    } catch {
      return false
    }
  }

  const server = new WebSocketServer({
    host,
    port,
    path: '/ws',
    maxPayload: 4096,
    verifyClient({ origin, req }, done) {
      if (!acceptsOrigin(origin, req.headers.host)) return done(false, 403, 'Invalid origin')
      authenticate(req.headers.cookie).then((account) => {
        if (!account) return done(false, 401, 'Log in to continue')
        req.account = account
        done(true)
      }, () => done(false, 503, 'Account service unavailable'))
    },
  })

  function send(socket, message) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  function snapshot(room) {
    return {
      code: room.code,
      hostId: room.hostId,
      isPublic: room.isPublic,
      roomType: room.roomType,
      selectedModeId: room.selectedModeId,
      selectedMapId: room.selectedMapId,
      phase: room.game ? 'park' : room.loading ? 'loading' : 'lobby',
      loadingId: room.loading?.id ?? room.game?.loadingId,
      ...(room.loading && { loadingProgress: {
        ready: room.loading.ready.size,
        total: room.slots.filter((member) => member && !member.isBot).length,
        remainingMs: Math.max(0, Math.ceil(room.loading.expiresAt - performance.now())),
      } }),
      startError: room.startError,
      slots: room.slots.map((player) => player && ({
        id: player.id,
        name: player.name,
        ...(!player.isBot && player.rankId && { rankId: player.rankId }),
        ...(player.isGuest && { isGuest: true }),
        ready: player.ready,
        isBot: player.isBot,
        connected: player.isBot || Boolean(player.socket),
      })),
    }
  }

  function publicHost(room) {
    if (!room?.isPublic || room.game || room.loading) return null
    return room.slots.find((player) => player?.id === room.hostId && player.socket?.readyState === WebSocket.OPEN)
  }

  function publicRooms(chillOnly) {
    const entries = []
    for (const room of rooms.values()) {
      if (chillOnly && room.roomType !== 'chill') continue
      const host = publicHost(room)
      if (host) entries.push({ id: room.publicId, hostName: host.name,
        playerCount: room.slots.filter(Boolean).length, modeId: room.selectedModeId, roomType: room.roomType })
    }
    return entries
  }

  function broadcast(room) {
    const message = { type: 'room', room: snapshot(room) }
    for (const player of room.slots) send(player?.socket, message)
  }

  function matchTime(game, wallTime = performance.now()) {
    return (game?.stopVote?.startedAt ?? wallTime) - (game?.pausedMs ?? 0)
  }

  function updateMatchDeadline(game, now) {
    if (game && !game.stopVote && !game.result && now >= game.matchEndsAt) advanceParkCombat(game, now)
  }

  function settleGame(game) {
    if (!game.standings || game.standings.settlement) return
    const match = settleMatch ? matchResults(game) : rankedMatchResults(game)
    const settlement = { startedAt: performance.now(), attempts: 0, results: null }
    game.standings.settlement = settlement

    async function attempt() {
      if (closing) return
      settlement.attempts++
      try {
        const { ranks, awards } = settleMatch ? await settleMatch(match) : { ranks: await settleRankedMatch(match), awards: [] }
        settlement.results = new Map(ranks.map(({ accountId, before, after }) => [accountId, { before, after }]))
        for (const { accountId, ripc, kb } of awards) {
          settlement.results.set(accountId, { ...settlement.results.get(accountId), currency: { ripc, kb } })
        }
        settlement.readyAt = matchTime(game)
      } catch (error) {
        logger.error('Could not settle match rewards.', { matchId: match.matchId, status: error.status, attempts: settlement.attempts })
        if (closing || (error.status >= 400 && error.status < 500 && error.status !== 429)
          || performance.now() - settlement.startedAt >= 300_000) return
        const timer = setTimeout(() => {
          settlementRetries.delete(timer)
          attempt()
        }, Math.min(30_000, 1000 * 2 ** (settlement.attempts - 1)))
        timer.unref()
        settlementRetries.add(timer)
      }
    }

    attempt()
  }

  function rankResultView(game, player, now) {
    const winnerEndsAt = game.resultAt + winnerDisplayMs
    const settlement = game.standings?.settlement
    if (!settlement || now < winnerEndsAt) return undefined
    const ranked = Boolean(game.ranking)
    if (!settlement.results) return { ranked, endsAt: winnerEndsAt + rankReturnMs }
    const startsAt = Math.max(winnerEndsAt, settlement.readyAt)
    return { ranked, ...settlement.results.get(player.accountId), startsAt,
      endsAt: startsAt + (ranked ? rankAnimationMs : 0) + rankReturnMs }
  }

  function broadcastPark(room, wallTime = performance.now()) {
    const now = matchTime(room.game, wallTime)
    updateMatchDeadline(room.game, now)
    if (room.game.result) settleGame(room.game)
    if (room.game.result && now >= room.game.resultAt) {
      const winnerEndsAt = room.game.resultAt + winnerDisplayMs
      const settlement = room.game.standings?.settlement
      const endsAt = !settlement ? winnerEndsAt : settlement.results
        ? Math.max(winnerEndsAt, settlement.readyAt) + (room.game.ranking ? rankAnimationMs : 0) + rankReturnMs
        : winnerEndsAt + rankReturnMs
      if (now >= endsAt) {
        closeRoom(room)
        return
      }
    }
    for (const player of room.slots) {
      if (player?.socket && player.socket.bufferedAmount < 32_768) {
        const state = parkView(room.game, player.id, now)
        const vote = room.game.stopVote
        if (vote) {
          state.stopVote = { id: vote.id, stop: vote.stop, continue: vote.continue, choice: vote.ballots.get(player.id),
            remainingMs: Math.max(0, vote.endsAt - wallTime) }
        }
        state.rankResult = rankResultView(room.game, player, now)
        const sounds = room.game.soundEvents.get(state.area)
          ?.filter(({ listenerId }) => !listenerId || listenerId === player.id)
          .map(({ kind, variant }) => ({ kind, variant }))
        send(player.socket, { type: 'park', state })
        if (sounds?.length) send(player.socket, { type: 'park_sounds', area: state.area, sounds })
      }
    }
    room.game.soundEvents.clear()
  }

  function detach(player) {
    sessions.delete(player.token)
    clearTimeout(player.expiry)
    if (player.socket) player.socket.player = null
    player.socket = null
  }

  function closeRoom(room, reason, leavingHost) {
    rooms.delete(room.code)
    for (const member of room.slots) {
      if (!member || member.isBot) continue
      if (member !== leavingHost) send(member.socket, { type: 'room_closed', reason })
      detach(member)
    }
  }

  function transferHost(room) {
    if (room.slots.some((member) => member?.id === room.hostId)) return true
    const humans = room.slots.filter((member) => member && !member.isBot)
    const nextHost = humans.find((member) => member.socket?.readyState === WebSocket.OPEN) ?? humans[0]
    if (!nextHost) return false
    room.hostId = nextHost.id
    return true
  }

  function finishLoading(room, wallTime) {
    const players = room.slots.filter(Boolean)
    if (players.every((player) => player.isBot
      || (player.socket?.readyState === WebSocket.OPEN && room.loading.ready.has(player.id)))) {
      const loading = room.loading
      room.game = createGame(players, Math.random, room.selectedModeId, wallTime, room.selectedMapId)
      room.game.loadingId = loading.id
      room.game.lastStepAt = wallTime
      if (settleMatch) trackMatch(room.game, randomUUID(), players, room.roomType)
      else if (room.roomType === 'ranked') trackRankedMatch(room.game, randomUUID(), players)
      room.loading = null
    }
    broadcast(room)
    if (room.game) broadcastPark(room, wallTime)
  }

  function schedulePlayerExpiry(player) {
    clearTimeout(player.expiry)
    player.expiry = setTimeout(() => removePlayer(player), reconnectGraceMs)
    player.expiry.unref()
  }

  function abortLoading(room, reason) {
    room.loading = null
    room.startError = reason
    for (const player of room.slots) {
      if (player && !player.isBot && !player.socket) schedulePlayerExpiry(player)
    }
    broadcast(room)
  }

  function expireLoading(room, wallTime) {
    if (wallTime < room.loading.expiresAt) return false
    const waiting = room.slots.filter((player) => player && !player.isBot && !room.loading.ready.has(player.id))
    logger.warn?.('Map loading timed out.', { loadingId: room.loading.id, mapId: room.selectedMapId, waiting: waiting.length })
    abortLoading(room, 'The map took too long to load for some players. Start again to retry.')
    return true
  }

  function updateStopVote(room, wallTime) {
    const game = room.game
    const vote = game.stopVote
    if (!vote) return true
    vote.stop = 0
    vote.continue = 0
    for (const choice of vote.ballots.values()) vote[choice]++
    const humans = room.slots.filter((player) => player && !player.isBot)
    if (wallTime < vote.endsAt && vote.ballots.size < humans.length) return true
    if (vote.stop > vote.continue) {
      closeRoom(room, 'The match was stopped by vote.')
      return false
    }
    game.pausedMs = (game.pausedMs ?? 0) + wallTime - vote.startedAt
    game.stopVote = null
    if (vote.departed) resolveParkDeparture(game, matchTime(game, wallTime))
    return true
  }

  function removePlayer(player) {
    const room = player.room
    const index = room.slots.indexOf(player)
    if (index < 0) return
    const wallTime = performance.now()
    const wasHost = player.id === room.hostId
    if (wasHost && !room.game) return closeRoom(room, 'The host left the room.', player)
    if (room.loading) {
      room.slots[index] = null
      detach(player)
      return abortLoading(room, 'A player left while the map was loading. Start again to retry.')
    }

    const now = matchTime(room.game, wallTime)
    updateMatchDeadline(room.game, now)
    if (room.game?.result) settleGame(room.game)
    room.slots[index] = null
    if (room.game) removeParkPlayer(room.game, player.id, now)
    if (room.game?.result) settleGame(room.game)
    detach(player)
    if (wasHost && !transferHost(room)) return closeRoom(room)
    if (room.game?.stopVote) {
      room.game.stopVote.ballots.delete(player.id)
      room.game.stopVote.departed = true
      if (!updateStopVote(room, wallTime)) return
    }
    broadcast(room)
    if (room.game) broadcastPark(room, wallTime)
  }

  function addHuman(socket, room, index, { perks, inventory }) {
    const player = {
      id: randomUUID(),
      token: randomBytes(32).toString('hex'),
      accountId: socket.account.id,
      name: socket.account.username,
      rankId: socket.account.rankId,
      isGuest: socket.account.isGuest === true,
      ready: false,
      isBot: false,
      perks: socket.account.isGuest ? normalizePerkSlots(perks) : unlockedPerkSlots(perks, socket.account.unlockedPerkIds),
      inventory: socket.account.isGuest ? normalizeInventorySlots(inventory)
        : unlockedInventorySlots(inventory, socket.account.unlockedItemIds),
      socket,
      room,
    }
    room.slots[index] = player
    socket.player = player
    sessions.set(player.token, player)
    return player
  }

  async function handle(socket, message) {
    const { requestId, type } = message
    const result = (fields = {}) => send(socket, { type: 'result', requestId, ...fields })
    const reject = (error, code) => result({ error, code })
    const confirmMembership = (player) => {
      result({ playerId: player.id, token: player.token, room: snapshot(player.room) })
      broadcast(player.room)
      if (player.room.game) broadcastPark(player.room)
    }
    const player = socket.player

    if (type === 'list_rooms') return result({ rooms: publicRooms(socket.account.isGuest) })

    if (type === 'create' || type === 'join' || type === 'join_public' || type === 'resume') {
      if (player) return reject('Leave your current room first.')
      try {
        if (!await refreshAccount(socket)) return
      } catch {
        return reject('Account verification is unavailable.')
      }
      if (socket.readyState !== WebSocket.OPEN) return
      if (socket.player) return reject('Leave your current room first.')

      if (type === 'resume') {
        const member = sessions.get(message.token)
        if (member?.accountId !== socket.account.id) return reject('Your room session has ended.', 'SESSION_ENDED')
        if (socket.account.isGuest && member.room.roomType === 'ranked') return reject(guestRoomError, 'SESSION_ENDED')
        clearTimeout(member.expiry)
        member.room.loading?.ready.delete(member.id)
        const previousSocket = member.socket
        if (previousSocket) {
          stopParkInput(member.room.game?.players.get(member.id))
          if (member.room.game && !member.room.game.stopVote) {
            stopParkItemSkill(member.room.game, member.id, matchTime(member.room.game))
          }
          previousSocket.player = null
          send(previousSocket, { type: 'room_closed', reason: 'This room session was opened in another tab.' })
          previousSocket.close()
        }
        socket.player = member
        member.socket = socket
        member.rankId = socket.account.rankId
        return confirmMembership(member)
      }

      if (type === 'create') {
        let code
        do {
          code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('')
        } while (rooms.has(code))
        const room = {
          code,
          publicId: randomUUID(),
          isPublic: true,
          roomType: 'chill',
          hostId: null,
          selectedModeId: 'last_man_standing',
          selectedMapId: availableMapIds.includes('park') ? 'park' : availableMapIds[0] ?? null,
          slots: Array(capacity).fill(null),
        }
        const hostPlayer = addHuman(socket, room, 0, message)
        room.hostId = hostPlayer.id
        rooms.set(code, room)
        return confirmMembership(hostPlayer)
      }

      let room
      if (type === 'join_public') {
        room = [...rooms.values()].find((listed) => listed.publicId === message.roomId)
        if (!publicHost(room)) return reject('This room is no longer available in the lobby.')
      } else {
        const code = normalizeInviteCode(message.code)
        if (!code) return reject('Enter a six-character room code.')
        room = rooms.get(code)
      }
      if (!room) return reject('Room not found or already closed.')
      if (socket.account.isGuest && room.roomType === 'ranked') return reject(guestRoomError)
      if (room.game) return reject('The room has already started playing.')
      if (room.loading) return reject('The room is loading the map.')
      if (room.roomType === 'ranked' && room.slots.some((member) => member?.accountId === socket.account.id)) {
        return reject('Your account is already in this Ranked room.')
      }
      const index = room.slots.indexOf(null)
      if (index < 0) return reject('This room is full.')
      return confirmMembership(addHuman(socket, room, index, message))
    }

    if (!player) return reject('You are not in a room.', 'SESSION_ENDED')
    const room = player.room
    const isHost = room.hostId === player.id
    const wallTime = performance.now()
    const now = matchTime(room.game, wallTime)
    updateMatchDeadline(room.game, now)
    if (type === 'map_ready' || type === 'map_failed') {
      result()
      if (!room.loading || message.loadingId !== room.loading.id) return
      if (expireLoading(room, wallTime)) return
      if (type === 'map_failed') {
        logger.warn?.('Required map artwork failed to load.', { loadingId: room.loading.id, mapId: room.selectedMapId, playerId: player.id })
        abortLoading(room, `${player.name} could not load the map artwork. Start again to retry.`)
      } else if (!room.loading.ready.has(player.id)) {
        room.loading.ready.add(player.id)
        finishLoading(room, wallTime)
      }
      return
    }
    if (type === 'leave') {
      if (room.roomType === 'ranked' && room.game && !room.game.result) {
        return reject(isHost ? 'Start a vote to stop the match.' : 'Only host can initiate')
      }
      removePlayer(player)
      return result()
    }
    if (room.loading) return reject('The room is loading the map.')
    if (room.game) {
      const game = room.game
      if (type === 'begin_stop_vote') {
        if (room.roomType !== 'ranked' || game.result) return reject('A stop vote is unavailable.')
        if (!isHost) return reject('Only host can initiate')
        if (game.stopVote) return reject('A stop vote is already open.')
        for (const actor of game.players.values()) {
          stopParkInput(actor)
          stopParkItemSkill(game, actor.id, now)
        }
        game.stopVote = { id: randomUUID(), startedAt: wallTime, endsAt: wallTime + stopVoteMs,
          ballots: new Map([[player.id, 'stop']]), stop: 1, continue: 0 }
        result()
        if (updateStopVote(room, wallTime)) broadcastPark(room, wallTime)
        return
      }
      if (type === 'cast_stop_vote') {
        const vote = game.stopVote
        if (!vote || vote.id !== message.voteId || wallTime >= vote.endsAt) return reject('This vote has closed.')
        if (message.choice !== 'stop' && message.choice !== 'continue') return reject('Choose Stop or Continue.')
        vote.ballots.set(player.id, message.choice)
        result()
        if (updateStopVote(room, wallTime)) broadcastPark(room, wallTime)
        return
      }
      if (game.stopVote) return reject('The match is paused for a vote.')
      if (type === 'gallery_art' || type === 'upload_art') {
        const actor = room.game.players.get(player.id)
        if (type === 'upload_art') return result(uploadParkArt(room.game, actor, message, now))
        if (socket.bufferedAmount >= 32_768) return reject('The gallery is busy. Try again.')
        return result(readParkArt(room.game, actor, message.after, now))
      }
      if (room.game.modeId === 'Hitman' && room.game.result && type !== 'spectate_area') {
        return reject('The match has ended.')
      }
      let interactionError
      if (type === 'interact') interactionError = interactInPark(room.game, player.id, now)
      else if (type === 'basketball_shot') interactionError = shootBasketballInPark(room.game, player.id, message.launch, now)
      else if (type === 'firing_range_lock') interactionError = lockFiringRangeInPark(room.game, player.id, now, message.aimedAt)
      else if (type === 'play_action') interactionError = playParkAction(room.game, player.id, message.action, now)
      else if (type === 'attack') {
        interactionError = attackInPark(room.game, player.id, message.actorId, now, message.itemId, message.useSkill,
          message.allowMeleeStun === true)
      }
      else if (type === 'stun') interactionError = stunInPark(room.game, player.id, message.actorId, now)
      else if (type === 'equip_item') interactionError = equipParkItem(room.game, player.id, message.itemId, now)
      else if (type === 'begin_item_skill') interactionError = startParkItemSkill(room.game, player.id, now)
      else if (type === 'end_item_skill') interactionError = stopParkItemSkill(room.game, player.id, now)
      else if (type === 'use_smoke') interactionError = useSmokeInPark(room.game, player.id, now)
      else if (type === 'use_utility') interactionError = useUtilityInPark(room.game, player.id, message.itemId, now)
      else if (type === 'spectate_area') interactionError = spectateInPark(room.game, player.id, message.area)
      else return reject('This action is only available in the lobby.')
      if (interactionError) return reject(interactionError)
      broadcastPark(room)
      return result()
    }

    switch (type) {
      case 'start': {
        if (!isHost) return reject('Only the host can start.')
        if (!playableMapIds.includes(room.selectedMapId)) return reject('This map is unavailable for gameplay.')
        const startError = roomStartError(snapshot(room).slots, room.roomType)
        if (startError) return reject(startError)
        const players = room.slots.filter(Boolean)
        if (room.roomType === 'ranked') {
          if (!settleMatch && !settleRankedMatch) return reject('Ranked is unavailable while rank saving is unconfigured.')
          if (new Set(players.map(({ accountId }) => accountId)).size !== players.length) {
            return reject('Ranked requires a different account for each player.')
          }
        }
        room.startError = null
        room.loading = { id: randomUUID(), expiresAt: wallTime + mapLoadTimeoutMs, ready: new Set() }
        broadcast(room)
        return result()
      }
      case 'select_mode':
        if (!isHost) return reject('Only the host can select a mode.')
        if (!modeIds.includes(message.modeId)) return reject('That mode is unavailable.')
        room.selectedModeId = message.modeId
        break
      case 'set_room_type': {
        if (!isHost) return reject('Only the host can change the room type.')
        const { roomType, removeBots } = message
        if (typeof roomType !== 'string' || !Object.hasOwn(roomTypes, roomType)) return reject('Choose Ranked or Chill.')
        if (roomType === room.roomType) return result()
        const humans = room.slots.filter((member) => member && !member.isBot)
        if (roomType === 'ranked') {
          if (humans.some((member) => member.isGuest)) return reject(guestRoomError)
          if (new Set(humans.map(({ accountId }) => accountId)).size !== humans.length) {
            return reject('Ranked requires a different account for each player.')
          }
          if (room.slots.some((member) => member?.isBot)) {
            if (removeBots !== true) return reject('Confirm removal of all bots to switch to Ranked.')
            room.slots = room.slots.map((member) => member?.isBot ? null : member)
          }
        }
        room.roomType = roomType
        for (const member of humans) member.ready = false
        break
      }
      case 'set_visibility':
        if (!isHost) return reject('Only the host can change room visibility.')
        if (typeof message.isPublic !== 'boolean') return reject('Choose public or private.')
        room.isPublic = message.isPublic
        break
      case 'select_map':
        if (!isHost) return reject('Only the host can select a map.')
        if (!availableMapIds.includes(message.mapId)) return reject('That map is unavailable.')
        room.selectedMapId = message.mapId
        break
      case 'add_bot': {
        if (!isHost) return reject('Only the host can add bots.')
        if (room.roomType === 'ranked') return reject('Bots cannot join Ranked rooms.')
        const index = message.index
        if (!Number.isInteger(index) || room.slots[index] !== null) return reject('That slot is unavailable.')
        room.slots[index] = { id: randomUUID(), name: `Bot${index + 1}`, ready: true, isBot: true }
        break
      }
      case 'kick': {
        if (!isHost) return reject('Only the host can kick players or bots.')
        const index = room.slots.findIndex((member) => member && member.id === message.playerId && member !== player)
        if (index < 0) return reject('That player cannot be kicked.')
        const member = room.slots[index]
        room.slots[index] = null
        if (!member.isBot) {
          send(member.socket, { type: 'room_closed', reason: 'The host kicked you from the room.' })
          detach(member)
        }
        break
      }
      case 'rename': {
        const target = room.slots.find((member) => member && member.id === message.playerId)
        const isOwnGuestName = target === player && player.isGuest
        if (!isOwnGuestName && (!isHost || !target?.isBot)) return reject('Only the host can edit bot names.')
        const name = isOwnGuestName ? normalizeGuestName(message.name) : normalizePlayerName(message.name)
        if (!name) return reject(isOwnGuestName ? guestNameError : 'Use 1–10 letters, digits, or internal spaces.')
        target.name = name
        break
      }
      case 'set_ready':
        if (typeof message.ready !== 'boolean' || message.playerId !== player.id) {
          return reject('You can only change your own readiness.')
        }
        player.ready = message.ready
        break
      default:
        return reject('Unknown room command.')
    }

    broadcast(room)
    result()
  }

  function endAccountSession(socket) {
    socket.account = null
    if (socket.player) removePlayer(socket.player)
    socket.close(4401, 'Log in to continue')
  }

  function refreshAccount(socket) {
    socket.accountCheck ??= authenticate(socket.accountCookie).then((account) => {
      if (socket.readyState !== WebSocket.OPEN || !socket.account) return false
      if (account?.id !== socket.account.id || Boolean(account.isGuest) !== Boolean(socket.account.isGuest)) {
        endAccountSession(socket)
        return false
      }
      socket.account = account
      const member = socket.player
      if (member && member.rankId !== account.rankId) {
        member.rankId = account.rankId
        if (!member.room.game) broadcast(member.room)
      }
      return true
    }).finally(() => { socket.accountCheck = null })
    return socket.accountCheck
  }

  server.on('connection', (socket, request) => {
    socket.account = request.account
    socket.accountCookie = request.headers.cookie
    socket.alive = true
    socket.on('pong', () => { socket.alive = true })
    socket.on('error', () => socket.terminate())
    socket.on('message', (raw, isBinary) => {
      if (isBinary || !socket.account) return
      if (socket.account.expiresAt <= Date.now()) return endAccountSession(socket)
      let message
      try { message = JSON.parse(raw.toString()) } catch { return }
      if (message?.type === 'game_input') {
        const game = socket.player?.room.game
        const now = matchTime(game)
        if (game && !game.result && !game.stopVote && (game.modeId !== 'Hitman' || now < game.matchEndsAt)) {
          setParkInput(game.players.get(socket.player.id), message, now)
        }
        return
      }
      if (message && Number.isSafeInteger(message.requestId)) {
        handle(socket, message).catch(() => {
          logger.error('Could not handle room command.')
          send(socket, { type: 'result', requestId: message.requestId, error: 'The room request failed.' })
        })
      }
    })
    socket.on('close', (code) => {
      const player = socket.player
      if (!player || player.socket !== socket) return
      if (code === hostPageExitCode && player.id === player.room.hostId) return removePlayer(player)
      player.socket = null
      player.room.loading?.ready.delete(player.id)
      stopParkInput(player.room.game?.players.get(player.id))
      if (player.room.game && !player.room.game.stopVote) {
        stopParkItemSkill(player.room.game, player.id, matchTime(player.room.game))
      }
      broadcast(player.room)
      if (player.room.loading) {
        logger.warn?.('Room socket disconnected during loading.', { loadingId: player.room.loading.id, mapId: player.room.selectedMapId, code })
        return
      }
      schedulePlayerExpiry(player)
    })
  })

  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (!socket.alive) {
        socket.terminate()
        continue
      }
      socket.alive = false
      socket.ping()
    }
  }, 10_000)
  heartbeat.unref()
  const refreshAccounts = setInterval(() => {
    for (const socket of server.clients) {
      if (!socket.account || socket.readyState !== WebSocket.OPEN) continue
      if (socket.account.expiresAt <= Date.now()) {
        endAccountSession(socket)
        continue
      }
      refreshAccount(socket).catch(() => socket.close(1013, 'Account service unavailable'))
    }
  }, authRefreshMs)
  refreshAccounts.unref()
  const simulation = setInterval(() => {
    const wallTime = performance.now()
    for (const room of rooms.values()) {
      if (room.loading) {
        expireLoading(room, wallTime)
        continue
      }
      const game = room.game
      if (!game || !updateStopVote(room, wallTime)) continue
      if (!game.stopVote) {
        const now = matchTime(game, wallTime)
        stepPark(game, Math.min(now - game.lastStepAt, 100), now)
        game.lastStepAt = now
      }
      broadcastPark(room, wallTime)
    }
  }, 50)
  simulation.unref()
  server.on('close', () => {
    closing = true
    for (const timer of settlementRetries) clearTimeout(timer)
    clearInterval(heartbeat)
    clearInterval(refreshAccounts)
    clearInterval(simulation)
    for (const player of sessions.values()) clearTimeout(player.expiry)
  })
  return server
}
