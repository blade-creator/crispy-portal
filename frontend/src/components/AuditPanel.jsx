import { useState, useEffect, useMemo } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

function UserGroups({ raw }) {
  if (!raw) return null
  let groups
  try { groups = JSON.parse(raw) } catch { return null }
  if (!groups.length) return null
  const visible = groups.slice(0, 3)
  const extra = groups.length - visible.length
  return (
    <div className="flex flex-wrap gap-0.5 mt-0.5">
      {visible.map((g) => (
        <span key={g} className="px-1 py-px rounded bg-slate-700/60 text-slate-400 text-[10px] leading-tight truncate max-w-[80px]" title={g}>{g}</span>
      ))}
      {extra > 0 && <span className="px-1 py-px rounded bg-slate-700/40 text-slate-500 text-[10px] leading-tight">+{extra}</span>}
    </div>
  )
}

function formatDetail(action, detailJson, t) {
  let d = {}
  try { d = JSON.parse(detailJson || '{}') } catch { return detailJson || '' }

  if (action === 'app.access') return d.name ? `↗ ${d.name}` : ''
  if (action === 'app.create') return d.name ? `+ ${d.name}` : ''
  if (action === 'app.update') return d.name ? `✎ ${d.name}` : ''
  if (action === 'app.delete') return d.name ? `✕ ${d.name}` : ''
  if (action === 'app.bulk_update') return t('audit.detail.bulk_update', { count: d.count, fields: (d.fields || []).join(', ') })
  if (action === 'app.import_csv') {
    let s = t('audit.detail.import_csv', { count: d.count })
    if (d.errors) s += t('audit.detail.import_csv_errors', { count: d.errors })
    return s
  }
  if (action === 'backup.import') {
    const parts = []
    if (d.appsImported != null) parts.push(t('audit.detail.parts.tiles', { count: d.appsImported }))
    if (d.categoriesImported) parts.push(t('audit.detail.parts.categories', { count: d.categoriesImported }))
    if (d.uploadsImported) parts.push(t('audit.detail.parts.images', { count: d.uploadsImported }))
    return parts.join(', ')
  }
  if (action === 'backup.export') return ''
  if (action === 'tls.cert_upload') return d.subject || ''
  if (action === 'tls.options') {
    const state = (on) => t(on ? 'audit.detail.on' : 'audit.detail.off')
    const options = t('audit.detail.tls_options', { redirect: state(d.redirect), hsts: state(d.hsts) })
    return d.port ? `${options}, ${t('audit.detail.tls_port', { port: d.port })}` : options
  }
  if (action === 'settings.update') {
    const keys = d.keys || []
    return keys.length ? keys.join(', ') : ''
  }
  if (action === 'settings.logo_upload' || action === 'settings.background_upload') return ''
  if (action?.startsWith('auth.')) return ''
  if (action?.startsWith('admin.local.')) return d.account || ''
  // Fallback: truncated raw JSON
  const raw = JSON.stringify(d)
  return raw.length > 60 ? raw.slice(0, 57) + '…' : raw
}

function SortIcon({ col, sortCol, sortDir }) {
  if (sortCol !== col) return <span className="ml-1 text-slate-600">↕</span>
  return <span className="ml-1 text-indigo-400">{sortDir === 'asc' ? '↑' : '↓'}</span>
}

