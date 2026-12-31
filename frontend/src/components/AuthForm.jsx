import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import Icon from './Icons'
import { StatusBanner } from './Status'
import FileInput from './FileInput'
import CopyLine from './CopyLine'

const SAML_FIELDS = [
  { key: 'saml_entrypoint', label: 'IdP Entry Point', placeholder: 'https://keycloak.example.com/realms/myrealm/protocol/saml' },
  { key: 'saml_issuer', label: 'SP Issuer / EntityID', placeholder: 'crispy-portal' },
  { key: 'saml_cert', label: 'IdP Certificate (PEM)', placeholder: 'MIID…', multiline: true },
  { key: 'saml_groups_attr', label: 'Groups attribute', placeholder: 'groups' },
]

function KeycloakConfig({ t }) {
  const origin = window.location.origin
  const on = <span className="tech text-ok">ON</span>
  return (
    <div className="note space-y-4">
      <p className="eyebrow">{t('auth.keycloak.title')}</p>

      <div className="space-y-3">
        <CopyLine label="Valid Redirect URIs" value={`${origin}/auth/oidc/callback`} copyTitle={t('auth.copy_title')} />
        <CopyLine label="Valid Post Logout Redirect URIs" value={`${origin}/`} copyTitle={t('auth.copy_title')} />
        <CopyLine label="Web Origins" value={origin} copyTitle={t('auth.copy_title')} />
        <p className="text-[13px]">
          Access Type : <span className="tech">confidential</span> — Standard Flow : {on}
        </p>
      </div>

      <div className="border-t border-border-status-neutral pt-4 space-y-3">
        <p className="eyebrow">{t('auth.keycloak.groups_title')}</p>

        <div className="rounded-nav bg-surface border border-border-status-neutral p-3 space-y-2">
          <p className="text-sm font-semibold">
            {t('auth.keycloak.method_a')} <span className="text-ok">{t('auth.keycloak.method_a_recommended')}</span>
          </p>
          <p className="text-[13px]">{t('auth.keycloak.method_a_steps')}</p>
          <ul className="text-[13px] list-disc list-inside space-y-1 ml-1">
            <li>Mapper Type : <span className="tech">Group Membership</span></li>
            <li>Token Claim Name : <span className="tech">groups</span></li>
            <li>Add to ID token : {on} ← required</li>
            <li>Add to access token : <span className="tech">ON</span></li>
            <li>Full group path : <span className="tech text-text-muted">OFF</span> (returns "admins" not "/admins")</li>
          </ul>
          <p className="text-[13px] text-navy-600 mt-1">{t('auth.keycloak.method_a_note')}</p>
        </div>

        <div className="rounded-nav bg-surface border border-border-status-neutral p-3 space-y-2">
          <p className="text-sm font-semibold">{t('auth.keycloak.method_b')}</p>
          <p className="text-[13px] [&_span]:font-mono [&_span]:font-medium [&_span]:text-navy-800" dangerouslySetInnerHTML={{ __html: t('auth.keycloak.method_b_desc') }} />
        </div>
      </div>
    </div>
  )
}

// Values to declare on the identity provider (same idea as the Keycloak block of OIDC)
// The values come from APP_BASE_URL, the address the server itself uses: SAML
// refuses to work without it (see _callbackUrl in backend/src/auth/saml.js)
function SamlSpConfig({ settings, t }) {
  const origin = settings._appBaseUrl
  if (!origin) return <StatusBanner tone="warning" role="status">{t('errors.saml_base_url')}</StatusBanner>
  return (
    <div className="note space-y-3">
      <p className="eyebrow">{t('auth.saml.idp_title')}</p>
      <CopyLine label={t('auth.saml.idp_metadata')} value={`${origin}/auth/saml/metadata`} copyTitle={t('auth.copy_title')} />
      <CopyLine label={t('auth.saml.idp_acs')} value={`${origin}/auth/saml/callback`} copyTitle={t('auth.copy_title')} />
      <CopyLine label={t('auth.saml.idp_entity')} value={settings.saml_issuer || 'crispy-portal'} copyTitle={t('auth.copy_title')} />
      <p className="text-[13px]">{t('auth.saml.idp_notes')}</p>
    </div>
  )
}

