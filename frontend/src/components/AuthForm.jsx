import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'

const SAML_FIELDS = [
  { key: 'saml_entrypoint', label: 'IdP Entry Point', placeholder: 'https://keycloak.example.com/realms/myrealm/protocol/saml' },
  { key: 'saml_issuer', label: 'SP Issuer / EntityID', placeholder: 'crispy-portal' },
  { key: 'saml_cert', label: 'IdP Certificate (PEM)', placeholder: 'MIID…', multiline: true },
  { key: 'saml_groups_attr', label: 'Groups attribute', placeholder: 'groups' },
]

function CopyLine({ label, value, copyTitle }) {
  const copy = () => { try { navigator.clipboard.writeText(value) } catch {} }
  return (
    <div>
      <p className="text-xs text-slate-500 mb-0.5">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 text-xs text-indigo-300 bg-slate-900 px-2 py-1 rounded font-mono break-all">{value}</code>
        <button type="button" onClick={copy} title={copyTitle}
          className="text-slate-500 hover:text-white transition-colors px-1.5 py-1 rounded hover:bg-slate-700 text-xs flex-shrink-0">
          📋
        </button>
      </div>
    </div>
  )
}

function KeycloakConfig({ t }) {
  const origin = window.location.origin
  return (
    <div className="rounded-lg bg-slate-800/60 border border-slate-700 p-3 space-y-3">
      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
        {t('auth.keycloak.title')}
      </p>

      <div className="space-y-2">
        <CopyLine label="Valid Redirect URIs" value={`${origin}/auth/oidc/callback`} copyTitle={t('auth.copy_title')} />
        <CopyLine label="Valid Post Logout Redirect URIs" value={`${origin}/`} copyTitle={t('auth.copy_title')} />
        <CopyLine label="Web Origins" value={origin} copyTitle={t('auth.copy_title')} />
        <p className="text-xs text-slate-500">
          Access Type : <span className="text-slate-300">confidential</span> — Standard Flow : <span className="text-slate-300">ON</span>
        </p>
      </div>

      <div className="border-t border-slate-700 pt-3 space-y-2">
        <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('auth.keycloak.groups_title')}</p>

        <div className="rounded bg-slate-900/60 p-2.5 space-y-1">
          <p className="text-xs font-medium text-slate-300">
            {t('auth.keycloak.method_a')} <span className="text-green-400">{t('auth.keycloak.method_a_recommended')}</span>
          </p>
          <p className="text-xs text-slate-400">{t('auth.keycloak.method_a_steps')}</p>
          <ul className="text-xs text-slate-400 list-disc list-inside space-y-0.5 ml-1">
            <li>Mapper Type : <span className="text-slate-200">Group Membership</span></li>
            <li>Token Claim Name : <span className="text-slate-200">groups</span></li>
            <li>Add to ID token : <span className="text-green-400">ON</span> ← required</li>
            <li>Add to access token : ON</li>
            <li>Full group path : OFF (returns "admins" not "/admins")</li>
          </ul>
          <p className="text-xs text-indigo-400 mt-1">{t('auth.keycloak.method_a_note')}</p>
        </div>

        <div className="rounded bg-slate-900/60 p-2.5 space-y-1">
          <p className="text-xs font-medium text-slate-300">{t('auth.keycloak.method_b')}</p>
          <p className="text-xs text-slate-400" dangerouslySetInnerHTML={{ __html: t('auth.keycloak.method_b_desc') }} />
        </div>
      </div>
    </div>
  )
}

