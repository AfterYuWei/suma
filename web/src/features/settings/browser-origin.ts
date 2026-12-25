export function validBrowserOrigin(value: string, currentOrigin = typeof window !== 'undefined' ? window.location.origin : '') {
  const trimmed = value.trim()
  if (!trimmed) return true
  if (!/^https?:\/\//i.test(trimmed)) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.origin !== trimmed) return false
    return !currentOrigin || trimmed === currentOrigin
  } catch {
    return false
  }
}
