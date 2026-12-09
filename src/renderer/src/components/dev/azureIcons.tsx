import type { AzureCategory } from '@shared/devAzure'

// Icons of Azure resources by category (@shared/devAzure azureCategory), drawn here on a 32×32 canvas in the
// style of the flat icon set; no Microsoft artwork.

const C = { blue: '#3b82f6', sky: '#38bdf8', green: '#22c55e', red: '#ef4444', violet: '#8b5cf6', amber: '#f59e0b', slate: '#64748b', ink: '#1e293b', mist: '#e2e8f0', teal: '#14b8a6' }

const PATHS: Record<AzureCategory, React.ReactNode> = {
  // A cube in brackets: the resource group.
  group: (
    <>
      <path d="M7 4H3v24h4M25 4h4v24h-4" fill="none" stroke={C.slate} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M16 7l8 4.5v9L16 25l-8-4.5v-9z" fill={C.sky} />
      <path d="M16 16l8-4.5v9L16 25z" fill={C.blue} />
      <path d="M8 11.5L16 16l8-4.5L16 7z" fill="#bae6fd" />
    </>
  ),
  // A browser window with a globe.
  web: (
    <>
      <rect x="2" y="4" width="28" height="24" rx="3" fill={C.blue} />
      <rect x="4" y="9" width="24" height="17" rx="1.5" fill="#fff" />
      <circle cx="6" cy="6.5" r="1" fill="#fff" />
      <circle cx="9" cy="6.5" r="1" fill="#fff" />
      <circle cx="16" cy="17.5" r="6" fill="none" stroke={C.blue} strokeWidth="1.8" />
      <path d="M10 17.5h12M16 11.5c-2.5 3.5-2.5 8.5 0 12M16 11.5c2.5 3.5 2.5 8.5 0 12" fill="none" stroke={C.blue} strokeWidth="1.5" />
    </>
  ),
  function: (
    <>
      <path d="M16 2l12 7v14l-12 7-12-7V9z" fill={C.amber} />
      <path d="M18 6l-7 11h5l-2 9 7-12h-5z" fill="#fff" />
    </>
  ),
  // Stacked servers: an App Service plan.
  plan: (
    <>
      <rect x="4" y="4" width="24" height="7" rx="2" fill={C.slate} />
      <rect x="4" y="12.5" width="24" height="7" rx="2" fill={C.blue} />
      <rect x="4" y="21" width="24" height="7" rx="2" fill={C.slate} />
      <circle cx="8" cy="7.5" r="1.3" fill={C.green} />
      <circle cx="8" cy="16" r="1.3" fill={C.green} />
      <circle cx="8" cy="24.5" r="1.3" fill={C.green} />
      <path d="M13 7.5h11M13 16h11M13 24.5h11" stroke="#fff" strokeOpacity="0.6" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  container: (
    <>
      <rect x="3" y="14" width="8" height="7" rx="1" fill={C.blue} />
      <rect x="12" y="14" width="8" height="7" rx="1" fill={C.sky} />
      <rect x="21" y="14" width="8" height="7" rx="1" fill={C.blue} />
      <rect x="7.5" y="6" width="8" height="7" rx="1" fill={C.sky} />
      <rect x="16.5" y="6" width="8" height="7" rx="1" fill={C.blue} />
      <path d="M2 23h28l-3 5H5z" fill={C.slate} />
    </>
  ),
  database: (
    <>
      <path d="M5 7v18c0 2.5 5 4.5 11 4.5s11-2 11-4.5V7z" fill={C.blue} />
      <ellipse cx="16" cy="7" rx="11" ry="4.5" fill={C.sky} />
      <path d="M5 13.5c0 2.5 5 4.5 11 4.5s11-2 11-4.5M5 19.5c0 2.5 5 4.5 11 4.5s11-2 11-4.5" fill="none" stroke="#fff" strokeOpacity="0.55" strokeWidth="1.5" />
    </>
  ),
  storage: (
    <>
      <rect x="3" y="6" width="26" height="20" rx="2.5" fill={C.teal} />
      <path d="M3 12.5h26M3 19h26M11.5 6v20M20.5 6v20" stroke="#fff" strokeOpacity="0.7" strokeWidth="1.6" />
    </>
  ),
  vault: (
    <>
      <circle cx="11" cy="16" r="7.5" fill={C.amber} />
      <circle cx="9" cy="16" r="2.6" fill="#fff" />
      <path d="M17.5 14h12v4.5h-3v3.5h-3.5v-3.5h-5.5z" fill={C.amber} />
    </>
  ),
  monitor: (
    <>
      <rect x="2" y="4" width="28" height="24" rx="3" fill={C.violet} />
      <path d="M7 22l5-7 4 4 7-10" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="23" cy="9" r="2" fill="#fff" />
    </>
  ),
  network: (
    <>
      <path d="M16 8v8M16 16L7 24M16 16l9 8" stroke={C.slate} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="16" cy="7" r="4.5" fill={C.blue} />
      <circle cx="16" cy="16" r="3" fill={C.slate} />
      <circle cx="7" cy="24.5" r="4.5" fill={C.green} />
      <circle cx="25" cy="24.5" r="4.5" fill={C.green} />
    </>
  ),
  compute: (
    <>
      <rect x="2" y="4" width="28" height="19" rx="2.5" fill={C.blue} />
      <rect x="5" y="7" width="22" height="13" rx="1" fill="#bfdbfe" />
      <path d="M11 28h10M16 23v5" stroke={C.slate} strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  identity: (
    <>
      <circle cx="16" cy="10" r="6" fill={C.amber} />
      <path d="M4 29c0-6.6 5.4-11 12-11s12 4.4 12 11z" fill={C.blue} />
    </>
  ),
  messaging: (
    <>
      <rect x="2" y="7" width="28" height="19" rx="2.5" fill={C.violet} />
      <path d="M3 9l13 9 13-9" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
    </>
  ),
  ai: (
    <>
      <path d="M13 3l2.5 7.5L23 13l-7.5 2.5L13 23l-2.5-7.5L3 13l7.5-2.5z" fill={C.violet} />
      <path d="M24 18l1.4 4.1 4.1 1.4-4.1 1.4L24 29l-1.4-4.1-4.1-1.4 4.1-1.4z" fill={C.sky} />
    </>
  ),
  other: (
    <>
      <path d="M16 3l12 6.5v13L16 29 4 22.5v-13z" fill={C.slate} />
      <path d="M16 16l12-6.5v13L16 29z" fill="#475569" />
      <path d="M4 9.5L16 16l12-6.5L16 3z" fill="#94a3b8" />
    </>
  )
}

export function AzureTypeIcon({ category, size = 16 }: { category: AzureCategory; size?: number }): React.JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="dv-az-icon">
      {PATHS[category]}
    </svg>
  )
}
