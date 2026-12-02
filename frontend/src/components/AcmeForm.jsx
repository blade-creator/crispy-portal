import { useState } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import CopyLine from './CopyLine'
import { StatusBanner, StatusPill } from './Status'

const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory'
const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory'

const date = (value) => new Date(value).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
const dateTime = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'long', timeStyle: 'short' })

const authorityOf = (url) => (url === LETS_ENCRYPT ? 'letsencrypt' : url === LETS_ENCRYPT_STAGING ? 'staging' : 'custom')

// Certificate from a certification authority over ACME, proven by DNS records
// that the administrator creates
export default function AcmeForm({ acme, defaultNames, onChange }) {
  const { t } = useTranslation()
  const [result, setResult] = useState(null)   // answer of the last action
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const run = (name, fn) => async () => {
    setBusy(name); setError(''); setResult(null)
    try {
      const answer = await fn()
      setResult({ name, ...(answer || {}) })
      await onChange()
    } catch (e) {
      setError(e.message)
      await onChange()
    } finally {
      setBusy('')
    }
  }

  const stop = async () => {
    if (!window.confirm(t('tls.acme.stop_confirm'))) return
    await run('stop', () => api.disableAcme())()
  }

  const pending = acme?.enabled && acme.status === 'pending'

  return (
    <section className="card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="card-title">{t('tls.acme.title')}</h2>
        <Status acme={acme} />
      </div>
      <p className="hint">{t('tls.acme.intro')}</p>

      <Settings acme={acme} defaultNames={defaultNames} onSaved={async () => { setResult(null); setError(''); await onChange() }} />

      {acme && (
        <div className="space-y-4 border-t border-border pt-5">
          {acme.lastError && acme.status === 'error' && (
            <StatusBanner tone="danger" role="alert">
              <p className="font-semibold">{t('tls.acme.last_error')}</p>
              <p className="tech text-[13px] break-all mt-1">{acme.lastError}</p>
            </StatusBanner>
          )}

          {pending ? (
            <Records acme={acme} />
          ) : (
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={run('request', () => api.requestAcme())}>
                {busy === 'request' ? t('tls.acme.requesting')
                  : acme.enabled && acme.validTo ? t('tls.acme.renew_btn') : t('tls.acme.request_btn')}
              </button>
            </div>
          )}

          {pending && (
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={run('verify', () => api.verifyAcme())}>
                {busy === 'verify' ? t('tls.acme.verifying') : t('tls.acme.verify_btn')}
              </button>
              <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={run('request', () => api.requestAcme())}>
                {t('tls.acme.new_request_btn')}
              </button>
            </div>
          )}

          <Outcome result={result} busy={busy} onForce={run('verify', () => api.verifyAcme(true))} />
          {error && <StatusBanner tone="danger" role="alert"><span className="break-all">{error}</span></StatusBanner>}

          {acme.enabled && (
            <button type="button" className="btn-secondary btn-sm" disabled={Boolean(busy)} onClick={stop}>
              {t('tls.acme.stop_btn')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function Status({ acme }) {
  const { t } = useTranslation()
  if (!acme?.enabled) return <StatusPill tone="neutral">{t('tls.acme.state_off')}</StatusPill>
  if (acme.status === 'pending') return <StatusPill tone="warning">{t('tls.acme.state_action')}</StatusPill>
  if (acme.status === 'error') return <StatusPill tone="danger">{t('tls.acme.state_error')}</StatusPill>
  return (
    <StatusPill tone="success">
      {acme.renewAt ? t('tls.acme.state_ok', { date: date(acme.renewAt) }) : t('tls.acme.state_on')}
    </StatusPill>
  )
}

// The TXT records to create at the DNS host
function Records({ acme }) {
  const { t } = useTranslation()
  return (
    <div className="note space-y-4">
      <p className="eyebrow">{t('tls.acme.records_title')}</p>
      <p className="text-sm">{t('tls.acme.records_intro')}</p>
      {acme.records.map((r) => (
        <div key={`${r.record}-${r.value}`} className="space-y-2">
          <CopyLine label={t('tls.acme.record_name')} value={r.record} copyTitle={t('auth.copy_title')} />
          <p className="hint">{t('tls.acme.record_type')} <span className="tech">TXT</span></p>
          <CopyLine label={t('tls.acme.record_value')} value={r.value} copyTitle={t('auth.copy_title')} />
        </div>
      ))}
      {acme.orderExpires && <p className="hint">{t('tls.acme.records_until', { date: dateTime(acme.orderExpires) })}</p>}
      <p className="hint">{t('tls.acme.records_auto')}</p>
    </div>
  )
}

function Outcome({ result, busy, onForce }) {
  const { t } = useTranslation()
  if (!result) return null
  if (result.issued) return <StatusBanner tone="success" role="status">{t('tls.acme.issued')}</StatusBanner>
  if (result.renewed) return <StatusBanner tone="warning" role="status">{t('tls.acme.renewed')}</StatusBanner>
  if (result.waiting) return <StatusBanner tone="neutral" role="status">{t('tls.acme.waiting')}</StatusBanner>
  if (result.missing) {
    return (
      <StatusBanner tone="warning" role="status">
        <div className="space-y-2">
          <p>{t('tls.acme.missing')}</p>
          <ul className="tech text-[13px] list-disc pl-5">{result.missing.map((m) => <li key={m}>{m}</li>)}</ul>
          <p className="text-sm">{t('tls.acme.missing_hint')}</p>
          <button type="button" className="btn-secondary btn-sm" disabled={Boolean(busy)} onClick={onForce}>
            {t('tls.acme.force_btn')}
          </button>
        </div>
      </StatusBanner>
    )
  }
  if (result.name === 'request') return <StatusBanner tone="warning" role="status">{t('tls.acme.records_ready')}</StatusBanner>
  return null
}

function Settings({ acme, defaultNames, onSaved }) {
  const { t } = useTranslation()
  const [authority, setAuthority] = useState(authorityOf(acme?.directoryUrl || LETS_ENCRYPT))
  const [url, setUrl] = useState(acme && authorityOf(acme.directoryUrl) === 'custom' ? acme.directoryUrl : '')
  const [names, setNames] = useState((acme?.names || defaultNames || []).join('\n'))
  const [email, setEmail] = useState(acme?.email || '')
  const [caCert, setCaCert] = useState('')
  const [keepCa, setKeepCa] = useState(Boolean(acme?.caCert))
  const [eabKid, setEabKid] = useState(acme?.eabKid || '')
  const [eabHmac, setEabHmac] = useState('')
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(!acme)

  const directoryUrl = authority === 'letsencrypt' ? LETS_ENCRYPT : authority === 'staging' ? LETS_ENCRYPT_STAGING : url.trim()

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(''); setSaved(false)
    try {
      const custom = authority === 'custom'
      // EAB: new key given, kept (same identifier, key left empty), or removed
      let eab = null
      if (custom && eabKid.trim()) {
        if (eabHmac.trim()) eab = { kid: eabKid.trim(), hmacKey: eabHmac.trim() }
        else if (eabKid.trim() === acme?.eabKid) eab = undefined
        else throw new Error(t('tls.acme.eab_key_needed'))
      }
      await api.setAcme({
        directoryUrl,
        names: names.split(/[\s,]+/).filter(Boolean),
        email: email.trim(),
        caCert: custom ? (caCert.trim() || (keepCa ? undefined : null)) : null,
        ...(eab === undefined ? {} : { eab }),
      })
      setEabHmac(''); setCaCert('')
      setSaved(true)
      await onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-text-muted">{t('tls.acme.summary', { names: acme.names.join(', '), authority: t(`tls.acme.authority_${authorityOf(acme.directoryUrl)}`) })}</span>
        <button type="button" className="link" onClick={() => setOpen(true)}>{t('tls.acme.edit_settings')}</button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="field-label">{t('tls.acme.authority')}</legend>
        {['letsencrypt', 'staging', 'custom'].map((value) => (
          <label key={value} className="flex items-start gap-2 text-sm cursor-pointer">
            <input type="radio" name="acme_authority" className="mt-1" checked={authority === value} onChange={() => setAuthority(value)} />
            <span>{t(`tls.acme.authority_${value}`)}<span className="block hint mt-0.5">{t(`tls.acme.authority_${value}_hint`)}</span></span>
          </label>
        ))}
      </fieldset>

      {authority === 'custom' && (
        <div className="space-y-4 note">
          <div>
            <label htmlFor="acme_url" className="field-label">{t('tls.acme.url')}</label>
            <input id="acme_url" type="url" required value={url} onChange={(e) => setUrl(e.target.value)}
              placeholder="https://ca.example.com/acme/directory" className="field tech" />
          </div>
          <div>
            <label htmlFor="acme_ca" className="field-label">{t('tls.acme.ca_cert')}</label>
            {acme?.caCert && keepCa && !caCert ? (
              <p className="text-sm">
                {t('tls.acme.ca_cert_saved')}{' '}
                <button type="button" className="link" onClick={() => setKeepCa(false)}>{t('tls.acme.ca_cert_remove')}</button>
              </p>
            ) : (
              <textarea id="acme_ca" rows={4} value={caCert} onChange={(e) => setCaCert(e.target.value)}
                placeholder="-----BEGIN CERTIFICATE-----" className="field tech text-[13px]" />
            )}
            <p className="hint mt-1.5">{t('tls.acme.ca_cert_hint')}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="acme_eab_kid" className="field-label">{t('tls.acme.eab_kid')}</label>
              <input id="acme_eab_kid" value={eabKid} onChange={(e) => setEabKid(e.target.value)} autoComplete="off" className="field tech" />
            </div>
            <div>
              <label htmlFor="acme_eab_hmac" className="field-label">{t('tls.acme.eab_hmac')}</label>
              <input id="acme_eab_hmac" type="password" value={eabHmac} onChange={(e) => setEabHmac(e.target.value)} autoComplete="off"
                placeholder={acme?.eabKid && eabKid === acme.eabKid ? t('tls.acme.eab_saved') : ''} className="field tech" />
            </div>
          </div>
          <p className="hint">{t('tls.acme.eab_hint')}</p>
        </div>
      )}

      <div>
        <label htmlFor="acme_names" className="field-label">{t('tls.acme.names')}</label>
        <textarea id="acme_names" rows={3} required value={names} onChange={(e) => setNames(e.target.value)}
          placeholder="portal.example.com" className="field tech text-[13px]" />
        <p className="hint mt-1.5">{t('tls.acme.names_hint')}</p>
      </div>

      <div>
        <label htmlFor="acme_email" className="field-label">{t('tls.acme.email')}</label>
        <input id="acme_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field" />
        <p className="hint mt-1.5">{t('tls.acme.email_hint')}</p>
      </div>

      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      {saved && <StatusBanner tone="success" role="status">{t('tls.acme.saved')}</StatusBanner>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy || !directoryUrl || !names.trim()} className="btn-secondary">
          {busy ? t('common.saving') : t('common.save')}
        </button>
        {acme && (
          <button type="button" className="link text-sm" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
        )}
      </div>
    </form>
  )
}
