import { useState, useEffect } from 'react'
import { api } from '../api'
import { useUser } from '../App'
import { useTranslation } from 'react-i18next'
import AppForm from './AppForm'
import AppearanceForm from './AppearanceForm'
import AuthForm from './AuthForm'
import TlsForm from './TlsForm'
import BackupPanel from './BackupPanel'
import AuditPanel from './AuditPanel'

export default function AdminDrawer({ open, onClose, onAppsChange }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('apps')
  const { user } = useUser()

  const TABS = [
    { id: 'apps',       label: t('admin.tabs.apps')       },
    { id: 'appearance', label: t('admin.tabs.appearance') },
    { id: 'auth',       label: t('admin.tabs.auth')       },
    { id: 'tls',        label: 'TLS'                      },
    { id: 'backup',     label: t('admin.tabs.backup')     },
    { id: 'audit',      label: t('admin.tabs.audit')      },
  ]

  if (!user?.isAdmin) return null

  return (
    <>
      <div
        className={`fixed inset-0 bg-black/60 backdrop-blur-sm z-40 transition-opacity duration-300 ${open ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
        onClick={onClose}
      />

      <div
        className={`fixed right-0 top-0 h-full w-full max-w-xl bg-slate-900 border-l border-slate-700/50 z-50 flex flex-col shadow-2xl transition-transform duration-300 ${open ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700/50 flex-shrink-0">
          <h2 className="font-semibold text-white">{t('common.admin')}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="flex overflow-x-auto border-b border-slate-700/50 flex-shrink-0 px-2">
          {TABS.map((tab_) => (
            <button
              key={tab_.id}
              onClick={() => setTab(tab_.id)}
              className={`px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors border-b-2 ${
                tab === tab_.id
                  ? 'border-indigo-500 text-indigo-400'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab_.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'apps'       && <AppsTab onAppsChange={onAppsChange} />}
          {tab === 'appearance' && <AppearanceForm />}
          {tab === 'auth'       && <AuthForm />}
          {tab === 'tls'        && <TlsForm />}
          {tab === 'backup'     && <BackupPanel onImported={onAppsChange} />}
          {tab === 'audit'      && <AuditPanel />}
        </div>
      </div>
    </>
  )
}

function AppsTab({ onAppsChange }) {
  const { t } = useTranslation()
  const [apps, setApps] = useState([])
  const [editing, setEditing] = useState(null)

  const load = () => api.getApps().then(setApps).catch(console.error)
  useEffect(() => { load() }, [])

  const done = () => { load(); onAppsChange?.(); setEditing(null) }
  const del = async (app) => {
    if (!window.confirm(t('apps.delete_confirm', { name: app.name }))) return
    await api.deleteApp(app.id)
    done()
  }

  if (editing === 'new') {
    return (
      <div>
        <button onClick={() => setEditing(null)} className="flex items-center gap-1 text-sm text-slate-400 hover:text-white mb-4 transition-colors">
          {t('common.back')}
        </button>
        <AppForm onDone={done} onCancel={() => setEditing(null)} />
      </div>
    )
  }
  if (editing && typeof editing === 'object') {
    return (
      <div>
        <button onClick={() => setEditing(null)} className="flex items-center gap-1 text-sm text-slate-400 hover:text-white mb-4 transition-colors">
          {t('common.back')}
        </button>
        <AppForm app={editing} onDone={done} onCancel={() => setEditing(null)} />
      </div>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-slate-400">{t('apps.count', { count: apps.length })}</p>
        <button
          onClick={() => setEditing('new')}
          className="flex items-center gap-2 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-medium text-white transition-colors"
        >
          {t('common.add')}
        </button>
      </div>

      {apps.length === 0 ? (
        <p className="text-sm text-slate-500 text-center py-8">{t('apps.no_tiles')}. {t('apps.no_tiles_hint')}</p>
      ) : (
        <div className="space-y-2">
          {apps.map((app) => (
            <div key={app.id} className="flex items-center gap-3 p-3 rounded-xl bg-slate-800/50 border border-slate-700/40 group">
              {app.logo_url ? (
                <img src={app.logo_url} alt="" className="w-8 h-8 object-contain rounded-lg flex-shrink-0" />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-indigo-800 flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
                  {app.name[0]?.toUpperCase()}
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-white truncate">{app.name}</p>
                <p className="text-xs text-slate-500 truncate">{app.url}</p>
                {app.groups?.length > 0 && (
                  <p className="text-xs text-indigo-400 truncate">{app.groups.join(', ')}</p>
                )}
              </div>
              <div className="flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  onClick={() => setEditing(app)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </button>
                <button
                  onClick={() => del(app)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-900/20 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
