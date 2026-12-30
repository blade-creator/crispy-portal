import { useState } from 'react'
import { useTranslation } from 'react-i18next'

// File picker with a visible button and translated texts. The browser's own
// <input type="file"> shows its texts in the browser's language, whatever the
// portal language, and looks like plain text.
// onChange receives the change event, like a native input. showName={false}:
// the parent shows the chosen file itself.
export default function FileInput({ id, accept, onChange, disabled = false, inputRef, showName = true }) {
  const { t } = useTranslation()
  const [name, setName] = useState('')

  const handleChange = (e) => {
    setName(e.target.files[0]?.name || '')
    onChange?.(e)
  }

  return (
    <label className={`inline-flex items-center gap-3 max-w-full ${disabled ? 'opacity-50 pointer-events-none' : 'cursor-pointer'}`}>
      <span className="btn-secondary flex-shrink-0">
        {t('common.choose_file')}
      </span>
      {showName && <span className="text-[13px] text-text-muted truncate">{name || t('common.no_file')}</span>}
      <input id={id} ref={inputRef} type="file" accept={accept} onChange={handleChange} disabled={disabled} className="sr-only" />
    </label>
  )
}
