// Dev mode's Azure view: the resources of a project's resource groups, read through the Azure CLI (`az`, which holds
// the user's sign-in) from Azure Resource Graph, each with its state, address, Azure portal link and the Terraform
// block in the repository that deploys it. This module is the pure part: the scope setting, the Resource Graph
// query and its parser, states and addresses, and a small reader of Terraform (HCL) that links blocks to resources.

export type AzureState = 'running' | 'stopped' | 'failed' | 'provisioning' | 'ok' | 'unknown'

/** The project's Azure: one subscription and the resource groups shown from it. */
export interface AzureScope {
  subscription: string
  groups: string[]
}

/** A Terraform block that deploys a resource. */
export interface TfRef {
  /** Relative to the project, with '/'. */
  file: string
  line: number
  /** azurerm_linux_web_app.api */
  address: string
  /** The name is written out (after variables), not only a pattern of it. */
  exact: boolean
}

export interface AzureResource {
  id: string
  name: string
  /** ARM type, lower case: microsoft.web/sites */
  type: string
  kind: string
  location: string
  group: string
  sku: string
  state: AzureState
  /** Azure's own word for the state (Running, Succeeded, PowerState/deallocated). */
  stateText: string
  /** Host name, address or endpoint the resource answers on. */
  endpoint: string | null
  /** The endpoint as a web address, when it is one. */
  url: string | null
  /** Application Insights only: the id its query API takes. */
  appId: string | null
  tags: Record<string, string>
  tf: TfRef[]
}

export interface AzureGroup {
  name: string
  id: string
  location: string
  state: AzureState
  /** The group is in the scope but no longer in Azure. */
  missing: boolean
  tf: TfRef[]
}

export interface AzureSubscription {
  id: string
  name: string
  tenant: string
  isDefault: boolean
}

export type AzureProblem = 'noAz' | 'notSignedIn'

export interface AzureStatus {
  problem: AzureProblem | null
  subscription: AzureSubscription | null
  groups: AzureGroup[]
  resources: AzureResource[]
  /** Terraform found in the project. */
  terraform: { files: number; resources: number }
}

/** What the scope dialog offers: subscriptions, their resource groups and the groups the project's Terraform names. */
export interface AzureSetup {
  problem: AzureProblem | null
  subscriptions: AzureSubscription[]
  groups: { subscription: string; name: string; location: string }[]
  /** "<subscription>/<group>" of the groups whose names the Terraform in the project matches. */
  suggested: string[]
}

// ---- Scope ----

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** Azure's rule for resource group names: letters, digits, _ - . ( ), not ending with a dot. */
const GROUP = /^[\p{L}\p{N}_\-.()]{1,90}$/u

export const isGuid = (s: unknown): s is string => typeof s === 'string' && GUID.test(s)
export const isGroupName = (s: unknown): s is string => typeof s === 'string' && GROUP.test(s) && !s.endsWith('.')

export function sanitizeScope(input: unknown): AzureScope | null {
  if (!input || typeof input !== 'object') return null
  const { subscription, groups } = input as Record<string, unknown>
  if (!isGuid(subscription) || !Array.isArray(groups)) return null
  const names = [...new Set(groups.filter(isGroupName))].slice(0, 50)
  return names.length ? { subscription: subscription.toLowerCase(), groups: names } : null
}

/** Project folder → scope, from settings: only valid entries, at most 200. */
export function sanitizeDevAzure(input: unknown): Record<string, AzureScope> {
  const out: Record<string, AzureScope> = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [project, value] of Object.entries(input).slice(0, 200)) {
    const scope = sanitizeScope(value)
    if (project && project.length < 4096 && scope) out[project] = scope
  }
  return out
}

// ---- Resource Graph ----

/** The fields of each resource; `host` is the first of the properties different types answer on. */
const PROJECT = `| extend p = properties
| project id, name, type, kind, location, resourceGroup, sku = tostring(sku.name), tags, appId = tostring(p.AppId),
  provisioning = tostring(p.provisioningState),
  state = coalesce(tostring(p.state), tostring(p.runningStatus), tostring(p.status), tostring(p.statusOfPrimary)),
  power = coalesce(tostring(p.extended.instanceView.powerState.code), tostring(p.powerState.code)),
  host = coalesce(tostring(p.defaultHostName), tostring(p.defaultHostname), tostring(p.configuration.ingress.fqdn), tostring(p.latestRevisionFqdn),
    tostring(p.hostName), tostring(p.fqdn), tostring(p.fullyQualifiedDomainName), tostring(p.vaultUri), tostring(p.documentEndpoint),
    tostring(p.gatewayUrl), tostring(p.loginServer), tostring(p.primaryEndpoints.web), tostring(p.endpoint), tostring(p.dnsSettings.fqdn),
    tostring(p.ipAddress), tostring(p.ipAddress.fqdn))`

const kqlList = (groups: readonly string[]): string => groups.map((g) => `'${g.toLowerCase()}'`).join(', ')

