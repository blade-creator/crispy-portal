import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

export default function LanguageButton({ className = '' }) {
  const { t } = useTranslation()
  const french = i18n.language?.startsWith('fr')
  return (
    <button type="button" onClick={() => i18n.changeLanguage(french ? 'en' : 'fr')}
      aria-label={french ? t('shell.to_english') : t('shell.to_french')}
      className={`w-11 h-11 flex-shrink-0 flex items-center justify-center rounded-control border border-border bg-surface text-xs font-semibold text-navy-800 hover:border-navy-800 ${className}`}>
      {french ? 'EN' : 'FR'}
    </button>
  )
}
