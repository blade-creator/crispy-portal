import { useState, useEffect, createContext, useContext, lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { api } from './api'
import { applyBrand } from './lib/theme'
import { showsAdmin } from './lib/admin-rights'
import SessionGuard from './components/SessionGuard'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'

// Lazy-loaded → reduces initial bundle size for non-admin users
const Admin = lazy(() => import('./pages/Admin'))
const DebugAdmin = lazy(() => import('./pages/DebugAdmin'))

const Spinner = () => (
  <div className="min-h-screen bg-cream-50 flex items-center justify-center">
    <div className="w-8 h-8 border-2 border-navy-800 border-t-transparent rounded-full animate-spin" />
  </div>
)

export const UserContext = createContext(null)
export const SettingsContext = createContext({})

export function useUser() { return useContext(UserContext) }
export function useSettings() { return useContext(SettingsContext) }

export default function App() {
  const [user, setUser] = useState(undefined) // undefined = loading
  const [settings, setSettings] = useState({})

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null))
    api.getPublicSettings().then(setSettings).catch(() => {})
  }, [])

  // The administrator's brand colours replace the design tokens
  useEffect(() => { applyBrand(settings) }, [settings.site_structure_color, settings.site_accent_color])

  useEffect(() => {
    if (settings.site_title) {
      document.title = settings.site_title
    }
    if (settings.site_logo_path) {
      let link = document.querySelector("link[rel~='icon']")
      if (!link) {
        link = document.createElement('link')
        link.rel = 'icon'
        document.head.appendChild(link)
      }
      link.href = settings.site_logo_path
    }
  }, [settings.site_logo_path, settings.site_title])

  if (user === undefined) return <Spinner />

  return (
    <SettingsContext.Provider value={{ settings, reload: () => api.getPublicSettings().then(setSettings) }}>
      <UserContext.Provider value={{ user, setUser }}>
        {showsAdmin(user) && <SessionGuard local={Boolean(user.local)} />}
        <BrowserRouter>
          <Suspense fallback={<Spinner />}>
            <Routes>
              <Route path="/login" element={user ? <Navigate to="/" /> : <Login />} />
              <Route path="/" element={user ? <Dashboard /> : <Navigate to="/login" />} />
              <Route path="/admin" element={user ? <Admin /> : <Navigate to="/login?next=/admin" />} />
              <Route path="/debug-admin" element={user ? <Navigate to="/admin" /> : <DebugAdmin />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </UserContext.Provider>
    </SettingsContext.Provider>
  )
}
