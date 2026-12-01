// Flat geometric shapes (DESIGN.md), in the colours of the theme
export default function Illustration({ className = '' }) {
  return (
    <svg viewBox="0 0 423 242" aria-hidden="true" className={className}>
      <rect x="0" y="55" width="188" height="33" rx="16.5" className="fill-illustration-soft" />
      <rect x="207" y="207" width="212" height="33" rx="16.5" className="fill-illustration-soft" />
      <path d="M74 217 245 97" fill="none" strokeWidth="38" strokeLinecap="round" className="stroke-illustration-mid" />
      <path d="M188 143 368 17" fill="none" strokeWidth="40" strokeLinecap="round" className="stroke-illustration-strong" />
      <circle cx="106" cy="215" r="24" className="fill-amber-400" />
      <circle cx="410" cy="215" r="12" className="fill-amber-400" />
      <circle cx="240" cy="145" r="29" fill="none" strokeWidth="8" className="stroke-cyan-300" />
      <circle cx="240" cy="145" r="6" className="fill-cyan-300" />
      <circle cx="340" cy="76" r="23" className="fill-on-structure" />
      <circle cx="340" cy="76" r="8" className="fill-navy-800" />
    </svg>
  )
}
