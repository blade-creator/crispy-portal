import { useState, useEffect, useMemo } from 'react'
import { api } from '../api'
import AuditRetention from './AuditRetention'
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
    <div className="flex flex-wrap gap-1 mt-1">
      {visible.map((g) => (
        <span key={g} className="pill tone-neutral tech !text-[11px] !px-1.5 !py-0 truncate max-w-[96px] block" title={g}>{g}</span>
      ))}
      {extra > 0 && <span className="pill tone-neutral !text-[11px] !px-1.5 !py-0">+{extra}</span>}
    </div>
  )
}

function formatDetail(action, detailJson, t) {
  let d = {}
  try { d = JSON.parse(detailJson || '{}') } catch { return detailJson || '' }

  if (action === 'app.access') return d.name ? `↗ ${d.name}` : ''
  if (action === 'file.download') return `↓ ${[d.name, d.file].filter(Boolean).join(' · ')}`
  if (action === 'file.upload') return `${d.file}${d.savedPassword ? ` · ${t('files.has_password')}` : ''}`
  if (action === 'file.extensions') return (d.extensions || []).join(', ')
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
    // Names written by routes/backup.js in the audit log (not those of its answer)
    if (d.appsCount != null) parts.push(t('audit.detail.parts.tiles', { count: d.appsCount }))
    if (d.categoriesCount) parts.push(t('audit.detail.parts.categories', { count: d.categoriesCount }))
    if (d.uploadsCount) parts.push(t('audit.detail.parts.images', { count: d.uploadsCount }))
    return parts.join(', ')
  }
  if (action === 'backup.export') return ''
  if (action === 'audit.purge') return t('audit.detail.purge', { count: d.deleted, days: d.days })
  if (action === 'audit.retention') return t('audit.detail.retention', { label: t(`audit.retention.choice_${d.days}`) })
  if (action === 'tls.cert_upload') return d.subject || ''
  if (action === 'tls.csr_create') return (d.names || []).join(', ')
  if (action === 'tls.csr_cancel') return ''
  if (action === 'tls.cert_reminder') return [d.subject, t('audit.detail.acme_days', { count: d.daysLeft })].filter(Boolean).join(' · ')
  if (action === 'tls.cert_expired') return d.subject || ''
  if (action === 'tls.acme_issued' || action === 'tls.acme_settings') return (d.names || []).join(', ')
  if (action === 'tls.acme_action_required') return (d.records || []).map((r) => r.record).join(', ')
  if (action === 'tls.acme_reminder' || action === 'tls.acme_expired') return t('audit.detail.acme_days', { count: d.daysLeft })
  if (action === 'tls.acme_failed') return d.error || ''
  if (action === 'tls.acme_dns_published') return [d.provider, (d.records || []).join(', ')].filter(Boolean).join(' · ')
  if (action === 'tls.acme_dns_failed' || action === 'tls.acme_dns_gave_up') return `${d.provider} · ${d.attempt}/${d.max} · ${d.error || ''}`
  if (action === 'tls.acme_dns_test') return [d.provider, d.ok ? 'OK' : d.error].filter(Boolean).join(' · ')
  if (action === 'tls.acme_disabled') return ''
  if (action === 'tls.options') {
    const state = (on) => t(on ? 'audit.detail.on' : 'audit.detail.off')
    const options = t('audit.detail.tls_options', { redirect: state(d.redirect), hsts: state(d.hsts) })
    return d.port ? `${options}, ${t('audit.detail.tls_port', { port: d.port })}` : options
  }
  if (action === 'settings.update') {
    const keys = d.keys || []
    return keys.length ? keys.join(', ') : ''
  }
  if (action === 'settings.logo_upload' || action === 'settings.background_upload' || action === 'settings.login_image_upload') return ''
  if (action === 'auth.timeout') return t(d.reason === 'max' ? 'audit.detail.session_max' : 'audit.detail.session_idle')
  if (action?.startsWith('auth.')) return ''
  if (action?.startsWith('admin.local.')) return d.account || ''
  // Fallback: truncated raw JSON
  const raw = JSON.stringify(d)
  return raw.length > 60 ? raw.slice(0, 57) + '…' : raw
}

