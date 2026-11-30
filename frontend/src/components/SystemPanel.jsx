import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

function StatusBadge({ ok, label }) {
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium ${
      ok ? 'bg-emerald-900/40 text-emerald-400 border border-emerald-800/50'
         : 'bg-red-900/40 text-red-400 border border-red-800/50'
    }`}>
      <span>{ok ? '✅' : '✘'}</span>
      {label}
    </span>
  )
}

function InfoRow({ label, value, mono = false }) {
  if (value === null || value === undefined) return null
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-slate-800/60">
      <span className="text-sm text-slate-400 shrink-0">{label}</span>
      <span className={`text-sm text-slate-200 text-right break-all ${mono ? 'font-mono text-xs' : ''}`}>
        {value}
      </span>
    </div>
  )
}

function Card({ title, children }) {
  return (
    <div className="bg-slate-900/60 border border-slate-800/60 rounded-xl p-4">
      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">{title}</h3>
      {children}
    </div>
  )
}

// Vulnerabilities for which no fixed version is published yet
function NoFixAlert({ result }) {
  const { t } = useTranslation()
  const critical = result?.nofix_critical || 0
  const high = result?.nofix_high || 0
  if (critical + high === 0) return null
  const rows = (result.components || []).filter(c => c.nofix_critical + c.nofix_high > 0)
  return (
    <div role="alert" className="p-4 rounded-xl border-2 border-amber-500/70 bg-amber-900/20">
      <p className="text-sm font-semibold text-amber-300">
        ⚠️ {t('system.cve.nofix_title', { critical, high })}
      </p>
      <p className="text-xs text-amber-200/80 mt-1">{t('system.cve.nofix_desc')}</p>
      <ul className="mt-3 space-y-2">
        {rows.map(c => (
          <li key={c.name} className="border-t border-amber-700/40 pt-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="font-mono text-xs text-slate-200">{c.name}</span>
              <span className="text-xs text-amber-300">
                {t('system.cve.nofix_count', {
                  critical: c.nofix_critical, high: c.nofix_high,
                  totalCritical: c.critical, totalHigh: c.high,
                })}
              </span>
            </div>
            {c.nofix_packages && (
              <p className="font-mono text-xs text-slate-400 mt-1 break-all">
                {c.nofix_packages.split(',').join(', ')}
              </p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function advisoryUrl(id) {
  if (id.startsWith('CVE-')) return `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(id)}`
  if (id.startsWith('GHSA-')) return `https://github.com/advisories/${encodeURIComponent(id)}`
  return null
}

// Debian "2.12.7+dfsg+really2.9.14-2.1": the code shipped is 2.9.14, the leading
// number is only kept so that package upgrades stay ordered.
function actualVersion(installed) {
  return /\+really([^+~-]+)/.exec(installed || '')?.[1] || null
}

