import metadata from '../assets/gameplay/atlases.json'
import { areasFor, colors } from '../shared/park.js'

const atlasUrls = import.meta.glob('../assets/gameplay/*.webp', { eager: true, import: 'default', query: '?url' })
const starterUrls = import.meta.glob('../assets/gameplay/starter/*.webp', { eager: true, import: 'default', query: '?url' })
const cityHazard = /^(vehicle|police)-/
const requiredCache = new Map()
const retryDelays = [500, 1500]

function matchPurpleIdle(image) {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const { data } = frame
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]
    const green = data[i + 1]
    const blue = data[i + 2]
    // Match the walking fill while retaining the outline and alpha mask.
    const tint = Math.min(1, Math.max(0, Math.min(red, blue) - green) / 167)
    data[i] = red - 20 * tint
    data[i + 1] = green - 5 * tint
    data[i + 2] = blue + 17 * tint
  }
  ctx.putImageData(frame, 0, 0)
  image.close?.()
  return canvas
}

async function download(url, signal, retry) {
  const attempt = new AbortController()
  const abort = () => attempt.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(() => attempt.abort(new Error('Image download timed out')), 30_000)
  try {
    const response = await fetch(url, { signal: attempt.signal, cache: retry ? 'reload' : 'default' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.blob()
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

async function decodeImage(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob)
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function decode(url, signal, prepare) {
  let lastError
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    signal.throwIfAborted()
    try {
      if (!url) throw new Error('Missing image URL')
      const blob = await download(url, signal, attempt > 0)
      signal.throwIfAborted()
      const image = await decodeImage(blob)
      try {
        signal.throwIfAborted()
        return prepare(image, blob)
      } catch (error) {
        image.close?.()
        throw error
      }
    } catch (error) {
      signal.throwIfAborted()
      lastError = error
      if (attempt < retryDelays.length) await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]))
    }
  }
  throw lastError
}

export function createParkArtLoader(mapId) {
  const controller = new AbortController()
  const { signal } = controller
  const required = new Set(areasFor(mapId).map(({ art }) => art))
  for (const color of colors) {
    for (const pose of ['idle', 'walk', 'sprint', 'sit']) required.add(`${color}-${pose}`)
  }
  if (mapId === 'city') for (const name of Object.keys(metadata).filter((name) => cityHazard.test(name))) required.add(name)
  for (const [name, atlas] of requiredCache) {
    if (required.has(name)) continue
    atlas.image.close?.()
    requiredCache.delete(name)
  }
  const atlases = new Map()
  const jobs = new Map()
  const queued = []
  const unavailable = new Set()
  const cueUrls = new Map()
  let running = 0
  let limit = 2
  let loadAttempt = 0

  function runNext() {
    while (!signal.aborted && running < limit && queued.length) {
      const priorityIndex = queued.findIndex(({ urgent }) => urgent)
      const [job] = queued.splice(Math.max(0, priorityIndex), 1)
      running++
      job.run().then(job.resolve, job.reject).finally(() => {
        jobs.delete(job.key)
        running--
        runNext()
      })
    }
  }

  function enqueue(key, run, urgent) {
    if (signal.aborted) return Promise.reject(signal.reason)
    const existing = jobs.get(key)
    if (existing) {
      existing.urgent ||= urgent
      return existing.promise
    }
    const job = { key, run, urgent }
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }))
    jobs.set(key, job)
    queued.push(job)
    runNext()
    return job.promise
  }

  function loadAtlas(name, urgent, starter = false) {
    const cache = starter ? requiredCache : atlases
    if (cache.has(name)) return Promise.resolve(cache.get(name))
    const starterUrl = starter ? starterUrls[`../assets/gameplay/starter/${name}-starter.webp`] : undefined
    const url = starterUrl ?? atlasUrls[`../assets/gameplay/${name}.webp`]
    return enqueue(starter ? `starter:${name}` : name, () => decode(url, signal, (image) => {
      const atlas = metadata[name]
      const durations = starterUrl ? [atlas.durations[0]] : atlas.durations
      const entry = {
        ...atlas, columns: starterUrl ? 1 : atlas.columns, durations, still: Boolean(starterUrl),
        image: name === 'purple-idle' ? matchPurpleIdle(image) : image,
        duration: durations.reduce((sum, ms) => sum + ms, 0), silhouettes: new Map(),
      }
      cache.set(name, entry)
      return entry
    }), urgent)
  }

  return {
    preload() {
      for (const name of required) loadAtlas(name, false, true).catch(() => {})
    },
    async loadRequired(onProgress) {
      const attempt = ++loadAttempt
      limit = 6
      let completed = 0
      onProgress(completed, required.size)
      try {
        const jobs = [...required].map(async (name) => {
          try {
            await loadAtlas(name, true, true)
            if (!signal.aborted) onProgress(++completed, required.size)
          } catch (error) {
            throw new Error(`Could not load required image ${name}`, { cause: error })
          }
        })
        runNext()
        await Promise.all(jobs)
      } finally {
        if (attempt === loadAttempt) limit = 2
      }
    },
    atlas(name, urgent = true) {
      const full = atlases.get(name)
      const starter = requiredCache.get(name)
      if (full || (starter && !starter.still) || signal.aborted || !Object.hasOwn(metadata, name) || unavailable.has(name)) {
        return full ?? starter
      }
      const job = jobs.get(name)
      if (job) job.urgent ||= urgent
      else loadAtlas(name, urgent).catch((error) => {
        if (signal.aborted) return
        unavailable.add(name)
        console.warn(`Optional gameplay image ${name} did not load.`, error)
      })
      return starter
    },
    cue(url, urgent = false) {
      if (cueUrls.has(url)) return Promise.resolve(cueUrls.get(url))
      return enqueue(url, () => decode(url, signal, (image, blob) => {
        image.close?.()
        const objectUrl = URL.createObjectURL(blob)
        cueUrls.set(url, objectUrl)
        return objectUrl
      }), urgent)
    },
    dispose() {
      controller.abort()
      for (const job of queued.splice(0)) job.reject(signal.reason)
      for (const { image } of atlases.values()) image.close?.()
      for (const url of cueUrls.values()) URL.revokeObjectURL(url)
      atlases.clear()
      cueUrls.clear()
    },
  }
}
