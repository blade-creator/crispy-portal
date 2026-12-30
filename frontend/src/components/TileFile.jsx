import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../api'
import { formatSize } from '../lib/format-size'
import { backupWeight, extensionOf } from '../lib/files'
import FileInput from './FileInput'
import { StatusBanner } from './Status'

// The file of a tile, in the tile form. It is sent as soon as it is chosen, so
// that the warnings appear before the tile is saved; nobody can download it
// until then. onChange(uploaded | null), onBusy(true while it is being sent).
export default function TileFile({ current, onChange, onBusy }) {
  const { t, i18n } = useTranslation()
  const [rules, setRules] = useState(null)
  const [uploaded, setUploaded] = useState(null)
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState('')
  const size = (bytes) => formatSize(bytes, i18n.language)

  useEffect(() => { api.getFiles().then(setRules).catch((err) => setError(err.message)) }, [])

  const choose = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''          // choosing the same file again must work
    if (!file) return
    setError('')
    setUploaded(null)
    onChange(null)
    // Same checks as the server, to avoid sending a file for nothing
    if (!rules.extensions.includes(extensionOf(file.name))) {
      setError(t('files.type_refused', { ext: extensionOf(file.name) || '—' }))
      return
    }
    if (file.size > rules.maxSize) { setError(t('errors.file_too_large')); return }
    setProgress(0)
    onBusy(true)
    try {
      const result = await api.uploadFile(file, setProgress)
      setUploaded(result)
      onChange(result)
    } catch (err) {
      setError(err.message)
    } finally {
      setProgress(null)
      onBusy(false)
    }
  }

  const shown = uploaded || current
  return (
    <div className="space-y-3">
      <p className="field-label !mb-0">{t('files.file')}</p>
      {shown && (
        <p className="text-sm">
          <span className="font-semibold break-all">{shown.name}</span>
          <span className="text-text-muted"> · {size(shown.size)}</span>
        </p>
      )}
      <FileInput accept={rules?.extensions.map((x) => `.${x}`).join(',')} onChange={choose} disabled={!rules || progress !== null} showName={false} />
      {rules && <p className="hint">{t('files.accepted', { list: rules.extensions.map((x) => `.${x}`).join('  '), max: size(rules.maxSize) })}</p>}

      {progress !== null && (
        <div role="status" className="space-y-1">
          <progress max="1" value={progress} className="w-full h-2 accent-navy-800" aria-label={t('files.sending')} />
          <p className="text-[13px] text-text-muted">{t('files.sending')} {Math.round(progress * 100)} %</p>
        </div>
      )}
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      {shown?.has_password && <StatusBanner tone="warning" role="status">{t('files.password_warning')}</StatusBanner>}
      {uploaded && rules && uploaded.size > rules.largeSize && (
        <StatusBanner tone="warning" role="status">
          {t('files.large_warning', { size: size(uploaded.size), backups: size(backupWeight(uploaded.size)), stored: size(rules.stored.bytes) })}
        </StatusBanner>
      )}
    </div>
  )
}
