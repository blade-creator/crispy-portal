import { useTranslation } from 'react-i18next'
import Illustration from './Illustration'

// Right half of the sign-in page: the picture chosen in the Appearance screen,
// or the drawing of the portal. Also used, smaller, by the preview of that
// screen. The text sits on a dark veil: readable whatever the picture.
// className says when it is shown ("flex", "hidden lg:flex").
export default function LoginPanel({ image, showText = true, title, preview = false, className = '' }) {
  const { t } = useTranslation()
  const text = (
    <div className="max-w-[28rem]">
      <p className={`font-serif font-semibold leading-[1.15] text-on-structure break-words ${preview ? 'text-base' : 'text-4xl'}`}>
        {title || t('home.banner_title')}
      </p>
      <ul className={`flex flex-wrap gap-2 ${preview ? 'mt-2' : 'mt-5'}`}>
        {['SAML 2.0', 'OpenID Connect'].map((protocol) => (
          <li key={protocol} className={`font-mono rounded-badge bg-illustration-soft text-on-structure-soft ${preview ? 'text-[9px] px-1.5 py-0.5' : 'text-xs px-2.5 py-1.5'}`}>{protocol}</li>
        ))}
      </ul>
    </div>
  )

  if (!image) {
    return (
      <aside className={`flex-col justify-center bg-navy-800 ${preview ? 'gap-4 px-6 py-4' : 'gap-14 px-16 py-12'} ${className}`}>
        <Illustration className={preview ? 'w-full max-w-36' : 'w-full max-w-[26rem]'} />
        {text}
      </aside>
    )
  }
  return (
    <aside className={`relative overflow-hidden flex-col justify-end bg-navy-800 ${className}`}>
      {/* lazy: phones, where the panel is hidden, do not download it */}
      <img src={image} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
      {showText && <div className={`relative bg-navy-950/80 ${preview ? 'px-6 py-4' : 'px-16 py-10'}`}>{text}</div>}
    </aside>
  )
}
