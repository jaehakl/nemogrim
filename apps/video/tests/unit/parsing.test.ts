import { describe, expect, it } from 'vitest'
import { formatDuration, formatTimestamp, parseTimestamp } from '@shared/format'
import { cueTextAt, decodeSubtitle, parseSubtitle } from '@shared/subtitles'
import { frameCounts, outputSpec, snapRate } from '../../src/main/export/plan'
import { choosePlayback, parseProbe, type MediaInfo } from '../../src/main/media/probe'
import { parseRange } from '../../src/main/media/server'

describe('자막', () => {
  it('srt의 꾸밈 태그를 지운다', () => {
    const cues = parseSubtitle('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>안녕</i>\r\n둘째\r\n\r\n2\r\n00:01:00,000 --> 00:01:01,000\r\n끝', 'srt')
    expect(cues).toEqual([
      { startMs: 1500, endMs: 3000, text: '안녕\n둘째' }, { startMs: 60_000, endMs: 61_000, text: '끝' },
    ])
    expect(cueTextAt(cues, 1500)).toBe('안녕\n둘째')
    expect(cueTextAt(cues, 3000)).toBe('')
  })

  it('vtt는 시간 없는 머리말과 위치 설정을 무시한다', () => {
    expect(parseSubtitle('WEBVTT\n\nNOTE x\n\n00:01.000 --> 00:02.500 align:start\nhi &amp; bye', 'vtt'))
      .toEqual([{ startMs: 1000, endMs: 2500, text: 'hi & bye' }])
  })

  it('smi는 다음 싱크까지 보여주고 한국어를 우선한다', () => {
    const smi = '<SAMI><BODY><SYNC Start=1000><P Class=ENCC>Hi<P Class=KRCC>안녕<br>하세요\n<SYNC Start=3000><P Class=KRCC>&nbsp;<SYNC Start=4000><P Class=KRCC>끝</BODY></SAMI>'
    expect(parseSubtitle(smi, 'smi')).toEqual([
      { startMs: 1000, endMs: 3000, text: '안녕\n하세요' }, { startMs: 4000, endMs: 9000, text: '끝' },
    ])
  })

  it('ass의 쉼표와 효과를 처리한다', () => {
    const ass = '[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.50,Default,{\\b1}하나, 둘\\N셋\nDialogue: 0,0:00:01.00,0:00:02.00,D,{\\p1}m 0 0'
    expect(parseSubtitle(ass, 'ass')).toEqual([{ startMs: 1000, endMs: 2500, text: '하나, 둘\n셋' }])
  })

  it('CP949와 UTF-16을 읽는다', () => {
    expect(decodeSubtitle(new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]))).toBe('한글')
    expect(decodeSubtitle(new Uint8Array([0xff, 0xfe, 0x5c, 0xd5]))).toBe('한')
  })
})

describe('시각 표기', () => {
  it('서로 변환된다', () => {
    expect(formatDuration(3_723_000)).toBe('1:02:03')
    expect(formatTimestamp(62_345)).toBe('01:02.345')
    expect(parseTimestamp('01:02.345')).toBe(62_345)
    expect(parseTimestamp('1:02:03')).toBe(3_723_000)
    expect(parseTimestamp('90')).toBe(90_000)
    expect(['', 'abc', '1:2:3:4', '-5'].map(parseTimestamp)).toEqual([null, null, null, null])
  })
})

describe('Range 헤더', () => {
  it.each([
    ['bytes=0-', { start: 0, end: 99 }], ['bytes=10-19', { start: 10, end: 19 }], ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }], ['bytes=100-', 'invalid'], ['bytes=-', null], ['items=0-1', null], [undefined, null],
  ])('%s', (header, expected) => expect(parseRange(header, 100)).toEqual(expected))
})

const media = (patch: Partial<MediaInfo>): MediaInfo => ({
  kind: 'video', format: 'mov,mp4,m4a,3gp,3g2,mj2', durationMs: 1000, videoIndex: 0, coverIndex: null, videoCodec: 'h264', pixelFormat: 'yuv420p',
  width: 1920, height: 1080, fps: 30, audioTracks: [{ index: 1, codec: 'aac', language: null, title: null, channels: 2 }], subtitleTracks: [], ...patch,
})
const audio = (codec: string) => [{ index: 1, codec, language: null, title: null, channels: 6 }]

describe('미디어 판정', () => {
  it('Chromium이 못 여는 형식만 변환한다', () => {
    expect(choosePlayback(media({}))).toBe('direct')
    expect(choosePlayback(media({ format: 'matroska,webm' }))).toBe('direct')
    expect(choosePlayback(media({ audioTracks: [] }))).toBe('direct')
    expect(choosePlayback(media({ audioTracks: audio('ac3') }))).toBe('transcode')
    expect(choosePlayback(media({ pixelFormat: 'yuv420p10le' }))).toBe('transcode')
    expect(choosePlayback(media({ format: 'avi' }))).toBe('transcode')
    expect(choosePlayback(media({ videoCodec: 'mpeg4' }))).toBe('transcode')
  })

  it('앨범 표지를 영상으로 보지 않고 회전을 반영한다', () => {
    const song = parseProbe({ format: { format_name: 'mp3', duration: '10' }, streams: [
      { index: 0, codec_type: 'audio', codec_name: 'mp3' }, { index: 1, codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
    ] })
    expect(song).toMatchObject({ kind: 'audio', videoIndex: null, coverIndex: 1, durationMs: 10_000 })
    const phone = parseProbe({ format: { format_name: 'mov,mp4', duration: '1' }, streams: [
      { index: 0, codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30000/1001', side_data_list: [{ rotation: -90 }] },
    ] })
    expect(phone).toMatchObject({ width: 1080, height: 1920 })
    expect(() => parseProbe({ format: { format_name: 'tty' }, streams: [{ index: 0, codec_type: 'video' }] })).toThrow()
  })
})

describe('내보내기 규격', () => {
  const auto = { resolution: 'auto', fps: 'auto', quality: 'high' } as const
  it('가장 큰 클립과 가장 높은 fps를 따른다', () => {
    const videos = [{ width: 640, height: 360, fps: 59.94 }, { width: 1921, height: 1081, fps: 23.976 }, { width: null, height: null, fps: null }]
    expect(outputSpec(videos, auto)).toEqual({ width: 1922, height: 1082, rate: { num: 60000, den: 1001 } })
    expect(outputSpec(videos, { ...auto, resolution: '720', fps: '30' })).toMatchObject({ height: 720, rate: { num: 30, den: 1 } })
    expect(outputSpec([{ width: 1080, height: 1920, fps: 30 }], { ...auto, resolution: '720' })).toMatchObject({ width: 720, height: 1280 })
    expect(outputSpec([{ width: null, height: null, fps: null }], auto)).toEqual({ width: 1280, height: 720, rate: { num: 30, den: 1 } })
    expect(snapRate(144)).toEqual({ num: 60, den: 1 })
  })

  it('클립이 많아도 프레임 오차가 쌓이지 않는다', () => {
    const counts = frameCounts(Array.from({ length: 1000 }, () => ({ inMs: 0, outMs: 1010 })), { num: 30, den: 1 })
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(30_300)
  })
})
