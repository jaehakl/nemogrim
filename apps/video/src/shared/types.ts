export type ItemType = 'edit' | 'video' | 'favorite'

export interface AudioTrack {
  /** 파일 안의 스트림 번호 (ffmpeg `0:index`) */
  index: number
  codec: string
  language: string | null
  title: string | null
  channels: number | null
}

export interface SubtitleTrack {
  index: number
  codec: string
  language: string | null
  title: string | null
}

export type PlaybackMode = 'direct' | 'transcode'

export interface Video {
  id: number
  path: string
  fileName: string
  ext: string
  title: string
  memo: string
  kind: 'video' | 'audio'
  sizeBytes: number
  modifiedAt: number
  durationMs: number | null
  width: number | null
  height: number | null
  fps: number | null
  videoCodec: string | null
  audioCodec: string | null
  audioTracks: AudioTrack[]
  subtitleTracks: SubtitleTrack[]
  playback: PlaybackMode
  status: 'pending' | 'ready' | 'failed'
  error: string | null
  missing: boolean
  lastPositionMs: number
  lastPlayedAt: number | null
  playCount: number
  createdAt: number
  tags: string[]
}

export interface Favorite {
  id: number
  videoId: number
  startMs: number
  endMs: number
  title: string
  description: string
  createdAt: number
  tags: string[]
}

export interface Clip {
  id: string
  videoId: number
  inMs: number
  outMs: number
}

export interface Edit {
  id: number
  title: string
  memo: string
  clips: Clip[]
  createdAt: number
  updatedAt: number
  tags: string[]
}

export interface Library {
  videos: Video[]
  favorites: Favorite[]
  edits: Edit[]
}

export interface ImportResult {
  added: number
  duplicates: number
  failures: string[]
}

export interface VideoUsage {
  favorites: number
  edits: number
}

export interface SubtitleSource {
  key: string
  label: string
}

export type SubtitleFormat = 'srt' | 'vtt' | 'smi' | 'ass'

export interface SubtitleData {
  label: string
  format: SubtitleFormat
  bytes: Uint8Array
}

export interface ExportOptions {
  /** 결과 영상의 높이 기준. auto는 가장 큰 클립에 맞춘다. */
  resolution: 'auto' | '2160' | '1440' | '1080' | '720' | '480'
  fps: 'auto' | '24' | '30' | '60'
  quality: 'high' | 'normal' | 'small'
}

export interface ExportJob {
  id: string
  editId: number
  title: string
  outputPath: string
  state: 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  error: string | null
}

export interface Environment {
  mediaBase: string
  ffmpegError: string | null
  encoder: string
}
