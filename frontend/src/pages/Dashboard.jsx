import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../api'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import Shell from '../components/Shell'
import Banner from '../components/Banner'
import AppCard from '../components/AppCard'
import { StatusBanner } from '../components/Status'
import { categoryTint, customisation, pageBackground } from '../lib/theme'

const normalise = (text) => (text || '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export default function Dashboard() {
  const { t } = useTranslation()
  const [apps, setApps] = useState([])
  const [categories, setCategories] = useState([])
  const [favorites, setFavorites] = useState(new Set())
  const [loading, setLoading] = useState(true)
  const [activeCat, setActiveCat] = useState(null)
  const [query, setQuery] = useState('')
  const [params, setParams] = useSearchParams()
  const favoritesView = params.get('view') === 'favorites'
  const { settings } = useSettings()
  // The server sends here a click on a file that is no longer offered
  const [fileGone] = useState(params.get('file') === 'unavailable')
  useEffect(() => { if (fileGone) setParams({}, { replace: true }) }, [fileGone, setParams])

  useEffect(() => {
    Promise.all([
      api.getApps(),
      api.getCategories(),
      api.getFavorites(),
    ]).then(([appList, catList, favIds]) => {
      // Administrators receive every tile; here they see the portal as it is
      setApps(appList.filter((a) => !a.expired && (a.kind !== 'file' || a.file)))
      setCategories(catList)
      setFavorites(new Set(favIds))
    }).catch(console.error).finally(() => setLoading(false))
  }, [])

  const toggleFavorite = async (appId) => {
    const res = await api.toggleFavorite(appId).catch(console.error)
    if (!res) return
    setFavorites((prev) => {
      const next = new Set(prev)
      res.favorite ? next.add(appId) : next.delete(appId)
      return next
    })
  }

  // Category id (as text, 0 = none) → name and monogram colours
  const looks = useMemo(() => {
    const map = new Map(categories.map((c, i) => [String(c.id), { name: c.name, tint: categoryTint(c, i) }]))
    map.set('0', { name: t('common.general'), tint: categoryTint(null, 1) })
    return map
  }, [categories, t])
  const categoryOf = (app) => (looks.has(String(app.category_id)) ? String(app.category_id) : '0')

  // Applications in category order, then their own order
  const ordered = useMemo(() => {
    const rank = new Map(categories.map((c, i) => [String(c.id), i]))
    const of = (app) => rank.get(String(app.category_id)) ?? categories.length
    return [...apps].sort((a, b) => of(a) - of(b))
  }, [apps, categories])

  const filters = [...looks.keys()].filter((id) => ordered.some((a) => categoryOf(a) === id))
    .sort((a, b) => (a === '0') - (b === '0'))

  const search = normalise(query.trim())
  const found = search
    ? ordered.filter((a) => normalise(`${a.name} ${a.description} ${a.file?.name || ''} ${looks.get(categoryOf(a)).name}`).includes(search))
    : ordered
  const favoriteApps = found.filter((a) => favorites.has(a.id))
  const listed = activeCat === null ? found : found.filter((a) => categoryOf(a) === activeCat)

  const background = pageBackground(settings)
  const { logoSize } = customisation(settings)
  const grid = (list) => (
    <ul className="grid gap-5 grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))]">
      {list.map((app) => (
        <AppCard key={app.id} app={app} category={looks.get(categoryOf(app)).name} tint={looks.get(categoryOf(app)).tint}
          logoSize={logoSize} isFavorite={favorites.has(app.id)} onToggleFavorite={toggleFavorite} />
      ))}
    </ul>
  )
  // On a picture or a dark colour, each section sits on its own light panel
  const section = `mt-8 first:mt-0 ${background.needsPanel ? 'bg-cream-50 border border-border rounded-banner p-5' : ''}`
  const heading = 'font-serif font-semibold text-2xl text-navy-800'
  const empty = (text) => <p className="py-10 px-4 text-center text-sm text-text-muted bg-surface border border-border rounded-card">{text}</p>

  return (
    <Shell
      current={favoritesView ? 'favorites' : 'apps'}
      crumbs={[t('shell.portal'), favoritesView ? t('dashboard.tabs.favorites') : t('shell.my_apps')]}
      // A search covers every category
      search={{ value: query, onChange: (value) => { setQuery(value); setActiveCat(null) } }}
      background={background.style}
    >
      {fileGone && <StatusBanner tone="warning" role="alert" className="mb-6">{t('files.unavailable')}</StatusBanner>}
      {!favoritesView && !search && settings.home_banner_hidden !== '1' && <Banner />}

      {loading ? (
        <p className={`${section} text-sm text-text-muted`} role="status">{t('dashboard.loading')}</p>
      ) : (
        <>
          {(favoritesView || (!search && favoriteApps.length > 0)) && (
            <section className={section} aria-labelledby="favorites-title">
              <h2 id="favorites-title" className={`${heading} mb-4`}>{t('dashboard.tabs.favorites')}</h2>
              {favoriteApps.length ? grid(favoriteApps) : empty(search ? t('home.no_result', { query }) : t('dashboard.no_favorites'))}
            </section>
          )}

          {!favoritesView && (
            <section className={section} aria-labelledby="all-title">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                <h2 id="all-title" className={heading}>{t('home.all_apps')}</h2>
                {filters.length > 1 && (
                  <div className="flex flex-wrap gap-2" role="group" aria-label={t('home.filter')}>
                    {[null, ...filters].map((id) => (
                      <button key={id ?? 'all'} type="button" onClick={() => setActiveCat(id)} aria-pressed={activeCat === id}
                        className={`min-h-11 px-5 rounded-full border text-sm font-medium transition-colors ${
                          activeCat === id ? 'bg-navy-800 border-navy-800 text-on-structure' : 'bg-surface border-border-chip text-navy-800 hover:border-navy-800'
                        }`}>
                        {id === null ? t('home.all') : looks.get(id).name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {listed.length ? grid(listed) : empty(apps.length === 0 ? t('dashboard.no_apps') : search ? t('home.no_result', { query }) : t('home.empty_category'))}
            </section>
          )}
        </>
      )}

      <footer className={`mt-8 text-[13px] text-text-muted ${background.needsPanel ? 'inline-block bg-cream-50 rounded-badge px-3 py-1' : ''}`}>
        {settings.site_title && settings.site_title !== 'Crispy Portal' ? settings.site_title : 'Crispy Portal · Crunch your SSO'}
      </footer>
    </Shell>
  )
}
