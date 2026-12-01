import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import FileInput from './FileInput'

const card = 'p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-3'
const primaryButton = 'px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors'
const labelClass = 'block text-xs font-medium text-slate-400 mb-1'

const date = (value) => new Date(value).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })

export default function TlsForm() {
  const [tls, setTls] = useState(null)
  const [error, setError] = useState('')

  const load = () => api.getTls().then((data) => { setTls(data); setError('') }).catch((e) => setError(e.message))
  useEffect(() => { load() }, [])

  const { t } = useTranslation()
  if (!tls) return <p className="text-slate-400 text-sm">{error || t('common.loading')}</p>

  return (
    <div className="space-y-5">
      <Certificate tls={tls} onChange={load} />
      <Upload onChange={load} />
      <Options key={`${tls.redirect}-${tls.hsts}-${tls.port}`} tls={tls} onChange={load} />
    </div>
  )
}

function Certificate({ tls, onChange }) {
  const { t } = useTranslation()
  const [error, setError] = useState('')
  const cert = tls.certificate
  if (!cert) return <div className={card}><p className="text-sm text-slate-400">{t('tls.no_cert')}</p></div>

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

  const row = (label, value) => (
    <div className="flex gap-3 text-sm">
      <span className="w-32 flex-shrink-0 text-slate-500">{label}</span>
      <span className="text-slate-200 break-all">{value}</span>
    </div>
  )

  return (
    <div className={card}>
      <h2 className="text-sm font-semibold text-white">{t('tls.current_cert')}</h2>
      {row(t('tls.subject'), cert.subject)}
      {row(t('tls.names'), cert.names.join(', ') || '—')}
      {row(t('tls.issuer'), cert.selfSigned ? t('tls.self_signed') : cert.issuer)}
      {row(t('tls.expires'), date(cert.validTo))}
      {cert.source === 'self-signed' && <p className="text-xs text-amber-300">{t('tls.self_signed_hint')}</p>}
      {cert.source === 'uploaded' && (
        <button type="button" onClick={reset} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs text-slate-200">
          {t('tls.reset_btn')}
        </button>
      )}
      {error && <p className="text-red-400 text-sm">{error}</p>}
    </div>
  )
}

function Upload({ onChange }) {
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
      <label className={labelClass}>{label}</label>
      <FileInput accept={accept} onChange={choose(name)} />
    </div>
  )

  return (
    <form onSubmit={submit} className={card}>
      <h2 className="text-sm font-semibold text-white">{t('tls.upload_title')}</h2>
      <div className="flex flex-wrap gap-4">
        {['pem', 'pfx'].map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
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
        <label className={labelClass}>{t(format === 'pem' ? 'tls.key_password' : 'tls.pfx_password')}</label>
        <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="off"
          className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
      </div>
      {error && <p className="text-red-400 text-sm">{error}</p>}
      {done && <p className="text-green-400 text-sm">{t('tls.applied')}</p>}
      <button type="submit" disabled={busy || needed.some((name) => !files[name])} className={primaryButton}>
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
    <label className={`flex items-start gap-2 text-sm ${disabled ? 'text-slate-500' : 'text-slate-300 cursor-pointer'}`}>
      <input type="checkbox" className="mt-1" checked={checked} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      <span>{label}<span className="block text-xs text-slate-500 mt-0.5">{hint}</span></span>
    </label>
  )

  return (
    <form onSubmit={submit} className={card}>
      <h2 className="text-sm font-semibold text-white">{t('tls.options_title')}</h2>
      {!tls.secureConnection && !tls.redirect && (
        <p className="text-xs text-amber-300">
          {t('tls.need_https')}{' '}
          <a className="underline" href={httpsUrl}>{httpsUrl}</a>
        </p>
      )}
      <div>
        <label htmlFor="tls_port" className={labelClass}>{t('tls.port')}</label>
        <input id="tls_port" type="number" min="1" max="65535" required value={port} onChange={(e) => setPort(e.target.value)}
          className="w-32 bg-slate-800 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
        <p className="text-xs text-slate-500 mt-1">{t('tls.port_hint')}</p>
      </div>
      {checkbox(redirect, setRedirect, redirectLocked, t('tls.redirect'), t('tls.redirect_hint'))}
      {checkbox(redirect && hsts, setHsts, hstsLocked, t('tls.hsts'), t('tls.hsts_hint'))}
      {error && <p className="text-red-400 text-sm">{error}</p>}
      <button type="submit" disabled={!validPort || unchanged} className={primaryButton}>
        {t('common.save')}
      </button>
    </form>
  )
}
