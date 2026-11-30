import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import LocalLoginForm from '../components/LocalLoginForm'

export default function DebugAdmin() {
  const { t } = useTranslation()
  const { settings } = useSettings()
  const bgStyle = settings.site_bg_type === 'image' && settings.site_bg_image_path
    ? { backgroundImage: `url(${settings.site_bg_image_path})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { backgroundColor: settings.site_bg_color || '#0f172a' }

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

        <LocalLoginForm accent="#dc2626" redirectTo="/admin" />

        <a href="/login" className="block text-center text-xs text-slate-600 hover:text-slate-400 mt-5 transition-colors">
          {t('debug.back_to_login')}
        </a>
      </div>
    </div>
  )
}
