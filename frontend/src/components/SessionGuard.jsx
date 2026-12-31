import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api, leaveEndedSession } from '../api'
import { StatusBanner } from './Status'

const IDLE_WARNING = 60          // seconds before the end, without activity
const MAX_WARNING = 5 * 60       // seconds before the maximum duration
const REPORT_EVERY = 60_000      // activity is reported at most once a minute

// Warns an administrator before the end of the session. The server decides (see
// backend/src/lib/admin-session.js); this only shows the time left, and reports
// that someone is working on the page: typing in a form sends no request.
// Before a warning the server is asked again, as another tab may be in use. Once
// the time is over, the same question is refused and api.js opens the sign-in page.
export default function SessionGuard({ local }) {
  const { t } = useTranslation()
  const [left, setLeft] = useState(null)      // { idle, max } in seconds, near an end
  const dialog = useRef(null)
  const state = useRef({ idleEnd: Infinity, maxEnd: Infinity, active: false, reported: 0, warned: false, busy: false, asked: 0 })

  const ask = useCallback(async (background) => {
    const s = state.current
    const turn = ++s.asked
    if (!background) { s.active = false; s.reported = Date.now() }
    try {
      const session = await api.getSession(background)
      if (turn !== s.asked) return   // a later question has the right answer
      s.idleEnd = session ? Date.now() + session.idleLeft * 1000 : Infinity
      s.maxEnd = session ? Date.now() + session.maxLeft * 1000 : Infinity
    } catch (err) {
      // Already closed by another tab (when this one closes it, api.js does the same)
      if (err.status === 401) leaveEndedSession(Date.now() >= s.idleEnd - 5000 ? 'idle' : 'closed', local)
      // Anything else, such as the network: the activity will be reported again
      else if (!background) s.active = true
    }
  }, [local])

  useEffect(() => {
    const s = state.current
    const onActivity = () => { s.active = true }
    const check = async () => {
      if (s.active && Date.now() - s.reported >= REPORT_EVERY) await ask(false)
      const seconds = () => ({ idle: Math.ceil((s.idleEnd - Date.now()) / 1000), max: Math.ceil((s.maxEnd - Date.now()) / 1000) })
      let now = seconds()
      // On entering the warning, then at the end: ask the server
      if ((now.idle <= IDLE_WARNING && !s.warned) || now.idle <= 0 || now.max <= 0) { await ask(true); now = seconds() }
      s.warned = now.idle <= IDLE_WARNING
      setLeft(s.warned || now.max <= MAX_WARNING ? now : null)
    }
    // One check at a time: on a slow network, nothing is shown before the answer
    const tick = async () => {
      if (s.busy) return
      s.busy = true
      await check()
      s.busy = false
    }
    void ask(false)
    const timer = setInterval(() => { void tick() }, 1000)
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove']
    for (const name of events) window.addEventListener(name, onActivity, { passive: true, capture: true })
    return () => {
      clearInterval(timer)
      for (const name of events) window.removeEventListener(name, onActivity, { capture: true })
    }
  }, [ask])

  const idle = left !== null && left.idle <= IDLE_WARNING && left.idle < left.max
  useEffect(() => {
    if (idle && !dialog.current?.open) dialog.current?.showModal()
    if (!idle && dialog.current?.open) dialog.current.close()
  }, [idle])

  const stay = () => { state.current.warned = false; void ask(false).then(() => setLeft(null)) }

  return (
    <>
      <dialog ref={dialog} onCancel={(e) => { e.preventDefault(); stay() }} aria-labelledby="session_title"
        className="m-auto w-[calc(100%-2rem)] max-w-md card backdrop:bg-navy-950/50">
        <h2 id="session_title" className="card-title">{t('session.idle_title')}</h2>
        <p className="text-sm text-text-muted mt-2">{t('session.idle_text')}</p>
        <p className="text-3xl font-semibold text-navy-800 tabular-nums my-4" role="timer">{t('session.seconds', { count: Math.max(0, left?.idle ?? 0) })}</p>
        <button type="button" onClick={stay} className="btn-primary">{t('session.stay')}</button>
      </dialog>
      {left !== null && !idle && (
        // At the top: the "Save" buttons are at the bottom of the forms
        <div className="fixed top-18 inset-x-4 z-30 mx-auto max-w-xl">
          <StatusBanner tone="warning" role="status">{t('session.max_text', { count: Math.max(1, Math.ceil(left.max / 60)) })}</StatusBanner>
        </div>
      )}
    </>
  )
}
