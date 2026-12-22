import { useId } from 'react'

// A locally drawn night train for the title screen and scenes without a CG.
export function Nightscape() {
  const id = useId()
  const paint = (name: string) => 'url(#' + id + name + ')'
  return (
    <svg className="night" viewBox="0 0 1280 480" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={id + 'sky'} x2="0" y2="1">
          <stop stopColor="#101436" />
          <stop offset=".35" stopColor="#34357b" />
          <stop offset=".55" stopColor="#8d72c4" />
          <stop offset=".68" stopColor="#f8a288" />
          <stop offset="1" stopColor="#6862b2" />
        </linearGradient>
        <radialGradient id={id + 'halo'}>
          <stop stopColor="#fff2be" stopOpacity=".75" />
          <stop offset=".36" stopColor="#eabcd9" stopOpacity=".32" />
          <stop offset="1" stopColor="#a572f8" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id + 'glass'} x2="0" y2="1">
          <stop stopColor="#ffb875" />
          <stop offset=".45" stopColor="#ffebb6" />
          <stop offset="1" stopColor="#fb8666" />
        </linearGradient>
        <linearGradient id={id + 'trail'}>
          <stop stopColor="#fff0dc" />
          <stop offset="1" stopColor="#eeccff" stopOpacity="0" />
        </linearGradient>
        <pattern id={id + 'windows'} width="135" height="64" patternUnits="userSpaceOnUse">
          <rect width="133" height="62" rx="5" fill="#24203f" />
          <path d="M0 6H133M0 40H133" stroke="#986285" strokeWidth="2" />
          <path d="M0 43H133" stroke="#fd997c" />
          <g fill={paint('glass')}>
            <rect x="8" y="12" width="19" height="22" rx="2" />
            <rect x="30" y="12" width="20" height="22" rx="2" />
            <rect x="57" y="12" width="10" height="23" rx="2" />
            <rect x="69" y="12" width="10" height="23" rx="2" />
            <rect x="86" y="12" width="19" height="22" rx="2" />
            <rect x="108" y="12" width="19" height="22" rx="2" />
          </g>
          <path d="M54 51V9H82V51M68 35V51M6 19H130" fill="none" stroke="#483653" opacity=".5" />
          <path d="M92 35q0-5 4-6a4 4 0 1 1 5 0l2 6M25 34h-9l4-4a3 3 0 1 1 5 0" fill="#473149" />
        </pattern>
        <g id={id + 'pole'} fill="#100f26">
          <path d="M0 0h5l3 208H-3zM-30 20h64v4h-64zM-15 46h41v3h-41z" />
          <path
            d="M-24 13v8m10-8v8m32-8v8m10-8v8M-24 23L2 38l26-15"
            stroke="#100f26"
            strokeWidth="3"
            fill="none"
          />
        </g>
      </defs>
      <path fill={paint('sky')} d="M0 0H1280V480H0z" />
      <circle cx="867" cy="155" r="280" fill={paint('halo')} />
      {Array.from({ length: 235 }, (_, i) => (
        <circle
          key={i}
          cx={(i * 113.9) % 1280}
          cy={(i + 13) ** 3 % 247}
          r={i % 13 === 0 ? 1.45 : 0.75}
          opacity={0.24 + (i % 8) * 0.09}
          fill="#fff5f4"
        />
      ))}
      <g fill="#fff5db">
        <circle cx="867" cy="155" r="76" />
        <circle cx="867" cy="155" r="81" fill="none" stroke="#ffeec7" opacity=".35" />
        {[
          [638, 142],
          [1001, 82],
          [764, 51],
          [558, 225],
          [1210, 115],
        ].map(([x, y]) => (
          <path
            key={x}
            transform={'translate(' + x + ' ' + y + ')'}
            d="M0-8L1-1L6 0L1 1L0 8L-1 1L-6 0L-1-1Z"
          />
        ))}
      </g>
      <path d="M592 159L843 21L597 159ZM1050 109L1190 32L1053 109Z" fill={paint('trail')} />
      <g fill="#ffa9b3" opacity=".58">
        <path d="M480 217q70-4 104-23q30-7 41 1q34-10 60 2l113 7-123 7 171 3-156 8z" />
        <path d="M829 188l107-12 31-10q25-17 69-6l57-16q17-41 63-21q53-46 124-33v84l-194 9-125-2z" />
        <path d="M900 248l127-13q68-41 129-12l124-19v38z" />
      </g>
      <path
        fill="#605294"
        opacity=".75"
        d="M945 170l122-17q36-9 47-25q18-13 46 0q58-61 122-32v54zM400 198l88-4q37-25 92-16l69 12 76 8z"
      />
      <path
        fill="#78609e"
        d="M0 304l360-88 121 53 114-36 83 40 27-6 84 45 125-35 64 10 108-43 52 13 142-32v255H0z"
      />
      <path
        fill="#463c79"
        d="M0 324l315-88 182 53 66-17 72 37 79-13 70 32 113-31 70 12 58-25 30 7 82-29 72 13 71-45v250H0z"
      />
      <path fill="#222042" d="M0 290l421-4 117 36 46-10 65 16 130 20 145-33 28 7 133-29 116-6 79-30v223H0z" />
      {Array.from({ length: 116 }, (_, i) => (
        <rect
          key={i}
          x={450 + ((i * 97) % 820)}
          y={329 + ((i * i) % 34)}
          width={(i % 3) + 1}
          height="1.8"
          fill="#ffbd84"
        />
      ))}
      <g fill="none" stroke="#191735" strokeWidth="1.7">
        {[0, 9, 32].map((y) => (
          <path
            key={y}
            transform={'translate(0 ' + y + ')'}
            d="M400 296Q570 318 711 272Q875 264 1056 164Q1180 134 1280 58"
          />
        ))}
      </g>
      <use href={'#' + id + 'pole'} transform="translate(711 263) scale(.5)" />
      <use href={'#' + id + 'pole'} transform="translate(1056 147) scale(1.2)" />
      <g transform="translate(813 327) skewY(-5)">
        <rect x="0" y="0" width="540" height="59" rx="8" fill={paint('windows')} />
        <path fill="#191931" d="M-8 55V15Q-6 0 9 0H45V56Z" />
        <path fill="#ffcd91" d="M-2 16L7 9H34V32H-2Z" />
        <path d="M-7 37H45M10 9V33M25 9V33" stroke="#272441" strokeWidth="3" />
        <path d="M-7 40H45M5 1H540" stroke="#eb926e" strokeWidth="2" />
        <circle cx="1" cy="46" r="4" fill="#fffacf" />
        <circle cx="1" cy="46" r="44" fill={paint('halo')} />
      </g>
      <path d="M0 433L1280 339V480H0Z" fill="#0e0e22" />
      <path d="M0 430L1280 337M0 437L1280 344" stroke="#594066" strokeWidth="3" />
      <use href={'#' + id + 'pole'} transform="translate(1218 68) scale(1.72)" />
      <path d="M0 344Q304 217 686 405Q816 452 1123 413L1280 369V480H0Z" fill="#090a17" />
      {Array.from({ length: 88 }, (_, i) => (
        <path
          key={i}
          transform={'translate(' + (555 + i * 9) + ' ' + (437 - ((i * 7) % 32)) + ')'}
          d="M0 38Q0 14-18-15Q0 2 5 23Q14 10 24 6L9 36Z"
          fill="#090a17"
        />
      ))}
    </svg>
  )
}
