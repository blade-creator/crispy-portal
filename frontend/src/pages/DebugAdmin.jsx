import { useState } from 'react'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'

export default function DebugAdmin() {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const accent = settings.site_accent_color || '#6366f1'
  const bgStyle = settings.site_bg_type === 'image' && settings.site_bg_image_path
    ? { backgroundImage: `url(${settings.site_bg_image_path})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { backgroundColor: settings.site_bg_color || '#0f172a' }

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async (e) => {
    e.preventDefault()
    setLoading(true); setError('')
    try {
      const res = await fetch('/auth/local/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      if (!res.ok) {
        if (res.status === 429) {
          throw new Error(t('debug.rate_limit_error'))
        }
        const d = await res.json().catch(() => ({ error: res.statusText }))
        throw new Error(d.error || t('debug.wrong_credentials'))
      }
      window.location.href = '/admin'
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center" style={bgStyle}>
      <div className="bg-slate-900/90 backdrop-blur-sm border border-red-800/40 rounded-2xl p-10 max-w-sm w-full mx-4 shadow-2xl">

        <div className="flex items-start gap-2 bg-red-900/30 border border-red-700/40 rounded-lg px-3 py-2.5 mb-6">
          <span className="text-red-400 text-base flex-shrink-0 mt-0.5">⚠</span>
          <div>
            <p className="text-xs font-semibold text-red-400">{t('debug.warning_title')}</p>
            <p className="text-xs text-red-300/70 mt-0.5">{t('debug.warning_desc')}</p>
          </div>
        </div>

        {settings.site_logo_path && (
          <img src={settings.site_logo_path} alt="logo" className="h-10 w-auto mx-auto mb-4 object-contain opacity-60" />
        )}
        <h1 className="text-lg font-bold text-white mb-6 text-center">{t('debug.title')}</h1>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required autoComplete="username"
              className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-red-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">{t('debug.password')}</label>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} required autoComplete="current-password"
              className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-red-500" />
          </div>
          {error && <p className="text-red-400 text-xs">{error}</p>}
          <button type="submit" disabled={loading}
            className="w-full py-2.5 rounded-xl font-semibold text-white transition-all hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: '#dc2626' }}>
            {loading ? t('debug.submitting') : t('debug.submit')}
          </button>
        </form>

        <a href="/login" className="block text-center text-xs text-slate-600 hover:text-slate-400 mt-5 transition-colors">
          {t('debug.back_to_login')}
        </a>
      </div>
    </div>
  )
}
