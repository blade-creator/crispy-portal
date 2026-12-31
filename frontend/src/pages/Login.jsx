import { useState, useEffect } from 'react'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import LocalLoginForm from '../components/LocalLoginForm'
import LanguageButton from '../components/LanguageButton'
import LoginPanel from '../components/LoginPanel'
import SessionEnded from '../components/SessionEnded'
import Icon from '../components/Icons'
import Wordmark from '../components/Logo'
import { ssoSignInUrl } from '../lib/admin-rights'

export default function Login() {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const authMode = settings.auth_mode || 'oidc'
  const btnText = settings.login_btn_text || t('login.sso_btn_default')
  const subtitle = settings.login_subtitle || t('login.subtitle_default')

  const [localAvailable, setLocalAvailable] = useState(false)
  const [ssoConfigured, setSsoConfigured] = useState(false)
  const [showLocal, setShowLocal] = useState(false)

  useEffect(() => {
    fetch('/auth/local/available').then(r => r.json()).then(d => {
      setLocalAvailable(d.available)
      setSsoConfigured(d.sso_configured)
    }).catch(() => {})
  }, [])

  return (
    <div className="min-h-screen bg-cream-50 grid lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12 lg:px-16">
        <div className="flex items-center justify-between gap-4">
          <Wordmark onLight />
          <LanguageButton />
        </div>

        <main className="flex-1 flex flex-col justify-center w-full max-w-[25rem] mx-auto lg:mx-0 py-10">
          <h1 className="font-serif font-semibold text-4xl lg:text-[40px] leading-tight text-navy-800">{t('login.welcome')}</h1>
          <p className="text-[15px] leading-6 text-text-muted mt-3 break-words">{subtitle}</p>
          <SessionEnded />

          <div className="mt-8">
            {!showLocal ? (
              <>
                <a href={ssoSignInUrl(authMode, new URLSearchParams(window.location.search).get('next'))}
                  className="flex items-center justify-center gap-2.5 w-full min-h-12 px-4 py-3 rounded-control bg-amber-400 text-on-accent text-[15px] font-semibold text-center hover:opacity-90">
                  <Icon name="key" />
                  {btnText}
                </a>

                {localAvailable && !ssoConfigured && (
                  <button type="button" onClick={() => setShowLocal(true)}
                    className="mt-3 w-full min-h-11 text-sm text-navy-600 underline underline-offset-2">
                    {t('login.initial_setup')}
                  </button>
                )}
              </>
            ) : (
              <LocalLoginForm
                redirectTo={new URLSearchParams(window.location.search).get('next') || '/'}
                onBack={() => setShowLocal(false)}
              />
            )}
          </div>
        </main>

        <footer className="text-[13px] text-text-muted">
          {settings.site_title && settings.site_title !== 'Crispy Portal' ? settings.site_title : 'Crispy Portal · Crunch your SSO'}
        </footer>
      </div>

      {/* Presentation panel, left out on small screens */}
      <LoginPanel image={settings.login_image_path} showText={settings.login_image_text !== '0'}
        title={settings.home_banner_title} className="hidden lg:flex" />
    </div>
  )
}
