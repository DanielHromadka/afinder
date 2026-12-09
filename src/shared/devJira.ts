// Dev mode's header links the project's branch to its Jira issue: the key is read from the branch name
// (feature/FID2507-1234-add-export) and the issue opens at <Jira URL>/browse/<KEY>. The Jira URL is set per project.

/** Branch prefixes that look like a key with a number (release-2, hotfix-3) but are not one. */
const NOT_KEYS = new Set(['RELEASE', 'HOTFIX', 'FEATURE', 'FEAT', 'BUGFIX', 'FIX', 'V', 'RC', 'BUILD', 'WIP', 'MAIN', 'MASTER', 'DEVELOP', 'DEPS', 'CHORE', 'BRANCH', 'PR', 'ISSUE'])

const KEY = /(?:^|[/_.\-\s])([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,7})(?=$|[^0-9])/g

/** The Jira issue key in a branch name, upper case; one written in upper case wins over a lower case one. */
export function jiraKeyOf(branch: string | null | undefined): string | null {
  if (!branch) return null
  let lower: string | null = null
  for (const m of branch.matchAll(KEY)) {
    const project = m[1].toUpperCase()
    if (NOT_KEYS.has(project)) continue
    const key = `${project}-${m[2]}`
    if (m[1] === project) return key
    lower ??= key
  }
  return lower
}

/** The Jira address as typed, made a base URL (https://firma.atlassian.net); null when it is not http(s). */
export function sanitizeJiraUrl(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 500) return null
  const text = input.trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname) return null
  // A pasted issue link keeps only the part before /browse/.
  const path = url.pathname.replace(/\/browse(\/.*)?$/, '').replace(/\/+$/, '')
  return `${url.origin}${path}`
}

export const jiraIssueUrl = (base: string, key: string): string => `${base}/browse/${encodeURIComponent(key)}`

const ISSUE_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/

/** The issue's address from values that crossed a process boundary; null unless both are valid. */
export function jiraLink(base: unknown, key: unknown): string | null {
  const url = sanitizeJiraUrl(base)
  return url && typeof key === 'string' && ISSUE_KEY.test(key) ? jiraIssueUrl(url, key) : null
}

/** Project folder → Jira URL, from settings: only valid entries, at most 200. */
export function sanitizeDevJira(input: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [project, value] of Object.entries(input).slice(0, 200)) {
    const url = sanitizeJiraUrl(value)
    if (project && project.length < 4096 && url) out[project] = url
  }
  return out
}
