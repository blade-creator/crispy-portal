// What an administrator may customise, and how it stays readable. Without a
// setting, the tokens of style.css apply (DESIGN.md).

// Former default values stored in the database: they mean "not customised"
const FORMER_DEFAULTS = {
  site_bg_color: '#0f172a',
  site_accent_color: '#6366f1',
  tile_logo_size: '48',
  category_color: '#6366f1',
}

// Values shown by the colour pickers when nothing is customised
export const DESIGN_DEFAULTS = {
  structure: '#14305a',
  accent: '#f2a33a',
  background: '#fbf8f1',
  logoSize: 44,
  structureDark: '#0e2142',
  textMuted: '#5a6579',
}

const HEX = /^#[0-9a-f]{6}$/i
const WHITE = '#ffffff'
const BLACK = '#000000'

const chosen = (value, formerDefault) =>
  HEX.test(value || '') && value.toLowerCase() !== formerDefault ? value.toLowerCase() : null

const channels = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

export function mix(a, b, weightOfA) {
  const [x, y] = [channels(a), channels(b)]
  return '#' + x.map((v, i) => Math.round(v * weightOfA + y[i] * (1 - weightOfA)).toString(16).padStart(2, '0')).join('')
}

function luminance(hex) {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Darkens a colour until it reaches the contrast ratio with white
function darkened(hex, ratio) {
  let color = hex
  while (contrast(color, WHITE) < ratio) color = mix(color, BLACK, 0.92)
  return color
}

// The settings that apply, null where the design applies
export function customisation(settings) {
  return {
    structure: chosen(settings.site_structure_color),
    accent: chosen(settings.site_accent_color, FORMER_DEFAULTS.site_accent_color),
    background: chosen(settings.site_bg_color, FORMER_DEFAULTS.site_bg_color),
    backgroundImage: settings.site_bg_type === 'image' ? settings.site_bg_image_path || null : null,
    logoSize: settings.tile_logo_size && settings.tile_logo_size !== FORMER_DEFAULTS.tile_logo_size
      ? Number(settings.tile_logo_size) || DESIGN_DEFAULTS.logoSize
      : DESIGN_DEFAULTS.logoSize,
  }
}

// CSS variables replacing the tokens for the chosen brand colours
export function brandVariables({ structure, accent }) {
  const vars = {}
  if (structure) {
    const base = darkened(structure, 8)           // titles on cream, white text on it
    const dark = mix(base, BLACK, 0.72)           // sidebar
    vars['--color-navy-800'] = base
    vars['--color-navy-950'] = dark
    vars['--color-navy-600'] = darkened(mix(structure, WHITE, 0.85), 5.5)   // links, focus
    vars['--color-sidebar-muted'] = mix(WHITE, dark, 0.62)
    vars['--color-on-structure-soft'] = mix(WHITE, base, 0.84)
    vars['--color-on-structure-accent'] = mix(WHITE, base, 0.66)
    vars['--color-illustration-soft'] = mix(WHITE, base, 0.07)
    vars['--color-illustration-mid'] = mix(WHITE, base, 0.13)
    vars['--color-illustration-strong'] = mix(WHITE, base, 0.24)
  }
  if (accent) {
    const dark = vars['--color-navy-950'] || DESIGN_DEFAULTS.structureDark
    vars['--color-amber-400'] = accent
    vars['--color-amber-700'] = mix(darkened(accent, 3.5), BLACK, 0.78)   // logo details
    let onDark = accent
    while (contrast(onDark, dark) < 4.5) onDark = mix(onDark, WHITE, 0.9)
    vars['--color-accent-on-structure'] = onDark
    // Whichever of the dark and white texts reads better on the accent
    const best = contrast(accent, dark) >= contrast(accent, WHITE) ? dark : WHITE
    // On some mid tones neither is enough: black or white then always is
    vars['--color-on-accent'] = contrast(accent, best) >= 4.5 ? best : BLACK
  }
  return vars
}

const ALL_VARIABLES = [
  '--color-navy-800', '--color-navy-950', '--color-navy-600', '--color-sidebar-muted',
  '--color-on-structure-soft', '--color-on-structure-accent', '--color-illustration-soft',
  '--color-illustration-mid', '--color-illustration-strong',
  '--color-amber-400', '--color-amber-700', '--color-on-accent', '--color-accent-on-structure',
]

export function applyBrand(settings, element = document.documentElement) {
  const vars = brandVariables(customisation(settings))
  for (const name of ALL_VARIABLES) {
    if (vars[name]) element.style.setProperty(name, vars[name])
    else element.style.removeProperty(name)
  }
}

// Page background of the portal. With an image, or a colour too dark for the
// titles, the sections get their own light panel (needsPanel).
export function pageBackground(settings) {
  const { structure, background, backgroundImage } = customisation(settings)
  if (backgroundImage) {
    return {
      needsPanel: true,
      style: {
        backgroundColor: background || undefined, backgroundImage: `url(${backgroundImage})`,
        backgroundSize: 'cover', backgroundPosition: 'center', backgroundAttachment: 'fixed',
      },
    }
  }
  if (!background) return { needsPanel: false, style: undefined }
  const title = structure ? darkened(structure, 8) : DESIGN_DEFAULTS.structure
  const readable = contrast(background, title) >= 4.5 && contrast(background, DESIGN_DEFAULTS.textMuted) >= 4.5
  return { needsPanel: !readable, style: { backgroundColor: background } }
}

// Colours of a category's monogram: the design tints in turn, or a tint made
// from the colour the administrator chose for the category
export function categoryTint(category, index) {
  const color = chosen(category?.color, FORMER_DEFAULTS.category_color)
  if (!color) {
    const n = (index % 4) + 1
    return { backgroundColor: `var(--color-tint-${n})`, color: `var(--color-on-tint-${n})` }
  }
  const background = mix(color, WHITE, 0.16)
  let text = darkened(color, 4.5)
  while (contrast(text, background) < 4.5) text = mix(text, BLACK, 0.92)
  return { backgroundColor: background, color: text }
}
