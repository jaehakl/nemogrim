import { fileUrl } from '../lib/api'
import type { ViewerProps } from './registry'

const AUDIO = /^(mp3|m4a|aac|wav|ogg|oga|opus|flac)$/

/** 훑어보는 중에 갑자기 소리가 나지 않도록 자동 재생하지 않는다. */
export default function MediaViewer({ file, onFail }: ViewerProps) {
  const fail = () => onFail('이 형식은 앱에서 재생할 수 없습니다')
  return (
    <div className="viewer media">
      {AUDIO.test(file.ext)
        ? <audio src={fileUrl(file)} controls preload="metadata" onError={fail} />
        : <video src={fileUrl(file)} controls preload="metadata" onError={fail} />}
    </div>
  )
}