// Reads the identity provider's metadata (its address or its file) and fills the
// form: nothing is saved until the administrator saves
function SamlImport({ set, t }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const [round, setRound] = useState(0)

  const read = async (payload) => {
    setBusy(true); setError(''); setDone('')
    try {
      const data = await api.readSamlMetadata(payload)
      set('saml_entrypoint', data.entryPoint)
      set('saml_cert', data.certificate)
      setDone(t('auth.saml.import_ok', { entity: data.entityId || data.entryPoint, count: data.certificateCount }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const fromFile = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    await read({ xml: await file.text() })
    setRound((n) => n + 1)
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="card-title">{t('auth.saml.import_title')}</p>
        <p className="hint mt-1">{t('auth.saml.import_hint')}</p>
      </div>
      <div>
        <label htmlFor="saml_metadata_url" className="field-label">{t('auth.saml.import_url')}</label>
        <div className="flex gap-2">
          <input id="saml_metadata_url" type="url" value={url} onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (url.trim() && !busy) void read({ url: url.trim() }) } }}
            placeholder={t('auth.saml.import_url_placeholder')} className="field flex-1 tech" />
          <button type="button" disabled={busy || !url.trim()} onClick={() => void read({ url: url.trim() })} className="btn-secondary">
            {busy ? t('auth.saml.import_fetching') : t('auth.saml.import_fetch')}
          </button>
        </div>
      </div>
      {/^http:\/\//i.test(url.trim()) && (
        <StatusBanner tone="warning" role="status">{t('auth.saml.import_http_warning')}</StatusBanner>
      )}
      <div>
        <p className="field-label">{t('auth.saml.import_file')}</p>
        <FileInput key={round} accept=".xml,text/xml,application/xml" onChange={fromFile} disabled={busy} />
      </div>
      {error && <StatusBanner tone="danger" role="alert">{error}</StatusBanner>}
      {done && <StatusBanner tone="success" role="status">{done}</StatusBanner>}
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
    <div className="space-y-5">
      <KeycloakConfig t={t} />

      <div>
        <label htmlFor="oidc_issuer" className="field-label">Issuer URL</label>
        <div className="flex gap-2">
          <input id="oidc_issuer"
            type="text"
            value={settings.oidc_issuer || ''}
            onChange={(e) => { set('oidc_issuer', e.target.value); setDiscovered(null) }}
            placeholder="https://keycloak.example.com/realms/myrealm"
            className="field flex-1 tech"
          />
          <button
            type="button"
            onClick={discover}
            disabled={discovering}
            className="btn-secondary"
          >
            {discovering ? t('auth.discovering') : t('auth.discover')}
          </button>
        </div>
        {discoverError && (
          <p className="text-[13px] font-medium text-bad mt-1.5">{discoverError}</p>
        )}
      </div>

      {discovered && (
        <div className="banner tone-success flex-col !gap-2">
          <p className="text-sm font-semibold flex items-center gap-2"><Icon name="check" size={18} />{t('auth.discover_success', { issuer: discovered.issuer })}</p>
          {[
            ['Authorization', discovered.authorization_endpoint],
            ['Token', discovered.token_endpoint],
            ['Userinfo', discovered.userinfo_endpoint],
            ['End session', discovered.end_session_endpoint],
            ['JWKS', discovered.jwks_uri],
          ].map(([label, val]) => val ? (
            <div key={label} className="flex gap-2 text-[13px]">
              <span className="w-24 flex-shrink-0 opacity-80">{label}</span>
              <span className="tech break-all">{val}</span>
            </div>
          ) : null)}
          {discovered.scopes_supported?.length > 0 && (
            <div className="flex gap-2 text-[13px] mt-1">
              <span className="w-24 flex-shrink-0 opacity-80">Scopes</span>
              <span>{discovered.scopes_supported.join(', ')}</span>
            </div>
          )}
          {discovered.claims_supported?.length > 0 && (
            <div className="flex gap-2 text-[13px]">
              <span className="w-24 flex-shrink-0 opacity-80">Claims</span>
              <span>{discovered.claims_supported.join(', ')}</span>
            </div>
          )}
        </div>
      )}

      <div>
        <label htmlFor="oidc_client_id" className="field-label">Client ID</label>
        <input id="oidc_client_id"
          type="text"
          value={settings.oidc_client_id || ''}
          onChange={(e) => set('oidc_client_id', e.target.value)}
          placeholder="crispy-portal"
          className="field"
        />
      </div>

      <div>
        <label htmlFor="oidc_client_secret" className="field-label">Client Secret</label>
        <input id="oidc_client_secret"
          type="password"
          value={settings.oidc_client_secret || ''}
          onChange={(e) => set('oidc_client_secret', e.target.value)}
          placeholder="••••••••"
          className="field"
        />
      </div>

      <div>
        <label htmlFor="oidc_scope" className="field-label">{t('auth.additional_scopes_label')}</label>
        <input id="oidc_scope"
          type="text"
          value={settings.oidc_scope || ''}
          onChange={(e) => set('oidc_scope', e.target.value)}
          placeholder="groups roles"
          className="field"
        />
        <p className="hint mt-1.5">
          {t('auth.additional_scopes_hint')}
        </p>
      </div>

      <div>
        <label htmlFor="oidc_groups_claim" className="field-label">
          {t('auth.groups_claim_label')}
          {discovered?.claims_supported?.includes('groups') && (
            <span className="ml-2 text-ok">{t('auth.groups_claim_available')}</span>
          )}
        </label>
        <input id="oidc_groups_claim"
          type="text"
          value={settings.oidc_groups_claim || ''}
          onChange={(e) => set('oidc_groups_claim', e.target.value)}
          placeholder="groups"
          className="field"
        />
        <p className="hint mt-1.5">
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

  if (loading) return <p className="hint">{t('common.loading')}</p>

  const mode = settings.auth_mode || 'oidc'

  return (
    <form onSubmit={save} className="space-y-5">
      <fieldset className="card space-y-3">
        <legend className="card-title float-left w-full mb-3">{t('auth.mode_label')}</legend>
        <div className="flex gap-6 clear-both">
          {['oidc', 'saml'].map((m) => (
            <label key={m} className="flex items-center gap-2 min-h-11 cursor-pointer">
              <input type="radio" name="auth_mode" value={m} checked={mode === m} onChange={() => set('auth_mode', m)} />
              <span className="text-sm uppercase font-semibold tech">{m}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <section className="card">
        {mode === 'oidc' ? (
          <OidcSection settings={settings} set={set} t={t} />
        ) : (
          <div className="space-y-5">
            <SamlSpConfig settings={settings} t={t} />
            <SamlImport set={set} t={t} />
            <div className="space-y-4 border-t border-border pt-5">
            {SAML_FIELDS.map(({ key, label, placeholder, multiline }) => (
              <div key={key}>
                <label htmlFor={key} className="field-label">{label}</label>
                {multiline ? (
                  <textarea id={key}
                    value={settings[key] || ''}
                    onChange={(e) => set(key, e.target.value)}
                    placeholder={placeholder}
                    rows={4}
                    className="field tech text-xs resize-none"
                  />
                ) : (
                  <input id={key}
                    type="text"
                    value={settings[key] || ''}
                    onChange={(e) => set(key, e.target.value)}
                    placeholder={placeholder}
                    className="field"
                  />
                )}
              </div>
            ))}
            </div>
          </div>
        )}
      </section>

      <section className="card">
        <label htmlFor="admin_groups" className="field-label">{t('auth.admin_groups_label')}</label>
        <textarea id="admin_groups"
          value={(JSON.parse(settings.admin_groups || '[]')).join('\n')}
          onChange={(e) => set('admin_groups', JSON.stringify(e.target.value.split('\n').map(s => s.trim()).filter(Boolean)))}
          rows={3}
          placeholder="admin&#10;it-team"
          className="field tech resize-none"
        />
      </section>

      <section className="card">
        <label htmlFor="admin_idle_minutes" className="field-label">{t('auth.idle_label')}</label>
        <input id="admin_idle_minutes" type="number" min="5" max="240" step="1" required
          value={settings.admin_idle_minutes ?? '30'} onChange={(e) => set('admin_idle_minutes', e.target.value)}
          className="field w-32" aria-describedby="admin_idle_hint" />
        <p id="admin_idle_hint" className="hint mt-1.5">{t('auth.idle_hint')}</p>
      </section>

      {mode === 'saml' && (
        <StatusBanner tone="warning">
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="saml_sign"
              checked={settings.saml_want_assertions_signed !== '0'}
              onChange={(e) => set('saml_want_assertions_signed', e.target.checked ? '1' : '0')}
              className="mt-1"
            />
            <div>
              <label htmlFor="saml_sign" className="text-sm font-semibold cursor-pointer">
                {t('auth.saml.sign_label')}
              </label>
              {settings.saml_want_assertions_signed === '0' && (
                <p className="text-[13px] mt-1">{t('auth.saml.sign_warning')}</p>
              )}
            </div>
          </div>
        </StatusBanner>
      )}

      {/* Emergency access reminder */}
      {process.env.NODE_ENV !== 'development' && (
        <StatusBanner tone="neutral" icon="key">
          <p className="text-sm font-semibold">{t('auth.breakglass_title')}</p>
          <p className="text-[13px] mt-0.5">
            {t('auth.breakglass_desc').split('/debug-admin').flatMap((part, i) => (
              i === 0 ? [part] : [<code key={i} className="tech">/debug-admin</code>, part]
            ))}
          </p>
        </StatusBanner>
      )}

      {msg && <StatusBanner tone={msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'danger' : 'success'} role="status">{msg}</StatusBanner>}

      <button type="submit" disabled={saving} className="btn-primary">
        {saving ? t('auth.saving') : t('common.save')}
      </button>
    </form>
  )
}
