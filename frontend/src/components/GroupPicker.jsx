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
      <div className="flex gap-2 mb-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
          placeholder={t('groups.placeholder')}
          className="flex-1 bg-slate-700 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="button"
          onClick={add}
          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm text-white font-medium transition-colors"
        >
          {t('groups.add')}
        </button>
      </div>
      {value.length === 0 ? (
        <p className="text-xs text-slate-500">{t('groups.no_groups')}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {value.map((g) => (
            <span key={g} className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-900/50 text-indigo-300 rounded-full text-xs font-medium">
              {g}
              <button type="button" onClick={() => remove(g)} className="hover:text-white ml-0.5">×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
