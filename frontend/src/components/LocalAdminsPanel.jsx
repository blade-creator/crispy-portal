import { useState, useEffect } from 'react'
import { api } from '../api'
import { useUser } from '../App'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { MIN_PASSWORD } from './LocalLoginForm'
import { StatusBanner, StatusPill } from './Status'

const inputClass = 'field'
const smallButton = 'btn-secondary btn-sm'
const primaryButton = 'btn-primary'
const labelClass = 'field-label'

// 20 random characters, without the look-alikes (0/O, 1/l/I)
function temporaryPassword() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const limit = 256 - (256 % alphabet.length)
  let out = ''
  while (out.length < 20) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte < limit && out.length < 20) out += alphabet[byte % alphabet.length]
    }
  }
  return out
}

function PasswordInput({ id, value, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-2">
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} required minLength={MIN_PASSWORD}
        autoComplete="off" className={`${inputClass} tech`} />
      <button type="button" onClick={() => onChange(temporaryPassword())} className="btn-secondary flex-shrink-0">
        {t('local_admins.generate')}
      </button>
    </div>
  )
}

export default function LocalAdminsPanel() {
  const { t } = useTranslation()
  const { user } = useUser()
  const [data, setData] = useState(null)
  const [form, setForm] = useState({ email: '', name: '', password: '' })
  const [adding, setAdding] = useState(false)
  const [resetting, setResetting] = useState(null) // { id, password }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => api.getLocalAdmins().then(setData).catch((e) => setError(e.message))
  useEffect(() => { void load() }, [])

  // Runs an action then refreshes the list; returns false if it failed
  const run = async (action) => {
    setBusy(true); setError('')
    try {
      await action()
      await load()
      return true
    } catch (e) {
      setError(e.message)
      return false
    } finally {
      setBusy(false)
    }
  }

  // Resetting one's own account ends the current session
  const afterOwnReset = (account) => {
    if (user.local?.id === account.id) window.location.href = '/debug-admin'
  }

  const create = async (e) => {
    e.preventDefault()
    if (await run(() => api.createLocalAdmin(form))) {
      setForm({ email: '', name: '', password: '' }); setAdding(false)
    }
  }

  const remove = (a) => {
    if (window.confirm(t('local_admins.delete_confirm', { email: a.email }))) {
      void run(() => api.deleteLocalAdmin(a.id)).then((ok) => ok && afterOwnReset(a))
    }
  }

  const resetOtp = (a) => {
    if (window.confirm(t('local_admins.reset_otp_confirm', { email: a.email }))) {
      void run(() => api.resetLocalAdminOtp(a.id)).then((ok) => ok && afterOwnReset(a))
    }
  }

  const resetPassword = async (e, account) => {
    e.preventDefault()
    if (await run(() => api.resetLocalAdminPassword(account.id, resetting.password))) {
      setResetting(null); afterOwnReset(account)
    }
  }

  if (!data) return error ? <StatusBanner tone="danger" role="alert">{error}</StatusBanner> : <p className="hint">{t('common.loading')}</p>

  const date = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const onlyOne = data.admins.length <= 1

  return (
    <div className="space-y-5">
      <p className="text-sm text-text-muted">{t('local_admins.intro')}</p>
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}

      <section className="space-y-3">
        {data.admins.map((a) => (
          <div key={a.id} className="card !p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm truncate">
                  <span className="tech text-[13px]">{a.email}</span>
                  {user.local?.id === a.id && <span className="ml-2 text-[13px] font-normal text-text-muted">({t('local_admins.you')})</span>}
                </p>
                <p className="text-[13px] text-text-muted">
                  {a.name && `${a.name} · `}
                  {a.last_login_at ? t('local_admins.last_login', { date: date(a.last_login_at) }) : t('local_admins.never')}
                  {a.totp_enabled && ` · ${t('local_admins.codes_left', { count: a.recovery_codes_left })}`}
                </p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  <StatusPill tone={a.totp_enabled ? 'success' : 'warning'}>
                    {a.totp_enabled ? t('local_admins.otp_on') : t('local_admins.otp_pending')}
                  </StatusPill>
                  {a.must_change_password && <StatusPill tone="warning">{t('local_admins.temporary_password')}</StatusPill>}
                  {a.locked && <StatusPill tone="danger" icon="lock">{t('local_admins.locked_until', { date: date(a.locked_until) })}</StatusPill>}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {a.locked && <button disabled={busy} onClick={() => run(() => api.unlockLocalAdmin(a.id))} className={smallButton}>{t('local_admins.unlock')}</button>}
                <button disabled={busy} onClick={() => setResetting({ id: a.id, password: '' })} className={smallButton}>{t('local_admins.reset_password')}</button>
                {a.totp_enabled && <button disabled={busy} onClick={() => resetOtp(a)} className={smallButton}>{t('local_admins.reset_otp')}</button>}
                <button disabled={busy || onlyOne} title={onlyOne ? t('local_admins.last_one') : undefined} onClick={() => remove(a)}
                  className="btn-danger btn-sm">{t('common.delete')}</button>
              </div>
            </div>
            {resetting?.id === a.id && (
              <form onSubmit={(e) => resetPassword(e, a)} className="mt-4 pt-4 border-t border-border space-y-3">
                <label htmlFor={`reset_password_${a.id}`} className={labelClass}>{t('local_admins.temporary_label', { count: MIN_PASSWORD })}</label>
                <PasswordInput id={`reset_password_${a.id}`} value={resetting.password} onChange={(password) => setResetting({ id: a.id, password })} />
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className="btn-secondary">{t('common.apply')}</button>
                  <button type="button" onClick={() => setResetting(null)} className="btn-secondary">{t('common.cancel')}</button>
                </div>
              </form>
            )}
          </div>
        ))}

        {adding ? (
          <form onSubmit={create} className="card space-y-4">
            <div>
              <label htmlFor="new_admin_email" className={labelClass}>Email</label>
              <input id="new_admin_email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" className={inputClass} />
            </div>
            <div>
              <label htmlFor="new_admin_name" className={labelClass}>{t('local_admins.name')}</label>
              <input id="new_admin_name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label htmlFor="new_admin_password" className={labelClass}>{t('local_admins.temporary_label', { count: MIN_PASSWORD })}</label>
              <PasswordInput id="new_admin_password" value={form.password} onChange={(password) => setForm({ ...form, password })} />
              <p className="hint mt-1.5">{t('local_admins.temporary_hint')}</p>
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className={primaryButton}>{t('common.create')}</button>
              <button type="button" onClick={() => setAdding(false)} className="btn-secondary">{t('common.cancel')}</button>
            </div>
          </form>
        ) : (
          <button onClick={() => setAdding(true)} className={primaryButton}>{t('common.add')}</button>
        )}
      </section>

      <PolicyForm policy={data.policy} limits={data.limits} busy={busy} onSave={(policy) => run(() => api.setLocalAdminPolicy(policy))} />
    </div>
  )
}

