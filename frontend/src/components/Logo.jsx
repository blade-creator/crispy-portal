import { useSettings } from '../App'
import { VIEW_BOX, BISCUIT, ARROW, HOLES } from '../lib/logo-shape'

const DEFAULT_TITLE = 'Crispy Portal'

// Flat version of the logo (DESIGN.md), or the one uploaded by the administrator
export function LogoMark({ size = 36, src }) {
  if (src) return <img src={src} alt="" width={size} height={size} className="object-contain flex-shrink-0" style={{ width: size, height: size }} />
  return (
    <svg width={size} height={size} viewBox={VIEW_BOX} aria-hidden="true" className="flex-shrink-0">
      <path d={BISCUIT} className="fill-amber-400" />
      <g className="fill-amber-700">
        {HOLES.map(([x, y, r]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} />)}
      </g>
      {/* The accent outline keeps the tail visible on a dark background */}
      <path d={ARROW} className="fill-on-accent stroke-amber-400" strokeWidth="14" strokeLinejoin="round" style={{ paintOrder: 'stroke' }} />
    </svg>
  )
}

// "Crispy Portal" is written in two colours; a custom title stays plain
export default function Wordmark({ onLight = false }) {
  const { settings } = useSettings()
  const title = settings.site_title || DEFAULT_TITLE
  return (
    <span className="flex items-center gap-2.5 min-w-0">
      <LogoMark src={settings.site_logo_path} size={40} />
      <span className={`text-[17px] font-semibold truncate ${onLight ? 'text-navy-800' : 'text-on-structure'}`}>
        {title === DEFAULT_TITLE
          ? <>Crispy <span className={onLight ? 'text-amber-700' : 'text-accent-on-structure'}>Portal</span></>
          : title}
      </span>
    </span>
  )
}
