import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api'
import { formatSize } from '../lib/format-size'
import { StatusBanner } from './Status'

// Types of files the tiles may offer (Tiles screen, under the list)
export default function FileTypes() {
  const { t, i18n } = useTranslation()
  const [stored, setStored] = useState(null)
  const [value, setValue] = useState('')
  const [state, setState] = useState({})

  useEffect(() => {
    api.getFiles().then((rules) => { setStored(rules.stored); setValue(rules.extensions.join(' ')) }).catch(() => {})
  }, [])
  if (!stored) return null

  const save = async (e) => {
    e.preventDefault()
    setState({ saving: true })
    try {
      const { extensions } = await api.setFileExtensions(value)
      setValue(extensions.join(' '))
      setState({ saved: true })
    } catch (err) {
      setState({ error: err.message })
    }
  }

  return (
    <details className="card">
      <summary className="card-title cursor-pointer">{t('files.types_title')}</summary>
      <form onSubmit={save} className="space-y-3 mt-4 max-w-3xl">
        <p className="hint">{t('files.types_desc')}</p>
        <label htmlFor="file_extensions" className="field-label">{t('files.types_label')}</label>
        <div className="flex flex-wrap gap-2">
          <input id="file_extensions" value={value} onChange={(e) => { setValue(e.target.value); setState({}) }}
            required spellCheck="false" autoCapitalize="none" className="field tech !w-auto flex-1 min-w-56" />
          <button type="submit" disabled={state.saving} className="btn-secondary">{state.saving ? t('common.saving') : t('common.save')}</button>
        </div>
        {state.error && <StatusBanner tone="danger" role="alert">{state.error}</StatusBanner>}
        {state.saved && <StatusBanner tone="success" role="status">{t('common.saved')}</StatusBanner>}
        <p className="hint">{t('files.stored', { count: stored.count, size: formatSize(stored.bytes, i18n.language) })}</p>
      </form>
    </details>
  )
}
