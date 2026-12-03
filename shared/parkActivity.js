export const artWidth = 480
export const artHeight = 300
export const artChunkSize = 3500
export const artUploadLimit = 192_000
export const artGalleryLimit = 12

export function isArtSpot(spot) {
  return spot?.type.main === 'activity' && spot.type.sub === 'art'
}

export function isModalActivity(mode) {
  return mode === 'basketball' || mode === 'firing-range' || mode === 'art'
}
