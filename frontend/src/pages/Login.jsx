import { useState, useEffect } from 'react'
import { useSettings } from '../App'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

export default function Login() {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const title = settings.site_title || 'Crispy Portal'
  const accent = settings.site_accent_color || '#6366f1'
  const authMode = settings.auth_mode || 'oidc'
  const titleColor = settings.login_title_color || '#ffffff'
  const cardBgColor = settings.login_card_bg_color || '#0f172a'
  const cardBgOpacity = settings.login_card_bg_opacity ?? '80'
  const cardBorderColor = settings.login_card_border_color || '#334155'
  const btnColor = settings.login_btn_color || accent
  const btnText = settings.login_btn_text || t('login.sso_btn_default')
  const subtitle = settings.login_subtitle || t('login.subtitle_default')
  const lang = i18n.language?.startsWith('fr') ? 'fr' : 'en'

  function hexRgba(hex, opacityPct) {
    const h = (hex || '#0f172a').replace('#', '')
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    return `rgba(${r},${g},${b},${(parseInt(opacityPct) || 80) / 100})`
  }

  const [localAvailable, setLocalAvailable] = useState(false)
  const [ssoConfigured, setSsoConfigured] = useState(false)
  const [showLocal, setShowLocal] = useState(false)

  useEffect(() => {
    fetch('/auth/local/available').then(r => r.json()).then(d => {
      setLocalAvailable(d.available)
      setSsoConfigured(d.sso_configured)
    }).catch(() => {})
  }, [])

  const bgColor = settings.site_bg_color || '#0f172a'
  const bgStyle = settings.site_bg_type === 'image' && settings.site_bg_image_path
    ? { backgroundColor: bgColor, backgroundImage: `url(${settings.site_bg_image_path})`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundRepeat: 'no-repeat' }
    : { backgroundColor: bgColor }

  return (
    <div className="min-h-screen flex items-center justify-center bg-transition" style={bgStyle}>
      <div className="backdrop-blur-sm rounded-xl p-10 max-w-sm w-full mx-4 shadow-2xl text-center" style={{ backgroundColor: hexRgba(cardBgColor, cardBgOpacity), border: `1px solid ${cardBorderColor}` }}>
        {settings.site_logo_path && (
          <img src={settings.site_logo_path} alt="logo" className="h-16 w-auto mx-auto mb-6 object-contain" />
        )}
        <h1 className="text-2xl font-bold mb-2" style={{ color: titleColor }}>{title}</h1>
        {subtitle && <p className="text-slate-400 text-sm mb-8">{subtitle}</p>}

        {!showLocal ? (
          <>
            <a
              href={`/auth/${authMode}/login`}
              className="block w-full py-3 px-6 rounded-lg font-semibold text-white transition-opacity hover:opacity-90 active:opacity-80"
              style={{ backgroundColor: btnColor }}
            >
              {btnText}
            </a>

            {localAvailable && !ssoConfigured && (
              <button
                onClick={() => setShowLocal(true)}
                className="mt-4 text-xs text-slate-500 hover:text-slate-400 transition-colors underline underline-offset-2"
              >
                {t('login.initial_setup')}
              </button>
            )}
          </>
        ) : (
          <LocalLoginForm accent={accent} onBack={() => setShowLocal(false)} />
        )}

        <button
          onClick={() => i18n.changeLanguage(lang === 'fr' ? 'en' : 'fr')}
          className="mt-6 text-xs text-slate-600 hover:text-slate-400 transition-colors"
        >
          {lang === 'fr' ? 'EN' : 'FR'}
        </button>
      </div>
    </div>
  )
}

function LocalLoginForm({ accent, onBack }) {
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
        if (res.status === 429) {
          throw new Error(t('login.rate_limit_error'))
        }
        const d = await res.json().catch(() => ({ error: res.statusText }))
        throw new Error(d.error || t('login.generic_error'))
      }
      const next = new URLSearchParams(window.location.search).get('next') || '/'
      window.location.href = next
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit} className="text-left space-y-4">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
        <input
          type="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          required
          className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('login.password')}</label>
        <input
          type="password"
          value={password}
          onChange={e => setPassword(e.target.value)}
          required
          className="w-full bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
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
      <button type="button" onClick={onBack} className="w-full text-xs text-slate-500 hover:text-slate-400 transition-colors">
        {t('login.back_to_sso')}
      </button>
    </form>
  )
}
