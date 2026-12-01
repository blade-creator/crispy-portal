import { useState, useEffect, useId } from 'react'
import { useTranslation } from 'react-i18next'

// Only same-site paths: "?next=//evil.example" or "https://…" would be an open redirect.
function localPath(target) {
  // Browsers drop tabs/newlines in URLs ("/\t/evil" → "//evil"): refuse them and backslashes
  return typeof target === 'string' && /^\/(?![/\\])[^\\\s\x00-\x1f]*$/.test(target) ? target : '/'
}

export const MIN_PASSWORD = 12

const inputClass = 'w-full h-12 px-3.5 bg-surface border border-border-input rounded-control text-[15px] text-navy-800'
const heading = 'text-base font-semibold text-navy-800'
const hintText = 'text-[13px] text-text-muted'
const quietButton = 'w-full min-h-11 text-sm text-navy-600 underline underline-offset-2'

function Field({ label, hint, ...props }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-navy-800 mb-1.5">{label}</label>
      <input id={id} required className={inputClass} {...props} />
      {hint && <p className={`${hintText} mt-1.5`}>{hint}</p>}
    </div>
  )
}

// Local (non-SSO) sign-in of an administrator, used by the login page and by
// /debug-admin. Steps: password → authenticator code, or first-time setup.
export default function LocalLoginForm({ redirectTo, onBack }) {
  const { t } = useTranslation()
  const [step, setStep] = useState('credentials') // credentials | otp | setup | password | codes
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [setup, setSetup] = useState(null)
  const [recoveryCodes, setRecoveryCodes] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const done = () => { window.location.href = localPath(redirectTo) }

  const restart = () => {
    setStep('credentials'); setPassword(''); setCode(''); setNewPassword(''); setConfirmation(''); setSetup(null)
  }

  const call = async (path, body) => {
    const res = await fetch(`/auth/local/${path}`, body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : undefined)
    const data = await res.json().catch(() => ({}))
    if (res.ok) return data
    if (res.status === 429) throw new Error(t('login.rate_limit_error'))
    if (res.status === 440) { restart(); throw new Error(t('login.expired')) }
    if (res.status === 423) { restart(); throw new Error(t('login.locked')) }
    if (res.status === 401) throw new Error(t(path === 'otp' ? 'login.errors.bad_code' : 'login.errors.credentials'))
    if (data.code) throw new Error(t(`login.errors.${data.code}`))
    throw new Error(data.error || t('login.generic_error'))
  }

  useEffect(() => {
    if (step === 'setup' && !setup) call('setup').then(setSetup).catch((e) => setError(e.message))
  }, [step])

  const submit = (action) => async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const checkConfirmation = () => {
    if (newPassword !== confirmation) throw new Error(t('login.password_mismatch'))
  }

  const goTo = (next) => (next === 'done' ? done() : setStep(next))

  const sendCredentials = submit(async () => {
    const data = await call('login', { email, password })
    setCode('')
    goTo(data.next)
  })

  const sendCode = submit(async () => goTo((await call('otp', { code })).next))

  const sendSetup = submit(async () => {
    if (setup.mustChangePassword) checkConfirmation()
    const data = await call('setup', { code, newPassword: setup.mustChangePassword ? newPassword : undefined })
    setRecoveryCodes(data.recoveryCodes)
    setStep('codes')
  })

  const sendPassword = submit(async () => {
    checkConfirmation()
    goTo((await call('password', { newPassword })).next)
  })

  const button = (label, extra = {}) => (
    <button type="submit" disabled={loading}
      className="w-full min-h-12 rounded-control bg-amber-400 text-on-accent text-[15px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
      {...extra}>
      {loading ? t('login.signing_in') : label}
    </button>
  )

  const errorLine = error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>

  const newPasswordFields = (
    <>
      <Field label={t('login.new_password')} hint={t('login.password_rule', { count: MIN_PASSWORD })} type="password"
        value={newPassword} onChange={(e) => setNewPassword(e.target.value)} minLength={MIN_PASSWORD} autoComplete="new-password" />
      <Field label={t('login.confirm_password')} type="password"
        value={confirmation} onChange={(e) => setConfirmation(e.target.value)} autoComplete="new-password" />
    </>
  )

  const cancel = (
    <button type="button" onClick={() => { restart(); setError('') }}
      className={quietButton}>
      {t('common.cancel')}
    </button>
  )

  if (step === 'otp') return (
    <form key="otp" onSubmit={sendCode} className="text-left space-y-4">
      <Field label={t('login.code')} hint={t('login.code_hint')} value={code} onChange={(e) => setCode(e.target.value)}
        autoFocus autoComplete="one-time-code" />
      {errorLine}
      {button(t('login.verify'))}
      {cancel}
    </form>
  )

  if (step === 'setup') return (
    <form key="setup" onSubmit={sendSetup} className="text-left space-y-4">
      <p className={heading}>{t('login.setup_title')}</p>
      {setup && (
        <>
          <p className={hintText}>{t('login.setup_scan')}</p>
          <img src={setup.qr} alt="QR code" className="mx-auto rounded-control bg-surface border border-border p-1 w-44 h-44" />
          <p className={hintText}>{t('login.setup_manual')}</p>
          <p className="text-[13px] text-navy-800 font-mono break-all select-all">{setup.secret}</p>
          {setup.mustChangePassword && newPasswordFields}
          <Field label={t('login.code')} value={code} onChange={(e) => setCode(e.target.value)}
            inputMode="numeric" autoComplete="one-time-code" />
        </>
      )}
      {errorLine}
      {setup && button(t('login.activate'))}
      {cancel}
    </form>
  )

  if (step === 'password') return (
    <form key="password" onSubmit={sendPassword} className="text-left space-y-4">
      <p className={heading}>{t('login.choose_password')}</p>
      {newPasswordFields}
      {errorLine}
      {button(t('login.sign_in'))}
      {cancel}
    </form>
  )

  if (step === 'codes') return (
    <form key="codes" onSubmit={(e) => { e.preventDefault(); done() }} className="text-left space-y-4">
      <p className={heading}>{t('login.codes_title')}</p>
      <p className="text-sm text-navy-800">{t('login.codes_hint')}</p>
      <ul className="grid grid-cols-2 gap-1 p-3 bg-surface border border-border rounded-control font-mono text-sm text-navy-800 select-all">
        {recoveryCodes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <button type="button" onClick={() => downloadCodes(email, recoveryCodes)}
        className="w-full min-h-11 rounded-control bg-surface border-[1.5px] border-navy-800 text-navy-800 text-sm font-semibold">
        {t('login.codes_download')}
      </button>
      <label className="flex items-center gap-2 min-h-11 text-sm text-navy-800">
        <input type="checkbox" required className="accent-navy-800" />
        {t('login.codes_saved')}
      </label>
      {button(t('login.continue'))}
    </form>
  )

  return (
    <form key="credentials" onSubmit={sendCredentials} className="text-left space-y-4">
      <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
      <Field label={t('login.password')} type="password" value={password} onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password" />
      {errorLine}
      {button(t('login.sign_in'))}
      {onBack && (
        <button type="button" onClick={onBack} className={quietButton}>
          {t('login.back_to_sso')}
        </button>
      )}
    </form>
  )
}

function downloadCodes(email, codes) {
  const url = URL.createObjectURL(new Blob([`Crispy Portal — ${email}\n\n${codes.join('\n')}\n`], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'crispy-portal-recovery-codes.txt'
  a.click()
  URL.revokeObjectURL(url)
}
