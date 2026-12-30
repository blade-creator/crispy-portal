import { useState, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import FileInput from './FileInput'
import { StatusBanner } from './Status'

export default function BackupPanel({ onImported }) {
  const { t } = useTranslation()
  const [importing, setImporting] = useState(false)
  const [msg, setMsg] = useState('')
  const fileRef = useRef()

  const doExport = async () => {
    setMsg('')
    try {
      await api.exportBackup()
      setMsg(t('backup.export_ok'))
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    }
  }

  const doImport = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    setImporting(true); setMsg('')
    try {
      const text = await file.text()
      const result = await api.importBackup(text)
      const parts = [t('backup.parts.tiles', { count: result.appsImported })]
      if (result.categoriesImported) parts.push(t('backup.parts.categories', { count: result.categoriesImported }))
      if (result.uploadsImported) parts.push(t('backup.parts.images', { count: result.uploadsImported }))
      const missing = result.filesMissing ? ` ${t('backup.files_missing', { count: result.filesMissing })}` : ''
      setMsg(t('backup.import_ok_prefix') + parts.join(', ') + t('backup.import_ok_suffix') + missing)
      onImported?.()
      // Long enough to read which files are missing
      setTimeout(() => window.location.reload(), missing ? 15_000 : 1200)
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setImporting(false)
      e.target.value = ''
    }
  }

  const failed = msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5))

  return (
    <div className="space-y-5">
      <section className="card space-y-3">
        <h2 className="card-title">{t('backup.export_title')}</h2>
        <p className="hint">{t('backup.export_desc')}</p>
        <button onClick={doExport} className="btn-primary">
          {t('backup.export_btn')}
        </button>
      </section>

      <section className="card space-y-3">
        <h2 className="card-title">{t('backup.import_title')}</h2>
        <p className="hint">{t('backup.import_desc')}</p>
        <FileInput inputRef={fileRef} accept=".enc,.json" onChange={doImport} disabled={importing} />
      </section>

      {msg && <StatusBanner tone={failed ? 'danger' : 'success'} role="status">{msg}</StatusBanner>}
    </div>
  )
}
