import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api'
import { formatSize } from '../lib/format-size'

// "Log retention" card of the Audit screen (1.14.0): how long events are kept,
// and what the log really weighs, so that the duration can be chosen from
// facts. The figures come from GET /api/audit/stats (lib/audit-retention.js);
// the durations offered are the server's (RETENTION_CHOICES).
export default function AuditRetention() {
  const { t, i18n } = useTranslation()
  const [stats, setStats] = useState(null)
  const [days, setDays] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.getAuditStats().then((s) => { setStats(s); setDays(s.days) }).catch((e) => setError(e.message))
  }, [])

  const save = async () => {
    setSaving(true); setError('')
    try {
      const s = await api.setAuditRetention(days)
      setStats(s)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  const size = (b) => formatSize(b, i18n.language)
  // Estimate for the duration selected (saved or not), same formula as the
  // server's project(): rate per day × duration × size of an event
  const selected = days ?? stats?.days
  const horizon = selected === 0 ? 365 : selected
  const projectedRows = stats ? Math.round(stats.perDayExact * horizon) : 0
  const projectedBytes = stats ? Math.round(stats.perDayExact * horizon * stats.bytesPerRow) : 0
  const number = (n) => Number(n || 0).toLocaleString(i18n.language)

  return (
    <section className="card space-y-4">
      <h2 className="card-title">{t('audit.retention.title')}</h2>
      <p className="hint">{t('audit.retention.desc')} {t('audit.retention.rules')}</p>

      {stats && (
        <>
          <div className="flex items-end gap-3 flex-wrap">
            <div>
              <label htmlFor="audit_retention" className="field-label">{t('audit.retention.duration')}</label>
              <select id="audit_retention" className="field" value={days ?? stats.days}
                onChange={(e) => setDays(Number(e.target.value))}>
                {stats.choices.map((d) => (
                  <option key={d} value={d}>{t(`audit.retention.choice_${d}`)}</option>
                ))}
              </select>
            </div>
            <button type="button" onClick={save} disabled={saving || days === stats.days} className="btn-primary">
              {saved ? t('audit.retention.saved') : saving ? t('common.saving') : t('common.save')}
            </button>
          </div>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <Row label={t('audit.retention.rows')} value={number(stats.rows)} />
            <Row label={t('audit.retention.size')} value={size(stats.bytes)} />
            <Row label={t('audit.retention.oldest')}
              value={stats.oldest ? new Date(stats.oldest).toLocaleDateString(i18n.language) : t('audit.retention.empty')} />
            <Row label={t('audit.retention.per_day')} value={t('audit.retention.per_day_value', { count: number(stats.perDay) })} />
            <Row label={selected === 0 ? t('audit.retention.projected_unlimited') : t('audit.retention.projected')}
              value={t('audit.retention.projected_value', { size: size(projectedBytes), rows: number(projectedRows) })} />
            <Row label={t('audit.retention.database')} value={size(stats.databaseBytes)} />
          </dl>
        </>
      )}
      {error && <p className="text-[13px] text-bad" role="alert">{error}</p>}
    </section>
  )
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1">
      <dt className="text-text-muted">{label}</dt>
      <dd className="tech text-right">{value}</dd>
    </div>
  )
}
