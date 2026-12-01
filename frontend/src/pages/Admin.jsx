import { useState, useEffect, Component } from 'react'
import { useUser } from '../App'
import { useTranslation } from 'react-i18next'

class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(e) { return { error: e } }
  render() {
    if (this.state.error) return (
      <div className="p-6 bg-red-900/20 border border-red-700/50 rounded-xl">
        <p className="text-red-400 font-semibold mb-1">{this.props.renderErrorLabel}</p>
        <p className="text-red-300 text-sm font-mono">{this.state.error.message}</p>
      </div>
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

export default function Admin() {
  const { t } = useTranslation()
  const { user } = useUser()
  const [tab, setTab] = useState('apps')

  const TABS = [
    { id: 'apps',       label: t('admin.tabs.apps')       },
    { id: 'categories', label: t('admin.tabs.categories') },
    { id: 'appearance', label: t('admin.tabs.appearance') },
    { id: 'auth',       label: t('admin.tabs.auth')       },
    { id: 'accounts',   label: t('admin.tabs.accounts')   },
    { id: 'tls',        label: t('admin.tabs.tls')        },
    { id: 'backup',     label: t('admin.tabs.backup')     },
    { id: 'audit',      label: t('admin.tabs.audit')      },
    { id: 'system',     label: t('admin.tabs.system')     },
  ]

  if (!user) return null
  if (!user.isAdmin) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center">
          <p className="text-red-400 text-lg font-semibold">{t('common.access_denied')}</p>
          <a href="/" className="text-slate-400 text-sm mt-2 block hover:text-white">{t('common.back_to_dashboard')}</a>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-950 flex">
      <aside className="w-56 bg-slate-900 border-r border-slate-800 flex flex-col flex-shrink-0">
        <div className="p-5 border-b border-slate-800">
          <p className="text-xs text-slate-500 uppercase tracking-wider font-medium">{t('common.admin')}</p>
          <p className="text-sm text-white font-medium truncate mt-1">{user.name || user.email}</p>
          {user.name && <p className="text-xs text-slate-500 truncate">{user.email}</p>}
        </div>
        <nav className="flex-1 p-3 space-y-1">
          {TABS.map(t_ => (
            <button
              key={t_.id}
              onClick={() => setTab(t_.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-left transition-colors ${
                tab === t_.id
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span className="text-base">{t_.icon}</span>
              {t_.label}
            </button>
          ))}
        </nav>
        <div className="p-3 border-t border-slate-800 space-y-1">
          <a
            href="/"
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <span>←</span> Dashboard
          </a>
          <form action="/auth/logout" method="post">
            <button type="submit" className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-slate-400 hover:text-red-400 hover:bg-red-900/20 transition-colors">
              <span>⏻</span> {t('common.logout')}
            </button>
          </form>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-5xl mx-auto p-8">
          <h1 className="text-xl font-bold text-white mb-6">
            {TABS.find(t_ => t_.id === tab)?.label}
          </h1>
          <ErrorBoundary key={tab} renderErrorLabel={t('admin.render_error')}>
            {tab === 'apps'       && <AppsTab />}
            {tab === 'categories' && <CategoriesTab />}
            {tab === 'appearance' && <AppearanceForm />}
            {tab === 'auth'       && <AuthForm />}
            {tab === 'accounts'   && <LocalAdminsPanel />}
            {tab === 'tls'        && <TlsForm />}
            {tab === 'backup'     && <BackupPanel />}
            {tab === 'audit'      && <AuditPanel />}
            {tab === 'system'     && <SystemPanel />}
          </ErrorBoundary>
        </div>
      </main>
    </div>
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
  useEffect(() => { load() }, [])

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
    await api.deleteCategory(cat.id); load()
  }

  const move = async (idx, dir) => {
    const next = [...cats]
    const swap = idx + dir
    if (swap < 0 || swap >= next.length) return
    ;[next[idx], next[swap]] = [next[swap], next[idx]]
    const reordered = next.map((c, i) => ({ id: c.id, sort_order: i }))
    await api.reorderCategories(reordered); load()
  }

  if (editing) return (
    <div>
      <button onClick={cancel} className="text-sm text-slate-400 hover:text-white mb-6 transition-colors">{t('common.back')}</button>
      <form onSubmit={save} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">{t('categories.form.name')}</label>
          <input value={form.name} onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))} required
            className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-400 mb-1">{t('categories.form.accent_color')}</label>
          <div className="flex items-center gap-3">
            <input type="color" value={form.color} onChange={(e) => setForm(f => ({ ...f, color: e.target.value }))}
              className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent" />
            <span className="text-sm font-mono text-slate-400">{form.color}</span>
          </div>
        </div>
        {err && <p className="text-red-400 text-sm">{err}</p>}
        <div className="flex gap-2 pt-2">
          <button type="submit" disabled={saving}
            className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors">
            {saving ? t('common.saving') : editing === 'new' ? t('common.create') : t('common.update')}
          </button>
          <button type="button" onClick={cancel}
            className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-sm text-slate-300 transition-colors">
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </div>
  )

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <p className="text-sm text-slate-400">{t('categories.count', { count: cats.length })}</p>
        <button onClick={startNew}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-medium text-white transition-colors">
          {t('common.add')}
        </button>
      </div>
      {cats.length === 0 ? (
        <div className="text-center py-16 text-slate-500 border border-dashed border-slate-700 rounded-xl">
          <p className="text-lg mb-1">{t('categories.no_categories')}</p>
          <p className="text-sm">{t('categories.no_categories_hint')}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {cats.map((cat, idx) => (
            <div key={cat.id} className="flex items-center gap-3 p-3 bg-slate-900 border border-slate-800 rounded-xl group">
              <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: cat.color }} />
              <div className="flex-1 min-w-0">
                <p className="font-medium text-white text-sm">{cat.name}</p>
                <p className="text-xs text-slate-500">{t('categories.tile_count', { count: cat.app_count })}</p>
              </div>
              <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button onClick={() => move(idx, -1)} disabled={idx === 0}
                  className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-400 disabled:opacity-30">↑</button>
                <button onClick={() => move(idx, 1)} disabled={idx === cats.length - 1}
                  className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-400 disabled:opacity-30">↓</button>
                <button onClick={() => startEdit(cat)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-sm text-slate-300 hover:text-white transition-colors">
                  {t('common.edit')}
                </button>
                <button onClick={() => del(cat)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-red-900/40 rounded-lg text-sm text-slate-300 hover:text-red-400 transition-colors">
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
