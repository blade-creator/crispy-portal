import { useState, useEffect, useMemo, useRef } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import AppForm from './AppForm'
import GroupPicker from './GroupPicker'
import FileTypes from './FileTypes'
import Icon from './Icons'
import { StatusBanner, StatusPill } from './Status'
import { formatSize } from '../lib/format-size'
import { lastDay } from '../lib/files'

// What a tile opens: its address, or the name of its file
const target = (app) => (app.kind === 'file' ? app.file?.name || '' : app.url)

export default function AppsTab() {
  const { t, i18n } = useTranslation()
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
    try {
      const [a, c] = await Promise.all([api.getApps(), api.getCategories()])
      setApps(a)
      setCategories(c)
      setSelected(new Set())
    } catch (err) {
      console.error(err)
    }
  }
  useEffect(() => { void load() }, [])

  const catById = useMemo(() => new Map(categories.map((c) => [String(c.id), c])), [categories])

  const filtered = useMemo(() => {
    let result = apps
    if (filterName) result = result.filter(a => a.name.toLowerCase().includes(filterName.toLowerCase()))
    if (filterUrl) result = result.filter(a => target(a).toLowerCase().includes(filterUrl.toLowerCase()))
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
    void load()
  }

  const move = async (app, dir) => {
    const idx = apps.findIndex(a => a.id === app.id)
    const next = [...apps]
    const swap = idx + dir
    if (swap < 0 || swap >= next.length) return
    ;[next[idx], next[swap]] = [next[swap], next[idx]]
    const reordered = next.map((a, i) => ({ id: Number(a.id), sort_order: i }))
    await api.reorderApps(reordered)
    void load()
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
      void load()
    } catch (err) {
      setCsvMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      e.target.value = ''
    }
  }

  if (editing === 'new') return (
    <div className="space-y-5 max-w-3xl">
      <button onClick={() => setEditing(null)} className="btn-secondary btn-sm">{t('common.back')}</button>
      <AppForm onDone={() => { void load(); setEditing(null) }} onCancel={() => setEditing(null)} />
    </div>
  )
  if (editing) return (
    <div className="space-y-5 max-w-3xl">
      <button onClick={() => setEditing(null)} className="btn-secondary btn-sm">{t('common.back')}</button>
      <AppForm app={editing} onDone={() => { void load(); setEditing(null) }} onCancel={() => setEditing(null)} />
    </div>
  )

  const selectedIds = [...selected]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-text-muted mr-auto">{t('apps.count', { count: apps.length })}</span>
        <button onClick={() => api.downloadCsvTemplate().catch(() => {})} className="btn-secondary">
          {t('apps.csv_template')}
        </button>
        <label className="btn-secondary">
          {t('apps.csv_import')}
          <input ref={csvInputRef} type="file" accept=".csv,text/csv" onChange={handleCsv} className="sr-only" />
        </label>
        <button onClick={() => setEditing('new')} className={apps.length === 0 ? 'btn-secondary' : 'btn-primary'}>
          {t('common.add')}
        </button>
      </div>

      {csvMsg && (
        <StatusBanner tone={csvMsg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'danger' : 'success'} role="status">
          {csvMsg}
        </StatusBanner>
      )}

      {selected.size > 0 && (
        <BulkActionBar
          ids={selectedIds}
          categories={categories}
          onDone={() => { void load(); setBulkMsg('') }}
          msg={bulkMsg}
          setMsg={setBulkMsg}
        />
      )}

      {apps.length === 0 ? (
        <div className="card text-center py-14">
          <p className="font-serif font-semibold text-2xl text-navy-800 mb-2">{t('apps.no_tiles')}</p>
          <p className="text-sm text-text-muted mb-5">{t('apps.no_tiles_hint')}</p>
          <button onClick={() => setEditing('new')} className="btn-primary">{t('common.add')}</button>
        </div>
      ) : (
        <div className="card !p-0 overflow-x-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th className="w-10">
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll} className="w-4 h-4" />
                </th>
                <th className="w-12"></th>
                <ThSort col="name" sortCol={sortCol} sortDir={sortDir} onSort={toggleSort}>{t('apps.col.name')}</ThSort>
                <th>{t('apps.col.url')}</th>
                <ThSort col="category" sortCol={sortCol} sortDir={sortDir} onSort={toggleSort}>{t('apps.col.category')}</ThSort>
                <th>{t('apps.col.groups')}</th>
                <th className="w-44"></th>
              </tr>
              <tr>
                <td colSpan={2} className="!border-t-0" />
                <td className="!border-t-0 !py-1">
                  <input value={filterName} onChange={e => setFilterName(e.target.value)} placeholder={t('common.filter')}
                    aria-label={t('apps.col.name')} className="field field-sm" />
                </td>
                <td className="!border-t-0 !py-1">
                  <input value={filterUrl} onChange={e => setFilterUrl(e.target.value)} placeholder={t('common.filter')}
                    aria-label={t('apps.col.url')} className="field field-sm" />
                </td>
                <td className="!border-t-0 !py-1">
                  <select value={filterCat} onChange={e => setFilterCat(e.target.value)} aria-label={t('apps.col.category')} className="field field-sm">
                    <option value="">{t('apps.filter.all_categories')}</option>
                    <option value="__none__">{t('apps.filter.no_category')}</option>
                    {categories.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
                  </select>
                </td>
                <td colSpan={2} className="!border-t-0" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((app) => {
                const cat = catById.get(String(app.category_id))
                return (
                  <tr key={app.id} className={selected.has(app.id) ? '!bg-badge' : ''}>
                    <td>
                      <input type="checkbox" checked={selected.has(app.id)} onChange={() => toggleOne(app.id)} className="w-4 h-4" />
                    </td>
                    <td className="!px-2">
                      {app.logo_url
                        ? <img src={app.logo_url} alt="" className="w-9 h-9 object-contain rounded-nav" />
                        : <div className="w-9 h-9 rounded-nav bg-badge text-navy-800 flex items-center justify-center text-sm font-semibold">{app.name[0]?.toUpperCase()}</div>
                      }
                    </td>
                    <td className="max-w-[200px]">
                      <span className="truncate block font-semibold">{app.name}</span>
                      {app.description && <span className="text-[13px] text-text-muted truncate block">{app.description}</span>}
                    </td>
                    <td className="max-w-[240px]">
                      {app.kind === 'file' ? (
                        app.file ? (
                          <a href={`/api/files/tile/${app.id}`} title={t('files.download', { name: app.file.name })} className="flex items-center gap-1.5 text-[13px] hover:underline">
                            <Icon name="download" size={14} />
                            <span className="truncate">{app.file.name}</span>
                            <span className="text-text-muted whitespace-nowrap">{formatSize(app.file.size, i18n.language)}</span>
                          </a>
                        ) : <StatusPill tone="danger">{t('files.missing')}</StatusPill>
                      ) : <span className="truncate block tech text-[13px]">{app.url}</span>}
                      {app.expires_at && (
                        <StatusPill tone={app.expired ? 'warning' : 'neutral'} className="mt-1 !text-[11px]">
                          {t(app.expired ? 'files.expired' : 'files.until', { date: new Date(`${lastDay(app.expires_at)}T12:00`).toLocaleDateString(i18n.language) })}
                        </StatusPill>
                      )}
                      {app.file?.has_password && <StatusPill tone="warning" className="mt-1 !text-[11px]">{t('files.has_password')}</StatusPill>}
                    </td>
                    <td className="whitespace-nowrap">
                      {cat ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                          <span className="text-[13px]">{cat.name}</span>
                        </span>
                      ) : <span className="text-[13px] text-text-muted">—</span>}
                    </td>
                    <td className="max-w-[200px]">
                      {app.groups?.length > 0
                        ? <div className="flex flex-wrap gap-1">
                            {app.groups.slice(0, 2).map(g => (
                              <span key={g} className="pill tone-neutral tech text-[11px] !py-px">{g}</span>
                            ))}
                            {app.groups.length > 2 && <span className="pill tone-neutral text-[11px] !py-px">+{app.groups.length - 2}</span>}
                          </div>
                        : <span className="text-[13px] text-text-muted">{t('apps.all_authenticated')}</span>
                      }
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => move(app, -1)} disabled={apps.indexOf(app) === 0}
                          className="btn-secondary btn-sm btn-icon">↑</button>
                        <button onClick={() => move(app, 1)} disabled={apps.indexOf(app) === apps.length - 1}
                          className="btn-secondary btn-sm btn-icon">↓</button>
                        <button onClick={() => setEditing(app)} aria-label={`${t('common.edit')} ${app.name}`}
                          className="btn-secondary btn-sm btn-icon">✎</button>
                        <button onClick={() => del(app)} aria-label={`${t('common.delete')} ${app.name}`}
                          className="btn-danger btn-sm btn-icon">✕</button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <FileTypes />
    </div>
  )
}

function ThSort({ col, sortCol, sortDir, onSort, children }) {
  return (
    <th className="th-sort" onClick={() => onSort(col)}>
      {children}
      <span className="ml-1">{sortCol === col ? (sortDir === 'asc' ? '↑' : '↓') : <span className="opacity-50">↕</span>}</span>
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

  const chip = (active) => `inline-flex items-center min-h-9 px-4 rounded-full border text-[13px] font-semibold ${
    active ? 'bg-navy-800 border-navy-800 text-surface' : 'bg-surface border-border-chip text-navy-800 hover:border-navy-800'}`

  return (
    <div className="note space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold mr-1">{t('apps.bulk.selected', { count: ids.length })}</span>
        <button onClick={() => setMode(mode === 'category' ? null : 'category')} className={chip(mode === 'category')}>
          {t('apps.bulk.category')}
        </button>
        <button onClick={() => setMode(mode === 'groups' ? null : 'groups')} className={chip(mode === 'groups')}>
          {t('apps.bulk.groups')}
        </button>
        <label className={`${chip(false)} ${saving ? 'opacity-50' : 'cursor-pointer'}`}>
          {t('apps.bulk.logo')}
          <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoBulk} className="sr-only" disabled={saving} />
        </label>
        <button onClick={delBulk} disabled={saving} className="btn-danger btn-sm ml-auto">
          {t('apps.bulk.delete')}
        </button>
      </div>

      {mode === 'category' && (
        <div className="flex items-center gap-2">
          <select value={catVal} onChange={e => setCatVal(e.target.value)} aria-label={t('apps.bulk.category')} className="field !w-auto min-w-56">
            <option value="">{t('apps.form.no_category')}</option>
            {categories.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
          </select>
          <button onClick={apply} disabled={saving} className="btn-secondary">
            {saving ? '…' : t('apps.bulk.apply')}
          </button>
        </div>
      )}

      {mode === 'groups' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {GROUP_MODES.map(m => (
              <button key={m.value} type="button" onClick={() => setGroupsMode(m.value)} className={chip(groupsMode === m.value)}>
                {m.label}
              </button>
            ))}
          </div>
          <p className="hint">
            {GROUP_MODES.find(m => m.value === groupsMode)?.hint}
          </p>
          <GroupPicker value={groups} onChange={setGroups} />
          <button onClick={apply} disabled={saving || groups.length === 0} className="btn-secondary">
            {saving ? '…' : t('apps.bulk.apply')}
          </button>
        </div>
      )}

      {msg && (
        <p className={`text-sm font-medium ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-bad' : 'text-ok'}`}>{msg}</p>
      )}
    </div>
  )
}
