import { useState, useEffect } from 'react'
import { api } from '../api'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import FileInput from './FileInput'
import Banner from './Banner'
import LoginPanel from './LoginPanel'
import Wordmark, { LogoMark } from './Logo'
import { DESIGN_DEFAULTS, applyBrand, categoryTint, customisation, pageBackground } from '../lib/theme'
import { monogram } from '../lib/monogram'

const card = 'bg-surface border border-border rounded-card p-5 space-y-4'
const title = 'text-base font-semibold text-navy-800'
const labelClass = 'block text-sm font-medium text-navy-800 mb-1.5'
const field = 'w-full h-12 px-3.5 bg-surface border border-border-input rounded-control text-sm text-navy-800 placeholder:text-text-muted'
const hint = 'text-[13px] text-text-muted'
const secondary = 'min-h-11 px-4 rounded-control bg-surface border-[1.5px] border-navy-800 text-navy-800 text-sm font-semibold'

// The form starts from the stored settings: it waits until they are loaded
export default function AppearanceForm() {
  const { t } = useTranslation()
  const { settings } = useSettings()
  if (!Object.keys(settings).length) return <p className="text-sm text-text-muted" role="status">{t('common.loading')}</p>
  return <Form />
}

function Form() {
  const { t } = useTranslation()
  const { settings, reload } = useSettings()
  const current = customisation(settings)
  const [form, setForm] = useState({
    site_title: settings.site_title || '',
    site_logo_path: settings.site_logo_path || '',
    tile_logo_size: current.logoSize,
    // '' = design colour
    site_structure_color: current.structure || '',
    site_accent_color: current.accent || '',
    bg_type: current.backgroundImage ? 'image' : current.background ? 'color' : 'default',
    site_bg_color: current.background || '',
    home_banner_hidden: settings.home_banner_hidden === '1',
    home_banner_title: settings.home_banner_title || '',
    home_banner_text: settings.home_banner_text || '',
    login_btn_text: settings.login_btn_text || '',
    login_subtitle: settings.login_subtitle || '',
    login_image_path: settings.login_image_path || '',
    login_image_text: settings.login_image_text !== '0',
  })
  const [logoFile, setLogoFile] = useState(null)
  const [bgFile, setBgFile] = useState(null)
  // Picture of the sign-in page, chosen but not sent yet: { file, url } (url: its content, to show it)
  const [loginFile, setLoginFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState(null)   // { error, text }

  // Kept once read: what the preview shows is what will be saved
  const chooseLoginImage = (file) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => { setLoginFile({ file, url: reader.result }); setMsg(null) }
    reader.onerror = () => setMsg({ error: true, text: t('errors.image_unreadable') })
    reader.readAsDataURL(file)
  }

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); setMsg(null) }

  // The settings as they will be stored (also feeds the preview)
  const values = () => {
    const { bg_type: type, ...rest } = form
    return {
      ...rest,
      tile_logo_size: String(form.tile_logo_size),
      home_banner_hidden: form.home_banner_hidden ? '1' : '0',
      login_image_text: form.login_image_text ? '1' : '0',
      site_bg_type: type === 'image' ? 'image' : 'color',
      site_bg_color: type === 'color' ? form.site_bg_color || DESIGN_DEFAULTS.background : '',
    }
  }

  const save = async (e) => {
    e.preventDefault()
    setLoading(true)
    setMsg(null)
    try {
      const data = values()
      // A picture not yet uploaded cannot be selected
      if (data.site_bg_type === 'image' && !settings.site_bg_image_path) data.site_bg_type = 'color'
      await api.updateSettings(data)
      if (logoFile) {
        const fd = new FormData(); fd.append('logo', logoFile)
        const { path } = await api.uploadLogo(fd)
        setForm((f) => ({ ...f, site_logo_path: path }))
        setLogoFile(null)
      }
      if (form.bg_type === 'image' && bgFile) {
        const fd = new FormData(); fd.append('background', bgFile)
        await api.uploadBackground(fd)
        setBgFile(null)
      }
      if (loginFile) {
        const fd = new FormData(); fd.append('image', loginFile.file)
        const { path } = await api.uploadLoginImage(fd)
        setForm((f) => ({ ...f, login_image_path: path }))
        setLoginFile(null)
      }
      await reload()
      setMsg({ text: t('common.saved') })
    } catch (err) {
      setMsg({ error: true, text: t('common.error_prefix', { msg: err.message }) })
    } finally {
      setLoading(false)
    }
  }

  const draft = { ...settings, ...values() }
  const loginImage = loginFile?.url || form.login_image_path

  // The whole screen shows the brand colours being edited; leaving restores them
  useEffect(() => {
    applyBrand(draft)
    return () => applyBrand(settings)
  }, [draft.site_structure_color, draft.site_accent_color, settings])

  const color = (key, label, fallback, help) => (
    <div>
      <label htmlFor={key} className={labelClass}>{label}</label>
      <div className="flex items-center gap-3">
        <input id={key} type="color" value={form[key] || fallback} onChange={(e) => set(key, e.target.value)}
          className="w-12 h-12 p-1 bg-surface border border-border-input rounded-control cursor-pointer" />
        <span className="font-mono text-[13px] text-navy-800">{form[key] || fallback}</span>
        {form[key] && <button type="button" onClick={() => set(key, '')} className={`${secondary} ml-auto`}>{t('appearance.look.reset')}</button>}
      </div>
      {help && <p className={`${hint} mt-1.5`}>{help}</p>}
    </div>
  )

  const text = (key, label, max, placeholder) => (
    <div>
      <label htmlFor={key} className={labelClass}>{label}</label>
      <input id={key} type="text" maxLength={max} value={form[key]} placeholder={placeholder}
        onChange={(e) => set(key, e.target.value)} className={field} />
    </div>
  )

  const range = (key, label, min, max, step, unit) => (
    <div>
      <div className="flex justify-between">
        <label htmlFor={key} className={labelClass}>{label}</label>
        <span className="font-mono text-[13px] text-navy-800">{form[key]}{unit}</span>
      </div>
      <input id={key} type="range" min={min} max={max} step={step} value={form[key]}
        onChange={(e) => set(key, e.target.value)} className="w-full h-11 accent-navy-800" />
    </div>
  )

  return (
    <form onSubmit={save} className="space-y-5">
      <Preview draft={draft} />

      <section className={card}>
        <h2 className={title}>{t('appearance.look.identity')}</h2>
        {text('site_title', t('appearance.look.title'), 60, 'Crispy Portal')}
        <div>
          <p className={labelClass}>{t('appearance.look.logo')}</p>
          <div className="flex flex-wrap items-center gap-3">
            <LogoMark src={form.site_logo_path} size={44} />
            <div>
              <FileInput accept="image/*" onChange={(e) => setLogoFile(e.target.files[0] || null)} />
            </div>
            {form.site_logo_path && (
              <button type="button" onClick={() => set('site_logo_path', '')} className={secondary}>{t('appearance.look.remove_logo')}</button>
            )}
          </div>
        </div>
        {range('tile_logo_size', t('appearance.look.logo_size'), 28, 72, 4, ' px')}
      </section>

      <section className={card}>
        <h2 className={title}>{t('appearance.look.colors')}</h2>
        <div className="grid md:grid-cols-2 gap-5">
          {color('site_structure_color', t('appearance.look.structure'), DESIGN_DEFAULTS.structure, t('appearance.look.structure_hint'))}
          {color('site_accent_color', t('appearance.look.accent'), DESIGN_DEFAULTS.accent, t('appearance.look.accent_hint'))}
        </div>
      </section>

      <section className={card}>
        <fieldset>
          <legend className={`${title} mb-3`}>{t('appearance.look.background')}</legend>
          <div className="flex flex-wrap gap-x-6">
            {['default', 'color', 'image'].map((type) => (
              <label key={type} className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
                <input type="radio" name="bg_type" className="accent-navy-800" checked={form.bg_type === type} onChange={() => set('bg_type', type)} />
                {t(`appearance.look.bg_${type}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {form.bg_type === 'color' && color('site_bg_color', t('appearance.look.bg_color'), DESIGN_DEFAULTS.background)}
        {form.bg_type === 'image' && (
          <div className="space-y-3">
            {settings.site_bg_image_path && <img src={settings.site_bg_image_path} alt="" className="h-20 w-auto rounded-control border border-border" />}
            <div><FileInput accept="image/*" onChange={(e) => setBgFile(e.target.files[0] || null)} /></div>
          </div>
        )}
        <p className={hint}>{t('appearance.look.bg_hint')}</p>
      </section>

      <section className={card}>
        <h2 className={title}>{t('appearance.look.banner')}</h2>
        {text('home_banner_title', t('appearance.look.banner_title'), 80, t('home.banner_title'))}
        <label className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
          <input type="checkbox" className="accent-navy-800" checked={!form.home_banner_hidden} onChange={(e) => set('home_banner_hidden', !e.target.checked)} />
          {t('appearance.look.banner_show')}
        </label>
        {!form.home_banner_hidden && text('home_banner_text', t('appearance.look.banner_text'), 200, t('home.banner_text'))}
        <p className={hint}>{t('appearance.look.banner_hint')}</p>
      </section>

      <section className={card}>
        <h2 className={title}>{t('appearance.look.login')}</h2>
        <p className={hint}>{t('appearance.look.login_hint')}</p>
        {text('login_subtitle', t('appearance.login_page.subtitle'), 120, t('login.subtitle_default'))}
        {text('login_btn_text', t('appearance.login_page.btn_text'), 60, t('login.sso_btn_default'))}
        <div>
          <p className={labelClass}>{t('appearance.login_page.image')}</p>
          <div className="flex flex-wrap items-center gap-3">
            {/* key: a new picker once the picture is sent or removed */}
            <FileInput key={loginFile ? 'chosen' : form.login_image_path} accept="image/*" showName={false}
              onChange={(e) => chooseLoginImage(e.target.files[0])} />
            {loginImage && (
              <button type="button" onClick={() => { setLoginFile(null); set('login_image_path', '') }} className={secondary}>
                {t('appearance.login_page.remove_image')}
              </button>
            )}
          </div>
          <p className={`${hint} mt-1.5`}>{t('appearance.login_page.image_hint')}</p>
        </div>
        {loginImage && (
          <label className="flex items-center gap-2 min-h-11 text-sm cursor-pointer">
            <input type="checkbox" className="accent-navy-800" checked={form.login_image_text} onChange={(e) => set('login_image_text', e.target.checked)} />
            {t('appearance.login_page.image_text')}
          </label>
        )}
        <LoginPreview draft={draft} image={loginImage} />
      </section>

      {msg && <p role="status" className={`text-sm font-medium ${msg.error ? 'text-danger' : 'text-success'}`}>{msg.text}</p>}

      <button type="submit" disabled={loading}
        className="min-h-12 px-6 rounded-control bg-amber-400 text-on-accent text-sm font-semibold disabled:opacity-50">
        {loading ? t('common.saving') : t('common.save')}
      </button>
    </form>
  )
}

// Reduced view of the sign-in page, with the proportions of a usual screen: the
// picture is cut as it will be
function LoginPreview({ draft, image }) {
  const { t } = useTranslation()
  return (
    <div>
      <p className={labelClass}>{t('appearance.look.preview')}</p>
      <div className="grid grid-cols-2 w-full aspect-video min-h-72 max-w-3xl rounded-control border border-border overflow-hidden" aria-hidden="true">
        <div className="flex flex-col bg-cream-50 p-4 sm:p-6 min-w-0">
          <Wordmark onLight />
          <div className="flex-1 flex flex-col justify-center py-4">
            <p className="font-serif font-semibold text-lg text-navy-800">{t('login.welcome')}</p>
            <p className="text-[11px] text-text-muted mt-1 break-words">{draft.login_subtitle || t('login.subtitle_default')}</p>
            <p className="mt-3 px-3 py-2 rounded-control bg-amber-400 text-on-accent text-[11px] font-semibold text-center break-words">
              {draft.login_btn_text || t('login.sso_btn_default')}
            </p>
          </div>
        </div>
        <LoginPanel preview image={image} showText={draft.login_image_text !== '0'} title={draft.home_banner_title} className="flex min-w-0" />
      </div>
    </div>
  )
}

// Reduced view of the home page with the settings being edited
function Preview({ draft }) {
  const { t } = useTranslation()
  const look = customisation(draft)
  const background = pageBackground(draft)
  const samples = ['Grafana', 'Proxmox VE', 'GitLab']

  return (
    <section className={card}>
      <h2 className={title}>{t('appearance.look.preview')}</h2>
      <div className="rounded-control border border-border bg-cream-50 p-4 space-y-3" aria-hidden="true"
        style={{ ...background.style, backgroundAttachment: undefined }}>
        {draft.home_banner_hidden !== '1' && (
          <Banner preview title={draft.home_banner_title} text={draft.home_banner_text} />
        )}
        <div className={`grid sm:grid-cols-3 gap-3 ${background.needsPanel ? 'bg-cream-50 rounded-card p-3' : ''}`}>
          {samples.map((name, i) => (
            <div key={name} className="flex items-center gap-3 p-3 bg-surface border border-border rounded-card">
              <span className="rounded-control flex items-center justify-center text-sm font-semibold flex-shrink-0"
                style={{ width: look.logoSize, height: look.logoSize, ...categoryTint(null, i) }}>
                {monogram(name)}
              </span>
              <span className="text-sm font-semibold text-navy-800 truncate">{name}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
