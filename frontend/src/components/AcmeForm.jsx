import { useEffect, useState } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import CopyLine from './CopyLine'
import { StatusBanner, StatusPill } from './Status'

const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory'
const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory'

const date = (value) => new Date(value).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
const dateTime = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'long', timeStyle: 'short' })

// Domain hosts the portal can create the records with. Must match PROVIDERS in
// backend/src/lib/dns-providers.js (same names, same fields); the texts are
// tls.acme.dns_help_<name> and tls.acme.dns_field_<field> in the locales.
// The server never sends saved secrets back: their fields stay empty, and an
// empty field on save means "keep the saved value".
const PROVIDERS = {
  ovh: { label: 'OVHcloud', fields: ['endpoint', 'applicationKey', 'applicationSecret', 'consumerKey'] },
  cloudflare: { label: 'Cloudflare', fields: ['token'] },
  gandi: { label: 'Gandi', fields: ['token'] },
  ionos: { label: 'IONOS', fields: ['prefix', 'secret'] },
}
const OVH_ENDPOINTS = ['ovh-eu', 'ovh-ca', 'ovh-us']
const providerLabel = (name) => PROVIDERS[name]?.label || name

const authorityOf = (url) => (url === LETS_ENCRYPT ? 'letsencrypt' : url === LETS_ENCRYPT_STAGING ? 'staging' : 'custom')

