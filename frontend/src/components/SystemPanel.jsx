import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import Icon from './Icons'
import { StatusBanner, StatusPill } from './Status'
import CopyLine from './CopyLine'
import { Link } from 'react-router-dom'
import { formatSize } from '../lib/format-size'

function StatusBadge({ ok, label }) {
  return <StatusPill tone={ok ? 'success' : 'danger'}>{label}</StatusPill>
}

function InfoRow({ label, value, mono = false }) {
  if (value === null || value === undefined) return null
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 border-b border-border last:border-0">
      <span className="text-sm text-text-muted shrink-0">{label}</span>
      <span className={`text-sm text-right break-all ${mono ? 'tech text-[13px]' : ''}`}>
        {value}
      </span>
    </div>
  )
}

function AcmeCard({ acme, fmtDate }) {
  const { t } = useTranslation()
  const ok = !acme.actionRequired
  return (
    <Card title={t('system.card.acme')}>
      <StatusBadge ok={ok} label={ok ? t('system.acme.ok') : acme.status === 'error' ? t('system.acme.error') : t('system.acme.action')} />
      <div className="mt-3">
        <InfoRow label={t('system.acme.valid_to')} value={acme.validTo ? fmtDate(acme.validTo) : null} />
        <InfoRow label={t('system.acme.renew_at')} value={acme.renewAt ? fmtDate(acme.renewAt) : null} />
      </div>
      {!ok && <p className="hint mt-2">{t('system.acme.hint')}</p>}
    </Card>
  )
}

