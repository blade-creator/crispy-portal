// Sizes shown to administrators ("12,4 Mo", "850 Ko"): in the page language,
// with the units each language expects (French: octets → Ko, Mo, Go).
const UNITS = {
  fr: ['o', 'Ko', 'Mo', 'Go', 'To'],
  en: ['B', 'KB', 'MB', 'GB', 'TB'],
}

export function formatSize(bytes, language = 'en') {
  const units = UNITS[String(language).slice(0, 2)] || UNITS.en
  let value = Number(bytes) || 0
  let i = 0
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++ }
  const digits = i === 0 || value >= 100 ? 0 : 1
  return `${value.toLocaleString(language, { maximumFractionDigits: digits })}\u00A0${units[i]}`
}
