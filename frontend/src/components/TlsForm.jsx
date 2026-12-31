import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import FileInput from './FileInput'
import { StatusBanner } from './Status'
import AcmeForm from './AcmeForm'
import CsrForm from './CsrForm'

const labelClass = 'field-label'

const date = (value) => new Date(value).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })

export default function TlsForm() {
  const [tls, setTls] = useState(null)
  const [error, setError] = useState('')

  const load = (background) => api.getTls(background === true).then((data) => { setTls(data); setError('') }).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])

  const { t } = useTranslation()
  if (!tls) return <p className="hint">{error || t('common.loading')}</p>

  return (
    <div className="space-y-5">
      <Certificate tls={tls} onChange={load} />
      <AcmeForm acme={tls.acme} defaultNames={tls.defaultNames} onChange={load} />
      <CsrForm request={tls.request} names={tls.requestNames} acmeOn={Boolean(tls.acme?.enabled)} onChange={load} />
      <Upload acmeOn={Boolean(tls.acme?.enabled)} onChange={load} />
      <Options key={`${tls.redirect}-${tls.hsts}-${tls.port}`} tls={tls} onChange={load} />
    </div>
  )
}

function Certificate({ tls, onChange }) {
  const { t } = useTranslation()
  const [error, setError] = useState('')
  const [preparing, setPreparing] = useState(false)   // making a key takes a few seconds
  const cert = tls.certificate
  if (!cert) return <section className="card"><p className="hint">{t('tls.no_cert')}</p></section>

  const reset = async () => {
    if (!window.confirm(t('tls.reset_confirm'))) return
    setError('')
    try {
      await api.resetCert()
      await onChange()
    } catch (e) {
      setError(e.message)
    }
  }

  // Same names and organisation as this certificate, new key
  const renew = async () => {
    if (tls.request && !window.confirm(t('tls.csr.replace_confirm'))) return
    setError(''); setPreparing(true)
    try {
      await api.renewCsr()
      await onChange()
      document.getElementById('csr')?.scrollIntoView({ behavior: 'smooth' })
    } catch (e) {
      setError(e.message)
    } finally {
      setPreparing(false)
    }
  }

  const row = (label, value, technical = true) => (
    <div className="flex gap-3 text-sm">
      <span className="w-32 flex-shrink-0 text-text-muted">{label}</span>
      <span className={`break-all ${technical ? 'tech text-[13px]' : ''}`}>{value}</span>
    </div>
  )

  return (
    <section className="card space-y-3">
      <h2 className="card-title">{t('tls.current_cert')}</h2>
      {row(t('tls.subject'), cert.subject)}
      {row(t('tls.names'), cert.names.join(', ') || '—')}
      {row(t('tls.issuer'), cert.selfSigned ? t('tls.self_signed') : cert.issuer, !cert.selfSigned)}
      {row(t('tls.expires'), date(cert.validTo), false)}
      {cert.source === 'self-signed' && <StatusBanner tone="warning">{t('tls.self_signed_hint')}</StatusBanner>}
      {tls.expiry && (
        <StatusBanner tone={tls.expiry.daysLeft < 0 ? 'danger' : 'warning'}>
          {tls.expiry.daysLeft < 0 ? t('tls.expiry.expired') : t('tls.expiry.soon', { count: tls.expiry.daysLeft })}{' '}{t('tls.expiry.todo')}
        </StatusBanner>
      )}
      {cert.source !== 'self-signed' && (
        <div className="flex flex-wrap gap-3">
          {cert.source === 'uploaded' && (
            <button type="button" onClick={renew} disabled={preparing} className={tls.expiry && !tls.request ? 'btn-primary' : 'btn-secondary'}>
              {t(preparing ? 'tls.csr.creating' : 'tls.csr.renew_btn')}
            </button>
          )}
          <button type="button" onClick={reset} className="btn-secondary">
            {t('tls.reset_btn')}
          </button>
        </div>
      )}
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
    </section>
  )
}

