import { useState } from 'react'
import { api } from '../api'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'

function hexRgba(hex, opacityPct) {
  const h = (hex || '#1e293b').replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${(parseInt(opacityPct) || 50) / 100})`
}

export default function AppearanceForm() {
  const { t } = useTranslation()
  const { settings, reload } = useSettings()
  const [form, setForm] = useState({
    site_title: settings.site_title || '',
    site_bg_type: settings.site_bg_type || 'color',
    site_bg_color: settings.site_bg_color || '#0f172a',
    site_accent_color: settings.site_accent_color || '#6366f1',
    navbar_bg_color: settings.navbar_bg_color || '#0f172a',
    navbar_bg_opacity: settings.navbar_bg_opacity ?? '70',
    login_card_bg_color: settings.login_card_bg_color || '#0f172a',
    login_card_bg_opacity: settings.login_card_bg_opacity ?? '80',
    login_title_color: settings.login_title_color || '#ffffff',
    login_card_border_color: settings.login_card_border_color || '#334155',
    login_btn_color: settings.login_btn_color || settings.site_accent_color || '#6366f1',
    login_btn_text: settings.login_btn_text || t('appearance.login_page.btn_placeholder'),
    login_subtitle: settings.login_subtitle ?? t('appearance.login_page.subtitle_placeholder'),
    tile_bg_color: settings.tile_bg_color || '#1e293b',
    tile_logo_size: settings.tile_logo_size ?? '48',
    tile_bg_opacity: settings.tile_bg_opacity ?? '50',
    tile_border_color: settings.tile_border_color || '#334155',
    tile_border_opacity: settings.tile_border_opacity ?? '40',
  })
  const [logoFile, setLogoFile] = useState(null)
  const [bgFile, setBgFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState('')

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const save = async (e) => {
    e.preventDefault()
    setLoading(true)
    setMsg('')
    try {
      await api.updateSettings(form)
      if (logoFile) {
        const fd = new FormData(); fd.append('logo', logoFile)
        await api.uploadLogo(fd)
      }
      if (bgFile) {
        const fd = new FormData(); fd.append('background', bgFile)
        await api.uploadBackground(fd)
      }
      await reload()
      setMsg(t('common.saved'))
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('appearance.site_title')}</label>
        <input
          value={form.site_title}
          onChange={(e) => set('site_title', e.target.value)}
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('appearance.site_logo')}</label>
        {settings.site_logo_path && (
          <img src={settings.site_logo_path} alt="" className="h-10 w-auto object-contain mb-2 rounded" />
        )}
        <input type="file" accept="image/*" onChange={(e) => setLogoFile(e.target.files[0] || null)} className="text-xs text-slate-400" />
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-2">{t('appearance.bg.label')}</label>
        <div className="flex gap-4 mb-3">
          {['color', 'image'].map((type) => (
            <label key={type} className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="bg_type"
                value={type}
                checked={form.site_bg_type === type}
                onChange={() => set('site_bg_type', type)}
              />
              <span className="text-sm text-slate-300">{type === 'color' ? t('appearance.bg.color') : t('appearance.bg.image')}</span>
            </label>
          ))}
        </div>
        {form.site_bg_type === 'color' ? (
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={form.site_bg_color}
              onChange={(e) => set('site_bg_color', e.target.value)}
              className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
            />
            <span className="text-sm text-slate-300 font-mono">{form.site_bg_color}</span>
          </div>
        ) : (
          <div>
            {settings.site_bg_image_path && (
              <img src={settings.site_bg_image_path} alt="" className="h-16 w-auto object-cover rounded mb-2" />
            )}
            <input type="file" accept="image/*" onChange={(e) => setBgFile(e.target.files[0] || null)} className="text-xs text-slate-400" />
          </div>
        )}
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('appearance.accent_color')}</label>
        <div className="flex items-center gap-3">
          <input
            type="color"
            value={form.site_accent_color}
            onChange={(e) => set('site_accent_color', e.target.value)}
            className="w-10 h-10 rounded cursor-pointer border-0 bg-transparent"
          />
          <span className="text-sm text-slate-300 font-mono">{form.site_accent_color}</span>
        </div>
      </div>

      <div className="border-t border-slate-700 pt-5">
        <label className="block text-xs font-medium text-slate-400 mb-3">{t('appearance.navbar.label')}</label>
        <div className="flex items-center gap-3 mb-3">
          <input type="color" value={form.navbar_bg_color}
            onChange={(e) => set('navbar_bg_color', e.target.value)}
            className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
          <span className="text-xs text-slate-400 font-mono flex-1">{form.navbar_bg_color}</span>
        </div>
        <div>
          <div className="flex justify-between mb-1">
            <label className="text-xs text-slate-500">{t('appearance.navbar.opacity')}</label>
            <span className="text-xs text-slate-400 font-mono">{form.navbar_bg_opacity}%</span>
          </div>
          <input type="range" min="0" max="100" value={form.navbar_bg_opacity}
            onChange={(e) => set('navbar_bg_opacity', e.target.value)}
            className="w-full accent-indigo-500" />
        </div>
        <div className="mt-3 rounded-lg overflow-hidden border border-slate-700">
          <div className="h-10 flex items-center px-3 gap-2"
            style={{ backgroundColor: hexRgba(form.navbar_bg_color, form.navbar_bg_opacity) }}>
            <div className="w-5 h-5 rounded bg-indigo-500 flex-shrink-0" />
            <span className="text-sm font-semibold text-white truncate">{form.site_title || 'Crispy Portal'}</span>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-700 pt-5">
        <label className="block text-xs font-medium text-slate-400 mb-3">{t('appearance.login_page.label')}</label>
        <div className="space-y-3 mb-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.card_bg')}</label>
              <div className="flex items-center gap-2">
                <input type="color" value={form.login_card_bg_color}
                  onChange={(e) => set('login_card_bg_color', e.target.value)}
                  className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs text-slate-400 font-mono">{form.login_card_bg_color}</span>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.card_border')}</label>
              <div className="flex items-center gap-2">
                <input type="color" value={form.login_card_border_color}
                  onChange={(e) => set('login_card_border_color', e.target.value)}
                  className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs text-slate-400 font-mono">{form.login_card_border_color}</span>
              </div>
            </div>
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <label className="text-xs text-slate-500">{t('appearance.login_page.bg_opacity')}</label>
              <span className="text-xs text-slate-400 font-mono">{form.login_card_bg_opacity}%</span>
            </div>
            <input type="range" min="0" max="100" value={form.login_card_bg_opacity}
              onChange={(e) => set('login_card_bg_opacity', e.target.value)}
              className="w-full accent-indigo-500" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.title_color')}</label>
              <div className="flex items-center gap-2">
                <input type="color" value={form.login_title_color}
                  onChange={(e) => set('login_title_color', e.target.value)}
                  className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs text-slate-400 font-mono">{form.login_title_color}</span>
              </div>
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.btn_color')}</label>
              <div className="flex items-center gap-2">
                <input type="color" value={form.login_btn_color}
                  onChange={(e) => set('login_btn_color', e.target.value)}
                  className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
                <span className="text-xs text-slate-400 font-mono">{form.login_btn_color}</span>
              </div>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.btn_text')}</label>
            <input type="text" value={form.login_btn_text}
              onChange={(e) => set('login_btn_text', e.target.value)}
              maxLength={60}
              placeholder={t('appearance.login_page.btn_placeholder')}
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t('appearance.login_page.subtitle')}</label>
            <input type="text" value={form.login_subtitle}
              onChange={(e) => set('login_subtitle', e.target.value)}
              maxLength={120}
              placeholder={t('appearance.login_page.subtitle_placeholder')}
              className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            <p className="text-xs text-slate-600 mt-1">{t('appearance.login_page.subtitle_hint')}</p>
          </div>
        </div>
        <div className="rounded-lg p-3 bg-slate-950/60">
          <p className="text-xs text-slate-500 mb-2">{t('common.preview')}</p>
          <div className="rounded-xl p-5 text-center max-w-xs mx-auto"
            style={{ backgroundColor: hexRgba(form.login_card_bg_color, form.login_card_bg_opacity), border: `1px solid ${form.login_card_border_color}` }}>
            <p className="text-sm font-bold mb-3" style={{ color: form.login_title_color }}>{form.site_title || 'Crispy Portal'}</p>
            <div className="py-2 px-4 rounded-lg text-sm font-semibold text-white"
              style={{ backgroundColor: form.login_btn_color }}>
              {form.login_btn_text || t('appearance.login_page.btn_placeholder')}
            </div>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-700 pt-5">
        <label className="block text-xs font-medium text-slate-400 mb-3">{t('appearance.tiles.label')}</label>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t('appearance.tiles.bg_color')}</label>
            <div className="flex items-center gap-2">
              <input type="color" value={form.tile_bg_color}
                onChange={(e) => set('tile_bg_color', e.target.value)}
                className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
              <span className="text-xs text-slate-400 font-mono">{form.tile_bg_color}</span>
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">{t('appearance.tiles.border_color')}</label>
            <div className="flex items-center gap-2">
              <input type="color" value={form.tile_border_color}
                onChange={(e) => set('tile_border_color', e.target.value)}
                className="w-9 h-9 rounded cursor-pointer border-0 bg-transparent" />
              <span className="text-xs text-slate-400 font-mono">{form.tile_border_color}</span>
            </div>
          </div>
        </div>
        <div className="space-y-3 mb-4">
          <div>
            <div className="flex justify-between mb-1">
              <label className="text-xs text-slate-500">{t('appearance.tiles.bg_opacity')}</label>
              <span className="text-xs text-slate-400 font-mono">{form.tile_bg_opacity}%</span>
            </div>
            <input type="range" min="0" max="100" value={form.tile_bg_opacity}
              onChange={(e) => set('tile_bg_opacity', e.target.value)}
              className="w-full accent-indigo-500" />
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <label className="text-xs text-slate-500">{t('appearance.tiles.border_opacity')}</label>
              <span className="text-xs text-slate-400 font-mono">{form.tile_border_opacity}%</span>
            </div>
            <input type="range" min="0" max="100" value={form.tile_border_opacity}
              onChange={(e) => set('tile_border_opacity', e.target.value)}
              className="w-full accent-indigo-500" />
          </div>
          <div>
            <div className="flex justify-between mb-1">
              <label className="text-xs text-slate-500">{t('appearance.tiles.logo_size')}</label>
              <span className="text-xs text-slate-400 font-mono">{form.tile_logo_size}px</span>
            </div>
            <input type="range" min="24" max="96" step="4" value={form.tile_logo_size}
              onChange={(e) => set('tile_logo_size', e.target.value)}
              className="w-full accent-indigo-500" />
          </div>
        </div>
        <div className="rounded-lg p-3 bg-slate-950/60">
          <p className="text-xs text-slate-500 mb-2">{t('common.preview')}</p>
          <div className="flex gap-3">
            {['Keycloak', 'Jira', 'Grafana'].map((name) => {
              const sz = parseInt(form.tile_logo_size || '48', 10)
              return (
                <div key={name}
                  className="flex flex-col items-center gap-2 p-3 rounded-xl flex-1 text-center transition-all"
                  style={{
                    backgroundColor: hexRgba(form.tile_bg_color, form.tile_bg_opacity),
                    border: `1px solid ${hexRgba(form.tile_border_color, form.tile_border_opacity)}`,
                  }}
                >
                  <div className="rounded-lg flex items-center justify-center font-bold text-white flex-shrink-0"
                    style={{ width: sz, height: sz, fontSize: Math.max(10, Math.round(sz * 0.35)), backgroundColor: form.site_accent_color || '#6366f1' }}>
                    {name[0]}
                  </div>
                  <span className="text-xs text-slate-200">{name}</span>
                </div>
              )
            })}
          </div>
        </div>
      </div>

      {msg && <p className={`text-sm ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>}

      <button
        type="submit"
        disabled={loading}
        className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {loading ? t('common.saving') : t('common.save')}
      </button>
    </form>
  )
}
