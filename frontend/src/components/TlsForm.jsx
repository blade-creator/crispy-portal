import { useState, useEffect } from 'react'
import { api } from '../api'
import { useTranslation } from 'react-i18next'
import i18n from '../i18n'

export default function TlsForm() {
  const { t } = useTranslation()
  const [tls, setTls] = useState(null)
  const [certFile, setCertFile] = useState(null)
  const [keyFile, setKeyFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [msg, setMsg] = useState('')

  const load = () => api.getTls().then(setTls).catch(console.error)
  useEffect(() => { load() }, [])

  const setMode = async (mode) => {
    try {
      await api.setTlsMode(mode)
      await load()
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    }
  }

  const uploadCert = async (e) => {
    e.preventDefault()
    if (!certFile || !keyFile) return setMsg(t('tls.cert_key_required'))
    setLoading(true); setMsg('')
    try {
      const fd = new FormData()
      fd.append('cert', certFile)
      fd.append('key', keyFile)
      const res = await api.uploadCert(fd)
      setMsg(res.message || t('tls.apply_btn'))
      await load()
    } catch (err) {
      setMsg(t('common.error_prefix', { msg: err.message }))
    } finally {
      setLoading(false)
    }
  }

  if (!tls) return <p className="text-slate-400 text-sm">{t('common.loading')}</p>

  return (
    <div className="space-y-5">
      <div>
        <label className="block text-xs font-medium text-slate-400 mb-2">{t('tls.mode_label')}</label>
        <div className="flex gap-4">
          {['proxy', 'native'].map((m) => (
            <label key={m} className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="tls_mode" value={m} checked={tls.mode === m} onChange={() => setMode(m)} />
              <span className="text-sm text-slate-300">
                {m === 'proxy' ? t('tls.proxy') : t('tls.native')}
              </span>
            </label>
          ))}
        </div>
        {tls.mode === 'proxy' && (
          <p className="text-xs text-slate-500 mt-2">{t('tls.proxy_hint')}</p>
        )}
      </div>

      {tls.mode === 'native' && (
        <form onSubmit={uploadCert} className="space-y-4 border-t border-slate-700 pt-4">
          {tls.hasCert && (
            <div className="p-3 rounded-lg bg-slate-700/50 text-sm">
              <p className="text-slate-300">{t('tls.current_cert')}</p>
              {tls.certExpiry && (
                <p className="text-slate-400 text-xs mt-0.5">
                  {t('tls.expires')} <span className="text-white">{new Date(tls.certExpiry).toLocaleDateString(i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })}</span>
                </p>
              )}
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">{t('tls.cert_label')}</label>
            <input type="file" accept=".pem,.crt" onChange={(e) => setCertFile(e.target.files[0] || null)} className="text-xs text-slate-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">{t('tls.key_label')}</label>
            <input type="file" accept=".pem,.key" onChange={(e) => setKeyFile(e.target.files[0] || null)} className="text-xs text-slate-400" />
          </div>
          {msg && <p className={`text-sm ${msg.startsWith(t('common.error_prefix', { msg: '' }).slice(0, 5)) ? 'text-red-400' : 'text-green-400'}`}>{msg}</p>}
          <button
            type="submit"
            disabled={loading || !certFile || !keyFile}
            className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-sm font-medium text-white transition-colors"
          >
            {loading ? t('tls.applying') : t('tls.apply_btn')}
          </button>
        </form>
      )}
    </div>
  )
}
