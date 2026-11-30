import { useState, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'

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
      setMsg(t('backup.import_ok_prefix') + parts.join(', ') + t('backup.import_ok_suffix'))
      onImported?.()
      setTimeout(() => window.location.reload(), 1200)
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setImporting(false)
      e.target.value = ''
    }
  }

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-xl bg-slate-700/40 border border-slate-600/40">
        <h3 className="text-sm font-semibold text-white mb-1">{t('backup.export_title')}</h3>
        <p className="text-xs text-slate-400 mb-3">{t('backup.export_desc')}</p>
        <button
          onClick={doExport}
          className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-medium text-white transition-colors"
        >
          {t('backup.export_btn')}
        </button>
      </div>

      <div className="p-4 rounded-xl bg-slate-700/40 border border-slate-600/40">
        <h3 className="text-sm font-semibold text-white mb-1">{t('backup.import_title')}</h3>
        <p className="text-xs text-slate-400 mb-3">{t('backup.import_desc')}</p>
        <input
          ref={fileRef}
          type="file"
          accept=".enc,.json"
          onChange={doImport}
          disabled={importing}
          className="text-xs text-slate-400 disabled:opacity-50"
        />
      </div>

      {msg && (
        <p className={`text-sm ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>
      )}
    </div>
  )
}
