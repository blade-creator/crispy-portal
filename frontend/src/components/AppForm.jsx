import { useState, useEffect, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import GroupPicker from './GroupPicker'

export default function AppForm({ app, onDone, onCancel }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    name: app?.name || '',
    url: app?.url || '',
    description: app?.description || '',
    logo_url: app?.logo_url || '',
    open_new_tab: app?.open_new_tab ?? 1,
    category_id: app?.category_id ?? '',
    groups: app?.groups || [],
  })
  const [categories, setCategories] = useState([])
  useEffect(() => { api.getCategories().then(setCategories).catch(() => {}) }, [])
  const [logoFile, setLogoFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState(app?.logo_url || '')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const blobRef = useRef(null)

  // Revoke blob URL only when the component unmounts
  useEffect(() => () => { if (blobRef.current) URL.revokeObjectURL(blobRef.current) }, [])

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }))

  const handleLogoUrlChange = (v) => {
    set('logo_url', v)
    if (!logoFile) setPreviewUrl(v)
  }

  const handleLogoFile = (file) => {
    setLogoFile(file || null)
    if (blobRef.current) { URL.revokeObjectURL(blobRef.current); blobRef.current = null }
    if (file) {
      const url = URL.createObjectURL(file)
      blobRef.current = url
      setPreviewUrl(url)
    } else {
      setPreviewUrl(form.logo_url)
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const fd = new FormData()
      fd.append('name', form.name)
      fd.append('url', form.url)
      fd.append('description', form.description)
      fd.append('logo_url', logoFile ? '' : form.logo_url)
      fd.append('open_new_tab', form.open_new_tab)
      fd.append('category_id', form.category_id || '')
      fd.append('groups', JSON.stringify(form.groups))
      if (logoFile) fd.append('logo', logoFile)

      if (app) {
        await api.updateApp(app.id, fd)
      } else {
        await api.createApp(fd)
      }
      onDone()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('apps.form.name')}</label>
        <input
          value={form.name}
          onChange={(e) => set('name', e.target.value)}
          required
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('apps.form.url')}</label>
        <input
          type="url"
          value={form.url}
          onChange={(e) => set('url', e.target.value)}
          required
          placeholder="https://…"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('apps.form.description')}</label>
        <input
          value={form.description}
          onChange={(e) => set('description', e.target.value)}
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('apps.form.logo')}</label>
        <input
          value={form.logo_url}
          onChange={(e) => handleLogoUrlChange(e.target.value)}
          placeholder={t('apps.form.logo_placeholder')}
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 mb-2"
        />
        <div className="flex items-center gap-4">
          <input
            type="file"
            accept="image/*"
            onChange={(e) => handleLogoFile(e.target.files[0] || null)}
            className="text-xs text-slate-400 flex-1"
          />
          {previewUrl && (
            <div className="w-16 h-16 rounded-xl bg-slate-800 border border-slate-600 flex items-center justify-center overflow-hidden flex-shrink-0">
              <img
                src={previewUrl}
                alt={t('apps.form.logo_preview')}
                className="w-full h-full object-contain"
                onError={(e) => { e.currentTarget.style.opacity = '0' }}
              />
            </div>
          )}
        </div>
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('apps.form.category')}</label>
        <select
          value={form.category_id}
          onChange={(e) => set('category_id', e.target.value)}
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">{t('apps.form.no_category')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="new_tab"
          checked={!!form.open_new_tab}
          onChange={(e) => set('open_new_tab', e.target.checked ? 1 : 0)}
          className="rounded"
        />
        <label htmlFor="new_tab" className="text-sm text-slate-300">{t('apps.form.open_new_tab')}</label>
      </div>
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-2">{t('apps.form.allowed_groups')}</label>
        <GroupPicker value={form.groups} onChange={(g) => set('groups', g)} />
      </div>

      {error && <p className="text-red-400 text-sm">{error}</p>}

      <div className="flex gap-2 pt-2">
        <button
          type="submit"
          disabled={loading}
          className="flex-1 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
        >
          {loading ? t('apps.form.saving') : app ? t('common.update') : t('common.create')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded-lg text-sm text-slate-300 transition-colors"
        >
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