function Upload({ acmeOn, onChange }) {
  const { t } = useTranslation()
  const [format, setFormat] = useState('pem')
  const [files, setFiles] = useState({})
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [round, setRound] = useState(0)   // empties the file pickers

  const needed = format === 'pem' ? ['cert', 'key'] : ['pfx']
  const clear = () => { setFiles({}); setPassphrase(''); setRound((n) => n + 1) }
  const choose = (name) => (e) => { setFiles((f) => ({ ...f, [name]: e.target.files[0] || null })); setDone(false) }

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError(''); setDone(false)
    try {
      const fd = new FormData()
      needed.forEach((name) => fd.append(name, files[name]))
      if (passphrase) fd.append('passphrase', passphrase)
      await api.uploadCert(fd)
      clear()
      setDone(true)
      await onChange()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const picker = (name, label, accept) => (
    <div key={`${name}-${round}`}>
      <label htmlFor={`tls_${name}`} className={labelClass}>{label}</label>
      <FileInput id={`tls_${name}`} accept={accept} onChange={choose(name)} />
    </div>
  )

  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="card-title">{t('tls.upload_title')}</h2>
      {acmeOn && <p className="hint">{t('tls.acme.upload_stops')}</p>}
      <div className="flex flex-wrap gap-4">
        {['pem', 'pfx'].map((value) => (
          <label key={value} className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
            <input type="radio" name="cert_format" checked={format === value}
              onChange={() => { setFormat(value); clear(); setError('') }} />
            {t(`tls.format_${value}`)}
          </label>
        ))}
      </div>
      {format === 'pem' ? (
        <>
          {picker('cert', t('tls.cert_label'), '.pem,.crt,.cer')}
          {picker('key', t('tls.key_label'), '.pem,.key')}
        </>
      ) : picker('pfx', t('tls.pfx_label'), '.pfx,.p12')}
      <div>
        <label htmlFor="tls_passphrase" className={labelClass}>{t(format === 'pem' ? 'tls.key_password' : 'tls.pfx_password')}</label>
        <input id="tls_passphrase" type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off"
          className="field" />
      </div>
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      {done && <StatusBanner tone="success" role="status">{t('tls.applied')}</StatusBanner>}
      <button type="submit" disabled={busy || needed.some((name) => !files[name])} className="btn-primary">
        {busy ? t('tls.applying') : t('tls.apply_btn')}
      </button>
    </form>
  )
}

function Options({ tls, onChange }) {
  const { t } = useTranslation()
  const [redirect, setRedirect] = useState(tls.redirect)
  const [hsts, setHsts] = useState(tls.hsts)
  const [port, setPort] = useState(String(tls.port))
  const [error, setError] = useState('')
  const selfSigned = tls.certificate?.selfSigned !== false

  // Turning an option on requires an HTTPS page; turning it off is always possible
  const redirectLocked = !tls.redirect && !tls.secureConnection
  const hstsLocked = !tls.hsts && (!redirect || !tls.secureConnection || selfSigned)

  const portNumber = Number(port)
  const validPort = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535
  const httpsUrl = `https://${window.location.hostname}${!validPort || portNumber === 443 ? '' : `:${portNumber}`}/admin`
  const unchanged = redirect === tls.redirect && (redirect && hsts) === tls.hsts && portNumber === tls.port

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    try {
      await api.setTlsOptions({ redirect, hsts: redirect && hsts, port: portNumber })
      await onChange()
    } catch (err) {
      setError(err.message)
    }
  }

  const checkbox = (checked, set, disabled, label, hint) => (
    <label className={`flex items-start gap-2 text-sm ${disabled ? 'text-text-muted' : 'cursor-pointer'}`}>
      <input type="checkbox" className="mt-1" checked={checked} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      <span>{label}<span className="block hint mt-0.5">{hint}</span></span>
    </label>
  )

  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="card-title">{t('tls.options_title')}</h2>
      {!tls.secureConnection && !tls.redirect && (
        <StatusBanner tone="warning">
          {t('tls.need_https')}{' '}
          <a className="underline tech text-[13px]" href={httpsUrl}>{httpsUrl}</a>
        </StatusBanner>
      )}
      <div>
        <label htmlFor="tls_port" className={labelClass}>{t('tls.port')}</label>
        <input id="tls_port" type="number" min="1" max="65535" required value={port} onChange={(e) => setPort(e.target.value)}
          className="field !w-32 tech" />
        <p className="hint mt-1.5">{t('tls.port_hint')}</p>
      </div>
      {checkbox(redirect, setRedirect, redirectLocked, t('tls.redirect'), t('tls.redirect_hint'))}
      {checkbox(redirect && hsts, setHsts, hstsLocked, t('tls.hsts'), t('tls.hsts_hint'))}
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      <button type="submit" disabled={!validPort || unchanged} className="btn-secondary">
        {t('common.save')}
      </button>
    </form>
  )
}
