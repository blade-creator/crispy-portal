// "Grafana" → "Gr", "GitLab" → "Gl", "Registre de conteneurs" → "Rc", "PRTG" → "PR"
export function monogram(name) {
  const words = name.trim().split(/\s+/)
  const capital = /\p{Ll}(\p{Lu})/u.exec(words[0])?.[1]
  const second = words.length > 1 ? words[words.length - 1][0] : capital
  if (second) return words[0][0].toUpperCase() + second.toLowerCase()
  return words[0].charAt(0).toUpperCase() + words[0].slice(1, 2)
}
