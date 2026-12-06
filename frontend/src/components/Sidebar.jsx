import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useUser } from '../App'
import { ADMIN_SCREENS } from '../lib/admin-screens'
import Icon from './Icons'
import Wordmark from './Logo'
import { showsAdmin } from '../lib/admin-rights'

const initials = (name) => name.split(/[\s.@_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('')

function Item({ to, icon, active, onClick, children }) {
  return (
    <li>
      <Link to={to} onClick={onClick} aria-current={active ? 'page' : undefined}
        className={`relative flex items-center gap-3 min-h-11 px-3 py-2 rounded-nav text-sm font-medium overflow-hidden transition-colors ${
          active ? 'bg-on-structure/10 text-on-structure' : 'text-on-structure-soft hover:bg-on-structure/5 hover:text-on-structure'
        }`}>
        {active && <span className="absolute left-0 inset-y-0 w-[3px] bg-amber-400" />}
        <Icon name={icon} />
        {children}
      </Link>
    </li>
  )
}

function Group({ label, children }) {
  return (
    <div>
      <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-sidebar-muted">{label}</p>
      <ul className="space-y-1">{children}</ul>
    </div>
  )
}

// current: 'apps' | 'favorites' | 'admin:<tab>'
export default function Sidebar({ current, onNavigate }) {
  const { t } = useTranslation()
  const { user } = useUser()
  const name = user?.name || user?.email || ''

  return (
    <div className="on-structure h-full flex flex-col bg-navy-950">
      <div className="px-6 pt-7 pb-6">
        <Link to="/" onClick={onNavigate} className="inline-flex max-w-full rounded-nav"><Wordmark /></Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-4 space-y-7" aria-label={t('shell.navigation')}>
        <Group label={t('shell.portal')}>
          <Item to="/" icon="grid" active={current === 'apps'} onClick={onNavigate}>{t('shell.my_apps')}</Item>
          <Item to="/?view=favorites" icon="star" active={current === 'favorites'} onClick={onNavigate}>{t('dashboard.tabs.favorites')}</Item>
        </Group>
        {showsAdmin(user) && (
          <Group label={t('common.admin')}>
            {ADMIN_SCREENS.map(({ id, icon }) => (
              <Item key={id} to={`/admin?tab=${id}`} icon={icon} active={current === `admin:${id}`} onClick={onNavigate}>
                {t(`admin.tabs.${id}`)}
              </Item>
            ))}
          </Group>
        )}
      </nav>

      <div className="m-4 p-3 rounded-control bg-on-structure/5 flex items-center gap-3">
        <span aria-hidden="true" className="w-10 h-10 rounded-full bg-amber-400 text-on-accent flex items-center justify-center text-sm font-semibold flex-shrink-0">
          {initials(name) || '?'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-on-structure truncate" title={user?.email}>{name}</span>
          <span className="block text-xs text-sidebar-muted">{showsAdmin(user) ? t('shell.role_admin') : t('shell.role_user')}</span>
        </span>
        <form action="/auth/logout" method="post">
          <button type="submit" aria-label={t('common.logout')} title={t('common.logout')}
            className="w-11 h-11 flex items-center justify-center rounded-nav text-sidebar-muted hover:text-on-structure hover:bg-on-structure/10 transition-colors">
            <Icon name="logout" />
          </button>
        </form>
      </div>
    </div>
  )
}
