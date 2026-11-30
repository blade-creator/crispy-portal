import { useState, useEffect, useMemo } from 'react'
import { api } from '../api'
import { useSettings } from '../App'
import { useTranslation } from 'react-i18next'
import Navbar from '../components/Navbar'
import AppCard from '../components/AppCard'

export default function Dashboard() {
  const { t } = useTranslation()
  const [apps, setApps] = useState([])
  const [categories, setCategories] = useState([])
  const [favorites, setFavorites] = useState(new Set())
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState('all')
  const [activeCat, setActiveCat] = useState(null)
  const { settings } = useSettings()

  useEffect(() => {
    Promise.all([
      api.getApps(),
      api.getCategories(),
      api.getFavorites(),
    ]).then(([appList, catList, favIds]) => {
      setApps(appList)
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

  const grouped = useMemo(() => {
    const map = {}
    for (const app of apps) {
      const key = app.category_id ?? 0
      if (!map[key]) map[key] = []
      map[key].push(app)
    }
    return map
  }, [apps])

  const favoriteApps = apps.filter((a) => favorites.has(a.id))

  const jumpTo = (catId) => {
    setTab('all')
    setActiveCat(catId)
  }

  const activeCats = useMemo(() => {
    const result = categories.filter((c) => grouped[c.id]?.length)
    if (grouped[0]?.length) result.push({ id: 0, name: t('common.general'), color: '#64748b' })
    return result
  }, [categories, grouped, t])

  const bgColor = settings.site_bg_color || '#0f172a'
  const bgStyle = settings.site_bg_type === 'image' && settings.site_bg_image_path
    ? { backgroundColor: bgColor, backgroundImage: `url(${settings.site_bg_image_path})`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundAttachment: 'fixed', backgroundRepeat: 'no-repeat' }
    : { backgroundColor: bgColor }

  if (loading) {
    return (
      <div className="min-h-screen bg-transition flex items-center justify-center" style={bgStyle}>
        <div className="flex flex-col items-center gap-3">
          <div className="w-6 h-6 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" />
          <p className="text-slate-500 text-sm">{t('dashboard.loading')}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-transition" style={bgStyle}>
      <Navbar />

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center gap-0 mb-8 border-b border-slate-700/60 overflow-x-auto">
          <TabBtn active={tab === 'all' && activeCat === null} onClick={() => { setTab('all'); setActiveCat(null) }}>
            {t('dashboard.tabs.all')}
          </TabBtn>
          <TabBtn active={tab === 'favorites'} onClick={() => { setTab('favorites'); setActiveCat(null) }}>
            <span className="text-yellow-400 mr-1.5">★</span>
            {t('dashboard.tabs.favorites')}
            {favorites.size > 0 && (
              <span className="ml-1.5 px-1.5 py-0.5 bg-slate-700 text-slate-300 text-xs rounded font-medium tabular-nums">
                {favorites.size}
              </span>
            )}
          </TabBtn>

          {activeCats.length > 0 && (
            <>
              <div className="w-px h-4 bg-slate-700 mx-2 self-center flex-shrink-0" />
              {activeCats.map((cat) => {
                const isActive = tab === 'all' && activeCat === cat.id
                return (
                  <button
                    key={cat.id}
                    onClick={() => jumpTo(cat.id)}
                    className={`flex items-center gap-1.5 px-4 py-2.5 text-sm border-b-2 -mb-px transition-colors whitespace-nowrap flex-shrink-0 ${
                      isActive
                        ? 'text-white border-indigo-500'
                        : 'text-slate-400 border-transparent hover:text-slate-200 hover:border-slate-600'
                    }`}
                  >
                    <span className="w-2 h-2 rounded-sm flex-shrink-0" style={{ backgroundColor: cat.color }} />
                    {cat.name}
                  </button>
                )
              })}
            </>
          )}
        </div>

        {tab === 'favorites' ? (
          <FavoritesView apps={favoriteApps} favorites={favorites} onToggleFavorite={toggleFavorite} />
        ) : (
          <AllAppsView
            apps={apps}
            grouped={grouped}
            categories={categories}
            activeCat={activeCat}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
          />
        )}
      </main>
    </div>
  )
}

function TabBtn({ active, onClick, children }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center px-4 py-2.5 text-sm font-medium transition-colors whitespace-nowrap border-b-2 -mb-px ${
        active ? 'text-white border-indigo-500' : 'text-slate-400 border-transparent hover:text-slate-200 hover:border-slate-600'
      }`}
    >
      {children}
    </button>
  )
}

function AppGrid({ apps, favorites, onToggleFavorite }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
      {apps.map((app) => (
        <AppCard
          key={app.id}
          app={app}
          isFavorite={favorites.has(app.id)}
          onToggleFavorite={onToggleFavorite}
        />
      ))}
    </div>
  )
}

function AllAppsView({ apps, grouped, categories, activeCat, favorites, onToggleFavorite }) {
  const { t } = useTranslation()

  if (apps.length === 0) {
    return (
      <div className="py-16 text-center text-slate-600 border border-dashed border-slate-700/60 rounded-lg">
        <p className="text-sm">{t('dashboard.no_apps')}</p>
      </div>
    )
  }

  const allSections = []
  for (const cat of categories) {
    if (grouped[cat.id]?.length) {
      allSections.push({ id: cat.id, name: cat.name, color: cat.color, apps: grouped[cat.id] })
    }
  }
  if (grouped[0]?.length) {
    allSections.push({ id: 0, name: t('common.general'), color: '#64748b', apps: grouped[0] })
  }

  const sections = activeCat !== null
    ? allSections.filter((s) => s.id === activeCat)
    : allSections

  if (sections.length === 0) return null

  return (
    <div className="space-y-10">
      {sections.map((section) => (
        <div key={section.id}>
          {activeCat === null && (
            <div className="flex items-center gap-2.5 mb-5">
              <span className="w-1.5 h-1.5 rounded-sm flex-shrink-0" style={{ backgroundColor: section.color }} />
              <h2 className="text-xs font-semibold text-slate-500 uppercase tracking-[0.1em]">{section.name}</h2>
              <div className="flex-1 h-px bg-slate-700/60" />
              <span className="text-xs text-slate-600 tabular-nums">{section.apps.length}</span>
            </div>
          )}
          <AppGrid apps={section.apps} favorites={favorites} onToggleFavorite={onToggleFavorite} />
        </div>
      ))}
    </div>
  )
}

function FavoritesView({ apps, favorites, onToggleFavorite }) {
  const { t } = useTranslation()
  if (apps.length === 0) {
    return (
      <div className="py-16 text-center text-slate-600 border border-dashed border-slate-700/60 rounded-lg">
        <p className="text-sm">{t('dashboard.no_favorites')}</p>
      </div>
    )
  }
  return <AppGrid apps={apps} favorites={favorites} onToggleFavorite={onToggleFavorite} />
}
