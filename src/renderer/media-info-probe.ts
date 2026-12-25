/** 补充探测播放器拿不到的媒体信息：MP4 直链与浏览器原生 HLS 不经过 hls.js。 */

export type MediaInfoProbe = {
  bitrate?: number
  videoCodec?: string
  audioCodec?: string
  /** 码率由文件大小/时长推算，或来自 HLS 清单而非播放层实测 */
  estimated?: boolean
}

const CACHE_LIMIT = 32
const TIMEOUT_MS = 6000
const cache = new Map<string, Promise<MediaInfoProbe | null>>()
const VIDEO_CODECS = /^(avc[13]|hvc1|hev1|vp09|av01|vp8|mpeg4|theora)/i
const AUDIO_CODECS = /^(mp4a|ac-3|ec-3|opus|vorbis|alac|mp3|flac)/i

export function codecLabel(codec?: string): string | undefined {
  if (!codec) return undefined
  const base = codec.split(',')[0].trim()
  if (/^avc[13]/i.test(base)) return 'H.264'
  if (/^(hvc1|hev1)/i.test(base)) return 'H.265 / HEVC'
  if (/^vp09/i.test(base)) return 'VP9'
  if (/^av01/i.test(base)) return 'AV1'
  if (/^mp4a/i.test(base)) return 'AAC'
  if (/^ac-3/i.test(base)) return 'Dolby AC-3'
  if (/^ec-3/i.test(base)) return 'Dolby E-AC-3'
  if (/^opus/i.test(base)) return 'Opus'
  return base.toUpperCase()
}

function splitCodecs(codecs?: string): { videoCodec?: string; audioCodec?: string } {
  if (!codecs) return {}
  let videoCodec: string | undefined
  let audioCodec: string | undefined
  for (const item of codecs.split(',')) {
    const codec = item.trim()
    if (!codec) continue
    if (VIDEO_CODECS.test(codec)) videoCodec ??= codecLabel(codec)
    else if (AUDIO_CODECS.test(codec)) audioCodec ??= codecLabel(codec)
  }
  return { videoCodec, audioCodec }
}

async function fetchWithTimeout(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, mode: 'cors', credentials: 'omit', signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function parseAttributes(text: string): Record<string, string> {
  const result: Record<string, string> = {}
  const re = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g
  let match: RegExpExecArray | null
  while ((match = re.exec(text))) result[match[1]] = match[3] ?? match[4] ?? ''
  return result
}

function parseMasterPlaylist(text: string, width?: number, height?: number): MediaInfoProbe | null {
  const lines = text.split(/\r?\n/)
  const variants: { bandwidth?: number; width?: number; height?: number; codecs?: string }[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('#EXT-X-STREAM-INF')) continue
    const attrs = parseAttributes(trimmed.slice(trimmed.indexOf(':') + 1))
    const resolution = (attrs.RESOLUTION ?? '').toLowerCase().split('x')
    variants.push({
      bandwidth: Number(attrs.BANDWIDTH) || undefined,
      width: Number(resolution[0]) || undefined,
      height: Number(resolution[1]) || undefined,
      codecs: attrs.CODECS,
    })
  }
  if (!variants.length) return null
  const matchResolution = (variant: typeof variants[number]) => {
    if (!width || !height || !variant.width || !variant.height) return 0
    return Math.abs(variant.width - width) + Math.abs(variant.height - height)
  }
  const chosen = variants.reduce((best, variant) =>
    matchResolution(variant) < matchResolution(best) ||
    (matchResolution(variant) === matchResolution(best) && (variant.bandwidth ?? 0) > (best.bandwidth ?? 0)) ? variant : best)
  const { videoCodec, audioCodec } = splitCodecs(chosen.codecs)
  return { bitrate: chosen.bandwidth, videoCodec, audioCodec, estimated: true }
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  let out = ''
  for (let i = 0; i < length && offset + i < bytes.length; i++) out += String.fromCharCode(bytes[offset + i])
  return out
}

function readUint32(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function parseMp4Head(bytes: Uint8Array): { videoCodec?: string; audioCodec?: string; durationSeconds?: number } {
  let videoCodec: string | undefined
  let audioCodec: string | undefined
  let durationSeconds: number | undefined
  for (let i = 0; i <= bytes.length - 20; i++) {
    if (asciiAt(bytes, i, 4) !== 'stsd') continue
    const count = readUint32(bytes, i + 8)
    if (count < 1) continue
    const format = asciiAt(bytes, i + 16, 4)
    if (VIDEO_CODECS.test(format)) videoCodec ??= codecLabel(format)
    else if (AUDIO_CODECS.test(format)) audioCodec ??= codecLabel(format)
  }
  // 有些 faststart 文件在头部放 moov 的 mvhd，可从中读总时长（timescale / duration）
  for (let i = 0; i <= bytes.length - 40; i++) {
    if (asciiAt(bytes, i, 4) !== 'mvhd') continue
    const version = bytes[i + 4]
    const timescale = version === 1 ? readUint32(bytes, i + 28) : readUint32(bytes, i + 16)
    const duration = version === 1
      ? readUint32(bytes, i + 32) * 0x100000000 + readUint32(bytes, i + 36)
      : readUint32(bytes, i + 20)
    if (timescale > 0 && duration > 0) { durationSeconds = duration / timescale; break }
  }
  return { videoCodec, audioCodec, durationSeconds }
}

async function probe(url: string, format: 'hls' | 'mp4', width?: number, height?: number, duration?: number): Promise<MediaInfoProbe | null> {
  try {
    if (format === 'hls') {
      const response = await fetchWithTimeout(url)
      if (!response.ok) return null
      const text = await response.text()
      if (!text.includes('#EXTM3U')) return null
      return parseMasterPlaylist(text, width, height)
    }
    const response = await fetchWithTimeout(url, { headers: { Range: 'bytes=0-131071' } })
    if (!response.ok && response.status !== 206) return null
    const contentRange = response.headers.get('content-range')
    const contentLength = Number(response.headers.get('content-length')) || undefined
    const total = contentRange?.includes('/') ? Number(contentRange.split('/').pop()) : contentLength
    const bytes = new Uint8Array(await response.arrayBuffer())
    const head = parseMp4Head(bytes)
    const usableDuration = duration && duration > 0 ? duration : head.durationSeconds
    const bitrate = total && usableDuration && usableDuration > 0 ? total * 8 / usableDuration : undefined
    return { bitrate, videoCodec: head.videoCodec, audioCodec: head.audioCodec, estimated: Boolean(bitrate) }
  } catch {
    return null
  }
}

export function probeMediaInfo(url: string, format: 'hls' | 'mp4', width?: number, height?: number, duration?: number): Promise<MediaInfoProbe | null> {
  const key = `${format}|${url}|${width ?? 0}x${height ?? 0}|${Math.round(duration ?? 0)}`
  let pending = cache.get(key)
  if (!pending) {
    pending = probe(url, format, width, height, duration)
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!)
    cache.set(key, pending)
  }
  return pending
}
