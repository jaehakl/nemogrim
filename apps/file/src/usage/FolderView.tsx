import { useEffect, useState } from 'react'
import { FiChevronRight, FiFile, FiFolder, FiPieChart, FiRefreshCw, FiX } from 'react-icons/fi'
import { api, type UsagePlace, type UsageReport } from '../lib/api'
import { formatDate, formatSize } from '../lib/format'
import { contains, crumbs, nameOf, parentOf, samePath } from '../lib/paths'
import { useStore } from '../lib/store'
import { navigate } from '../state/explorer'
import { openFolderMenu } from '../state/files'
import { measure, stopMeasuring, usage } from '../state/usage'
import { Treemap } from './Treemap'
import { ageOf, percent } from './tiles'

/** 지나가며 고른 폴더는 계산하지 않는다. */
const DWELL = 300
const FRESH = 5 * 60_000

function Drive({ drive: [total, free] }: { drive: [number, number] }) {
  const used = total - free
  return (
    <div className="usage__drive">
      <div className="usage__track"><i style={{ width: `${(used / total) * 100}%` }} /></div>
      <p>{formatSize(total)} 중 {formatSize(used)} 사용 · {formatSize(free)} 남음</p>
    </div>
  )
}

/** 고른 폴더의 용량. auto면 묻지 않고 계산한다. */
export function FolderView({ path, auto }: { path: string; auto: boolean }) {
  const [place, setPlace] = useState<UsagePlace | null>(null)
  /** undefined는 아직 모르는 것, null은 계산한 적이 없는 것 */
  const [report, setReport] = useState<{ report: UsageReport | null; now: number } | undefined>()
  /** 히트맵에서 들어간 폴더 */
  const [inside, setInside] = useState(path)
  /** 한 번 고르면 저절로는 한 번만 계산한다. */
  const [tried, setTried] = useState(false)
  const { job, wanted, version } = useStore(usage, (state) => state)

  useEffect(() => {
    let live = true
    void api.usagePlace(path).then((next) => live && setPlace(next), () => undefined)
    return () => {
      live = false
    }
  }, [path])

  useEffect(() => {
    let live = true
    void api.usageReport(inside).catch(() => null).then((next) => {
      if (!live) return
      // 들어가 있던 폴더가 없어졌으면 처음으로 돌아간다.
      if (!next && inside !== path) setInside(path)
      else setReport({ report: next, now: Date.now() })
    })
    return () => {
      live = false
    }
  }, [inside, path, version])

  const asked = wanted !== null && samePath(wanted, path)
  const known = report?.report
  const old = report !== undefined && (!known || known.stale || report.now - known.at > FRESH)
  // 상위 폴더를 계산하고 있으면 곧 함께 나온다.
  const covered = job !== null && contains(job.path, path)
  const begin = asked || (auto && !tried && place?.auto === true && old && !covered && inside === path)
  useEffect(() => {
    if (!begin) return
    const timer = setTimeout(() => {
      setTried(true)
      void measure(path, asked)
    }, asked ? 0 : DWELL)
    return () => clearTimeout(timer)
  }, [begin, asked, path])
  useEffect(() => () => {
    const { job: running } = usage.get()
    if (running && !running.asked && running.path === path) stopMeasuring()
  }, [path])

  const trail = crumbs(inside).filter((crumb) => contains(path, crumb.path))
  const largest = known?.items[0]?.size ?? 0
  return (
    <div className="viewer__scroll usage">
      <header className="usage__head">
        <div>
          {/* 고른 폴더의 이름은 위의 막대에 있다. */}
          {!auto && <h2>{nameOf(path)}</h2>}
          {covered ? <p className="usage__total" aria-live="off">{formatSize(job.size)}<small> 까지 세는 중 · 파일 {job.files.toLocaleString()}개</small></p>
            : known ? <p className="usage__total">{formatSize(known.total.size)}</p> : null}
        </div>
        {covered
          ? <button type="button" className="btn btn--small" onClick={stopMeasuring}><FiX />그만두기</button>
          : known && <button type="button" className="btn btn--small" onClick={() => void measure(path, true)}><FiRefreshCw />다시 계산</button>}
      </header>
      {place?.drive && <Drive drive={place.drive} />}
      {!known && !covered && !begin && report && (
        <div className="usage__start">
          <p className="muted">{auto ? (place?.drive ? '드라이브 전체는 오래 걸릴 수 있어 저절로 계산하지 않습니다' : place?.auto === false ? '네트워크 폴더는 저절로 계산하지 않습니다' : '') : '파일을 고르면 여기에 미리보기가 나타납니다'}</p>
          <button type="button" className="btn" onClick={() => void measure(path, true)}><FiPieChart />이 폴더 용량 분석</button>
        </div>
      )}
      {known && (
        <div className={covered ? 'usage__old' : undefined}>
          <p className="muted usage__facts">
            파일 {known.total.files.toLocaleString()}개 · 폴더 {known.total.folders.toLocaleString()}개
            {known.total.cloud > 0 && ` · 클라우드에만 있는 파일 ${known.total.cloud.toLocaleString()}개(용량에서 뺌)`}
            {known.total.unreadable > 0 && ` · 권한이 없어 빠진 폴더 ${known.total.unreadable.toLocaleString()}개`}
            {` · ${formatDate(known.at)} 계산${known.stale ? ', 그 뒤 바뀜' : ''}`}
          </p>
          {trail.length > 1 && (
            <nav className="usage__trail" aria-label="히트맵 위치">
              {trail.map((crumb, index) => (
                <span key={crumb.path}>
                  {index > 0 && <FiChevronRight />}
                  <button type="button" className="crumb" disabled={index === trail.length - 1} onClick={() => setInside(crumb.path)}>{crumb.name}</button>
                </span>
              ))}
              <button type="button" className="btn btn--small" onClick={() => navigate(inside)}>목록에서 열기</button>
            </nav>
          )}
          {known.total.size > 0 && <Treemap key={known.path} report={known} now={report.now} onEnter={setInside} />}
          <ol className="usage__list" aria-label="큰 순서">
            {known.items.map((item) => (
              <li key={item.path}>
                <button
                  type="button" title={item.path} onClick={() => (item.isDir ? setInside(item.path) : navigate(parentOf(item.path), item.path))}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    void openFolderMenu(item, event.clientX, event.clientY)
                  }}
                >
                  {item.isDir ? <FiFolder /> : <FiFile />}
                  <span className="usage__name">{item.name}</span>
                  <span className="usage__bar"><i style={{ width: `${largest ? (item.size / largest) * 100 : 0}%`, background: ageOf(item.newest, report.now).color }} /></span>
                  <span>{formatSize(item.size)}</span>
                  <span className="muted">{percent(item.size, known.total.size)}</span>
                </button>
              </li>
            ))}
            {known.rest.count > 0 && <li className="muted usage__rest">그 밖 {known.rest.count.toLocaleString()}개 · {formatSize(known.rest.size)}</li>}
          </ol>
        </div>
      )}
    </div>
  )
}