function OidcSection({ settings, set, t }) {
  const [discovering, setDiscovering] = useState(false)
  const [discovered, setDiscovered] = useState(null)
  const [discoverError, setDiscoverError] = useState('')

  const discover = async () => {
    const issuer = settings.oidc_issuer?.trim()
    if (!issuer) { setDiscoverError(t('auth.discover_error_empty')); return }
    setDiscovering(true); setDiscoverError(''); setDiscovered(null)
    try {
      const res = await fetch(`/api/settings/oidc-discover?issuer=${encodeURIComponent(issuer)}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Error')
      setDiscovered(data)
    } catch (err) {
      setDiscoverError(err.message)
    } finally {
      setDiscovering(false)
    }
  }

  return (
    <div className="space-y-3">
      <KeycloakConfig t={t} />

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Issuer URL</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={settings.oidc_issuer || ''}
            onChange={(e) => { set('oidc_issuer', e.target.value); setDiscovered(null) }}
            placeholder="https://keycloak.example.com/realms/myrealm"
            className="flex-1 bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="button"
            onClick={discover}
            disabled={discovering}
            className="px-3 py-2 bg-slate-700 hover:bg-slate-600 border border-slate-600 disabled:opacity-50 rounded-lg text-sm text-slate-300 hover:text-white transition-colors whitespace-nowrap"
          >
            {discovering ? t('auth.discovering') : t('auth.discover')}
          </button>
        </div>
        {discoverError && (
          <p className="text-xs text-red-400 mt-1">{discoverError}</p>
        )}
      </div>

      {discovered && (
        <div className="rounded-lg bg-green-900/20 border border-green-700/40 p-3 space-y-1.5">
          <p className="text-xs font-semibold text-green-400 mb-2">{t('auth.discover_success', { issuer: discovered.issuer })}</p>
          {[
            ['Authorization', discovered.authorization_endpoint],
            ['Token', discovered.token_endpoint],
            ['Userinfo', discovered.userinfo_endpoint],
            ['End session', discovered.end_session_endpoint],
            ['JWKS', discovered.jwks_uri],
          ].map(([label, val]) => val ? (
            <div key={label} className="flex gap-2 text-xs">
              <span className="text-slate-500 w-24 flex-shrink-0">{label}</span>
              <span className="text-slate-300 font-mono break-all">{val}</span>
            </div>
          ) : null)}
          {discovered.scopes_supported?.length > 0 && (
            <div className="flex gap-2 text-xs mt-1">
              <span className="text-slate-500 w-24 flex-shrink-0">Scopes</span>
              <span className="text-slate-300">{discovered.scopes_supported.join(', ')}</span>
            </div>
          )}
          {discovered.claims_supported?.length > 0 && (
            <div className="flex gap-2 text-xs">
              <span className="text-slate-500 w-24 flex-shrink-0">Claims</span>
              <span className="text-slate-300">{discovered.claims_supported.join(', ')}</span>
            </div>
          )}
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Client ID</label>
        <input
          type="text"
          value={settings.oidc_client_id || ''}
          onChange={(e) => set('oidc_client_id', e.target.value)}
          placeholder="crispy-portal"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">Client Secret</label>
        <input
          type="password"
          value={settings.oidc_client_secret || ''}
          onChange={(e) => set('oidc_client_secret', e.target.value)}
          placeholder="••••••••"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('auth.additional_scopes_label')}</label>
        <input
          type="text"
          value={settings.oidc_scope || ''}
          onChange={(e) => set('oidc_scope', e.target.value)}
          placeholder="groups roles"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <p className="text-xs text-slate-500 mt-1">
          {t('auth.additional_scopes_hint')}
        </p>
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-400 mb-1">
          {t('auth.groups_claim_label')}
          {discovered?.claims_supported?.includes('groups') && (
            <span className="ml-2 text-green-400">{t('auth.groups_claim_available')}</span>
          )}
        </label>
        <input
          type="text"
          value={settings.oidc_groups_claim || ''}
          onChange={(e) => set('oidc_groups_claim', e.target.value)}
          placeholder="groups"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <p className="text-xs text-slate-500 mt-1">
          {t('auth.groups_claim_hint')}
        </p>
      </div>
    </div>
  )
}

export default function AuthForm() {
  const { t } = useTranslation()
  const [settings, setSettings] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    api.getSettings().then((s) => { setSettings(s); setLoading(false) }).catch(console.error)
  }, [])

  const set = (k, v) => setSettings((s) => ({ ...s, [k]: v }))

  const save = async (e) => {
    e.preventDefault()
    setSaving(true); setMsg('')
    try {
      await api.updateSettings(settings)
      setMsg(t('auth.saved'))
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p className="text-slate-400 text-sm">{t('common.loading')}</p>

  const mode = settings.auth_mode || 'oidc'

  return (
    <form onSubmit={save} className="space-y-4">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-2">{t('auth.mode_label')}</label>
        <div className="flex gap-4">
          {['oidc', 'saml'].map((m) => (
            <label key={m} className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="auth_mode" value={m} checked={mode === m} onChange={() => set('auth_mode', m)} />
              <span className="text-sm text-slate-300 uppercase font-medium">{m}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="border-t border-slate-700 pt-4">
        {mode === 'oidc' ? (
          <OidcSection settings={settings} set={set} t={t} />
        ) : (
          SAML_FIELDS.map(({ key, label, placeholder, multiline }) => (
            <div key={key} className="mb-3">
              <label className="block text-xs font-medium text-slate-400 mb-1">{label}</label>
              {multiline ? (
                <textarea
                  value={settings[key] || ''}
                  onChange={(e) => set(key, e.target.value)}
                  placeholder={placeholder}
                  rows={4}
                  className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />
              ) : (
                <input
                  type="text"
                  value={settings[key] || ''}
                  onChange={(e) => set(key, e.target.value)}
                  placeholder={placeholder}
                  className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              )}
            </div>
          ))
        )}
      </div>

      <div className="border-t border-slate-700 pt-4">
        <label className="block text-xs font-medium text-slate-400 mb-1">{t('auth.admin_groups_label')}</label>
        <textarea
          value={(JSON.parse(settings.admin_groups || '[]')).join('\n')}
          onChange={(e) => set('admin_groups', JSON.stringify(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)))}
          rows={3}
          placeholder="admin&#10;it-team"
          className="w-full bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
        />
      </div>

      {mode === 'saml' && (
        <div className="flex items-start gap-3 p-3 rounded-lg bg-amber-900/20 border border-amber-700/40">
          <input
            type="checkbox"
            id="saml_sign"
            checked={settings.saml_want_assertions_signed !== '0'}
            onChange={(e) => set('saml_want_assertions_signed', e.target.checked ? '1' : '0')}
            className="mt-0.5"
          />
          <div>
            <label htmlFor="saml_sign" className="text-sm text-amber-300 font-medium cursor-pointer">
              {t('auth.saml.sign_label')}
            </label>
            {settings.saml_want_assertions_signed === '0' && (
              <p className="text-xs text-amber-400 mt-1">{t('auth.saml.sign_warning')}</p>
            )}
          </div>
        </div>
      )}

      {/* Emergency access reminder */}
      {process.env.NODE_ENV !== 'development' && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-slate-800/60 border border-slate-700">
          <span className="text-slate-500 text-sm flex-shrink-0 mt-0.5">🔑</span>
          <div>
            <p className="text-xs font-medium text-slate-400">{t('auth.breakglass_title')}</p>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('auth.breakglass_desc').replace('/debug-admin', '')}
              <code className="text-indigo-400 font-mono">/debug-admin</code>.
              {' '}{t('auth.breakglass_desc').split('/debug-admin')[1] || ''}
            </p>
          </div>
        </div>
      )}

      {msg && <p className={`text-sm ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>}

      <button
        type="submit"
        disabled={saving}
        className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
      >
        {saving ? t('auth.saving') : t('common.save')}
      </button>
    </form>
  )
}