/** The resources of the scope's groups (names are validated, so they need no escaping). */
export function resourcesQuery(groups: readonly string[]): string {
  return `resources | where resourceGroup in~ (${kqlList(groups.filter(isGroupName))})\n${PROJECT}\n| order by resourceGroup asc, type asc, name asc`
}

/** The scope's groups themselves (one missing from the answer was deleted). */
export function groupsQuery(groups: readonly string[]): string {
  return `resourcecontainers | where type == 'microsoft.resources/subscriptions/resourcegroups' and name in~ (${kqlList(groups.filter(isGroupName))})
| project name, location, provisioning = tostring(properties.provisioningState)`
}

/** Every resource group the user can see, for the scope dialog. */
export const ALL_GROUPS_QUERY = `resourcecontainers | where type == 'microsoft.resources/subscriptions/resourcegroups'
| project name, location, subscriptionId | order by name asc`

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** A resource's state from what Resource Graph has; a failed deployment wins over a running one. */
export function azureState(r: { provisioning?: string; state?: string; power?: string }): { state: AzureState; text: string } {
  const provisioning = str(r.provisioning)
  const runtime = str(r.power) || str(r.state)
  const word = runtime.replace(/^PowerState\//i, '').toLowerCase()
  if (/^(failed|canceled|cancelled)$/i.test(provisioning)) return { state: 'failed', text: provisioning }
  if (/^(failed|error|unavailable|degraded|unhealthy|suspended|limitexceeded)$/.test(word)) return { state: 'failed', text: runtime }
  if (/^(running|ready|online|available|active|healthy|started)$/.test(word)) return { state: 'running', text: runtime }
  if (/^(stopped|deallocated|paused|disabled|offline|inactive)$/.test(word)) return { state: 'stopped', text: runtime }
  if (/^(starting|stopping|deallocating|restarting|creating|updating|deleting|scaling|resuming|pausing|provisioning|migrating|inprogress|pending)$/.test(word)) return { state: 'provisioning', text: runtime }
  if (/^(creating|updating|deleting|accepted|provisioning|migrating|inprogress|running)$/i.test(provisioning)) return { state: 'provisioning', text: provisioning }
  if (/^succeeded$/i.test(provisioning)) return { state: 'ok', text: provisioning }
  // Resource Graph lists only resources that exist: one without any state word (a Static Web App) is fine.
  return { state: 'ok', text: runtime || provisioning }
}

/** Types whose bare host name is a website. */
const WEB_HOSTS = new Set(['microsoft.web/sites', 'microsoft.web/sites/slots', 'microsoft.web/staticsites', 'microsoft.app/containerapps', 'microsoft.cdn/profiles/afdendpoints', 'microsoft.network/frontdoors', 'microsoft.signalrservice/signalr', 'microsoft.search/searchservices'])

/** The address a resource answers on, and the web address to open when it is one. */
export function endpointOf(type: string, host: string): { endpoint: string | null; url: string | null } {
  const value = host.trim()
  if (!value || value.length > 500 || /\s/.test(value)) return { endpoint: null, url: null }
  if (/^https:\/\//i.test(value)) return { endpoint: value, url: safeWebUrl(value) }
  if (WEB_HOSTS.has(type.toLowerCase()) && /^[a-z0-9.-]+$/i.test(value)) return { endpoint: value, url: safeWebUrl(`https://${value}`) }
  return { endpoint: value, url: null }
}

/** An http(s) address without credentials, normalized; null otherwise. */
export function safeWebUrl(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 2000) return null
  try {
    const url = new URL(input)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname) return null
    return url.href
  } catch {
    return null
  }
}

const RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[^/?#\\]+(?:\/providers\/[^?#\\]+)?$/i

/** The Azure portal page of a resource or group (its ARM id) in the tenant; null for anything else. */
export function portalUrl(tenant: unknown, id: unknown): string | null {
  if (!isGuid(tenant) || typeof id !== 'string' || id.length > 1000 || !RESOURCE_ID.test(id) || id.split('/').some((s) => s === '..' || s === '.')) return null
  return `https://portal.azure.com/#@${tenant}/resource${encodeURI(id)}`
}

export const groupId = (subscription: string, group: string): string => `/subscriptions/${subscription}/resourceGroups/${group}`

/** Rows of a Resource Graph answer (objectArray format). */
export function graphRows(json: unknown): Record<string, unknown>[] {
  const data = (json as { data?: unknown } | null)?.data
  return Array.isArray(data) ? (data.filter((r) => r && typeof r === 'object') as Record<string, unknown>[]) : []
}

export function parseResources(rows: readonly Record<string, unknown>[], tf: readonly TfResource[]): AzureResource[] {
  const out: AzureResource[] = []
  for (const r of rows) {
    const id = str(r.id)
    const name = str(r.name)
    if (!id.startsWith('/subscriptions/') || !name) continue
    const type = str(r.type).toLowerCase()
    const { state, text } = azureState({ provisioning: str(r.provisioning), state: str(r.state), power: str(r.power) })
    out.push({
      id,
      name,
      type,
      kind: str(r.kind),
      location: str(r.location),
      group: str(r.resourceGroup),
      sku: str(r.sku),
      state,
      stateText: text,
      ...endpointOf(type, str(r.host)),
      appId: isGuid(r.appId) ? String(r.appId).toLowerCase() : null,
      tags: parseTags(r.tags),
      tf: linkTerraform(tf, type, name)
    })
  }
  return out
}

/** The scope's groups in its order, with their state and Terraform; one Azure no longer has is marked missing. */
export function parseGroups(scope: AzureScope, rows: readonly Record<string, unknown>[], tf: readonly TfResource[]): AzureGroup[] {
  return scope.groups.map((name) => {
    const row = rows.find((r) => str(r.name).toLowerCase() === name.toLowerCase())
    const { state } = row ? azureState({ provisioning: str(row.provisioning) }) : { state: 'unknown' as const }
    return {
      name: row ? str(row.name) : name,
      id: groupId(scope.subscription, row ? str(row.name) : name),
      location: row ? str(row.location) : '',
      state,
      missing: !row,
      tf: linkTerraform(tf, GROUP_TYPE, name)
    }
  })
}

export function parseSubscriptions(json: unknown): AzureSubscription[] {
  if (!Array.isArray(json)) return []
  return json
    .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object' && isGuid(s.id) && isGuid(s.tenantId))
    .map((s) => ({ id: String(s.id).toLowerCase(), name: str(s.name) || String(s.id), tenant: String(s.tenantId).toLowerCase(), isDefault: s.isDefault === true }))
}

/** Short names of common types, as the Azure portal calls them; others show their ARM type. */
const TYPE_LABELS: Record<string, string> = {
  'microsoft.web/sites': 'App Service',
  'microsoft.web/sites/slots': 'Deployment slot',
  'microsoft.web/serverfarms': 'App Service plan',
  'microsoft.web/staticsites': 'Static Web App',
  'microsoft.app/containerapps': 'Container App',
  'microsoft.app/managedenvironments': 'Container Apps environment',
  'microsoft.app/jobs': 'Container App job',
  'microsoft.containerregistry/registries': 'Container registry',
  'microsoft.containerservice/managedclusters': 'Kubernetes service',
  'microsoft.containerinstance/containergroups': 'Container instance',
  'microsoft.storage/storageaccounts': 'Storage account',
  'microsoft.keyvault/vaults': 'Key Vault',
  'microsoft.sql/servers': 'SQL server',
  'microsoft.sql/servers/databases': 'SQL database',
  'microsoft.dbforpostgresql/flexibleservers': 'PostgreSQL',
  'microsoft.dbformysql/flexibleservers': 'MySQL',
  'microsoft.documentdb/databaseaccounts': 'Cosmos DB',
  'microsoft.cache/redis': 'Redis cache',
  'microsoft.servicebus/namespaces': 'Service Bus',
  'microsoft.eventhub/namespaces': 'Event Hubs',
  'microsoft.insights/components': 'Application Insights',
  'microsoft.insights/actiongroups': 'Action group',
  'microsoft.operationalinsights/workspaces': 'Log Analytics',
  'microsoft.network/virtualnetworks': 'Virtual network',
  'microsoft.network/publicipaddresses': 'Public IP',
  'microsoft.network/networksecuritygroups': 'Network security group',
  'microsoft.network/networkinterfaces': 'Network interface',
  'microsoft.network/applicationgateways': 'Application gateway',
  'microsoft.network/privateendpoints': 'Private endpoint',
  'microsoft.network/privatednszones': 'Private DNS zone',
  'microsoft.network/dnszones': 'DNS zone',
  'microsoft.network/loadbalancers': 'Load balancer',
  'microsoft.compute/virtualmachines': 'Virtual machine',
  'microsoft.compute/disks': 'Disk',
  'microsoft.compute/virtualmachinescalesets': 'VM scale set',
  'microsoft.managedidentity/userassignedidentities': 'Managed identity',
  'microsoft.apimanagement/service': 'API Management',
  'microsoft.cdn/profiles': 'Front Door / CDN profile',
  'microsoft.cognitiveservices/accounts': 'Azure AI services',
  'microsoft.search/searchservices': 'AI Search',
  'microsoft.signalrservice/signalr': 'SignalR',
  'microsoft.logic/workflows': 'Logic App',
  'microsoft.datafactory/factories': 'Data Factory',
  'microsoft.eventgrid/topics': 'Event Grid topic',
  'microsoft.communication/communicationservices': 'Communication Services'
}

export function typeLabel(type: string, kind = ''): string {
  if (type === 'microsoft.web/sites' && /functionapp/i.test(kind)) return 'Function App'
  return TYPE_LABELS[type] ?? type.replace(/^microsoft\./, '')
}

// ---- Terraform ----

const GROUP_TYPE = 'microsoft.resources/subscriptions/resourcegroups'

/** azurerm resource types → the ARM type they create. */
const AZURERM: Record<string, string> = {
  resource_group: GROUP_TYPE,
  linux_web_app: 'microsoft.web/sites',
  windows_web_app: 'microsoft.web/sites',
  app_service: 'microsoft.web/sites',
  linux_function_app: 'microsoft.web/sites',
  windows_function_app: 'microsoft.web/sites',
  function_app: 'microsoft.web/sites',
  function_app_flex_consumption: 'microsoft.web/sites',
  logic_app_standard: 'microsoft.web/sites',
  linux_web_app_slot: 'microsoft.web/sites/slots',
  windows_web_app_slot: 'microsoft.web/sites/slots',
  linux_function_app_slot: 'microsoft.web/sites/slots',
  windows_function_app_slot: 'microsoft.web/sites/slots',
  app_service_slot: 'microsoft.web/sites/slots',
  service_plan: 'microsoft.web/serverfarms',
  app_service_plan: 'microsoft.web/serverfarms',
  static_web_app: 'microsoft.web/staticsites',
  static_site: 'microsoft.web/staticsites',
  container_app: 'microsoft.app/containerapps',
  container_app_environment: 'microsoft.app/managedenvironments',
  container_app_job: 'microsoft.app/jobs',
  container_registry: 'microsoft.containerregistry/registries',
  kubernetes_cluster: 'microsoft.containerservice/managedclusters',
  container_group: 'microsoft.containerinstance/containergroups',
  storage_account: 'microsoft.storage/storageaccounts',
  key_vault: 'microsoft.keyvault/vaults',
  mssql_server: 'microsoft.sql/servers',
  sql_server: 'microsoft.sql/servers',
  mssql_database: 'microsoft.sql/servers/databases',
  sql_database: 'microsoft.sql/servers/databases',
  postgresql_flexible_server: 'microsoft.dbforpostgresql/flexibleservers',
  postgresql_server: 'microsoft.dbforpostgresql/servers',
  mysql_flexible_server: 'microsoft.dbformysql/flexibleservers',
  cosmosdb_account: 'microsoft.documentdb/databaseaccounts',
  redis_cache: 'microsoft.cache/redis',
  servicebus_namespace: 'microsoft.servicebus/namespaces',
  eventhub_namespace: 'microsoft.eventhub/namespaces',
  application_insights: 'microsoft.insights/components',
  monitor_action_group: 'microsoft.insights/actiongroups',
  log_analytics_workspace: 'microsoft.operationalinsights/workspaces',
  virtual_network: 'microsoft.network/virtualnetworks',
  public_ip: 'microsoft.network/publicipaddresses',
  network_security_group: 'microsoft.network/networksecuritygroups',
  network_interface: 'microsoft.network/networkinterfaces',
  application_gateway: 'microsoft.network/applicationgateways',
  private_endpoint: 'microsoft.network/privateendpoints',
  private_dns_zone: 'microsoft.network/privatednszones',
  dns_zone: 'microsoft.network/dnszones',
  lb: 'microsoft.network/loadbalancers',
  nat_gateway: 'microsoft.network/natgateways',
  linux_virtual_machine: 'microsoft.compute/virtualmachines',
  windows_virtual_machine: 'microsoft.compute/virtualmachines',
  virtual_machine: 'microsoft.compute/virtualmachines',
  managed_disk: 'microsoft.compute/disks',
  linux_virtual_machine_scale_set: 'microsoft.compute/virtualmachinescalesets',
  windows_virtual_machine_scale_set: 'microsoft.compute/virtualmachinescalesets',
  user_assigned_identity: 'microsoft.managedidentity/userassignedidentities',
  api_management: 'microsoft.apimanagement/service',
  cdn_frontdoor_profile: 'microsoft.cdn/profiles',
  cdn_profile: 'microsoft.cdn/profiles',
  cdn_frontdoor_endpoint: 'microsoft.cdn/profiles/afdendpoints',
  cognitive_account: 'microsoft.cognitiveservices/accounts',
  search_service: 'microsoft.search/searchservices',
  signalr_service: 'microsoft.signalrservice/signalr',
  logic_app_workflow: 'microsoft.logic/workflows',
  data_factory: 'microsoft.datafactory/factories',
  eventgrid_topic: 'microsoft.eventgrid/topics',
  communication_service: 'microsoft.communication/communicationservices'
}

/** A piece of a name: literal text, or null for a part Terraform computes (a wildcard). */
export type Template = (string | null)[]

export interface TfBlock {
  /** resource, data, module, variable, locals, output… ('tfvars' for the assignments of a .tfvars file) */
  kind: string
  labels: string[]
  file: string
  line: number
  /** Top-level attributes: name → expression, as written on one line. */
  attrs: Record<string, string>
}

export interface TfResource {
  address: string
  file: string
  line: number
  /** ARM type, lower case; null for an azurerm type this module does not know. */
  arm: string | null
  names: Template[]
}

/** The top-level blocks of a .tf file (or the assignments of a .tfvars file) with their one-line attributes. */
export function parseHcl(text: string, file: string): TfBlock[] {
  const blocks: TfBlock[] = []
  const tfvars: TfBlock = { kind: 'tfvars', labels: [], file, line: 1, attrs: {} }
  let current: TfBlock | null = null
  let depth = 0
  let comment = false
  let heredoc: string | null = null
  /** Keys of the object values the line is inside. */
  const path: string[] = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    if (heredoc) {
      if (raw.trim() === heredoc) heredoc = null
      continue
    }
    // The line without comments, and its braces outside strings.
    let clean = ''
    let inString = false
    let interp = 0
    const startDepth = depth
    for (let j = 0; j < raw.length; j++) {
      const c = raw[j]
      const next = raw[j + 1]
      if (comment) {
        if (c === '*' && next === '/') {
          comment = false
          j++
        }
        continue
      }
      if (inString) {
        clean += c
        if (c === '\\') {
          clean += next ?? ''
          j++
        } else if (c === '$' && next === '{') {
          interp++
          clean += next
          j++
        } else if (c === '}' && interp > 0) interp--
        else if (c === '"' && interp === 0) inString = false
        continue
      }
      if (c === '#' || (c === '/' && next === '/')) break
      if (c === '/' && next === '*') {
        comment = true
        j++
        continue
      }
      if (c === '"') inString = true
      else if (c === '{' || c === '[' || c === '(') depth++
      else if (c === '}' || c === ']' || c === ')') depth = Math.max(0, depth - 1)
      else if (c === '<' && next === '<') {
        const m = /^<<-?([A-Za-z_]\w*)\s*$/.exec(raw.slice(j))
        if (m) {
          heredoc = m[1]
          clean += raw.slice(j)
          break
        }
      }
      clean += c
    }
    if (startDepth === 0) {
      const head = /^\s*([a-z_]+)((?:\s+(?:"[^"]*"|[\w-]+))*)\s*\{(.*)$/.exec(clean)
      if (head) {
        current = { kind: head[1], labels: [...head[2].matchAll(/"([^"]*)"|([\w-]+)/g)].map((m) => m[1] ?? m[2]), file, line: i + 1, attrs: {} }
        blocks.push(current)
        // A block on one line: variable "x" { default = "a" }
        const inner = /^\s*([\w-]+)\s*=\s*(.*?)\s*\}?\s*$/.exec(head[3])
        if (inner && depth === 0) current.attrs[inner[1]] = inner[2]
        if (depth === 0) current = null
        continue
      }
    }
    // Attributes of the block (or of the .tfvars file); the keys of an object value as "key.inner".
    const target = current ?? tfvars
    const level = startDepth - (current ? 1 : 0)
    if (level >= 0) {
      if (path.length > level) path.length = level
      const assign = path.length === level ? /^\s*"?([\w-]+)"?\s*(?:=(?!=)|:)\s*(.*?),?\s*$/.exec(clean) : null
      if (assign) {
        const key = [...path, assign[1]].join('.')
        if (!(key in target.attrs)) target.attrs[key] = assign[2]
        if (assign[2] === '{' && depth === startDepth + 1) path.push(assign[1])
      }
    }
    if (depth === 0) {
      current = null
      path.length = 0
    }
  }
  if (Object.keys(tfvars.attrs).length) blocks.push(tfvars)
  return blocks
}

const MAX_TEMPLATES = 24

interface Scope {
  vars: Map<string, Template[]>
  locals: Map<string, string>
}

const add = (map: Map<string, Template[]>, key: string, values: Template[]): void => {
  const list = map.get(key) ?? []
  for (const v of values) if (list.length < MAX_TEMPLATES && !list.some((x) => JSON.stringify(x) === JSON.stringify(v))) list.push(v)
  map.set(key, list)
}

/** Splits a quoted HCL string into literal parts and the expressions of its ${…}. */
function templateParts(body: string): ({ text: string } | { expr: string })[] {
  const parts: ({ text: string } | { expr: string })[] = []
  let text = ''
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (c === '\\' && i + 1 < body.length) {
      const e = body[++i]
      text += e === 'n' ? '\n' : e === 't' ? '\t' : e
    } else if (c === '$' && body[i + 1] === '$' && body[i + 2] === '{') {
      text += '${'
      i += 2
    } else if (c === '$' && body[i + 1] === '{') {
      let level = 1
      let j = i + 2
      for (; j < body.length && level > 0; j++) {
        if (body[j] === '{') level++
        else if (body[j] === '}') level--
      }
      if (text) parts.push({ text })
      text = ''
      parts.push({ expr: body.slice(i + 2, j - 1).trim() })
      i = j - 1
    } else text += c
  }
  if (text) parts.push({ text })
  return parts
}

/** var.x, local.x and their object keys: var.platform.resource_group_name */
const REF = /^(var|local)\.([\w-]+(?:\.[\w-]+)*)$/

/** The names an expression can stand for: literal parts with wildcards where Terraform computes something. */
function expand(expr: string, scope: Scope, depth = 0): Template[] {
  const e = expr.trim().replace(/,$/, '')
  if (depth > 5) return [[null]]
  const ref = REF.exec(e)
  if (ref) return lookup(ref[1], ref[2], scope, depth)
  if (!/^"(?:[^"\\]|\\.|\$\{[^}]*\})*"$/.test(e)) return [[null]]
  let out: Template[] = [[]]
  for (const part of templateParts(e.slice(1, -1))) {
    let options: Template[]
    if ('text' in part) options = [[part.text]]
    else {
      const inner = REF.exec(part.expr)
      options = inner ? lookup(inner[1], inner[2], scope, depth) : [[null]]
    }
    const next: Template[] = []
    for (const a of out) for (const b of options) if (next.length < MAX_TEMPLATES) next.push([...a, ...b])
    out = next
  }
  return out.map(merge)
}

