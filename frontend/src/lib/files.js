export const extensionOf = (name) => {
  const dot = String(name || '').lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

// Disk space a file takes in the nightly backups: 30 are kept, and a dump
// weighs about 1.15 times the encrypted file (pg_dump writes it as text, then gzip)
export const backupWeight = (bytes) => bytes * 1.15 * 30

// The end date is chosen as a day, and that day is included: the tile
// disappears at the next midnight, in the time zone of the administrator
export const endOfDay = (day) => {
  if (!day) return ''
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + 1).toISOString()
}
export const lastDay = (expiresAt) => {
  if (!expiresAt) return ''
  const d = new Date(new Date(expiresAt).getTime() - 1)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}
