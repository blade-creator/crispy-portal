import { useState, useEffect, Component } from 'react'
import { useUser } from '../App'
import { ssoSignInUrl } from '../lib/admin-rights'
import { useSearchParams, Link } from 'react-router-dom'
import Shell from '../components/Shell'
import { ADMIN_SCREENS } from '../lib/admin-screens'
import { useTranslation } from 'react-i18next'
import { StatusBanner } from '../components/Status'

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(e) { return { error: e } }
  render() {
    if (this.state.error) return (
      <StatusBanner tone="danger" icon="alert" role="alert">
        <p className="font-semibold mb-1">{this.props.renderErrorLabel}</p>
        <p className="text-sm tech">{this.state.error.message}</p>
      </StatusBanner>
    )
    return this.props.children
  }
}
import { api } from '../api'
import AppsTab from '../components/AppsTab'
import AppearanceForm from '../components/AppearanceForm'
import AuthForm from '../components/AuthForm'
import TlsForm from '../components/TlsForm'
import BackupPanel from '../components/BackupPanel'
import AuditPanel from '../components/AuditPanel'
import SystemPanel from '../components/SystemPanel'
import LocalAdminsPanel from '../components/LocalAdminsPanel'
import ApiPanel from '../components/ApiPanel'

// Screens with wide tables use more of the page
const WIDE_TABS = ['apps', 'accounts', 'api', 'audit', 'system']

export default function Admin() {
  const { t } = useTranslation()
  const { user } = useUser()
  const [params] = useSearchParams()
  const requested = params.get('tab')
  const tab = ADMIN_SCREENS.some((s) => s.id === requested) ? requested : 'apps'
  const label = t(`admin.tabs.${tab}`)

  if (!user) return null
  if (!user.isAdmin && user.adminRecheck) return <AdminRecheck />
  if (!user.isAdmin) {
    return (
      <div className="min-h-screen bg-cream-50 flex items-center justify-center">
        <div className="text-center">
          <p className="font-serif font-semibold text-2xl text-navy-800">{t('common.access_denied')}</p>
          <Link to="/" className="inline-block mt-3 text-sm text-navy-600 underline">{t('common.back_to_dashboard')}</Link>
        </div>
      </div>
    )
  }

  const content = (
    <ErrorBoundary key={tab} renderErrorLabel={t('admin.render_error')}>
      {tab === 'apps'       && <AppsTab />}
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'appearance' && <AppearanceForm />}
      {tab === 'auth'       && <AuthForm />}
      {tab === 'accounts'   && <LocalAdminsPanel />}
      {tab === 'api'        && <ApiPanel />}
      {tab === 'tls'        && <TlsForm />}
      {tab === 'backup'     && <BackupPanel />}
      {tab === 'audit'      && <AuditPanel />}
      {tab === 'system'     && <SystemPanel />}
    </ErrorBoundary>
  )

  return (
    <Shell current={`admin:${tab}`} crumbs={[t('common.admin'), label]}>
      <div className={WIDE_TABS.includes(tab) ? 'max-w-[1120px]' : 'max-w-5xl'}>
        <h1 className="text-2xl font-semibold text-navy-800 mb-6">{label}</h1>
        {tab !== 'tls' && <AcmeAlert />}
        {tab !== 'tls' && <ExpiryAlert />}
        {content}
      </div>
    </Shell>
  )
}

// The admin right of an SSO session is confirmed again after one hour: back
// through the identity provider (usually without a prompt), then to this screen
function AdminRecheck() {
  const { t } = useTranslation()
  const url = ssoSignInUrl(null, window.location.pathname + window.location.search)
  useEffect(() => { window.location.assign(url) }, [url])
  return (
    <div className="min-h-screen bg-cream-50 flex items-center justify-center px-6">
      <div className="text-center max-w-md" role="status">
        <p className="font-serif font-semibold text-2xl text-navy-800">{t('admin.recheck_title')}</p>
        <p className="text-sm text-text-muted mt-2">{t('admin.recheck_desc')}</p>
        <a href={url} className="inline-block mt-3 text-sm text-navy-600 underline">{t('admin.recheck_link')}</a>
      </div>
    </div>
  )
}

// The automatic certificate waits for the administrator: shown on every screen
function AcmeAlert() {
  const { t } = useTranslation()
  const [acme, setAcme] = useState(null)
  useEffect(() => { api.getAcme().then(setAcme).catch(() => {}) }, [])
  if (!acme?.actionRequired) return null
  return (
    <StatusBanner tone={acme.status === 'error' ? 'danger' : 'warning'} role="status" className="mb-6">
      {t(acme.status === 'error' ? 'tls.acme.alert_error' : 'tls.acme.alert_records')}{' '}
      <Link to="/admin?tab=tls" className="underline font-semibold">{t('tls.acme.alert_link')}</Link>
    </StatusBanner>
  )
}