function PolicyForm({ policy, limits, busy, onSave }) {
  const { t } = useTranslation()
  const [form, setForm] = useState(policy)
  const [saved, setSaved] = useState(false)
  const set = (key, value) => { setForm((f) => ({ ...f, [key]: value })); setSaved(false) }

  const submit = async (e) => {
    e.preventDefault()
    setSaved(await onSave({ ...form, maxAttempts: Number(form.maxAttempts), lockMinutes: Number(form.lockMinutes) }))
  }

  const number = (key, label) => (
    <div>
      <label htmlFor={`policy_${key}`} className={labelClass}>{label} ({limits[key][0]}–{limits[key][1]})</label>
      <input id={`policy_${key}`} type="number" required min={limits[key][0]} max={limits[key][1]} value={form[key]} disabled={!form.enabled}
        onChange={(e) => set(key, e.target.value)} className={`${inputClass} !w-40`} />
    </div>
  )

  return (
    <form onSubmit={submit} className="card space-y-4">
      <h2 className="card-title">{t('local_admins.policy.title')}</h2>
      <label className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
        {t('local_admins.policy.enabled')}
      </label>
      {number('maxAttempts', t('local_admins.policy.max_attempts'))}
      {number('lockMinutes', t('local_admins.policy.lock_minutes'))}
      <p className="hint">{t('local_admins.policy.hint')}</p>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className="btn-secondary">{t('common.save')}</button>
        {saved && <StatusPill tone="success">{t('common.saved')}</StatusPill>}
      </div>
    </form>
  )
}