function lookup(kind: string, name: string, scope: Scope, depth: number): Template[] {
  if (kind === 'var') {
    const values = scope.vars.get(name)
    return values?.length ? values : [[null]]
  }
  const local = scope.locals.get(name)
  return local === undefined ? [[null]] : expand(local, scope, depth + 1)
}

/** Joins neighbouring literals and wildcards. */
function merge(t: Template): Template {
  const out: Template = []
  for (const p of t) {
    const last = out[out.length - 1]
    if (p === null) {
      if (last !== null || !out.length) out.push(null)
    } else if (p === '') continue
    else if (typeof last === 'string') out[out.length - 1] = last + p
    else out.push(p)
  }
  return out
}

const dirOf = (file: string): string => (file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '')

function joinDir(dir: string, rel: string): string {
  const parts = dir ? dir.split('/') : []
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return parts.join('/')
}

const unquote = (expr: string | undefined): string | null => {
  const m = /^"([^"$\\]*)"$/.exec((expr ?? '').trim())
  return m ? m[1] : null
}

/**
 * The Azure resources the project's Terraform declares, with the names they can have. Variables come from their
 * defaults, from .tfvars files in the folder (or the folder above, for env/*.tfvars) and from the arguments of
 * local module calls, so one block can have a name per environment.
 */
