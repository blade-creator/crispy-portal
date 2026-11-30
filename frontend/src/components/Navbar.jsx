import { useUser, useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

function hexRgba(hex, opacityPct) {
  const h = (hex || '#0f172a').replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${(parseInt(opacityPct) || 70) / 100})`
}

export default function Navbar({ onAdminClick }) {
  const { t } = useTranslation()
  const { user } = useUser()
  const { settings } = useSettings()
  const title = settings.site_title || 'Crispy Portal'
  const accent = settings.site_accent_color || '#6366f1'
  const navBg = hexRgba(settings.navbar_bg_color || '#0f172a', settings.navbar_bg_opacity ?? '70')
  const lang = i18n.language?.startsWith('fr') ? 'fr' : 'en'

  return (
    <header className="backdrop-blur-md border-b border-slate-700/50 sticky top-0 z-30" style={{ backgroundColor: navBg }}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {settings.site_logo_path && (
            <img src={settings.site_logo_path} alt="" className="h-7 w-auto object-contain flex-shrink-0" />
          )}
          <span className="font-semibold text-white truncate">{title}</span>
        </div>

        <div className="flex items-center gap-3">
          {user?.isAdmin && (
            <a
              href="/admin"
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium text-slate-400 hover:text-white hover:bg-white/8 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              Admin
            </a>
          )}

          {/* Language switcher */}
          <button
            onClick={() => i18n.changeLanguage(lang === 'fr' ? 'en' : 'fr')}
            className="text-xs font-medium text-slate-400 hover:text-white px-2 py-1 rounded transition-colors"
            title={lang === 'fr' ? t('lang.switch_en') : t('lang.switch_fr')}
          >
            {lang === 'fr' ? 'EN' : 'FR'}
          </button>

          <div className="flex items-center gap-2">
            <div
              className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
              style={{ backgroundColor: accent }}
            >
              {(user?.name || user?.email || '?')[0].toUpperCase()}
            </div>
            <span className="hidden md:block text-sm text-slate-300 max-w-[160px] truncate">
              {user?.name || user?.email}
            </span>
          </div>

          <form action="/auth/logout" method="post">
            <button
              type="submit"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              title={t('navbar.logout_title')}
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
            </button>
          </form>

          {user?.isAdmin && (
            <button
              onClick={onAdminClick}
              className="sm:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </header>
  )
}
