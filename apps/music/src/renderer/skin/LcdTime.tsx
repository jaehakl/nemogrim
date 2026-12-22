// 각 자리의 일곱 획: 위, 오른쪽 위, 오른쪽 아래, 아래, 왼쪽 아래, 왼쪽 위, 가운데
const SEGMENTS = ['M2 1h7l-1.5 2h-4z', 'M10 2v7l-2-1.2v-4z', 'M10 11v7l-2-1.8v-4z', 'M2 19h7l-1.5-2h-4z', 'M1 11v7l2-1.8v-4z', 'M1 2v7l2-1.2v-4z', 'M2.4 10l1.4-1h3.4l1.4 1-1.4 1H3.8z']
const DIGITS: Record<string, string> = {
  0: '1111110', 1: '0110000', 2: '1101101', 3: '1111001', 4: '0110011', 5: '1011011', 6: '1011111', 7: '1110000', 8: '1111111', 9: '1111011', '-': '0000001', ' ': '0000000',
}

/** `-12:34` 모양의 LCD 숫자 */
export function LcdTime({ text }: { text: string }) {
  let x = 0
  return (
    <svg className="lcd" viewBox={`0 0 ${[...text].reduce((sum, char) => sum + (char === ':' ? 6 : 13), 0)} 20`} aria-hidden="true">
      {[...text].map((char, index) => {
        const left = x
        x += char === ':' ? 6 : 13
        if (char === ':') return <path key={index} className="lcd__on" transform={`translate(${left} 0)`} d="M1.5 5h2.4v2.4H1.5zM1.5 12.6h2.4V15H1.5z" />
        return (
          <g key={index} transform={`translate(${left} 0)`}>
            {SEGMENTS.map((path, segment) => <path key={path} className={DIGITS[char]?.[segment] === '1' ? 'lcd__on' : 'lcd__off'} d={path} />)}
          </g>
        )
      })}
    </svg>
  )
}
