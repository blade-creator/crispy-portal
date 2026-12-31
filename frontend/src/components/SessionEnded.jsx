import { useTranslation } from 'react-i18next'
import { StatusBanner } from './Status'

// Says why an administrator is back on the sign-in page (address written by api.js)
export default function SessionEnded() {
  const { t } = useTranslation()
  const reason = new URLSearchParams(window.location.search).get('ended')
  if (reason !== 'idle' && reason !== 'max') return null
  return <StatusBanner tone="neutral" role="status" className="mt-6">{t(`session.ended_${reason}`)}</StatusBanner>
}
