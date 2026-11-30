import { useState, useEffect, useMemo, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import AppForm from './AppForm'
import GroupPicker from './GroupPicker'

export default function AppsTab() {
  const { t } = useTranslation()
  const [apps, setApps] = useState([])
  const [categories, setCategories] = useState([])
  const [editing, setEditing] = useState(null)
  const [selected, setSelected] = useState(new Set())
  const [filterName, setFilterName] = useState('')
  const [filterUrl, setFilterUrl] = useState('')
  const [filterCat, setFilterCat] = useState('')
  const [sortCol, setSortCol] = useState('sort_order')
  const [sortDir, setSortDir] = useState('asc')
  const [csvMsg, setCsvMsg] = useState('')
  const [bulkMsg, setBulkMsg] = useState('')
  const csvInputRef = useRef()

  const load = async () => {
    const [a, c] = await Promise.all([api.getApps(), api.getCategories()])
    setApps(a)
    setCategories(c)
    setSelected(new Set())
  }
  useEffect(() => { load().catch(console.error) }, [])

  const catById = useMemo(() => new Map(categories.map((c) => [String(c.id), c])), [categories])

  const filtered = useMemo(() => {
    let result = apps
    if (filterName) result = result.filter(a => a.name.toLowerCase().includes(filterName.toLowerCase()))
    if (filterUrl) result = result.filter(a => a.url.toLowerCase().includes(filterUrl.toLowerCase()))
    if (filterCat === '__none__') result = result.filter(a => !a.category_id)
    else if (filterCat) result = result.filter(a => String(a.category_id) === filterCat)

    return [...result].sort((a, b) => {
      let va, vb
      if (sortCol === 'name') { va = a.name.toLowerCase(); vb = b.name.toLowerCase() }
      else if (sortCol === 'category') {
        va = (catById.get(String(a.category_id))?.name || '').toLowerCase()
        vb = (catById.get(String(b.category_id))?.name || '').toLowerCase()
      } else { va = a.sort_order; vb = b.sort_order }
      if (va < vb) return sortDir === 'asc' ? -1 : 1
      if (va > vb) return sortDir === 'asc' ? 1 : -1
      return 0
    })
  }, [apps, filterName, filterUrl, filterCat, sortCol, sortDir, catById])

  const toggleSort = (col) => {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('asc') }
  }

  const toggleOne = (id) => setSelected(s => {
    const n = new Set(s)
    n.has(id) ? n.delete(id) : n.add(id)
    return n
  })
  const allFilteredSelected = filtered.length > 0 && filtered.every(a => selected.has(a.id))
  const toggleAll = () => {
    if (allFilteredSelected) setSelected(s => { const n = new Set(s); filtered.forEach(a => n.delete(a.id)); return n })
    else setSelected(s => { const n = new Set(s); filtered.forEach(a => n.add(a.id)); return n })
  }

  const del = async (app) => {
    if (!window.confirm(t('apps.delete_confirm', { name: app.name }))) return
    await api.deleteApp(app.id)
    load()
  }

  const move = async (app, dir) => {
    const idx = apps.findIndex(a => a.id === app.id)
    const next = [...apps]
    const swap = idx + dir
    if (swap < 0 || swap >= next.length) return
    ;[next[idx], next[swap]] = [next[swap], next[idx]]
    const reordered = next.map((a, i) => ({ id: Number(a.id), sort_order: i }))
    await api.reorderApps(reordered)
    load()
  }

  const handleCsv = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    setCsvMsg('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      const result = await api.importAppsCsv(fd)
      let msg = t('apps.csv_imported', { count: result.imported })
      if (result.errors?.length) msg += t('apps.csv_errors', { count: result.errors.length }) + result.errors.map(er => `line ${er.row}: ${er.message}`).join(' | ')
      setCsvMsg(msg)
      load()
    } catch (err) {
      setCsvMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      e.target.value = ''
    }
  }

  if (editing === 'new') return (
    <div>
      <button onClick={() => setEditing(null)} className="text-sm text-slate-400 hover:text-white mb-6 transition-colors">{t('common.back')}</button>
      <AppForm onDone={() => { load(); setEditing(null) }} onCancel={() => setEditing(null)} />
    </div>
  )
  if (editing) return (
    <div>
      <button onClick={() => setEditing(null)} className="text-sm text-slate-400 hover:text-white mb-6 transition-colors">{t('common.back')}</button>
      <AppForm app={editing} onDone={() => { load(); setEditing(null) }} onCancel={() => setEditing(null)} />
    </div>
  )

  const selectedIds = [...selected]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-400 mr-auto">{t('apps.count', { count: apps.length })}</span>
        <button onClick={() => api.downloadCsvTemplate().catch(() => {})} className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs text-slate-300 transition-colors">
          {t('apps.csv_template')}
        </button>
        <label className="px-3 py-1.5 bg-slate-700 hover:bg-slate-600 rounded-lg text-xs text-slate-300 transition-colors cursor-pointer">
          {t('apps.csv_import')}
          <input ref={csvInputRef} type="file" accept=".csv,text/csv" onChange={handleCsv} className="hidden" />
        </label>
        <button onClick={() => setEditing('new')} className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-medium text-white transition-colors">
          {t('common.add')}
        </button>
      </div>

      {csvMsg && (
        <p className={`text-xs px-3 py-2 rounded-lg ${csvMsg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'bg-red-900/30 text-red-400' : 'bg-green-900/30 text-green-400'}`}>
          {csvMsg}
        </p>
      )}

      {selected.size > 0 && (
        <BulkActionBar
          ids={selectedIds}
          categories={categories}
          onDone={() => { load(); setBulkMsg('') }}
          msg={bulkMsg}
          setMsg={setBulkMsg}
        />
      )}

      {apps.length === 0 ? (
        <div className="text-center py-16 text-slate-500 border border-dashed border-slate-700 rounded-xl">
          <p className="text-lg mb-1">{t('apps.no_tiles')}</p>
          <p className="text-sm">{t('apps.no_tiles_hint')}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-700/50">
          <table className="w-full text-sm">
            <thead className="bg-slate-800/60 text-xs">
              <tr>
                <th className="px-3 py-2 w-8">
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll}
                    className="rounded border-slate-500 bg-slate-700" />
                </th>
                <th className="px-2 py-2 w-10"></th>
                <ThSort col="name" sortCol={sortCol} sortDir={sortDir} onSort={toggleSort}>{t('apps.col.name')}</ThSort>
                <th className="px-3 py-2 text-left font-medium text-slate-400">{t('apps.col.url')}</th>
                <ThSort col="category" sortCol={sortCol} sortDir={sortDir} onSort={toggleSort}>{t('apps.col.category')}</ThSort>
                <th className="px-3 py-2 text-left font-medium text-slate-400">{t('apps.col.groups')}</th>
                <th className="px-3 py-2 w-28"></th>
              </tr>
              <tr className="border-t border-slate-700/40">
                <td colSpan={2} />
                <td className="px-2 py-1">
                  <input value={filterName} onChange={e => setFilterName(e.target.value)} placeholder={t('common.filter')}
                    className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
                </td>
                <td className="px-2 py-1">
                  <input value={filterUrl} onChange={e => setFilterUrl(e.target.value)} placeholder={t('common.filter')}
                    className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-indigo-500" />
                </td>
                <td className="px-2 py-1">
                  <select value={filterCat} onChange={e => setFilterCat(e.target.value)}
                    className="w-full bg-slate-700 border border-slate-600 rounded px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-indigo-500">
                    <option value="">{t('apps.filter.all_categories')}</option>
                    <option value="__none__">{t('apps.filter.no_category')}</option>
                    {categories.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
                  </select>
                </td>
                <td colSpan={2} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/40">
              {filtered.map((app) => {
                const cat = catById.get(String(app.category_id))
                return (
                  <tr key={app.id} className={`hover:bg-slate-800/40 ${selected.has(app.id) ? 'bg-indigo-900/10' : ''}`}>
                    <td className="px-3 py-2">
                      <input type="checkbox" checked={selected.has(app.id)} onChange={() => toggleOne(app.id)}
                        className="rounded border-slate-500 bg-slate-700" />
                    </td>
                    <td className="px-2 py-2">
                      {app.logo_url
                        ? <img src={app.logo_url} alt="" className="w-8 h-8 object-contain rounded-lg" />
                        : <div className="w-8 h-8 rounded-lg bg-indigo-900 flex items-center justify-center text-xs font-bold text-white">{app.name[0]?.toUpperCase()}</div>
                      }
                    </td>
                    <td className="px-3 py-2 font-medium text-white max-w-[160px]">
                      <span className="truncate block">{app.name}</span>
                      {app.description && <span className="text-xs text-slate-500 truncate block">{app.description}</span>}
                    </td>
                    <td className="px-3 py-2 text-slate-400 max-w-[200px]">
                      <span className="truncate block text-xs">{app.url}</span>
                    </td>
                    <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                      {cat ? (
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cat.color }} />
                          <span className="text-xs">{cat.name}</span>
                        </span>
                      ) : <span className="text-xs text-slate-600">—</span>}
                    </td>
                    <td className="px-3 py-2 max-w-[160px]">
                      {app.groups?.length > 0
                        ? <div className="flex flex-wrap gap-0.5">
                            {app.groups.slice(0, 2).map(g => (
                              <span key={g} className="px-1 py-px rounded bg-indigo-900/40 text-indigo-300 text-[10px]">{g}</span>
                            ))}
                            {app.groups.length > 2 && <span className="px-1 py-px rounded bg-slate-700/40 text-slate-500 text-[10px]">+{app.groups.length - 2}</span>}
                          </div>
                        : <span className="text-[10px] text-slate-600">{t('apps.all_authenticated')}</span>
                      }
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1">
                        <button onClick={() => move(app, -1)} disabled={apps.indexOf(app) === 0}
                          className="px-1.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-xs text-slate-400 disabled:opacity-30">↑</button>
                        <button onClick={() => move(app, 1)} disabled={apps.indexOf(app) === apps.length - 1}
                          className="px-1.5 py-1 bg-slate-800 hover:bg-slate-700 rounded text-xs text-slate-400 disabled:opacity-30">↓</button>
                        <button onClick={() => setEditing(app)}
                          className="px-2 py-1 bg-slate-800 hover:bg-slate-700 rounded text-xs text-slate-300 hover:text-white transition-colors">✎</button>
                        <button onClick={() => del(app)}
                          className="px-2 py-1 bg-slate-800 hover:bg-red-900/40 rounded text-xs text-slate-300 hover:text-red-400 transition-colors">✕</button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ThSort({ col, sortCol, sortDir, onSort, children }) {
  return (
    <th
      className="px-3 py-2 text-left font-medium text-slate-400 cursor-pointer select-none hover:text-white transition-colors whitespace-nowrap"
      onClick={() => onSort(col)}
    >
      {children}
      <span className="ml-1">{sortCol === col ? (sortDir === 'asc' ? '↑' : '↓') : <span className="text-slate-600">↕</span>}</span>
    </th>
  )
}

function BulkActionBar({ ids, categories, onDone, msg, setMsg }) {
  const { t } = useTranslation()
  const GROUP_MODES = [
    { value: 'replace', label: t('apps.group_modes.replace'), hint: t('apps.group_modes.replace_hint') },
    { value: 'add',     label: t('apps.group_modes.add'),     hint: t('apps.group_modes.add_hint')     },
    { value: 'remove',  label: t('apps.group_modes.remove'),  hint: t('apps.group_modes.remove_hint')  },
  ]

  const [mode, setMode] = useState(null)
  const [catVal, setCatVal] = useState('')
  const [groups, setGroups] = useState([])
  const [groupsMode, setGroupsMode] = useState('replace')
  const [saving, setSaving] = useState(false)
  const logoInputRef = useRef()

  const apply = async () => {
    setSaving(true)
    try {
      if (mode === 'category') {
        await api.bulkUpdateApps({ ids, set: { category_id: catVal === '' ? null : Number(catVal) } })
        setMsg(t('apps.bulk.category_updated', { count: ids.length }))
      } else if (mode === 'groups') {
        await api.bulkUpdateApps({ ids, set: { groups, groups_mode: groupsMode } })
        const modeLabel = GROUP_MODES.find(m => m.value === groupsMode)?.label.toLowerCase()
        setMsg(t('apps.bulk.groups_updated', { count: ids.length, mode: modeLabel }))
      }
      setMode(null)
      onDone()
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setSaving(false)
    }
  }

  const handleLogoBulk = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    setSaving(true)
    try {
      const fd = new FormData()
      fd.append('logo', file)
      const { url } = await api.uploadAppLogo(fd)
      await api.bulkUpdateApps({ ids, set: { logo_url: url } })
      setMsg(t('apps.bulk.logo_updated', { count: ids.length }))
      setMode(null)
      onDone()
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setSaving(false)
      e.target.value = ''
    }
  }

  const delBulk = async () => {
    if (!window.confirm(t('apps.bulk.delete_confirm', { count: ids.length }))) return
    setSaving(true)
    try {
      for (const id of ids) await api.deleteApp(id)
      setMsg(t('apps.bulk.deleted', { count: ids.length }))
      onDone()
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally { setSaving(false) }
  }

  return (
    <div className="rounded-xl border border-indigo-700/50 bg-indigo-900/10 p-3 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-indigo-300">{t('apps.bulk.selected', { count: ids.length })}</span>
        <button onClick={() => setMode(mode === 'category' ? null : 'category')}
          className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${mode === 'category' ? 'bg-indigo-600 text-white' : 'bg-slate-700 hover:bg-slate-600 text-slate-300'}`}>
          {t('apps.bulk.category')}
        </button>
        <button onClick={() => setMode(mode === 'groups' ? null : 'groups')}
          className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${mode === 'groups' ? 'bg-indigo-600 text-white' : 'bg-slate-700 hover:bg-slate-600 text-slate-300'}`}>
          {t('apps.bulk.groups')}
        </button>
        <label className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer ${saving ? 'opacity-50' : 'bg-slate-700 hover:bg-slate-600 text-slate-300'}`}>
          {t('apps.bulk.logo')}
          <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoBulk} className="hidden" disabled={saving} />
        </label>
        <button onClick={delBulk} disabled={saving}
          className="px-3 py-1 rounded-lg text-xs font-medium bg-slate-700 hover:bg-red-900/40 text-slate-300 hover:text-red-400 transition-colors disabled:opacity-50 ml-auto">
          {t('apps.bulk.delete')}
        </button>
      </div>

      {mode === 'category' && (
        <div className="flex items-center gap-2">
          <select value={catVal} onChange={e => setCatVal(e.target.value)}
            className="bg-slate-700 border border-slate-600 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none focus:ring-1 focus:ring-indigo-500">
            <option value="">{t('apps.form.no_category')}</option>
            {categories.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </select>
          <button onClick={apply} disabled={saving}
            className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-xs font-medium text-white transition-colors">
            {saving ? '…' : t('apps.bulk.apply')}
          </button>
        </div>
      )}

      {mode === 'groups' && (
        <div className="space-y-3">
          <div className="flex gap-1">
            {GROUP_MODES.map(m => (
              <button key={m.value} type="button"
                onClick={() => setGroupsMode(m.value)}
                className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${groupsMode === m.value ? 'bg-indigo-600 text-white' : 'bg-slate-700 hover:bg-slate-600 text-slate-300'}`}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-500 italic">
            {GROUP_MODES.find(m => m.value === groupsMode)?.hint}
          </p>
          <GroupPicker value={groups} onChange={setGroups} />
          <button onClick={apply} disabled={saving || groups.length === 0}
            className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-xs font-medium text-white transition-colors">
            {saving ? '…' : t('apps.bulk.apply')}
          </button>
        </div>
      )}

      {msg && (
        <p className={`text-xs ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>
      )}
    </div>
  )
}
