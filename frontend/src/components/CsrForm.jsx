import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api'
import i18n from '../i18n'
import FileInput from './FileInput'
import Icon from './Icons'
import { StatusBanner, StatusPill } from './Status'

// "Certificate from your internal authority" card of the HTTPS tab
// (backend/src/lib/csr.js). Without a request: the form that creates one.
// With a request: what to send to the authority, then where to put its answer.
// `request` is the state from the server, `names` what the form proposes;
// `onChange` reloads them.

// Must match KEY_TYPES in backend/src/lib/certificates.js
const KEY_TYPES = ['rsa2048', 'rsa4096', 'ec256']
const SUBJECT = ['organization', 'unit', 'city', 'state', 'country']
const ANSWER_FILES = '.cer,.crt,.pem,.der,.p7b,.p7c'

const dateTime = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'long', timeStyle: 'short' })

export default function CsrForm({ request, names, acmeOn, onChange }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [missing, setMissing] = useState(null)   // after the installation: names left out

  return (
    <section id="csr" className="card space-y-5 scroll-mt-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="card-title">{t('tls.csr.title')}</h2>
        {request && <StatusPill tone="warning">{t('tls.csr.waiting')}</StatusPill>}
      </div>
      {!request && <p className="hint">{t('tls.csr.intro')}</p>}

      {missing && <StatusBanner tone="success" role="status">{t('tls.applied')}</StatusBanner>}
      {missing?.length > 0 && (
        <StatusBanner tone="warning" role="alert">{t('tls.csr.missing_names', { names: missing.join(', ') })}</StatusBanner>
      )}

      {request ? (
        <Pending request={request} acmeOn={acmeOn} onChange={onChange}
          onInstalled={async (left) => { setMissing(left); setOpen(false); await onChange() }} />
      ) : open ? (
        <NewRequest names={names} onCancel={() => setOpen(false)} onCreated={onChange} />
      ) : (
        <button type="button" className="btn-secondary" onClick={() => { setOpen(true); setMissing(null) }}>{t('tls.csr.new_btn')}</button>
      )}
    </section>
  )
}

function NewRequest({ names: proposed, onCancel, onCreated }) {
  const { t } = useTranslation()
  const [names, setNames] = useState(proposed.join('\n'))
  const [subject, setSubject] = useState({})
  const [keyType, setKeyType] = useState(KEY_TYPES[0])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await api.createCsr({ names: names.split(/[\s,;]+/).filter(Boolean), subject, keyType })
      await onCreated()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor="csr_names" className="field-label">{t('tls.csr.names')}</label>
        <textarea id="csr_names" rows={3} required value={names} onChange={(e) => setNames(e.target.value)} spellCheck="false"
          placeholder={'portal.company.local\n10.20.30.40'} className="field tech text-[13px]" />
        <p className="hint mt-1.5">{t('tls.csr.names_hint')}</p>
      </div>
      <details>
        <summary className="text-sm font-medium text-navy-800 cursor-pointer">{t('tls.csr.options')}</summary>
        <div className="mt-4 space-y-4">
          <p className="hint">{t('tls.csr.options_hint')}</p>
          <div className="grid sm:grid-cols-2 gap-4">
            {SUBJECT.map((name) => (
              <div key={name}>
                <label htmlFor={`csr_${name}`} className="field-label">{t(`tls.csr.${name}`)}</label>
                <input id={`csr_${name}`} value={subject[name] || ''} maxLength={name === 'country' ? 2 : name === 'city' || name === 'state' ? 128 : 64}
                  placeholder={name === 'country' ? 'FR' : undefined}
                  onChange={(e) => setSubject((s) => ({ ...s, [name]: e.target.value }))} className="field" />
              </div>
            ))}
            <div>
              <label htmlFor="csr_key" className="field-label">{t('tls.csr.key_type')}</label>
              <select id="csr_key" value={keyType} onChange={(e) => setKeyType(e.target.value)} className="field">
                {KEY_TYPES.map((type) => <option key={type} value={type}>{t(`tls.csr.key_${type}`)}</option>)}
              </select>
            </div>
          </div>
        </div>
      </details>
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={busy || !names.trim()} className="btn-primary">{t(busy ? 'tls.csr.creating' : 'tls.csr.create_btn')}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">{t('common.cancel')}</button>
      </div>
    </form>
  )
}

function Pending({ request, acmeOn, onChange, onInstalled }) {
  const { t } = useTranslation()
  const [files, setFiles] = useState({})
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')

  const download = () => {
    const url = URL.createObjectURL(new Blob([request.csr], { type: 'application/pkcs10' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${request.names[0].replace(/[^a-z0-9.-]/g, '_')}.csr`
    a.click()
    URL.revokeObjectURL(url)
  }
  // Missing on a page that is not served over HTTPS: the button is then hidden
  const copy = () => navigator.clipboard.writeText(request.csr).then(() => setCopied(true)).catch(() => {})

  const cancel = async () => {
    if (!window.confirm(t('tls.csr.cancel_confirm'))) return
    try {
      await api.cancelCsr()
      await onChange()
    } catch (err) {
      setError(err.message)
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      const fd = new FormData()
      for (const name of ['cert', 'chain']) if (files[name]) fd.append(name, files[name])
      const { missing } = await api.uploadCsrAnswer(fd)
      await onInstalled(missing)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  const picker = (name, label, hint) => (
    <div>
      <label htmlFor={`csr_${name}`} className="field-label">{label}</label>
      <FileInput id={`csr_${name}`} accept={ANSWER_FILES}
        onChange={(e) => { setFiles((f) => ({ ...f, [name]: e.target.files[0] || null })); setError('') }} />
      <p className="hint mt-1.5">{hint}</p>
    </div>
  )

  return (
    <>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-navy-800">{t('tls.csr.step_send')}</h3>
        <p className="hint">{t('tls.csr.step_send_hint')}</p>
        <p className="tech text-[13px] break-all">{request.names.join(', ')}</p>
        <p className="hint">
          {t('tls.csr.created', { date: dateTime(request.createdAt), user: request.createdBy || '—' })} · {t(`tls.csr.key_${request.keyType}`)}
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={download} className="btn-secondary"><Icon name="download" size={16} />{t('tls.csr.download')}</button>
          {navigator.clipboard && (
            <button type="button" onClick={copy} className="btn-secondary"><Icon name={copied ? 'check' : 'copy'} size={16} />{t(copied ? 'tls.csr.copied' : 'tls.csr.copy')}</button>
          )}
        </div>
      </div>

      <form onSubmit={submit} className="space-y-4 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-navy-800">{t('tls.csr.step_answer')}</h3>
        {acmeOn && <p className="hint">{t('tls.acme.upload_stops')}</p>}
        {picker('cert', t('tls.csr.answer'), t('tls.csr.answer_hint'))}
        {picker('chain', t('tls.csr.chain'), t('tls.csr.chain_hint'))}
        {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={busy || !files.cert} className="btn-primary">{t(busy ? 'tls.applying' : 'tls.apply_btn')}</button>
          <button type="button" onClick={cancel} disabled={busy} className="btn-secondary">{t('tls.csr.cancel_btn')}</button>
        </div>
      </form>
    </>
  )
}
