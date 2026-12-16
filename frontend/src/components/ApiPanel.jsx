import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { StatusBanner, StatusPill } from './Status'

// API screen: the switch of the public API (/api/v1) and its tokens.
// A new token is shown once, right after its creation (the server keeps only
// its hash); the list shows its first characters to recognise it.
// The API itself: backend/src/routes/api-v1.js, documented in docs/api.md.

const DOCS_URL = 'https://github.com/blade-creator/crispy-portal/blob/main/docs/api.md'
// Tokens expiring within this many days are pointed out
const SOON_DAYS = 14
const DAY = 24 * 3600 * 1000

const daysLeft = (token) => Math.ceil((new Date(token.expires_at) - Date.now()) / DAY)

export default function ApiPanel() {
  const { t } = useTranslation()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(false)
  const [created, setCreated] = useState(null) // the new token, shown once

  const load = () => api.getApiTokens().then(setData).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])

  const run = async (action) => {
    setBusy(true); setError('')
    try {
      const result = await action()
      await load()
      return result ?? true
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const toggle = () => {
    if (data.enabled && !window.confirm(t('api.disable_confirm'))) return
    void run(() => api.setApiEnabled(!data.enabled))
  }

  const remove = (token) => {
    if (window.confirm(t('api.delete_confirm', { name: token.name }))) void run(() => api.deleteApiToken(token.id))
  }

  if (!data) return error ? <StatusBanner tone="danger" role="alert">{error}</StatusBanner> : <p className="hint">{t('common.loading')}</p>

  const date = (value) => new Date(value).toLocaleDateString(i18n.language, { dateStyle: 'medium' })
  const dateTime = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const base = `${window.location.origin}/api/v1`
  const soon = data.tokens.filter((tk) => daysLeft(tk) > 0 && daysLeft(tk) <= SOON_DAYS)

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">
        {t('api.intro')}{' '}
        <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" className="underline">{t('api.docs_link')}</a>
      </p>
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      {soon.length > 0 && (
        <StatusBanner tone="warning">{t('api.expiring_soon', { count: soon.length, names: soon.map((tk) => tk.name).join(', ') })}</StatusBanner>
      )}

      <section className="card space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="card-title flex-1">{t('api.switch_title')}</h2>
          <StatusPill tone={data.enabled ? 'success' : 'neutral'}>{data.enabled ? t('api.on') : t('api.off')}</StatusPill>
          <button disabled={busy} onClick={toggle} className={data.enabled ? 'btn-secondary' : 'btn-primary'}>
            {data.enabled ? t('api.disable') : t('api.enable')}
          </button>
        </div>
        <p className="hint">{data.enabled ? t('api.on_hint') : t('api.off_hint')}</p>
        <p className="text-sm">{t('api.base_url')} <code className="tech text-[13px]">{base}</code></p>
      </section>

      {created && <NewToken token={created} base={base} onDone={() => setCreated(null)} />}

      <section className="space-y-3">
        <h2 className="card-title">{t('api.tokens_title')}</h2>
        {data.tokens.length === 0 && <p className="hint">{t('api.no_tokens')}</p>}
        {data.tokens.map((tk) => {
          const left = daysLeft(tk)
          return (
            <div key={tk.id} className="card !p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-sm truncate">
                    {tk.name} <span className="tech text-[13px] font-normal text-text-muted">{tk.prefix}…</span>
                  </p>
                  <p className="text-[13px] text-text-muted">
                    {t('api.created', { date: date(tk.created_at), by: tk.created_by || '—' })}
                    {' · '}
                    {tk.last_used_at ? t('api.last_used', { date: dateTime(tk.last_used_at), address: tk.last_used_ip }) : t('api.never_used')}
                  </p>
                  <p className="text-[13px] text-text-muted">
                    {tk.allowed_ips.length ? t('api.from', { list: tk.allowed_ips.join(', ') }) : t('api.from_anywhere')}
                  </p>
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    <StatusPill tone={tk.scope === 'write' ? 'warning' : 'neutral'}>{t(`api.scope_${tk.scope}`)}</StatusPill>
                    {left <= 0
                      ? <StatusPill tone="danger">{t('api.expired')}</StatusPill>
                      : <StatusPill tone={left <= SOON_DAYS ? 'warning' : 'neutral'}>{t('api.expires', { date: date(tk.expires_at), count: left })}</StatusPill>}
                  </div>
                </div>
                <button disabled={busy} onClick={() => remove(tk)} className="btn-danger btn-sm">{t('common.delete')}</button>
              </div>
            </div>
          )
        })}

        {adding ? (
          <TokenForm lifetimes={data.lifetimes} busy={busy} onCancel={() => setAdding(false)}
            onCreate={async (form) => {
              const result = await run(() => api.createApiToken(form))
              if (result && result.token) { setCreated(result); setAdding(false) }
            }} />
        ) : (
          <button onClick={() => setAdding(true)} disabled={data.tokens.length >= data.limits.tokens} className="btn-primary">
            {t('api.new_token')}
          </button>
        )}
      </section>
    </div>
  )
}

