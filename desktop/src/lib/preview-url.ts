/** Manual preview only: no guessing local URLs, credentials or embedding the app itself. */
export function previewUrl(value: string, appOrigin?: string): string | null {
  const clean = typeof value === "string" ? value.trim() : ""
  if (!clean || clean.length > 2048 || /[\u0000-\u0020\u007f\\]/u.test(clean)) return null
  let address: string
  if (/^https?:\/\//i.test(clean)) address = clean
  else if (/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(clean)) address = "http://" + clean
  else if (/^(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?(?:[/?#]|$)/i.test(clean)) address = "https://" + clean
  else return null
  try {
    const url = new URL(address)
    if (!["http:","https:"].includes(url.protocol) || url.username || url.password || url.origin === appOrigin) return null
    return url.href
  } catch { return null }
}
