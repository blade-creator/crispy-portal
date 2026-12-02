import Icon from './Icons'

// A value to copy into another tool, with its copy button
export default function CopyLine({ label, value, copyTitle }) {
  // The clipboard is missing on a page that is not served over HTTPS
  const copy = () => { navigator.clipboard?.writeText(value).catch(() => {}) }
  return (
    <div>
      <p className="hint mb-1">{label}</p>
      <div className="flex items-center gap-2">
        <code className="code-block flex-1 bg-surface">{value}</code>
        <button type="button" onClick={copy} title={copyTitle} aria-label={copyTitle} className="btn-secondary btn-sm btn-icon flex-shrink-0">
          <Icon name="copy" size={16} />
        </button>
      </div>
    </div>
  )
}
