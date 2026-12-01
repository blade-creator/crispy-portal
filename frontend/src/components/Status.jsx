import Icon from './Icons'

// Statuses are shown with an icon and a text, never by colour alone (DESIGN.md, "Statuts")
const ICONS = { success: 'check', warning: 'alert', danger: 'xmark', neutral: 'info' }

export function StatusPill({ tone = 'neutral', icon, children, className = '' }) {
  return (
    <span className={`pill tone-${tone} ${className}`}>
      <Icon name={icon || ICONS[tone]} size={14} />
      {children}
    </span>
  )
}

export function StatusBanner({ tone = 'neutral', icon, children, className = '', ...rest }) {
  return (
    <div className={`banner tone-${tone} ${className}`} {...rest}>
      <Icon name={icon || ICONS[tone]} size={20} className="mt-px" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