// A certificate that nobody renews ends soon (backend/src/lib/certificate-expiry.js)
function ExpiryAlert() {
  const { t } = useTranslation()
  const [expiry, setExpiry] = useState(null)
  useEffect(() => { api.getCertExpiry().then(setExpiry).catch(() => {}) }, [])
  if (!expiry) return null
  const expired = expiry.daysLeft < 0
  return (
    <StatusBanner tone={expired ? 'danger' : 'warning'} role="status" className="mb-6">
      {expired ? t('tls.expiry.expired') : t('tls.expiry.soon', { count: expiry.daysLeft })}{' '}
      <Link to="/admin?tab=tls" className="underline font-semibold">{t('tls.acme.alert_link')}</Link>
    </StatusBanner>
  )
}

function CategoriesTab() {
  const { t } = useTranslation()
  const [cats, setCats] = useState([])
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ name: '', color: '#6366f1' })
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  const load = () => api.getCategories().then(setCats).catch(console.error)
  useEffect(() => { void load() }, [])

  const startNew = () => { setForm({ name: '', color: '#6366f1' }); setEditing('new'); setErr('') }
  const startEdit = (c) => { setForm({ name: c.name, color: c.color }); setEditing(c); setErr('') }
  const cancel = () => { setEditing(null); setErr('') }

  const save = async (e) => {
    e.preventDefault()
    setSaving(true); setErr('')
    try {
      if (editing === 'new') {
        await api.createCategory({ ...form, sort_order: cats.length })
      } else {
        await api.updateCategory(editing.id, { ...form, sort_order: editing.sort_order })
      }
      await load(); cancel()
    } catch (e) { setErr(e.message) } finally { setSaving(false) }
  }

  const del = async (cat) => {
    if (!window.confirm(t('categories.delete_confirm', { name: cat.name }))) return
    await api.deleteCategory(cat.id); void load()
  }

  const move = async (idx, dir) => {
    const next = [...cats]
    const swap = idx + dir
    if (swap < 0 || swap >= next.length) return
    ;[next[idx], next[swap]] = [next[swap], next[idx]]
    const reordered = next.map((c, i) => ({ id: c.id, sort_order: i }))
    await api.reorderCategories(reordered); void load()
  }

  if (editing) return (
    <div className="space-y-5">
      <button onClick={cancel} className="btn-secondary btn-sm">{t('common.back')}</button>
      <form onSubmit={save} className="card space-y-4">
        <div>
          <label className="field-label" htmlFor="category_name">{t('categories.form.name')}</label>
          <input id="category_name" value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} required
            className="field" />
        </div>
        <div>
          <label className="field-label" htmlFor="category_color">{t('categories.form.accent_color')}</label>
          <div className="flex items-center gap-3">
            <input id="category_color" type="color" value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))}
              className="w-12 h-12 p-1 bg-surface border border-border-input rounded-control cursor-pointer" />
            <span className="text-[13px] tech">{form.color}</span>
          </div>
        </div>
        {err && <StatusBanner tone="danger" role="alert">{err}</StatusBanner>}
        <div className="flex gap-2 pt-2">
          <button type="submit" disabled={saving} className="btn-primary">
            {saving ? t('common.saving') : editing === 'new' ? t('common.create') : t('common.update')}
          </button>
          <button type="button" onClick={cancel} className="btn-secondary">
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  )

  return (
    <div className="space-y-5">
      <div className="flex justify-between items-center gap-3">
        <p className="text-sm text-text-muted">{t('categories.count', { count: cats.length })}</p>
        <button onClick={startNew} className={cats.length === 0 ? 'btn-secondary' : 'btn-primary'}>
          {t('common.add')}
        </button>
      </div>
      {cats.length === 0 ? (
        <div className="card text-center py-14">
          <p className="font-serif font-semibold text-2xl text-navy-800 mb-2">{t('categories.no_categories')}</p>
          <p className="text-sm text-text-muted mb-5">{t('categories.no_categories_hint')}</p>
          <button onClick={startNew} className="btn-primary">{t('common.add')}</button>
        </div>
      ) : (
        <div className="space-y-3">
          {cats.map((cat, idx) => (
            <div key={cat.id} className="card !p-4 flex flex-wrap items-center gap-3">
              <div className="w-3.5 h-3.5 rounded-full flex-shrink-0" style={{ backgroundColor: cat.color }} />
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm">{cat.name}</p>
                <p className="text-[13px] text-text-muted">{t('categories.tile_count', { count: cat.app_count })}</p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => move(idx, -1)} disabled={idx === 0}
                  className="btn-secondary btn-sm btn-icon">↑</button>
                <button onClick={() => move(idx, 1)} disabled={idx === cats.length - 1}
                  className="btn-secondary btn-sm btn-icon">↓</button>
                <button onClick={() => startEdit(cat)} className="btn-secondary btn-sm">
                  {t('common.edit')}
                </button>
                <button onClick={() => del(cat)} className="btn-danger btn-sm">
                  {t('common.delete')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
