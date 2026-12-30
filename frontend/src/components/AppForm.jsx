import { useState, useEffect, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import GroupPicker from './GroupPicker'
import FileInput from './FileInput'
import Icon from './Icons'
import TileFile from './TileFile'
import { endOfDay, lastDay } from '../lib/files'
import { StatusBanner } from './Status'

export default function AppForm({ app, onDone, onCancel }) {
  const { t } = useTranslation()
  const [form, setForm] = useState({
    name: app?.name || '',
    kind: app?.kind || 'link',
    url: app?.url || '',
    description: app?.description || '',
    logo_url: app?.logo_url || '',
    open_new_tab: app?.open_new_tab ?? 1,
    category_id: app?.category_id ?? '',
    groups: app?.groups || [],
    last_day: lastDay(app?.expires_at),
  })
  const [file, setFile] = useState(null)      // just uploaded
  const [sending, setSending] = useState(false)
  const isFile = form.kind === 'file'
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

  // The preview shows only an image address: http(s), a path of the portal, or
  // the local file just chosen (blob:). Anything else (javascript:, data:…) is
  // not shown while it is typed.
  const previewSrc = /^(https?:\/\/|\/(?![/\\])|blob:)/i.test(previewUrl) ? previewUrl : ''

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
      fd.append('kind', form.kind)
      if (isFile) { if (file) fd.append('file_id', file.id) } else fd.append('url', form.url)
      // Untouched: sent back as it is (another administrator's time zone)
      fd.append('expires_at', form.last_day === lastDay(app?.expires_at) ? app?.expires_at || '' : endOfDay(form.last_day))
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
    <form onSubmit={submit} className="card space-y-5">
      {/* A tile keeps its kind: the choice is only for a new one */}
      {!app && (
        <fieldset>
          <legend className="field-label">{t('files.kind')}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {[['link', 'external'], ['file', 'download']].map(([kind, icon]) => (
              <label key={kind} className={`flex items-start gap-3 p-4 rounded-control border cursor-pointer ${
                form.kind === kind ? 'border-navy-800 bg-badge' : 'border-border-chip bg-surface hover:border-navy-800'}`}>
                <input type="radio" name="kind" value={kind} checked={form.kind === kind} onChange={() => set('kind', kind)} className="mt-1" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-navy-800">{t(`files.kind_${kind}`)}</span>
                  <span className="block text-[13px] text-text-muted">{t(`files.kind_${kind}_hint`)}</span>
                </span>
                <Icon name={icon} className="text-text-muted" />
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div>
        <label htmlFor="app_name" className="field-label">{t('apps.form.name')}</label>
        <input id="app_name" value={form.name} onChange={(e) => set('name', e.target.value)} required className="field" />
      </div>
      {isFile ? (
        <TileFile current={app?.file} onChange={setFile} onBusy={setSending} />
      ) : (
        <div>
          <label htmlFor="app_url" className="field-label">{t('apps.form.url')}</label>
          <input id="app_url" type="url" value={form.url} onChange={(e) => set('url', e.target.value)} required
            placeholder="https://…" className="field tech" />
        </div>
      )}
      <div>
        <label htmlFor="app_description" className="field-label">{t('apps.form.description')}</label>
        <input id="app_description" value={form.description} onChange={(e) => set('description', e.target.value)} className="field" />
      </div>
      <div>
        <label htmlFor="app_logo" className="field-label">{t('apps.form.logo')}</label>
        <input id="app_logo" value={form.logo_url} onChange={(e) => handleLogoUrlChange(e.target.value)}
          placeholder={t('apps.form.logo_placeholder')} className="field tech mb-3" />
        <div className="flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <FileInput accept="image/*" onChange={(e) => handleLogoFile(e.target.files[0] || null)} />
          </div>
          {previewSrc && (
            <div className="w-16 h-16 rounded-control bg-cream-50 border border-border flex items-center justify-center overflow-hidden flex-shrink-0">
              <img
                src={previewSrc}
                alt={t('apps.form.logo_preview')}
                className="w-full h-full object-contain"
                onError={(e) => { e.currentTarget.style.opacity = '0' }}
              />
            </div>
          )}
        </div>
      </div>
      <div>
        <label htmlFor="app_category" className="field-label">{t('apps.form.category')}</label>
        <select id="app_category" value={form.category_id} onChange={(e) => set('category_id', e.target.value)} className="field">
          <option value="">{t('apps.form.no_category')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      {!isFile && (
        <div className="flex items-center gap-2 min-h-11">
          <input type="checkbox" id="new_tab" checked={!!form.open_new_tab}
            onChange={(e) => set('open_new_tab', e.target.checked ? 1 : 0)} className="w-4 h-4" />
          <label htmlFor="new_tab" className="text-sm cursor-pointer">{t('apps.form.open_new_tab')}</label>
        </div>
      )}
      <div>
        <p className="field-label">{t('apps.form.allowed_groups')}</p>
        <GroupPicker value={form.groups} onChange={(g) => set('groups', g)} />
      </div>
      <div>
        <label htmlFor="app_last_day" className="field-label">{t('files.last_day')}</label>
        <div className="flex flex-wrap items-center gap-2">
          <input id="app_last_day" type="date" value={form.last_day} onChange={(e) => set('last_day', e.target.value)} className="field !w-auto" />
          {form.last_day && <button type="button" onClick={() => set('last_day', '')} className="btn-secondary btn-sm">{t('files.no_end')}</button>}
        </div>
        <p className="hint mt-2">{t('files.last_day_hint')}</p>
      </div>

      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}

      <div className="flex gap-2 pt-2">
        <button type="submit" disabled={loading || sending || (isFile && !file && !app?.file)} className="btn-primary">
          {loading ? t('apps.form.saving') : app ? t('common.update') : t('common.create')}
        </button>
        <button type="button" onClick={onCancel} className="btn-secondary">
          {t('common.cancel')}
        </button>
      </div>
    </form>
  )
}
