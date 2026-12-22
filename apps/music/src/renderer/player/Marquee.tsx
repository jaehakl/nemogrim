import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'

const PIXELS_PER_SECOND = 32

/** 칸보다 긴 글만 천천히 흐른다. */
export function Marquee({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const measure = () => {
      const size = content.current!.offsetWidth
      setWidth(size > box.current!.clientWidth ? size : 0)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(box.current!)
    observer.observe(content.current!)
    return () => observer.disconnect()
  }, [text])

  return (
    <div className={`marquee${width ? ' marquee--moving' : ''}`} ref={box} title={text} style={{ '--duration': `${width / PIXELS_PER_SECOND}s` } as CSSProperties}>
      <div>
        <span ref={content}>{text}</span>
        {width > 0 && <span aria-hidden="true">{text}</span>}
      </div>
    </div>
  )
}
