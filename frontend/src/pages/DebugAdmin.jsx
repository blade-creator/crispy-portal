import { useTranslation } from 'react-i18next'
import LocalLoginForm from '../components/LocalLoginForm'
import LanguageButton from '../components/LanguageButton'
import SessionEnded from '../components/SessionEnded'
import Wordmark from '../components/Logo'

// Rescue sign-in of the local administrators
export default function DebugAdmin() {
  const { t } = useTranslation()

  return (
    <div className="min-h-screen bg-cream-50 flex flex-col px-6 py-8">
      <div className="flex items-center justify-between gap-4 w-full max-w-[25rem] mx-auto">
        <Wordmark onLight />
        <LanguageButton />
      </div>

      <main className="flex-1 flex flex-col justify-center w-full max-w-[25rem] mx-auto py-8">
        <h1 className="font-serif font-semibold text-3xl leading-tight text-navy-800">{t('debug.title')}</h1>
        <SessionEnded />
        <div className="mt-4 mb-6 px-4 py-3 bg-surface border border-danger border-l-4 rounded-control">
          <p className="text-sm font-semibold text-danger">{t('debug.warning_title')}</p>
          <p className="text-[13px] text-navy-800 mt-0.5">{t('debug.warning_desc')}</p>
        </div>

        <LocalLoginForm redirectTo={new URLSearchParams(window.location.search).get('next') || '/admin'} />

        {/* A full page load, as before */}
        <a href="/login" className="block text-center text-sm text-navy-600 underline underline-offset-2 mt-5 py-2">
          {t('debug.back_to_login')}
        </a>
      </main>
    </div>
  )
}