function TokenForm({ lifetimes, busy, onCreate, onCancel }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({ name: '', scope: 'read', days: 90, allowedIps: '' })
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }))

  return (
    <form onSubmit={(e) => { e.preventDefault(); void onCreate(form) }} className="card space-y-4">
      <div>
        <label htmlFor="api_token_name" className="field-label">{t('api.name')}</label>
        <input id="api_token_name" required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)}
          placeholder={t('api.name_placeholder')} autoComplete="off" className="field" />
      </div>
      <fieldset>
        <legend className="field-label">{t('api.scope')}</legend>
        {['read', 'write'].map((scope) => (
          <label key={scope} htmlFor={`api_scope_${scope}`} className="flex items-start gap-2 min-h-11 text-sm cursor-pointer">
            <input id={`api_scope_${scope}`} type="radio" name="api_scope" className="mt-1" checked={form.scope === scope} onChange={() => set('scope', scope)} />
            <span><span className="font-medium">{t(`api.scope_${scope}`)}</span><br /><span className="hint">{t(`api.scope_${scope}_hint`)}</span></span>
          </label>
        ))}
      </fieldset>
      <div>
        <label htmlFor="api_token_days" className="field-label">{t('api.lifetime')}</label>
        <select id="api_token_days" value={form.days} onChange={(e) => set('days', Number(e.target.value))} className="field !w-48">
          {lifetimes.map((days) => <option key={days} value={days}>{t('api.days', { count: days })}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="api_token_ips" className="field-label">{t('api.addresses')}</label>
        <textarea id="api_token_ips" rows={3} value={form.allowedIps} onChange={(e) => set('allowedIps', e.target.value)}
          placeholder={'192.0.2.7\n198.51.100.0/24'} className="field tech" />
        <p className="hint mt-1.5">{t('api.addresses_hint')}</p>
      </div>
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="btn-primary">{t('common.create')}</button>
        <button type="button" onClick={onCancel} className="btn-secondary">{t('common.cancel')}</button>
      </div>
    </form>
  )
}

// The token, this once: to copy before leaving the screen
function NewToken({ token, base, onDone }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token.token)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return (
    <section className="card space-y-3" role="status">
      <h2 className="card-title">{t('api.created_title', { name: token.name })}</h2>
      <StatusBanner tone="warning">{t('api.copy_now')}</StatusBanner>
      <div className="flex gap-2">
        <input readOnly value={token.token} onFocus={(e) => e.target.select()} className="field tech" aria-label={t('api.token')} />
        <button type="button" onClick={copy} className="btn-secondary flex-shrink-0">{copied ? t('api.copied') : t('api.copy')}</button>
      </div>
      <p className="hint">{t('api.try_it')}</p>
      <pre className="tech text-[12px] bg-cream-50 rounded p-3 overflow-x-auto">{`curl -H "Authorization: Bearer ${token.token}" ${base}/token`}</pre>
      <button type="button" onClick={onDone} className="btn-secondary">{t('api.done')}</button>
    </section>
  )
}