export default function AuditPanel() {
  const { t } = useTranslation()
  const [logs, setLogs] = useState([])
  const [syslog, setSyslog] = useState({
    syslog_enabled: '0',
    syslog_host: '',
    syslog_port: '514',
    syslog_protocol: 'udp',
  })
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [search, setSearch] = useState('')
  const [sortCol, setSortCol] = useState('ts')
  const [sortDir, setSortDir] = useState('desc')

  const ACTION_LABEL = {
    'app.access':                  t('audit.actions.app_access'),
    'app.create':                  t('audit.actions.app_create'),
    'app.update':                  t('audit.actions.app_update'),
    'app.delete':                  t('audit.actions.app_delete'),
    'app.bulk_update':             t('audit.actions.app_bulk_update'),
    'app.import_csv':              t('audit.actions.app_import_csv'),
    'backup.export':               t('audit.actions.backup_export'),
    'backup.import':               t('audit.actions.backup_import'),
    'settings.update':             t('audit.actions.settings_update'),
    'settings.logo_upload':        t('audit.actions.settings_logo_upload'),
    'settings.background_upload':  t('audit.actions.settings_background_upload'),
    'auth.oidc.login':             t('audit.actions.auth_oidc_login'),
    'auth.saml.login':             t('audit.actions.auth_saml_login'),
    'auth.local.login':            t('audit.actions.auth_local_login'),
    'auth.local_login':            t('audit.actions.auth_local_login'),
    'auth.local.failed':           t('audit.actions.auth_local_failed'),
    'auth.logout':                 t('audit.actions.auth_logout'),
    'tls.cert_upload': t('audit.actions.tls_cert_upload'),
    'tls.cert_reset': t('audit.actions.tls_cert_reset'),
    'tls.options': t('audit.actions.tls_options'),
    'auth.local.locked': t('audit.actions.auth_local_locked'),
    'auth.local.recovery_code': t('audit.actions.auth_local_recovery_code'),
    'auth.local.otp_enrolled': t('audit.actions.auth_local_otp_enrolled'),
    'admin.local.create': t('audit.actions.admin_local_create'),
    'admin.local.delete': t('audit.actions.admin_local_delete'),
    'admin.local.reset_otp': t('audit.actions.admin_local_reset_otp'),
    'admin.local.reset_password': t('audit.actions.admin_local_reset_password'),
    'admin.local.unlock': t('audit.actions.admin_local_unlock'),
    'admin.local.policy': t('audit.actions.admin_local_policy'),
  }

  useEffect(() => {
    api.getAudit(500).then(setLogs).catch(console.error)
    api.getSettings().then((s) => {
      setSyslog({
        syslog_enabled: s.syslog_enabled || '0',
        syslog_host: s.syslog_host || '',
        syslog_port: s.syslog_port || '514',
        syslog_protocol: s.syslog_protocol || 'udp',
      })
    }).catch(console.error)
  }, [])

  const saveSyslog = async () => {
    setSaving(true)
    try {
      await api.updateSettings(syslog)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } finally {
      setSaving(false)
    }
  }

  const toggleSort = (col) => {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('desc') }
  }

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim()
    let result = q
      ? logs.filter((l) =>
          (l.user_email || '').toLowerCase().includes(q) ||
          (l.user_name || '').toLowerCase().includes(q) ||
          (l.action || '').toLowerCase().includes(q) ||
          (l.detail || '').toLowerCase().includes(q)
        )
      : logs

    result = [...result].sort((a, b) => {
      let va, vb
      if (sortCol === 'ts') { va = a.ts; vb = b.ts }
      else if (sortCol === 'user') { va = (a.user_name || a.user_email || '').toLowerCase(); vb = (b.user_name || b.user_email || '').toLowerCase() }
      else if (sortCol === 'action') { va = a.action || ''; vb = b.action || '' }
      else { va = a.id; vb = b.id }
      if (va < vb) return sortDir === 'asc' ? -1 : 1
      if (va > vb) return sortDir === 'asc' ? 1 : -1
      return 0
    })
    return result
  }, [logs, search, sortCol, sortDir])

  const thClass = "px-3 py-2 text-left font-medium text-slate-400 cursor-pointer select-none hover:text-white transition-colors whitespace-nowrap"

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-700/50 bg-slate-800/30 p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-200">{t('audit.syslog_title')}</h3>
          <label className="flex items-center gap-2 cursor-pointer">
            <span className="text-xs text-slate-400">{syslog.syslog_enabled === '1' ? t('audit.syslog_enabled') : t('audit.syslog_disabled')}</span>
            <div
              onClick={() => setSyslog(s => ({ ...s, syslog_enabled: s.syslog_enabled === '1' ? '0' : '1' }))}
              className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer ${syslog.syslog_enabled === '1' ? 'bg-indigo-500' : 'bg-slate-600'}`}
            >
              <div className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${syslog.syslog_enabled === '1' ? 'translate-x-4' : 'translate-x-0.5'}`} />
            </div>
          </label>
        </div>

        {syslog.syslog_enabled === '1' && (
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs text-slate-400 mb-1">{t('audit.host')}</label>
              <input
                type="text"
                value={syslog.syslog_host}
                onChange={e => setSyslog(s => ({ ...s, syslog_host: e.target.value }))}
                placeholder="192.168.1.100"
                className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">{t('audit.port')}</label>
              <input
                type="number"
                value={syslog.syslog_port}
                onChange={e => setSyslog(s => ({ ...s, syslog_port: e.target.value }))}
                min="1" max="65535"
                className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">{t('audit.protocol')}</label>
              <select
                value={syslog.syslog_protocol}
                onChange={e => setSyslog(s => ({ ...s, syslog_protocol: e.target.value }))}
                className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="udp">UDP</option>
                <option value="tcp">TCP</option>
              </select>
            </div>
          </div>
        )}

        <button
          onClick={saveSyslog}
          disabled={saving}
          className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
        >
          {saved ? t('audit.saved') : saving ? t('common.saving') : t('common.save')}
        </button>
      </div>

      <div className="flex items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('audit.search_placeholder')}
          className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
        />
        <span className="text-xs text-slate-500 whitespace-nowrap">
          {t('audit.entries', { filtered: filtered.length, total: logs.length })}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-700/50">
        <table className="w-full text-xs">
          <thead className="bg-slate-800/60">
            <tr>
              <th className={thClass} onClick={() => toggleSort('ts')}>
                {t('audit.col.timestamp')} <SortIcon col="ts" sortCol={sortCol} sortDir={sortDir} />
              </th>
              <th className={thClass} onClick={() => toggleSort('user')}>
                {t('audit.col.user')} <SortIcon col="user" sortCol={sortCol} sortDir={sortDir} />
              </th>
              <th className={thClass} onClick={() => toggleSort('action')}>
                {t('audit.col.action')} <SortIcon col="action" sortCol={sortCol} sortDir={sortDir} />
              </th>
              <th className="px-3 py-2 text-left font-medium text-slate-400">{t('audit.col.detail')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700/40">
            {filtered.length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-slate-500">
                {search ? t('audit.no_results') : t('audit.no_entries')}
              </td></tr>
            ) : filtered.map((l) => (
              <tr key={l.id} className="hover:bg-slate-800/40">
                <td className="px-3 py-2 text-slate-400 whitespace-nowrap font-mono">
                  {new Date(l.ts).toLocaleString(i18n.language)}
                </td>
                <td className="px-3 py-2 max-w-[180px]">
                  <div className="truncate text-slate-200">{l.user_name || l.user_email}</div>
                  {l.user_name && <div className="truncate text-slate-500 text-[10px]">{l.user_email}</div>}
                  <UserGroups raw={l.user_groups} />
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className="px-1.5 py-0.5 rounded bg-indigo-900/40 text-indigo-300 font-mono">
                    {ACTION_LABEL[l.action] || l.action}
                  </span>
                </td>
                <td className="px-3 py-2 text-slate-400 max-w-[200px] truncate" title={formatDetail(l.action, l.detail, t)}>
                  {formatDetail(l.action, l.detail, t)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
