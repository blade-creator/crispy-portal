import { useState, useEffect } from 'react'
import { api } from '../api'
import { useUser } from '../App'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'
import { MIN_PASSWORD } from './LocalLoginForm'

const inputClass = 'w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500'
const smallButton = 'px-3 py-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-xs text-slate-300 hover:text-white transition-colors'
const primaryButton = 'px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors'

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

function PasswordInput({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-2">
      <input value={value} onChange={(e) => onChange(e.target.value)} required minLength={MIN_PASSWORD}
        autoComplete="off" className={`${inputClass} font-mono`} />
      <button type="button" onClick={() => onChange(temporaryPassword())} className={`${smallButton} flex-shrink-0`}>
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
  useEffect(() => { load() }, [])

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
      run(() => api.deleteLocalAdmin(a.id)).then((ok) => ok && afterOwnReset(a))
    }
  }

  const resetOtp = (a) => {
    if (window.confirm(t('local_admins.reset_otp_confirm', { email: a.email }))) {
      run(() => api.resetLocalAdminOtp(a.id)).then((ok) => ok && afterOwnReset(a))
    }
  }

  const resetPassword = async (e, account) => {
    e.preventDefault()
    if (await run(() => api.resetLocalAdminPassword(account.id, resetting.password))) {
      setResetting(null); afterOwnReset(account)
    }
  }

  if (!data) return error ? <p className="text-red-400 text-sm">{error}</p> : <p className="text-slate-500 text-sm">{t('common.loading')}</p>

  const date = (value) => new Date(value).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const onlyOne = data.admins.length <= 1

  return (
    <div className="space-y-8">
      <p className="text-sm text-slate-400">{t('local_admins.intro')}</p>
      {error && <p className="text-red-400 text-sm">{error}</p>}

      <section className="space-y-2">
        {data.admins.map((a) => (
          <div key={a.id} className="p-3 bg-slate-900 border border-slate-800 rounded-xl">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium text-white text-sm truncate">
                  {a.email}
                  {user.local?.id === a.id && <span className="ml-2 text-xs text-slate-500">({t('local_admins.you')})</span>}
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {a.name && `${a.name} · `}
                  {a.last_login_at ? t('local_admins.last_login', { date: date(a.last_login_at) }) : t('local_admins.never')}
                  {a.totp_enabled && ` · ${t('local_admins.codes_left', { count: a.recovery_codes_left })}`}
                </p>
                <div className="flex flex-wrap gap-1 mt-1 text-[11px]">
                  <span className={`px-1.5 py-px rounded ${a.totp_enabled ? 'bg-green-900/40 text-green-300' : 'bg-amber-900/40 text-amber-300'}`}>
                    {a.totp_enabled ? t('local_admins.otp_on') : t('local_admins.otp_pending')}
                  </span>
                  {a.must_change_password && <span className="px-1.5 py-px rounded bg-amber-900/40 text-amber-300">{t('local_admins.temporary_password')}</span>}
                  {a.locked && <span className="px-1.5 py-px rounded bg-red-900/50 text-red-300">{t('local_admins.locked_until', { date: date(a.locked_until) })}</span>}
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                {a.locked && <button disabled={busy} onClick={() => run(() => api.unlockLocalAdmin(a.id))} className={`${smallButton} !bg-red-900/40`}>{t('local_admins.unlock')}</button>}
                <button disabled={busy} onClick={() => setResetting({ id: a.id, password: '' })} className={smallButton}>{t('local_admins.reset_password')}</button>
                {a.totp_enabled && <button disabled={busy} onClick={() => resetOtp(a)} className={smallButton}>{t('local_admins.reset_otp')}</button>}
                <button disabled={busy || onlyOne} title={onlyOne ? t('local_admins.last_one') : undefined} onClick={() => remove(a)}
                  className={`${smallButton} hover:!text-red-400 disabled:opacity-40`}>{t('common.delete')}</button>
              </div>
            </div>
            {resetting?.id === a.id && (
              <form onSubmit={(e) => resetPassword(e, a)} className="mt-3 pt-3 border-t border-slate-800 space-y-2">
                <label className="block text-xs text-slate-400">{t('local_admins.temporary_label', { count: MIN_PASSWORD })}</label>
                <PasswordInput value={resetting.password} onChange={(password) => setResetting({ id: a.id, password })} />
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className={primaryButton}>{t('common.apply')}</button>
                  <button type="button" onClick={() => setResetting(null)} className={smallButton}>{t('common.cancel')}</button>
                </div>
              </form>
            )}
          </div>
        ))}

        {adding ? (
          <form onSubmit={create} className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">{t('local_admins.name')}</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">{t('local_admins.temporary_label', { count: MIN_PASSWORD })}</label>
              <PasswordInput value={form.password} onChange={(password) => setForm({ ...form, password })} />
              <p className="text-xs text-slate-500 mt-1">{t('local_admins.temporary_hint')}</p>
            </div>
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className={primaryButton}>{t('common.create')}</button>
              <button type="button" onClick={() => setAdding(false)} className={smallButton}>{t('common.cancel')}</button>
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
      <label className="block text-xs font-medium text-slate-400 mb-1">{label} ({limits[key][0]}–{limits[key][1]})</label>
      <input type="number" required min={limits[key][0]} max={limits[key][1]} value={form[key]} disabled={!form.enabled}
        onChange={(e) => set(key, e.target.value)} className={`${inputClass} max-w-[10rem] disabled:opacity-50`} />
    </div>
  )

  return (
    <form onSubmit={submit} className="p-4 bg-slate-900 border border-slate-800 rounded-xl space-y-3">
      <h2 className="text-sm font-semibold text-white">{t('local_admins.policy.title')}</h2>
      <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
        <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
        {t('local_admins.policy.enabled')}
      </label>
      {number('maxAttempts', t('local_admins.policy.max_attempts'))}
      {number('lockMinutes', t('local_admins.policy.lock_minutes'))}
      <p className="text-xs text-slate-500">{t('local_admins.policy.hint')}</p>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={busy} className={primaryButton}>{t('common.save')}</button>
        {saved && <span className="text-green-400 text-sm">{t('common.saved')}</span>}
      </div>
    </form>
  )
}
