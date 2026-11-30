import { useSettings } from '../App'
import { api } from '../api'
import { useTranslation } from 'react-i18next'

function hexRgba(hex, opacityPct) {
  const h = (hex || '#1e293b').replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${(parseInt(opacityPct) || 50) / 100})`
}

// Tiles created before the server refused them: never run code from a link
const UNSAFE_LINK = /^\s*(javascript|data|vbscript):/i

function Initials({ name, accent, logoSize = 48 }) {
  const letters = name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('')
  const fontSize = Math.max(10, Math.round(logoSize * 0.35))
  return (
    <div
      className="rounded-lg flex items-center justify-center text-white font-bold flex-shrink-0"
      style={{ width: logoSize, height: logoSize, backgroundColor: accent, fontSize }}
    >
      {letters}
    </div>
  )
}

export default function AppCard({ app, isFavorite, onToggleFavorite }) {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const accent = settings.site_accent_color || '#6366f1'
  const bgColor = hexRgba(settings.tile_bg_color || '#1e293b', settings.tile_bg_opacity ?? '50')
  const borderColor = hexRgba(settings.tile_border_color || '#334155', settings.tile_border_opacity ?? '40')
  const logoSize = parseInt(settings.tile_logo_size || '48', 10)
  const logoStyle = { width: logoSize, height: logoSize }

  return (
    <div className="relative group">
      <a
        href={UNSAFE_LINK.test(app.url) ? undefined : app.url}
        target={app.open_new_tab ? '_blank' : '_self'}
        rel="noopener noreferrer"
        onClick={() => api.logAppAccess(app.id)}
        className="flex flex-col items-center gap-3 p-4 rounded-xl transition-all duration-150 hover:-translate-y-0.5 hover:shadow-xl hover:shadow-black/50 text-center"
        style={{ backgroundColor: bgColor, border: `1px solid ${borderColor}` }}
      >
        {app.logo_url ? (
          <img
            src={app.logo_url}
            alt={app.name}
            className="object-contain rounded-xl flex-shrink-0"
            style={logoStyle}
            onError={(e) => { e.currentTarget.style.display = 'none'; e.currentTarget.nextSibling.style.display = 'flex' }}
          />
        ) : null}
        <div style={{ display: app.logo_url ? 'none' : 'flex' }}>
          <Initials name={app.name} accent={accent} logoSize={logoSize} />
        </div>
        <div className="min-w-0 w-full">
          <p className="text-sm font-medium text-slate-200 group-hover:text-white transition-colors truncate">
            {app.name}
          </p>
          {app.description && (
            <p className="text-xs text-slate-500 truncate mt-0.5">{app.description}</p>
          )}
        </div>
      </a>

      {/* Star button */}
      <button
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggleFavorite?.(app.id) }}
        title={isFavorite ? t('dashboard.fav_remove') : t('dashboard.fav_add')}
        className={`absolute top-2 right-2 w-6 h-6 flex items-center justify-center rounded-md transition-all text-base
          ${isFavorite
            ? 'text-yellow-400 opacity-100'
            : 'text-slate-500 opacity-0 group-hover:opacity-100 hover:text-yellow-400'
          }`}
      >
        {isFavorite ? '★' : '☆'}
      </button>
    </div>
  )
}
