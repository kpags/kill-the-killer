import { isLiving } from '../shared/combat.js'
import { artChunkSize, artGalleryLimit, artHeight, artUploadLimit, artWidth } from '../shared/parkActivity.js'
import { isFlashBlinded, smokeObscuredUntil } from './parkSmoke.js'

const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex')

function canUseGallery(game, actor, now) {
  return isLiving(actor) && !actor.isBot && actor.mode === 'art' && !actor.combat && !game.result
    && !(actor.poison?.endsAt > now) && !isFlashBlinded(actor, now) && !(smokeObscuredUntil(actor, game.smokeClouds, now) > now)
}

export function readParkArt(game, actor, after, now) {
  if (!canUseGallery(game, actor, now)) return { error: 'Open Art Painting to view the gallery.' }
  const revision = Number.isSafeInteger(after) && after <= game.artRevision ? after : 0
  return { art: game.artGallery.filter((painting) => painting.id > revision), revision: game.artRevision }
}

export function uploadParkArt(game, actor, { chunk, index, final }, now) {
  if (!canUseGallery(game, actor, now)) return { error: 'Open Art Painting to showcase a painting.' }
  if (!Number.isSafeInteger(index) || typeof final !== 'boolean' || typeof chunk !== 'string'
    || chunk.length > artChunkSize || !chunk.length || chunk.length % 4
    || !(final ? /^[A-Za-z0-9+/]+={0,2}$/ : /^[A-Za-z0-9+/]+$/).test(chunk)) {
    return { error: 'The painting could not be read.' }
  }
  if (index === 0) {
    if ((actor.artPublishedAt ?? -Infinity) + 1500 > now) return { error: 'Wait a moment before showcasing another painting.' }
    actor.artUpload = { chunks: [], size: 0, startedAt: now }
  }
  const upload = actor.artUpload
  if (!upload || index !== upload.chunks.length || now - upload.startedAt > 30_000
    || upload.size + chunk.length > artUploadLimit) {
    actor.artUpload = null
    return { error: 'The painting could not be uploaded. Try again.' }
  }
  upload.chunks.push(chunk)
  upload.size += chunk.length
  if (!final) return {}

  actor.artUpload = null
  const image = upload.chunks.join('')
  const png = Buffer.from(image, 'base64')
  if (png.length < 45 || !png.subarray(0, 16).equals(pngHeader)
    || png.readUInt32BE(16) !== artWidth || png.readUInt32BE(20) !== artHeight
    || !png.subarray(-12).equals(pngEnd)) {
    return { error: 'The painting must be a canvas image.' }
  }
  const painting = { id: ++game.artRevision, artist: actor.name, image }
  actor.artPublishedAt = now
  game.artGallery.unshift(painting)
  if (game.artGallery.length > artGalleryLimit) game.artGallery.pop()
  return {}
}