// "Automatic certificate" card of the HTTPS tab. Certificate from a
// certification authority over ACME, proven by DNS records that the
// administrator creates, or that the portal creates through the domain host.
// `acme` is the state from the server (lib/acme.js, state()), null before the
// first save; `onChange` reloads it after each action.
//
// Parts: Status (pill), Settings (form, folded once saved), then by state:
// DnsApiState (records created by the portal, or why not), Records (to create
// by hand), the action buttons, and Outcome (answer of the last action).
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
  const automatic = pending && Boolean(acme.dns?.published)

  // Records created by the portal: the certificate arrives by itself, show it
  useEffect(() => {
    if (!automatic) return undefined
    const timer = setInterval(() => { void onChange(true) }, 30_000)
    return () => clearInterval(timer)
  }, [automatic, onChange])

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

          {acme.enabled && !pending && acme.status === 'idle' && acme.renewAt && (
            <p className="text-sm">
              {acme.dns?.provider
                ? t('tls.acme.renewal_api', { date: date(acme.renewAt), provider: providerLabel(acme.dns.provider) })
                : t('tls.acme.renewal_manual', { date: date(acme.renewAt) })}
            </p>
          )}
          {pending && <DnsApiState acme={acme} />}
          {pending && !automatic && <Records acme={acme} />}
          {pending ? null : (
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

          <Outcome result={result} busy={busy} provider={acme.dns?.provider} onForce={run('verify', () => api.verifyAcme(true))} />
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

// Pill at the top right: off, in progress, action required, error, or on
function Status({ acme }) {
  const { t } = useTranslation()
  if (!acme?.enabled) return <StatusPill tone="neutral">{t('tls.acme.state_off')}</StatusPill>
  if (acme.status === 'pending' && acme.dns?.published) return <StatusPill tone="neutral">{t('tls.acme.state_auto')}</StatusPill>
  if (acme.status === 'pending') return <StatusPill tone="warning">{t('tls.acme.state_action')}</StatusPill>
  if (acme.status === 'error') return <StatusPill tone="danger">{t('tls.acme.state_error')}</StatusPill>
  return (
    <StatusPill tone="success">
      {acme.renewAt ? t('tls.acme.state_ok', { date: date(acme.renewAt) }) : t('tls.acme.state_on')}
    </StatusPill>
  )
}

// Records created by the portal, or why it could not
function DnsApiState({ acme }) {
  const { t } = useTranslation()
  const dns = acme.dns || {}
  if (!dns.provider) return null
  const provider = providerLabel(dns.provider)
  if (dns.published) {
    return (
      <StatusBanner tone="success" role="status">
        <div className="space-y-2">
          <p>{t('tls.acme.dns_published', { provider, date: dateTime(dns.published) })}</p>
          <details className="text-sm">
            <summary className="cursor-pointer">{t('tls.acme.dns_published_records')}</summary>
            <ul className="tech text-[13px] list-disc pl-5 mt-1 break-all">
              {acme.records.map((r) => <li key={`${r.record}-${r.value}`}>{r.record} TXT {r.value}</li>)}
            </ul>
          </details>
        </div>
      </StatusBanner>
    )
  }
  if (!dns.error) return null
  const gaveUp = dns.failures >= dns.maxFailures
  return (
    <StatusBanner tone="warning" role="alert">
      <div className="space-y-2">
        <p>{gaveUp ? t('tls.acme.dns_gave_up', { provider, max: dns.maxFailures }) : t('tls.acme.dns_failed', { provider })}</p>
        <p className="tech text-[13px] break-all">{dns.error}</p>
        {!gaveUp && dns.nextAttempt && (
          <p className="text-sm">{t('tls.acme.dns_next_attempt', { date: dateTime(dns.nextAttempt), failures: dns.failures, max: dns.maxFailures })}</p>
        )}
      </div>
    </StatusBanner>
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

// Banner after a button: the answer of the server to request() or verify().
// `missing` (records not seen by the portal) offers to ask the authority anyway.
function Outcome({ result, busy, onForce, provider }) {
  const { t } = useTranslation()
  if (!result) return null
  if (result.published) return <StatusBanner tone="success" role="status">{t('tls.acme.records_created', { provider: providerLabel(provider) })}</StatusBanner>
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

// Form: authority (Let's Encrypt, its test service or another ACME address with
// its certificate and EAB), names, contact, and how the DNS records are created.
// Initialised once from `acme`; folded into a one-line summary once saved.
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
  const savedProvider = acme?.dns?.provider || null
  const [provider, setProvider] = useState(savedProvider)   // null: records by hand
  const [credentials, setCredentials] = useState({ endpoint: acme?.dns?.endpoint || 'ovh-eu' })
  const [testing, setTesting] = useState(false)
  const [tested, setTested] = useState('')

  const directoryUrl = authority === 'letsencrypt' ? LETS_ENCRYPT : authority === 'staging' ? LETS_ENCRYPT_STAGING : url.trim()

  const nameList = () => names.split(/[\s,]+/).filter(Boolean)

  // Credentials typed: all fields given; none: keep those saved (same host)
  const dnsCredentials = () => {
    const fields = PROVIDERS[provider].fields
    const secrets = fields.filter((f) => f !== 'endpoint')
    const typed = secrets.filter((f) => credentials[f]?.trim())
    if (!typed.length && provider === savedProvider) return undefined
    if (typed.length !== secrets.length) throw new Error(t('tls.acme.dns_fill_all'))
    return Object.fromEntries(fields.map((f) => [f, (credentials[f] || '').trim()]))
  }

  const testConnection = async () => {
    setTesting(true); setError(''); setTested('')
    try {
      const answer = await api.testAcmeDns({ provider, credentials: dnsCredentials(), names: nameList() })
      setTested(t('tls.acme.dns_test_ok', { records: answer.records.join(', ') }))
    } catch (err) {
      setError(err.message)
    } finally {
      setTesting(false)
    }
  }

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
      const dns = provider ? { provider, credentials: dnsCredentials() } : { provider: null }
      await api.setAcme({
        directoryUrl,
        dns,
        names: nameList(),
        email: email.trim(),
        caCert: custom ? (caCert.trim() || (keepCa ? undefined : null)) : null,
        ...(eab === undefined ? {} : { eab }),
      })
      setEabHmac(''); setCaCert('')
      setCredentials((c) => ({ endpoint: c.endpoint }))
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
        <span className="text-text-muted">
          {t(savedProvider ? 'tls.acme.summary_api' : 'tls.acme.summary', {
            names: acme.names.join(', '), authority: t(`tls.acme.authority_${authorityOf(acme.directoryUrl)}`), provider: providerLabel(savedProvider),
          })}
        </span>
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

      <fieldset className="space-y-2">
        <legend className="field-label">{t('tls.acme.dns_mode')}</legend>
        {[[null, 'manual'], ['api', 'api']].map(([value, key]) => (
          <label key={key} className="flex items-start gap-2 text-sm cursor-pointer">
            <input type="radio" name="acme_dns_mode" className="mt-1" checked={value ? Boolean(provider) : !provider}
              onChange={() => { setProvider(value ? savedProvider || 'ovh' : null); setTested('') }} />
            <span>{t(`tls.acme.dns_${key}`)}<span className="block hint mt-0.5">{t(`tls.acme.dns_${key}_hint`)}</span></span>
          </label>
        ))}
      </fieldset>

      {provider && (
        <DnsConnection provider={provider} saved={provider === savedProvider} credentials={credentials}
          onProvider={(p) => { setProvider(p); setTested('') }}
          onField={(f, v) => setCredentials((c) => ({ ...c, [f]: v }))}
          testing={testing} onTest={testConnection} tested={tested} />
      )}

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

// Domain host and its credentials; secrets already saved are never shown
function DnsConnection({ provider, saved, credentials, onProvider, onField, testing, onTest, tested }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-4 note">
      <div>
        <label htmlFor="acme_dns_provider" className="field-label">{t('tls.acme.dns_provider')}</label>
        <select id="acme_dns_provider" value={provider} onChange={(e) => onProvider(e.target.value)} className="field">
          {Object.entries(PROVIDERS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <p className="hint mt-1.5 break-words">{t(`tls.acme.dns_help_${provider}`)}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {PROVIDERS[provider].fields.map((field) => (
          <div key={field}>
            <label htmlFor={`acme_dns_${field}`} className="field-label">{t(`tls.acme.dns_field_${field}`)}</label>
            {field === 'endpoint' ? (
              <select id="acme_dns_endpoint" value={credentials.endpoint || 'ovh-eu'} onChange={(e) => onField(field, e.target.value)} className="field">
                {OVH_ENDPOINTS.map((e) => <option key={e} value={e}>{t(`tls.acme.dns_endpoint_${e}`)}</option>)}
              </select>
            ) : (
              <input id={`acme_dns_${field}`} type={field === 'applicationKey' || field === 'prefix' ? 'text' : 'password'} autoComplete="off"
                value={credentials[field] || ''} onChange={(e) => onField(field, e.target.value)}
                placeholder={saved ? t('tls.acme.dns_saved') : ''} className="field tech" />
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-secondary btn-sm" disabled={testing} onClick={onTest}>
          {testing ? t('tls.acme.dns_testing') : t('tls.acme.dns_test_btn')}
        </button>
      </div>
      {tested && <StatusBanner tone="success" role="status">{tested}</StatusBanner>}
    </div>
  )
}