function Card({ title, children }) {
  return (
    <section className="card">
      <h3 className="eyebrow mb-3">{title}</h3>
      {children}
    </section>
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
    <StatusBanner tone="warning" role="alert">
      <p className="text-sm font-semibold">
        {t('system.cve.nofix_title', { critical, high })}
      </p>
      <p className="text-[13px] mt-1">{t('system.cve.nofix_desc')}</p>
      <ul className="mt-3 space-y-2">
        {rows.map(c => (
          <li key={c.name} className="border-t border-border-status-warning pt-2">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <span className="tech text-[13px]">{c.name}</span>
              <span className="text-[13px] font-medium">
                {t('system.cve.nofix_count', {
                  critical: c.nofix_critical, high: c.nofix_high,
                  totalCritical: c.critical, totalHigh: c.high,
                })}
              </span>
            </div>
            {c.nofix_packages && (
              <p className="tech text-[13px] mt-1 break-all">
                {c.nofix_packages.split(',').join(', ')}
              </p>
            )}
          </li>
        ))}
      </ul>
    </StatusBanner>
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
// Where the fix of a vulnerability comes from (informative: administrators do
// not update the components themselves, fixes come with Crispy Portal)
const OFFICIAL_IMAGES = { haproxy: 'HAProxy', etcd: 'etcd' }
function cveStatus(v, t) {
  if (!v.fixed) return t('system.cve.status_nofix')
  if (v.component.startsWith('npm:')) return t('system.cve.status_npm')
  if (OFFICIAL_IMAGES[v.component]) return t('system.cve.status_official', { name: OFFICIAL_IMAGES[v.component] })
  return t('system.cve.status_built')
}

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
        <p className="text-[13px] font-medium text-warn">{t('system.cve.list_missing')}</p>
      ) : (
        <>
          <p className="text-sm mb-4">{t('system.cve.policy')}</p>
          <div className="flex items-center gap-4 flex-wrap mb-4">
            <input
              type="search" value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('system.cve.search')} aria-label={t('system.cve.search')}
              className="field flex-1 min-w-48"
            />
            <label className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
              <input type="checkbox" checked={noFixOnly} onChange={e => setNoFixOnly(e.target.checked)} />
              {t('system.cve.nofix_only')}
            </label>
            <span className="text-[13px] text-text-muted">
              {t('system.cve.shown', { shown: shown.length, total: rows.length })}
            </span>
          </div>
          <div className="max-h-96 overflow-auto rounded-nav border border-border">
            <table className="data-table text-[13px]">
              <thead className="sticky top-0 bg-surface">
                <tr>
                  {['col_id', 'col_severity', 'col_component', 'col_package', 'col_installed', 'col_fixed', 'col_status'].map(k => (
                    <th key={k}>{t(`system.cve.${k}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map(v => (
                  <tr key={`${v.component}|${v.id}|${v.package}|${v.installed}|${v.fixed}`} className="align-top">
                    <td className="tech whitespace-nowrap">
                      {advisoryUrl(v.id) ? (
                        <a href={advisoryUrl(v.id)} target="_blank" rel="noopener noreferrer"
                          className="link">{v.id}</a>
                      ) : <span>{v.id}</span>}
                    </td>
                    <td>
                      <StatusPill tone={v.severity === 'CRITICAL' ? 'danger' : 'warning'}>{v.severity}</StatusPill>
                    </td>
                    <td>{v.component}</td>
                    <td className="tech break-all">{v.package}</td>
                    <td className="tech break-all">
                      {v.installed}
                      {actualVersion(v.installed) && (
                        <span title={t('system.cve.actual_hint')} className="block mt-0.5 font-sans font-semibold text-navy-600 cursor-help">
                          {t('system.cve.actual_version', { version: actualVersion(v.installed) })}
                        </span>
                      )}
                    </td>
                    <td className={`break-all ${v.fixed ? 'tech text-ok' : 'text-warn font-semibold'}`}>
                      {['available', 'npm audit fix'].includes(v.fixed) ? t('system.cve.fix_available') : v.fixed || t('system.cve.no_fix')}
                    </td>
                    <td className="min-w-64">{cveStatus(v, t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(result.components || []).some(c => (c.cves || []).length >= 300) && (
            <p className="hint mt-2">{t('system.cve.truncated')}</p>
          )}
        </>
      )}
    </Card>
  )
}

const CLUSTER_STYLES = {
  operational: { icon: 'check', tone: 'success' },
  degraded:    { icon: 'alert', tone: 'warning' },
  down:        { icon: 'xmark', tone: 'danger' },
  unknown:     { icon: 'info',  tone: 'neutral' },
}

function ClusterCard({ cluster, error }) {
  const { t } = useTranslation()
  if (!cluster) {
    return error ? (
      <Card title={t('system.cluster.title')}>
        <p className="text-[13px] font-medium text-bad">{t('system.cluster.load_error')} — <span className="tech">{error}</span></p>
      </Card>
    ) : null
  }
  const style = CLUSTER_STYLES[cluster.status] || CLUSTER_STYLES.unknown
  const { checks } = cluster
  const upDown = ok => (
    <span className={ok ? 'text-ok font-medium' : 'text-bad font-semibold'}>
      {ok ? t('system.cluster.up') : t('system.cluster.down')}
    </span>
  )
  const known = (group, value) => t(`system.cluster.${group}.${String(value).replace(/ /g, '_')}`, { defaultValue: value })

  return (
    <section className="card space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="eyebrow">{t('system.cluster.title')}</h3>
        <span className="pill tone-neutral">
          {cluster.mode === 'cluster'
            ? t('system.cluster.mode_cluster', { nodes: cluster.nodes.length })
            : t('system.cluster.mode_standalone')}
        </span>
      </div>
      <StatusBanner tone={style.tone} icon={style.icon} role="status" className="font-semibold">
        {t(`system.cluster.status_${cluster.status}`)}
      </StatusBanner>
      {cluster.mode === 'standalone' && (
        <p className="hint">{t('system.cluster.standalone_hint')}</p>
      )}

      <div className="flex gap-x-6 gap-y-1 flex-wrap text-[13px]">
        <span>{t('system.cluster.leader')} : <strong className="tech">{checks.leader || '—'}</strong></span>
        <span>{t('system.cluster.etcd_summary', checks.etcd)}</span>
        <span>{t('system.cluster.db_summary', checks.db)}</span>
        <span>{t('system.cluster.app_summary', checks.app)}</span>
      </div>

      {cluster.problems.length > 0 && (
        <ul className="space-y-1 list-disc list-inside text-[13px] text-warn">
          {cluster.problems.map((p, i) => (
            <li key={`${p.code}-${p.node || i}`}>
              {t(`system.cluster.problem.${p.code}`, {
                ...p, state: p.state ? known('state', p.state) : undefined,
              })}
            </li>
          ))}
        </ul>
      )}

      <div className="overflow-x-auto rounded-nav border border-border">
        <table className="data-table text-[13px]">
          <thead>
            <tr>
              {['node', 'app', 'etcd', 'role', 'state', 'lag'].map(k => (
                <th key={k}>{t(`system.cluster.col_${k}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cluster.nodes.map(n => (
              <tr key={n.ip || n.name} className="align-top">
                <td>
                  <span className="tech">{n.name}</span>
                  {n.local && cluster.mode === 'cluster' && (
                    <span
                      className="pill tone-neutral !text-[11px] !py-0 ml-2 cursor-help"
                      title={t('system.cluster.served_by_hint')}
                    >
                      {t('system.cluster.served_by')}
                    </span>
                  )}
                  {n.ip && n.ip !== n.name && <span className="block tech text-text-muted">{n.ip}</span>}
                </td>
                <td>{upDown(n.app)}</td>
                <td>{upDown(n.etcd)}</td>
                <td>{n.db ? known('role_name', n.db.role) : '—'}</td>
                <td>{n.db ? known('state', n.db.state) : '—'}</td>
                <td className="tech">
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
        <p className="hint">{t('system.cluster.vip_note')}</p>
      )}
    </section>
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
  const [logStats, setLogStats] = useState(null)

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
      void loadCluster()
      // Size of the audit log and of the database (optional: the card hides them on error)
      api.getAuditStats().then(setLogStats).catch(() => setLogStats(null))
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

  useEffect(() => { void load() }, [])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="w-6 h-6 border-2 border-navy-800 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  if (error) {
    return (
      <StatusBanner tone="danger" role="alert">
        <p className="text-sm font-semibold">{t('system.load_error')}</p>
        <p className="text-[13px] tech mt-1">{error}</p>
        <button onClick={load} className="btn-secondary btn-sm mt-3">{t('system.retry')}</button>
      </StatusBanner>
    )
  }

  if (!health) return null

  const db = health.components?.database
  const uptimeH = Math.floor(health.uptime / 3600)
  const uptimeM = Math.floor((health.uptime % 3600) / 60)

  function fmtDate(iso) {
    const date = iso ? new Date(iso) : null
    if (!date || Number.isNaN(date.getTime())) return null
    return date.toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
  }

  return (
    <div className="space-y-4">

      {/* Global status header */}
      <div className={`banner items-center justify-between ${health.ok ? 'tone-success' : 'tone-danger'}`}>
        <div className="flex items-center gap-3">
          <Icon name={health.ok ? 'check' : 'alert'} size={24} />
          <div>
            <p className="text-sm font-semibold">
              {health.ok ? t('system.status_ok') : t('system.status_error')}
            </p>
            <p className="text-[13px]">
              {t('system.uptime', { h: uptimeH, m: uptimeM })}
            </p>
          </div>
        </div>
        <button onClick={load} disabled={refreshing} className="btn-secondary btn-sm">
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
            <p className="text-[13px] tech text-bad bg-status-danger p-2 rounded-nav">{db.error}</p>
          )}
          {!db?.ok && (
            <p className="hint mt-2">
              <span className="tech">{t('system.db.error_hint')}</span>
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
              <p className="hint mt-2">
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
              <p className="hint mt-2">
                {t('system.cve.run_hint')}
              </p>
            </>
          )}
          <p className="hint mt-3 border-t border-border pt-3">
            {t('system.cve.scan_desc')}
          </p>
        </Card>

        {health.acme && <AcmeCard acme={health.acme} fmtDate={fmtDate} />}

      </div>

      <CveList result={health.lastScanResult} />

      <LogsCard stats={logStats} />

      {/* Deployed images */}
      <Card title={t('system.card.images')}>
        <div className="space-y-1">
          {health.images && Object.entries(health.images).map(([name, info]) => (
            <div key={name} className="flex items-center justify-between py-2.5 border-b border-border last:border-0">
              <span className="text-sm text-text-muted capitalize">{name}</span>
              <span className="tech text-[13px]">{info.image}:{info.tag}</span>
            </div>
          ))}
        </div>
        <p className="hint mt-3">
          {t('system.images.update_hint')}
        </p>
      </Card>

    </div>
  )
}

// Where the logs are and what they weigh (1.14.0). The audit log is in the
// database (sizes from /api/audit/stats). The container logs are files of the
// host that the application cannot read (it has no access to Docker, on
// purpose): the card gives their limit, their location and the commands that
// show the real paths and sizes. The limit is set in docker-compose.yml
// (x-logging): keep the texts in step if it changes.
const DOCKER_PATHS = "sudo docker inspect -f '{{.Name}}  {{.LogPath}}' $(sudo docker compose ps -q)"
// Docker's folder is asked to Docker: it may have been moved (data-root)
const DOCKER_SIZES = 'sudo sh -c \'du -ch "$(docker info -f "{{.DockerRootDir}}")"/containers/*/*-json.log*\''

function LogsCard({ stats }) {
  const { t } = useTranslation()
  const size = (b) => formatSize(b, i18n.language)
  return (
    <Card title={t('system.card.logs')}>
      {stats && (
        <>
          <InfoRow label={t('system.logs.database')} value={size(stats.databaseBytes)} />
          <InfoRow label={t('system.logs.audit')}
            value={<>
              {t('system.logs.audit_value', { size: size(stats.bytes), label: t(`audit.retention.choice_${stats.days}`) })}
              {' · '}<Link to="/admin?tab=audit" className="underline">{t('system.logs.audit_link')}</Link>
            </>} />
        </>
      )}
      <h4 className="eyebrow mt-4 mb-1">{t('system.logs.docker_title')}</h4>
      <InfoRow label={t('system.logs.docker_limit')} value={t('system.logs.docker_limit_value')} />
      <InfoRow label={t('system.logs.docker_where')} value="/var/lib/docker/containers/<id>/<id>-json.log" mono />
      <p className="hint">{t('system.logs.docker_root_hint')}</p>
      <div className="space-y-3 mt-3">
        <CopyLine label={t('system.logs.docker_paths')} value={DOCKER_PATHS} copyTitle={t('system.logs.copy')} />
        <CopyLine label={t('system.logs.docker_sizes')} value={DOCKER_SIZES} copyTitle={t('system.logs.copy')} />
        <p className="hint">{t('system.logs.docker_doctor')}</p>
      </div>
    </Card>
  )
}