// One row per vulnerability: identifier, affected component and package
function CveList({ result }) {
  const { t } = useTranslation()
  const [noFixOnly, setNoFixOnly] = useState(false)
  const [search, setSearch] = useState('')
  const total = (result?.critical || 0) + (result?.high || 0)
  if (total === 0) return null

  const rows = (result.components || [])
    .flatMap(c => (c.cves || []).map(v => ({ ...v, component: c.name })))
    .sort((a, b) => (a.severity !== 'CRITICAL') - (b.severity !== 'CRITICAL'))
  const query = search.trim().toLowerCase()
  const shown = rows.filter(v =>
    (!noFixOnly || !v.fixed) &&
    (!query || `${v.id} ${v.component} ${v.package}`.toLowerCase().includes(query)))

  return (
    <Card title={t('system.cve.list_title')}>
      {rows.length === 0 ? (
        <p className="text-xs text-amber-400">{t('system.cve.list_missing')}</p>
      ) : (
        <>
          <div className="flex items-center gap-4 flex-wrap mb-3">
            <input
              type="search" value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('system.cve.search')} aria-label={t('system.cve.search')}
              className="flex-1 min-w-48 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={noFixOnly} onChange={e => setNoFixOnly(e.target.checked)} />
              {t('system.cve.nofix_only')}
            </label>
            <span className="text-xs text-slate-500">
              {t('system.cve.shown', { shown: shown.length, total: rows.length })}
            </span>
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-xs text-left">
              <thead className="sticky top-0 bg-slate-900 text-slate-500">
                <tr>
                  {['col_id', 'col_severity', 'col_component', 'col_package', 'col_installed', 'col_fixed'].map(k => (
                    <th key={k} className="py-2 pr-3 font-medium">{t(`system.cve.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map(v => (
                  <tr key={`${v.component}|${v.id}|${v.package}|${v.installed}|${v.fixed}`} className="border-t border-slate-800/60 align-top">
                    <td className="py-1.5 pr-3 font-mono whitespace-nowrap">
                      {advisoryUrl(v.id) ? (
                        <a href={advisoryUrl(v.id)} target="_blank" rel="noopener noreferrer"
                          className="text-indigo-400 hover:underline">{v.id}</a>
                      ) : <span className="text-slate-300">{v.id}</span>}
                    </td>
                    <td className={`py-1.5 pr-3 font-semibold ${v.severity === 'CRITICAL' ? 'text-red-400' : 'text-orange-300'}`}>{v.severity}</td>
                    <td className="py-1.5 pr-3 text-slate-300">{v.component}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-200 break-all">{v.package}</td>
                    <td className="py-1.5 pr-3 font-mono text-slate-400 break-all">
                      {v.installed}
                      {actualVersion(v.installed) && (
                        <span title={t('system.cve.actual_hint')} className="block mt-0.5 font-sans font-semibold text-sky-300 cursor-help">
                          {t('system.cve.actual_version', { version: actualVersion(v.installed) })}
                        </span>
                      )}
                    </td>
                    <td className={`py-1.5 break-all ${v.fixed ? 'font-mono text-emerald-400' : 'text-amber-300 font-medium'}`}>
                      {v.fixed || t('system.cve.no_fix')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(result.components || []).some(c => (c.cves || []).length >= 300) && (
            <p className="text-xs text-slate-500 mt-2">{t('system.cve.truncated')}</p>
          )}
        </>
      )}
    </Card>
  )
}

const CLUSTER_STYLES = {
  operational: { icon: '✅', box: 'border-emerald-800/50 bg-emerald-900/20', text: 'text-emerald-400' },
  degraded:    { icon: '⚠️', box: 'border-amber-500/70 bg-amber-900/20', text: 'text-amber-300' },
  down:        { icon: '✘', box: 'border-red-700/60 bg-red-900/20', text: 'text-red-400' },
  unknown:     { icon: '❔', box: 'border-slate-700 bg-slate-900/60', text: 'text-slate-300' },
}

function ClusterCard({ cluster, error }) {
  const { t } = useTranslation()
  if (!cluster) {
    return error ? (
      <Card title={t('system.cluster.title')}>
        <p className="text-xs text-red-400">{t('system.cluster.load_error')} — {error}</p>
      </Card>
    ) : null
  }
  const style = CLUSTER_STYLES[cluster.status] || CLUSTER_STYLES.unknown
  const { checks } = cluster
  const upDown = ok => (
    <span className={ok ? 'text-emerald-400' : 'text-red-400 font-semibold'}>
      {ok ? t('system.cluster.up') : t('system.cluster.down')}
    </span>
  )
  const known = (group, value) => t(`system.cluster.${group}.${String(value).replace(/ /g, '_')}`, { defaultValue: value })

  return (
    <div className={`rounded-xl border p-4 ${style.box}`}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('system.cluster.title')}</h3>
        <span className="text-xs px-2 py-0.5 rounded border border-slate-600 text-slate-200">
          {cluster.mode === 'cluster'
            ? t('system.cluster.mode_cluster', { nodes: cluster.nodes.length })
            : t('system.cluster.mode_standalone')}
        </span>
      </div>
      <p role="status" className={`mt-2 text-sm font-semibold ${style.text}`}>
        {style.icon} {t(`system.cluster.status_${cluster.status}`)}
      </p>
      {cluster.mode === 'standalone' && (
        <p className="text-xs text-slate-400 mt-1">{t('system.cluster.standalone_hint')}</p>
      )}

      <div className="mt-3 flex gap-x-5 gap-y-1 flex-wrap text-xs text-slate-300">
        <span>{t('system.cluster.leader')} : <strong className="font-mono">{checks.leader || '—'}</strong></span>
        <span>{t('system.cluster.etcd_summary', checks.etcd)}</span>
        <span>{t('system.cluster.db_summary', checks.db)}</span>
        <span>{t('system.cluster.app_summary', checks.app)}</span>
      </div>

      {cluster.problems.length > 0 && (
        <ul className="mt-3 space-y-1 list-disc list-inside text-xs text-amber-200">
          {cluster.problems.map((p, i) => (
            <li key={`${p.code}-${p.node || i}`}>
              {t(`system.cluster.problem.${p.code}`, {
                ...p, state: p.state ? known('state', p.state) : undefined,
              })}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="text-slate-500">
            <tr>
              {['node', 'app', 'etcd', 'role', 'state', 'lag'].map(k => (
                <th key={k} className="py-1.5 pr-3 font-medium">{t(`system.cluster.col_${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cluster.nodes.map(n => (
              <tr key={n.ip || n.name} className="border-t border-slate-800/60 align-top">
                <td className="py-1.5 pr-3">
                  <span className="font-mono text-slate-200">{n.name}</span>
                  {n.local && cluster.mode === 'cluster' && (
                    <span
                      className="ml-2 text-sky-300 underline decoration-dotted underline-offset-2 cursor-help"
                      title={t('system.cluster.served_by_hint')}
                    >
                      {t('system.cluster.served_by')}
                    </span>
                  )}
                  {n.ip && n.ip !== n.name && <span className="block font-mono text-slate-500">{n.ip}</span>}
                </td>
                <td className="py-1.5 pr-3">{upDown(n.app)}</td>
                <td className="py-1.5 pr-3">{upDown(n.etcd)}</td>
                <td className="py-1.5 pr-3 text-slate-200">{n.db ? known('role_name', n.db.role) : '—'}</td>
                <td className="py-1.5 pr-3 text-slate-300">{n.db ? known('state', n.db.state) : '—'}</td>
                <td className="py-1.5 font-mono text-slate-400">
                  {n.db?.lag === null || n.db?.lag === undefined ? '—'
                    : n.db.lag === 'unknown' ? t('system.cluster.lag_unknown')
                    : t('system.cluster.lag_bytes', { bytes: n.db.lag })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cluster.mode === 'cluster' && (
        <p className="text-xs text-slate-500 mt-3">{t('system.cluster.vip_note')}</p>
      )}
    </div>
  )
}

export default function SystemPanel() {
  const { t } = useTranslation()
  const [health, setHealth] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [cluster, setCluster] = useState(null)
  const [clusterError, setClusterError] = useState(null)

  // Loaded separately: unreachable nodes must not delay the rest of the panel
  async function loadCluster() {
    try {
      setCluster(await api.getSystemCluster())
      setClusterError(null)
    } catch (e) {
      setCluster(null)
      setClusterError(e.message)
    }
  }

  async function load() {
    try {
      setRefreshing(true)
      loadCluster()
      const h = await api.getSystemHealth()
      setHealth(h)
      setError(null)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { load() }, [])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="w-5 h-5 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="bg-red-900/20 border border-red-700/50 rounded-xl p-4">
        <p className="text-red-400 text-sm font-semibold">{t('system.load_error')}</p>
        <p className="text-red-300 text-xs font-mono mt-1">{error}</p>
        <button onClick={load} className="mt-3 text-xs text-slate-400 hover:text-white underline">{t('system.retry')}</button>
      </div>
    )
  }

  if (!health) return null

  const db = health.components?.database
  const uptimeH = Math.floor(health.uptime / 3600)
  const uptimeM = Math.floor((health.uptime % 3600) / 60)

  function fmtDate(iso) {
    if (!iso) return null
    try {
      return new Date(iso).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
    } catch { return iso }
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4">

      {/* Global status header */}
      <div className={`flex items-center justify-between p-4 rounded-xl border ${
        health.ok
          ? 'bg-emerald-900/20 border-emerald-800/50'
          : 'bg-red-900/20 border-red-700/50'
      }`}>
        <div className="flex items-center gap-3">
          <span className="text-2xl">{health.ok ? '✅' : '⚠️'}</span>
          <div>
            <p className="text-sm font-semibold text-white">
              {health.ok ? t('system.status_ok') : t('system.status_error')}
            </p>
            <p className="text-xs text-slate-400">
              {t('system.uptime', { h: uptimeH, m: uptimeM })}
            </p>
          </div>
        </div>
        <button
          onClick={load}
          disabled={refreshing}
          className="text-xs text-slate-400 hover:text-white px-3 py-1.5 rounded-lg border border-slate-700 hover:border-slate-500 transition-colors disabled:opacity-50"
        >
          {refreshing ? t('system.refreshing') : t('system.refresh')}
        </button>
      </div>

      <ClusterCard cluster={cluster} error={clusterError} />

      <NoFixAlert result={health.lastScanResult} />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

        {/* Application */}
        <Card title={t('system.card.application')}>
          <InfoRow label={t('system.row.version')} value={health.version} />
          <InfoRow label={t('system.row.build_date')} value={fmtDate(health.buildDate)} />
          <InfoRow label={t('system.row.commit')} value={health.commit !== 'unknown' ? health.commit : null} mono />
          <InfoRow label={t('system.row.node')} value={health.node} />
        </Card>

        {/* Database */}
        <Card title={t('system.card.database')}>
          <div className="mb-3 flex gap-2 flex-wrap">
            <StatusBadge ok={db?.ok} label={db?.ok ? t('system.db.reachable') : t('system.db.offline')} />
            {db?.ok && (
              <StatusBadge ok={db.primary} label={db.primary ? t('system.db.primary') : t('system.db.replica')} />
            )}
          </div>
          {db?.ok && <InfoRow label={t('system.db.migrations')} value={db.migrations} />}
          {db?.error && (
            <p className="text-xs text-red-400 font-mono bg-red-900/20 p-2 rounded">{db.error}</p>
          )}
          {!db?.ok && (
            <p className="text-xs text-slate-400 mt-2">
              <span className="font-mono">{t('system.db.error_hint')}</span>
            </p>
          )}
        </Card>

        {/* Backups */}
        <Card title={t('system.card.backups')}>
          {health.lastBackup ? (
            <>
              <StatusBadge ok label={t('system.backup.ok')} />
              <div className="mt-3">
                <InfoRow label={t('system.backup.last')} value={fmtDate(health.lastBackup)} />
              </div>
            </>
          ) : (
            <>
              <StatusBadge ok={false} label={t('system.backup.none')} />
              <p className="text-xs text-slate-400 mt-2">
                {t('system.backup.run_hint')}<br />
                {t('system.backup.schedule_hint')}
              </p>
            </>
          )}
        </Card>

        {/* Security / CVE */}
        <Card title={t('system.card.security')}>
          {health.lastScan ? (() => {
            const r = health.lastScanResult
            const hasIssues = r && (r.critical > 0 || r.high > 0)
            return (
              <>
                <div className="mb-3 flex gap-2 flex-wrap">
                  {r ? (
                    <>
                      {r.critical > 0 && <StatusBadge ok={false} label={`${r.critical} CRITICAL`} />}
                      {r.high > 0 && <StatusBadge ok={false} label={`${r.high} HIGH`} />}
                      {!hasIssues && <StatusBadge ok label={t('system.cve.none_critical')} />}
                    </>
                  ) : (
                    <StatusBadge ok label={t('system.cve.recorded')} />
                  )}
                </div>
                <InfoRow label={t('system.cve.last')} value={fmtDate(health.lastScan)} />
                {r?.sources && hasIssues && (
                  <InfoRow label={t('system.cve.sources')} value={r.sources} mono />
                )}
              </>
            )
          })() : (
            <>
              <StatusBadge ok={false} label={t('system.cve.none')} />
              <p className="text-xs text-slate-400 mt-2">
                {t('system.cve.run_hint')}
              </p>
            </>
          )}
          <p className="text-xs text-slate-500 mt-3 border-t border-slate-800/60 pt-2">
            {t('system.cve.scan_desc')}
          </p>
        </Card>

      </div>

      <CveList result={health.lastScanResult} />

      {/* Deployed images */}
      <Card title={t('system.card.images')}>
        <div className="space-y-1">
          {health.images && Object.entries(health.images).map(([name, info]) => (
            <div key={name} className="flex items-center justify-between py-1.5 border-b border-slate-800/40 last:border-0">
              <span className="text-sm text-slate-400 capitalize">{name}</span>
              <span className="font-mono text-xs text-slate-300">{info.image}:{info.tag}</span>
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500 mt-3">
          {t('system.images.update_hint')}
        </p>
      </Card>

    </div>
  )
}
