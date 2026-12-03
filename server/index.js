import { createLobbyServer } from './lobby.js'
import { createAccountVerifier, createRankSettlement } from './accountSession.js'

const port = Number(process.env.PORT || 8787)
const allowedOrigins = (process.env.ROOM_ALLOWED_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean)
const apiOrigin = process.env.AUTH_API_ORIGIN || 'http://127.0.0.1:3000'
const authenticate = createAccountVerifier(apiOrigin)
const settleRankedMatch = createRankSettlement(apiOrigin, process.env.RANK_SERVICE_TOKEN)
const server = createLobbyServer({ port, allowedOrigins, authenticate, settleRankedMatch })

server.on('listening', () => {
  console.log(`Room WebSocket listening on port ${server.address().port} (/ws)`)
})
