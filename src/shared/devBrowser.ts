// Dev mode's browser shows local dev servers only (the page's CSP allows frames from localhost and 127.0.0.1).
// What the user types becomes such an address, or null: "5173", "localhost:3000/admin", "127.0.0.1:8000".

const LOCAL = new Set(['localhost', '127.0.0.1'])

export function devUrl(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  const withScheme = /^\d{2,5}(\/.*)?$/.test(text) ? `http://localhost:${text}` : /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || !LOCAL.has(url.hostname) || !url.port) return null
  return url.toString()
}
