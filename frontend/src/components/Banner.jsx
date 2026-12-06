import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useUser, useSettings } from '../App'
import Illustration from './Illustration'
import { showsAdmin } from '../lib/admin-rights'

// Welcome banner. Title and text can be replaced in the Appearance screen.
export default function Banner({ title, text, preview = false }) {
  const { t } = useTranslation()
  const { user } = useUser()
  const { settings } = useSettings()
  const heading = (preview ? title : settings.home_banner_title) || t('home.banner_title')
  const body = (preview ? text : settings.home_banner_text) || t('home.banner_text')

  return (
    <section className="on-structure bg-navy-800 rounded-banner px-6 py-8 lg:px-11 flex items-center justify-between gap-10">
      <div className="max-w-[35rem] min-w-0">
        <p className="font-mono text-[11px] tracking-[0.18em] uppercase text-on-structure-accent">SSO · SAML 2.0 · OpenID Connect</p>
        <h1 className="font-serif font-semibold text-3xl lg:text-4xl leading-[1.15] text-on-structure mt-3 break-words">{heading}</h1>
        <p className="text-[15px] leading-6 text-on-structure-soft mt-4 break-words">{body}</p>
        {showsAdmin(user) && !preview && (
          <Link to="/admin?tab=apps"
            className="inline-flex items-center min-h-11 px-5 mt-6 rounded-control bg-amber-400 text-on-accent text-sm font-semibold hover:opacity-90">
            {t('home.add_app')}
          </Link>
        )}
      </div>
      <Illustration className="hidden xl:block w-70 flex-shrink-0 mr-8" />
    </section>
  )
}
