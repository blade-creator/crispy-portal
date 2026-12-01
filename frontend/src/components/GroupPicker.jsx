import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export default function GroupPicker({ value = [], onChange }) {
  const { t } = useTranslation()
  const [input, setInput] = useState('')

  const add = () => {
    const v = input.trim()
    if (!v || value.includes(v)) return
    onChange([...value, v])
    setInput('')
  }

  const remove = (g) => onChange(value.filter((x) => x !== g))

  return (
    <div>
      <div className="flex gap-2 mb-3">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
          placeholder={t('groups.placeholder')}
          aria-label={t('groups.placeholder')}
          className="field flex-1"
        />
        <button type="button" onClick={add} className="btn-secondary flex-shrink-0">
          {t('groups.add')}
        </button>
      </div>
      {value.length === 0 ? (
        <p className="hint">{t('groups.no_groups')}</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {value.map((g) => (
            <span key={g} className="pill tone-neutral tech text-[13px] !py-1">
              {g}
              <button type="button" onClick={() => remove(g)} aria-label={`${t('common.delete')} ${g}`} className="px-1 -mr-1 text-[15px] leading-none">×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