export function terraformIndex(files: readonly { file: string; text: string }[]): { resources: TfResource[]; groupNames: Template[] } {
  const blocks = files.flatMap((f) => parseHcl(f.text, f.file))
  const tfDirs = new Set(files.filter((f) => f.file.endsWith('.tf')).map((f) => dirOf(f.file)))
  const scopes = new Map<string, Scope>()
  const scopeOf = (dir: string): Scope => {
    let s = scopes.get(dir)
    if (!s) scopes.set(dir, (s = { vars: new Map(), locals: new Map() }))
    return s
  }
  const empty: Scope = { vars: new Map(), locals: new Map() }
  for (const b of blocks) {
    const dir = dirOf(b.file)
    if (b.kind === 'variable' && b.labels[0]) {
      for (const [k, v] of Object.entries(b.attrs)) if (k === 'default' || k.startsWith('default.')) add(scopeOf(dir).vars, b.labels[0] + k.slice(7), expand(v, empty).filter(concrete))
    } else if (b.kind === 'locals') for (const [k, v] of Object.entries(b.attrs)) scopeOf(dir).locals.set(k, v)
    else if (b.kind === 'tfvars') {
      const target = tfDirs.has(dir) || !dir ? dir : dirOf(dir)
      for (const [k, v] of Object.entries(b.attrs)) add(scopeOf(target).vars, k, expand(v, empty).filter(concrete))
    }
  }
  // Module arguments become the module's variables (an object passed whole brings its keys); a few rounds, so a
  // module calling a module gets them too.
  for (let round = 0; round < 3; round++) {
    for (const b of blocks) {
      const source = b.kind === 'module' ? unquote(b.attrs.source) : null
      if (!source || !/^\.\.?\//.test(source)) continue
      const caller = scopeOf(dirOf(b.file))
      const target = scopeOf(joinDir(dirOf(b.file), source))
      for (const [k, v] of Object.entries(b.attrs)) {
        if (k === 'source' || k === 'version' || k === 'providers' || v === '{') continue
        add(target.vars, k, expand(v, caller).filter(concrete))
        const ref = REF.exec(v.trim())
        if (!ref) continue
        const prefix = `${ref[2]}.`
        if (ref[1] === 'var') {
          for (const [key, values] of caller.vars) if (key.startsWith(prefix)) add(target.vars, k + key.slice(ref[2].length), values)
        } else for (const key of caller.locals.keys()) if (key.startsWith(prefix)) add(target.vars, k + key.slice(ref[2].length), lookup('local', key, caller, 0))
      }
    }
  }
  const resources: TfResource[] = []
  const groupNames: Template[] = []
  for (const b of blocks) {
    const [type, label] = b.labels
    if ((b.kind !== 'resource' && b.kind !== 'data') || !type || !label) continue
    const scope = scopes.get(dirOf(b.file)) ?? empty
    const names = b.attrs.name !== undefined ? expand(b.attrs.name, scope).filter(concrete) : []
    if (b.attrs.resource_group_name !== undefined) groupNames.push(...expand(b.attrs.resource_group_name, scope).filter(concrete))
    if (type === 'azurerm_resource_group') groupNames.push(...names)
    if (b.kind !== 'resource') continue
    let arm: string | null = null
    if (type === 'azapi_resource') arm = (unquote(b.attrs.type) ?? '').split('@')[0].toLowerCase() || null
    else if (type.startsWith('azurerm_')) arm = AZURERM[type.slice(8)] ?? null
    else continue
    if (names.length) resources.push({ address: `${type}.${label}`, file: b.file, line: b.line, arm, names })
  }
  return { resources, groupNames }
}

/** A template that says something: at least three literal characters. */
function concrete(t: Template): boolean {
  return t.reduce((n, p) => n + (p?.length ?? 0), 0) >= 3 || (t.length > 0 && t.every((p) => p !== null))
}

const isExact = (t: Template): boolean => t.every((p) => p !== null)

export function templateMatches(t: Template, name: string): boolean {
  if (isExact(t)) return t.join('').toLowerCase() === name.toLowerCase()
  const source = t.map((p) => (p === null ? '.+' : p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')
  return new RegExp(`^${source}$`, 'i').test(name)
}

/** The blocks that deploy a resource: exact names beat patterns, and a type this module knows must agree. */
export function linkTerraform(tf: readonly TfResource[], type: string, name: string): TfRef[] {
  const short = name.slice(name.lastIndexOf('/') + 1)
  let best = 0
  let refs: TfRef[] = []
  for (const r of tf) {
    if (r.arm !== null && r.arm !== type) continue
    let score = 0
    for (const t of r.names) {
      if (!templateMatches(t, name) && !templateMatches(t, short)) continue
      // A pattern counts only with a known type; an exact name with a known type counts most.
      score = Math.max(score, isExact(t) ? (r.arm ? 4 : 3) : r.arm ? 1 : 0)
    }
    if (!score || score < best) continue
    if (score > best) refs = []
    best = score
    refs.push({ file: r.file, line: r.line, address: r.address, exact: score >= 3 })
  }
  return refs.slice(0, 5)
}

/** "<subscription>/<group>" of the groups whose names the Terraform names. */
export function suggestGroups(groupNames: readonly Template[], groups: readonly { subscription: string; name: string }[]): string[] {
  return groups.filter((g) => groupNames.some((t) => templateMatches(t, g.name))).map((g) => `${g.subscription}/${g.name}`)
}

/** The worst state among resources, for the view's tab. */
export function worstState(resources: readonly { state: AzureState }[]): AzureState | null {
  for (const s of ['failed', 'provisioning', 'stopped'] as const) if (resources.some((r) => r.state === s)) return s
  return resources.length ? 'running' : null
}

function parseTags(input: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out
  for (const [k, v] of Object.entries(input).slice(0, 50)) if (typeof v === 'string') out[k.slice(0, 200)] = v.slice(0, 500)
  return out
}

// ---- Icons ----

export type AzureCategory = 'group' | 'web' | 'function' | 'plan' | 'container' | 'database' | 'storage' | 'vault' | 'monitor' | 'network' | 'compute' | 'identity' | 'messaging' | 'ai' | 'other'

const CATEGORY: [RegExp, AzureCategory][] = [
  [/^microsoft\.resources\/subscriptions\/resourcegroups$/, 'group'],
  [/^microsoft\.web\/serverfarms$/, 'plan'],
  [/^microsoft\.web\/|^microsoft\.cdn\/profiles\/afdendpoints$|^microsoft\.apimanagement\//, 'web'],
  [/^microsoft\.(app|containerregistry|containerservice|containerinstance)\//, 'container'],
  [/^microsoft\.(sql|dbforpostgresql|dbformysql|documentdb|cache|dbformariadb)\//, 'database'],
  [/^microsoft\.storage\//, 'storage'],
  [/^microsoft\.keyvault\//, 'vault'],
  [/^microsoft\.(insights|operationalinsights|alertsmanagement|monitor|dashboard|portal)\//, 'monitor'],
  [/^microsoft\.(network|cdn)\//, 'network'],
  [/^microsoft\.compute\//, 'compute'],
  [/^microsoft\.managedidentity\//, 'identity'],
  [/^microsoft\.(servicebus|eventhub|eventgrid|signalrservice|communication|logic|notificationhubs|relay)\//, 'messaging'],
  [/^microsoft\.(cognitiveservices|search|machinelearningservices)\//, 'ai']
]

/** What a resource is drawn as. */
export function azureCategory(type: string, kind = ''): AzureCategory {
  if (/^microsoft\.web\/sites/.test(type) && /functionapp/i.test(kind)) return 'function'
  return CATEGORY.find(([re]) => re.test(type))?.[1] ?? 'other'
}

// ---- Activity log ----

export interface AzureActivity {
  time: number
  operation: string
  status: string
  failed: boolean
  caller: string
  /** The resource's name (the last part of its id). */
  resource: string
  resourceId: string
  /** Why it failed, from Azure's status message. */
  message: string
}

/** The activity log of a group (`az monitor activity-log list`), one entry per operation (its latest status), newest first. */
export function parseActivity(json: unknown, resourceId: string | null): AzureActivity[] {
  if (!Array.isArray(json)) return []
  const want = resourceId?.toLowerCase() ?? null
  const byOperation = new Map<string, AzureActivity>()
  for (const e of json as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object') continue
    const id = str(e.resourceId)
    if (want && id.toLowerCase() !== want && !id.toLowerCase().startsWith(`${want}/`)) continue
    const time = Date.parse(str(e.eventTimestamp)) || 0
    const operation = str((e.operationName as Record<string, unknown> | undefined)?.localizedValue) || str((e.operationName as Record<string, unknown> | undefined)?.value)
    const status = str((e.status as Record<string, unknown> | undefined)?.localizedValue) || str((e.status as Record<string, unknown> | undefined)?.value)
    const key = `${str(e.correlationId) || str(e.eventDataId)}\n${operation}\n${id.toLowerCase()}`
    const prev = byOperation.get(key)
    if (prev && prev.time > time) continue
    byOperation.set(key, {
      time,
      operation,
      status,
      failed: /^failed$/i.test(str((e.status as Record<string, unknown> | undefined)?.value)) || /^failed$/i.test(status),
      caller: str(e.caller),
      resource: id.slice(id.lastIndexOf('/') + 1),
      resourceId: id,
      message: statusMessage((e.properties as Record<string, unknown> | undefined)?.statusMessage)
    })
  }
  return [...byOperation.values()].sort((a, b) => b.time - a.time)
}

/** The error text inside Azure's statusMessage (a JSON string, often nested). */
function statusMessage(input: unknown): string {
  if (typeof input !== 'string' || !input) return ''
  try {
    const json = JSON.parse(input) as { error?: { message?: unknown; details?: { message?: unknown }[] }; message?: unknown }
    const details = Array.isArray(json.error?.details) ? json.error.details.map((d) => str(d?.message)).filter(Boolean) : []
    return [str(json.error?.message) || str(json.message), ...details].filter(Boolean).join('\n').slice(0, 2000)
  } catch {
    return input.slice(0, 2000)
  }
}

// ---- Logs ----

/** Web apps and function apps stream their log through `az webapp log tail`. */
export const canStream = (type: string): boolean => type === 'microsoft.web/sites' || type === 'microsoft.web/sites/slots'

/** A resource whose telemetry an Application Insights resource may hold (by its cloud role name). */
export const hasTelemetry = (type: string): boolean => /^microsoft\.(web\/sites|app\/containerapps|app\/jobs|containerinstance\/containergroups|containerservice\/managedclusters)/.test(type)

export const isRoleName = (s: unknown): s is string => typeof s === 'string' && /^[\w.\-/ ]{1,120}$/.test(s)

/** The newest telemetry of the last day: requests, traces, exceptions and failed dependencies, of one role or all. */
export function insightsQuery(role: string | null, errorsOnly: boolean): string {
  const lines = [
    "union requests, traces, exceptions, dependencies | where timestamp > ago(1d)",
    "| where itemType != 'dependency' or tostring(success) =~ 'false'"
  ]
  if (role && isRoleName(role)) lines.push(`| where cloud_RoleName =~ '${role}'`)
  if (errorsOnly) lines.push("| where itemType == 'exception' or (itemType == 'request' and tostring(success) =~ 'false') or itemType == 'dependency' or severityLevel >= 3")
  lines.push(
    '| top 300 by timestamp desc',
    "| project timestamp, itemType, severityLevel, text = coalesce(outerMessage, message, name), detail = coalesce(problemId, target, url, ''), resultCode, success, duration, cloud_RoleName"
  )
  return lines.join('\n')
}

export interface AzureLogRow {
  time: number
  kind: string
  /** 0 verbose … 4 critical; null when the row has none. */
  severity: number | null
  text: string
  detail: string
  code: string
  /** Milliseconds (requests and dependencies). */
  duration: number | null
  role: string
  failed: boolean
}

/** Rows of an Application Insights query answer ({ tables: [{ columns, rows }] }). */
export function parseInsights(json: unknown): AzureLogRow[] {
  const table = (json as { tables?: { columns?: { name?: unknown }[]; rows?: unknown[][] }[] } | null)?.tables?.[0]
  if (!table || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return []
  const col = (name: string): number => table.columns!.findIndex((c) => c?.name === name)
  const at = { time: col('timestamp'), kind: col('itemType'), sev: col('severityLevel'), text: col('text'), detail: col('detail'), code: col('resultCode'), ok: col('success'), duration: col('duration'), role: col('cloud_RoleName') }
  return table.rows
    .filter(Array.isArray)
    .map((r) => {
      const kind = str(r[at.kind])
      const severity = typeof r[at.sev] === 'number' ? (r[at.sev] as number) : null
      const success = r[at.ok]
      return {
        time: Date.parse(str(r[at.time])) || 0,
        kind,
        severity,
        text: str(r[at.text]).slice(0, 4000),
        detail: str(r[at.detail]).slice(0, 1000),
        code: str(r[at.code]),
        duration: typeof r[at.duration] === 'number' ? Math.round(r[at.duration] as number) : null,
        role: str(r[at.role]),
        failed: kind === 'exception' || success === false || success === 'False' || (severity ?? 0) >= 3
      }
    })
}

/** One message of a live log stream. */
export interface AzureLogEvent {
  stream: string
  lines?: string[]
  /** The stream ended; with the reason when it failed. */
  end?: boolean
  error?: string
}
