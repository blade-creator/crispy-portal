import { useState } from 'react'
import { useTranslation } from 'react-i18next'

// Only same-site paths: "?next=//evil.example" or "https://…" would be an open redirect.
function localPath(target) {
  // Browsers drop tabs/newlines in URLs ("/\t/evil" → "//evil"): refuse them and backslashes
  return typeof target === 'string' && /^\/(?![/\\])[^\\\s\x00-\x1f]*$/.test(target) ? target : '/'
}

// Local (non-SSO) login form, used by the login page and by /debug-admin.
export default function LocalLoginForm({ accent, redirectTo, onBack }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/auth/local/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      if (!res.ok) {
        if (res.status === 429) throw new Error(t('login.rate_limit_error'))
        const d = await res.json().catch(() => ({ error: res.statusText }))
        throw new Error(d.error || t('login.generic_error'))
      }
      window.location.href = localPath(redirectTo)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const inputClass = 'w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500'

  return (
    <form onSubmit={submit} className="text-left space-y-4">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
        <input type="email" value={email} onChange={e => setEmail(e.target.value)} required
          autoComplete="username" className={inputClass} />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('login.password')}</label>
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} required
          autoComplete="current-password" className={inputClass} />
      </div>
      {error && <p className="text-red-400 text-xs">{error}</p>}
      <button
        type="submit"
        disabled={loading}
        className="w-full py-2.5 rounded-lg font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
        style={{ backgroundColor: accent }}
      >
        {loading ? t('login.signing_in') : t('login.sign_in')}
      </button>
      {onBack && (
        <button type="button" onClick={onBack} className="w-full text-xs text-slate-500 hover:text-slate-400 transition-colors">
          {t('login.back_to_sso')}
        </button>
      )}
    </form>
  )
}
