import i18n from './i18n'

const BASE = ''

async function request(method, path, body, isText = false) {
  const opts = {
    method,
    credentials: 'same-origin',
    // Required by the server for any change (protection against cross-site requests)
    headers: { 'X-Requested-With': 'crispy-portal' },
  }
  if (body && !(body instanceof FormData)) {
    opts.headers['Content-Type'] = isText ? 'text/plain' : 'application/json'
    opts.body = isText ? body : JSON.stringify(body)
  } else if (body instanceof FormData) {
    opts.body = body
  }
  const res = await fetch(BASE + path, opts)
  if (!res.ok) throw failure(await res.json().catch(() => ({ error: res.statusText })))
  if (res.status === 204) return null
  return res.json()
}

// The body of a refusal → an error to show
function failure(err) {
  // The admin right must be confirmed (one hour after the SSO sign-in): the
  // reloaded admin screen sends the administrator through SSO again
  if (err.code === 'admin_recheck') window.location.reload()
  // Errors with a code have a translation
  if (err.code && i18n.exists(`errors.${err.code}`)) return new Error(i18n.t(`errors.${err.code}`, { values: err.values }))
  return new Error(typeof err.error === 'string' && err.error ? err.error : i18n.t('errors.unknown'))
}

// XMLHttpRequest: fetch cannot tell how much has been sent
function uploadFile(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/files')
    xhr.setRequestHeader('X-Requested-With', 'crispy-portal')
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name))
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total) }
    xhr.onerror = () => reject(new Error(i18n.t('files.send_failed')))
    xhr.onload = () => {
      let body = {}
      try { body = JSON.parse(xhr.responseText) } catch { /* a proxy's own error page */ }
      if (xhr.status === 201) resolve(body)
      else reject(failure(body))
    }
    xhr.send(file)
  })
}

export const api = {
  me: () => request('GET', '/auth/me'),
  getPublicSettings: () => request('GET', '/api/settings/public'),

  getApps: () => request('GET', '/api/apps'),
  createApp: (fd) => request('POST', '/api/apps', fd),
  updateApp: (id, fd) => request('PUT', `/api/apps/${id}`, fd),
  deleteApp: (id) => request('DELETE', `/api/apps/${id}`),
  reorderApps: (items) => request('PUT', '/api/apps/reorder', items),
  // Records the opening of a tile in the audit log. Not through request(): the
  // click must never wait for it or show an error. keepalive lets it finish
  // even if the tile opens in this tab. The header is the one every change needs
  // (without it the server refused the request, and nothing was recorded).
  logAppAccess: (id) => fetch(`/api/apps/${id}/access`, {
    method: 'POST',
    credentials: 'same-origin',
    keepalive: true,
    headers: { 'X-Requested-With': 'crispy-portal' },
  }).catch(() => {}),
  getFiles: () => request('GET', '/api/files'),
  setFileExtensions: (extensions) => request('PUT', '/api/files/extensions', { extensions }),
  uploadFile,
  uploadAppLogo: (fd) => request('POST', '/api/apps/upload-logo', fd),
  bulkUpdateApps: (payload) => request('PUT', '/api/apps/bulk', payload),
  importAppsCsv: (fd) => request('POST', '/api/apps/import-csv', fd),
  downloadCsvTemplate: async () => {
    const res = await fetch('/api/apps/csv-template', { credentials: 'same-origin' })
    if (!res.ok) throw new Error('Template download error')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'dashboard-apps-template.csv'; a.click()
    URL.revokeObjectURL(url)
  },

  getSettings: () => request('GET', '/api/settings'),
  updateSettings: (data) => request('PUT', '/api/settings', data),
  uploadLogo: (fd) => request('POST', '/api/settings/logo', fd),
  readSamlMetadata: (data) => request('POST', '/api/settings/saml-metadata', data),
  uploadBackground: (fd) => request('POST', '/api/settings/background', fd),
  uploadLoginImage: (fd) => request('POST', '/api/settings/login-image', fd),

  getTls: () => request('GET', '/api/tls'),
  setTlsOptions: (options) => request('PUT', '/api/tls/options', options),
  resetCert: () => request('DELETE', '/api/tls/cert'),
  uploadCert: (fd) => request('POST', '/api/tls/cert', fd),
  getCertExpiry: () => request('GET', '/api/tls/expiry'),
  createCsr: (body) => request('POST', '/api/tls/csr', body),
  renewCsr: () => request('POST', '/api/tls/csr/renew'),
  cancelCsr: () => request('DELETE', '/api/tls/csr'),
  uploadCsrAnswer: (fd) => request('POST', '/api/tls/csr/cert', fd),
  getAcme: () => request('GET', '/api/tls/acme'),
  setAcme: (settings) => request('PUT', '/api/tls/acme', settings),
  requestAcme: () => request('POST', '/api/tls/acme/request'),
  verifyAcme: (force = false) => request('POST', '/api/tls/acme/verify', { force }),
  disableAcme: () => request('DELETE', '/api/tls/acme'),
  testAcmeDns: (body) => request('POST', '/api/tls/acme/dns-test', body),

  exportBackup: async () => {
    const res = await fetch('/api/backup/export', { credentials: 'same-origin' })
    if (!res.ok) throw new Error('Export failed')
    const blob = await res.blob()
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `dashboard-backup-${Date.now()}.json.enc`
    a.click()
    URL.revokeObjectURL(url)
  },
  importBackup: (text) => request('POST', '/api/backup/import', text, true),

  getAudit: (limit = 100) => request('GET', `/api/audit?limit=${limit}`),
  getAuditStats: () => request('GET', '/api/audit/stats'),
  setAuditRetention: (days) => request('PUT', '/api/audit/retention', { days }),

  getLocalAdmins: () => request('GET', '/api/local-admins'),
  createLocalAdmin: (data) => request('POST', '/api/local-admins', data),
  deleteLocalAdmin: (id) => request('DELETE', `/api/local-admins/${id}`),
  resetLocalAdminOtp: (id) => request('POST', `/api/local-admins/${id}/reset-otp`),
  resetLocalAdminPassword: (id, password) => request('POST', `/api/local-admins/${id}/reset-password`, { password }),
  unlockLocalAdmin: (id) => request('POST', `/api/local-admins/${id}/unlock`),
  setLocalAdminPolicy: (policy) => request('PUT', '/api/local-admins/policy', policy),

  getApiTokens: () => request('GET', '/api/api-tokens'),
  setApiEnabled: (enabled) => request('PUT', '/api/api-tokens/enabled', { enabled }),
  createApiToken: (data) => request('POST', '/api/api-tokens', data),
  deleteApiToken: (id) => request('DELETE', `/api/api-tokens/${id}`),

  getSystemHealth: () => request('GET', '/api/system/health'),
  getSystemCluster: () => request('GET', '/api/system/cluster'),

  getCategories: () => request('GET', '/api/categories'),
  createCategory: (data) => request('POST', '/api/categories', data),
  updateCategory: (id, data) => request('PUT', `/api/categories/${id}`, data),
  deleteCategory: (id) => request('DELETE', `/api/categories/${id}`),
  reorderCategories: (items) => request('PUT', '/api/categories/reorder', items),

  getFavorites: () => request('GET', '/api/favorites'),
  toggleFavorite: (id) => request('POST', `/api/favorites/${id}`),
}
