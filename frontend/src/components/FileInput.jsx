import { useState } from 'react'
import { useTranslation } from 'react-i18next'

// File picker with a visible button and translated texts. The browser's own
// <input type="file"> shows its texts in the browser's language, whatever the
// portal language, and looks like plain text.
// onChange receives the change event, like a native input.
export default function FileInput({ accept, onChange, disabled = false, inputRef }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')

  const handleChange = (e) => {
    setName(e.target.files[0]?.name || '')
    onChange?.(e)
  }

  return (
    <label className={`inline-flex items-center gap-3 max-w-full ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
      <span className="flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium text-white bg-slate-600 hover:bg-slate-500 border border-slate-500 transition-colors">
        {t('common.choose_file')}
      </span>
      <span className="text-xs text-slate-400 truncate">{name || t('common.no_file')}</span>
      <input ref={inputRef} type="file" accept={accept} onChange={handleChange} disabled={disabled} className="sr-only" />
    </label>
  )
}
