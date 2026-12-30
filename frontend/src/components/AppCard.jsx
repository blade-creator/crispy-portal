import { useState } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import Icon from './Icons'
import { monogram } from '../lib/monogram'
import { extensionOf } from '../lib/files'
import { formatSize } from '../lib/format-size'

// Tiles created before the server refused them: never run code from a link
const UNSAFE_LINK = /^\s*(javascript|data|vbscript):/i

export default function AppCard({ app, category, tint, logoSize, isFavorite, onToggleFavorite }) {
  const { t, i18n } = useTranslation()
  const isFile = app.kind === 'file'
  const [broken, setBroken] = useState(false)
  const box = { width: logoSize, height: logoSize }

  return (
    <li className="relative group flex">
      {/* The whole tile is the link. A file: the server answers with a download,
          so the page stays where it is, and records it in the audit log itself */}
      <a
        {...(isFile ? { href: `/api/files/tile/${app.id}`, title: t('files.download', { name: app.file.name }) } : {
          href: UNSAFE_LINK.test(app.url) ? undefined : app.url,
          target: app.open_new_tab ? '_blank' : '_self',
          rel: 'noopener noreferrer',
          onClick: () => api.logAppAccess(app.id),
        })}
        className="flex-1 min-w-0 flex items-start gap-3.5 p-5 pr-12 bg-surface border border-border rounded-card transition hover:border-navy-800 hover:-translate-y-0.5 focus-visible:border-navy-800"
      >
        {app.logo_url && !broken ? (
          <img src={app.logo_url} alt="" onError={() => setBroken(true)} className="object-contain rounded-control flex-shrink-0" style={box} />
        ) : (
          <span aria-hidden="true" className="rounded-control flex items-center justify-center font-semibold flex-shrink-0"
            style={{ ...box, ...tint, fontSize: Math.max(11, Math.round(logoSize * 0.34)) }}>
            {monogram(app.name)}
          </span>
        )}
        <span className="min-w-0 block">
          <span className="block text-[15px] leading-5 font-semibold text-navy-800 break-words">{app.name}</span>
          <span className="block text-[13px] text-text-muted mt-1 truncate">{category}</span>
          {isFile && (
            <span className="block text-[13px] text-text-muted mt-1">
              <span className="font-semibold">{extensionOf(app.file.name).toUpperCase()}</span> · {formatSize(app.file.size, i18n.language)}
            </span>
          )}
          {app.description && (
            <span className="block text-[13px] text-text-muted mt-1 line-clamp-2" title={app.description}>{app.description}</span>
          )}
        </span>
        <Icon name={isFile ? 'download' : 'external'} className="absolute top-5 right-5 text-text-muted" />
      </a>

      <button
        type="button"
        onClick={() => onToggleFavorite(app.id)}
        aria-pressed={isFavorite}
        aria-label={`${isFavorite ? t('dashboard.fav_remove') : t('dashboard.fav_add')} : ${app.name}`}
        title={isFavorite ? t('dashboard.fav_remove') : t('dashboard.fav_add')}
        className={`absolute bottom-1.5 right-1.5 w-11 h-11 flex items-center justify-center rounded-control transition-opacity ${
          isFavorite
            ? 'text-amber-700'
            : 'text-text-muted opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:text-navy-800'
        }`}
      >
        <Icon name="star" filled={isFavorite} />
      </button>
    </li>
  )
}
