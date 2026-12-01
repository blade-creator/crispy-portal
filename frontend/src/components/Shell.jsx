import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import Sidebar from './Sidebar'
import Icon from './Icons'
import LanguageButton from './LanguageButton'

// Common layout: sidebar, top bar (breadcrumb, search) and page background
export default function Shell({ current, crumbs, search, background, children }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const close = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  return (
    <div className="min-h-screen bg-cream-50 bg-transition lg:pl-62" style={background}>
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-62 z-30">
        <Sidebar current={current} />
      </aside>

      {open && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="w-72 max-w-[85vw]"><Sidebar current={current} onNavigate={() => setOpen(false)} /></div>
          <button type="button" aria-label={t('shell.close_menu')} onClick={() => setOpen(false)}
            className="flex-1 bg-navy-950/50 flex items-start justify-start p-3 text-on-structure">
            <Icon name="close" size={24} />
          </button>
        </div>
      )}

      <header className="sticky top-0 z-20 h-16 bg-surface border-b border-border flex items-center gap-3 px-4 lg:px-10">
        <button type="button" onClick={() => setOpen(true)} aria-label={t('shell.open_menu')} aria-expanded={open}
          className="lg:hidden w-11 h-11 flex items-center justify-center rounded-control text-navy-800 border border-border">
          <Icon name="menu" size={20} />
        </button>
        <nav aria-label={t('shell.breadcrumb')} className="min-w-0 flex-1 hidden sm:block">
          <ol className="flex items-center gap-1.5 text-[13px] text-text-muted">
            {crumbs.map((crumb, i) => (
              <li key={crumb} className="flex items-center gap-1.5 min-w-0">
                {i > 0 && <span aria-hidden="true">›</span>}
                <span className={`truncate ${i === crumbs.length - 1 ? 'font-semibold text-navy-800' : ''}`}
                  aria-current={i === crumbs.length - 1 ? 'page' : undefined}>{crumb}</span>
              </li>
            ))}
          </ol>
        </nav>
        {search && (
          <div className="relative flex-1 sm:flex-none sm:w-75 ml-auto">
            <label htmlFor="app-search" className="sr-only">{t('shell.search')}</label>
            <Icon name="search" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
            <input id="app-search" type="search" value={search.value} onChange={(e) => search.onChange(e.target.value)}
              placeholder={t('shell.search')} autoComplete="off"
              className="w-full h-11 pl-11 pr-3 bg-surface border border-border-input rounded-control text-sm text-navy-800 placeholder:text-text-muted" />
          </div>
        )}
        <LanguageButton className={search ? '' : 'ml-auto'} />
      </header>

      <main className="px-4 py-6 lg:px-10 lg:py-8 max-w-[1400px]">{children}</main>
    </div>
  )
}