function SortIcon({ col, sortCol, sortDir }) {
  if (sortCol !== col) return <span className="ml-1 opacity-50">↕</span>
  return <span className="ml-1 text-navy-600">{sortDir === 'asc' ? '↑' : '↓'}</span>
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
    'file.download':               t('audit.actions.file_download'),
    'file.upload':                 t('audit.actions.file_upload'),
    'file.extensions':             t('audit.actions.file_extensions'),
    'app.update':                  t('audit.actions.app_update'),
    'app.delete':                  t('audit.actions.app_delete'),
    'app.bulk_update':             t('audit.actions.app_bulk_update'),
    'app.import_csv':              t('audit.actions.app_import_csv'),
    'backup.export':               t('audit.actions.backup_export'),
    'backup.import':               t('audit.actions.backup_import'),
    'settings.update':             t('audit.actions.settings_update'),
    'settings.logo_upload':        t('audit.actions.settings_logo_upload'),
    'settings.background_upload':  t('audit.actions.settings_background_upload'),
    'settings.login_image_upload': t('audit.actions.settings_login_image_upload'),
    'auth.oidc.login':             t('audit.actions.auth_oidc_login'),
    'auth.saml.login':             t('audit.actions.auth_saml_login'),
    'auth.local.login':            t('audit.actions.auth_local_login'),
    'auth.local_login':            t('audit.actions.auth_local_login'),
    'auth.local.failed':           t('audit.actions.auth_local_failed'),
    'auth.logout':                 t('audit.actions.auth_logout'),
    'auth.timeout':                t('audit.actions.auth_timeout'),
    'tls.cert_upload': t('audit.actions.tls_cert_upload'),
    'tls.cert_reset': t('audit.actions.tls_cert_reset'),
    'tls.csr_create': t('audit.actions.tls_csr_create'),
    'tls.csr_cancel': t('audit.actions.tls_csr_cancel'),
    'tls.cert_reminder': t('audit.actions.tls_cert_reminder'),
    'tls.cert_expired': t('audit.actions.tls_cert_expired'),
    'tls.options': t('audit.actions.tls_options'),
    'tls.acme_settings': t('audit.actions.tls_acme_settings'),
    'tls.acme_action_required': t('audit.actions.tls_acme_action_required'),
    'tls.acme_issued': t('audit.actions.tls_acme_issued'),
    'tls.acme_failed': t('audit.actions.tls_acme_failed'),
    'tls.acme_reminder': t('audit.actions.tls_acme_reminder'),
    'tls.acme_expired': t('audit.actions.tls_acme_expired'),
    'tls.acme_disabled': t('audit.actions.tls_acme_disabled'),
    'tls.acme_dns_published': t('audit.actions.tls_acme_dns_published'),
    'tls.acme_dns_failed': t('audit.actions.tls_acme_dns_failed'),
    'tls.acme_dns_gave_up': t('audit.actions.tls_acme_dns_gave_up'),
    'tls.acme_dns_test': t('audit.actions.tls_acme_dns_test'),
    'auth.local.locked': t('audit.actions.auth_local_locked'),
    'auth.local.recovery_code': t('audit.actions.auth_local_recovery_code'),
    'auth.local.otp_enrolled': t('audit.actions.auth_local_otp_enrolled'),
    'admin.local.create': t('audit.actions.admin_local_create'),
    'admin.local.delete': t('audit.actions.admin_local_delete'),
    'admin.local.reset_otp': t('audit.actions.admin_local_reset_otp'),
    'admin.local.reset_password': t('audit.actions.admin_local_reset_password'),
    'admin.local.unlock': t('audit.actions.admin_local_unlock'),
    'admin.local.policy': t('audit.actions.admin_local_policy'),
    'audit.purge': t('audit.actions.audit_purge'),
    'audit.retention': t('audit.actions.audit_retention'),
    'api.enable': t('audit.actions.api_enable'),
    'api.disable': t('audit.actions.api_disable'),
    'api_token.create': t('audit.actions.api_token_create'),
    'api_token.delete': t('audit.actions.api_token_delete'),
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

  const thClass = 'th-sort'

  return (
    <div className="space-y-5">
      <section className="card space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="card-title">{t('audit.syslog_title')}</h2>
          <div className="flex items-center gap-3">
            <span className="text-sm" aria-hidden="true">{syslog.syslog_enabled === '1' ? t('audit.syslog_enabled') : t('audit.syslog_disabled')}</span>
            {/* A real switch: reachable with the keyboard and announced as on or off */}
            <button
              type="button"
              role="switch"
              aria-checked={syslog.syslog_enabled === '1'}
              aria-label={t('audit.syslog_title')}
              onClick={() => setSyslog(s => ({ ...s, syslog_enabled: s.syslog_enabled === '1' ? '0' : '1' }))}
              data-on={syslog.syslog_enabled === '1'}
              className="switch cursor-pointer"
            >
              <span />
            </button>
          </div>
        </div>

        {syslog.syslog_enabled === '1' && (
          <div className="grid grid-cols-3 gap-4">
            <div className="col-span-2">
              <label htmlFor="syslog_host" className="field-label">{t('audit.host')}</label>
              <input id="syslog_host"
                type="text"
                value={syslog.syslog_host}
                onChange={e => setSyslog(s => ({ ...s, syslog_host: e.target.value }))}
                placeholder="192.168.1.100"
                className="field tech"
              />
            </div>
            <div>
              <label htmlFor="syslog_port" className="field-label">{t('audit.port')}</label>
              <input id="syslog_port"
                type="number"
                value={syslog.syslog_port}
                onChange={e => setSyslog(s => ({ ...s, syslog_port: e.target.value }))}
                min="1" max="65535"
                className="field tech"
              />
            </div>
            <div>
              <label htmlFor="syslog_protocol" className="field-label">{t('audit.protocol')}</label>
              <select id="syslog_protocol"
                value={syslog.syslog_protocol}
                onChange={e => setSyslog(s => ({ ...s, syslog_protocol: e.target.value }))}
                className="field"
              >
                <option value="udp">UDP</option>
                <option value="tcp">TCP</option>
              </select>
            </div>
          </div>
        )}

        <button onClick={saveSyslog} disabled={saving} className="btn-primary">
          {saved ? t('audit.saved') : saving ? t('common.saving') : t('common.save')}
        </button>
      </section>

      <AuditRetention />

      <div className="flex items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('audit.search_placeholder')}
          aria-label={t('audit.search_placeholder')}
          className="field flex-1"
        />
        <span className="text-[13px] text-text-muted whitespace-nowrap">
          {t('audit.entries', { filtered: filtered.length, total: logs.length })}
        </span>
      </div>

      <div className="card !p-0 overflow-x-auto">
        <table className="data-table">
          <thead>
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
              <th>{t('audit.col.detail')}</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={4} className="!py-10 text-center text-text-muted">
                {search ? t('audit.no_results') : t('audit.no_entries')}
              </td></tr>
            ) : filtered.map((l) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap tech text-[13px]">
                  {new Date(l.ts).toLocaleString(i18n.language)}
                </td>
                <td className="max-w-[220px]">
                  <div className="truncate font-semibold">{l.user_name || l.user_email}</div>
                  {l.user_name && <div className="truncate text-[13px] text-text-muted">{l.user_email}</div>}
                  <UserGroups raw={l.user_groups} />
                </td>
                <td className="whitespace-nowrap">
                  <span className="pill tone-neutral tech">
                    {ACTION_LABEL[l.action] || l.action}
                  </span>
                </td>
                <td className="text-text-muted max-w-[280px] truncate" title={formatDetail(l.action, l.detail, t)}>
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
