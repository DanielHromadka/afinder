import { describe, expect, it } from 'vitest'
import {
  azureState,
  endpointOf,
  linkTerraform,
  parseGroups,
  parseHcl,
  parseResources,
  parseSubscriptions,
  portalUrl,
  resourcesQuery,
  sanitizeDevAzure,
  suggestGroups,
  templateMatches,
  terraformIndex,
  worstState
} from './devAzure'

const SUB = '37cf1f23-66bb-4bca-bb4f-d6c8d0087c49'
const TENANT = '790ca82d-11b6-45c7-b130-fa9219504225'

describe('scope', () => {
  it('keeps valid subscriptions and group names only', () => {
    expect(sanitizeDevAzure({ '/p': { subscription: SUB.toUpperCase(), groups: ['Aipi.Main-Test-Rg', "x'; drop", 'rg.', 'rg-1', 'rg-1'] }, '/q': { subscription: 'nope', groups: ['a'] } })).toEqual({
      '/p': { subscription: SUB, groups: ['Aipi.Main-Test-Rg', 'rg-1'] }
    })
    expect(sanitizeDevAzure([])).toEqual({})
  })

  it('builds a query only from validated names', () => {
    const q = resourcesQuery(['rg-a', "x') | union secrets"])
    expect(q).toContain("in~ ('rg-a')")
    expect(q).not.toContain('secrets')
  })
})

describe('states and addresses', () => {
  it('reads runtime and provisioning states', () => {
    expect(azureState({ state: 'Running' }).state).toBe('running')
    expect(azureState({ power: 'PowerState/deallocated', provisioning: 'Succeeded' }).state).toBe('stopped')
    expect(azureState({ provisioning: 'Failed', state: 'Running' }).state).toBe('failed')
    expect(azureState({ provisioning: 'Updating' }).state).toBe('provisioning')
    expect(azureState({ provisioning: 'Succeeded' }).state).toBe('ok')
    expect(azureState({}).state).toBe('ok')
  })

  it('makes web addresses only of web hosts', () => {
    expect(endpointOf('microsoft.web/sites', 'app.azurewebsites.net')).toEqual({ endpoint: 'app.azurewebsites.net', url: 'https://app.azurewebsites.net/' })
    expect(endpointOf('microsoft.keyvault/vaults', 'https://kv.vault.azure.net/')).toEqual({ endpoint: 'https://kv.vault.azure.net/', url: 'https://kv.vault.azure.net/' })
    expect(endpointOf('microsoft.sql/servers', 'db.database.windows.net')).toEqual({ endpoint: 'db.database.windows.net', url: null })
    expect(endpointOf('microsoft.web/sites', '')).toEqual({ endpoint: null, url: null })
  })

  it('links only ARM ids to the portal', () => {
    const id = `/subscriptions/${SUB}/resourceGroups/rg/providers/microsoft.insights/actiongroups/Application Insights Smart Detection`
    expect(portalUrl(TENANT, id)).toBe(`https://portal.azure.com/#@${TENANT}/resource/subscriptions/${SUB}/resourceGroups/rg/providers/microsoft.insights/actiongroups/Application%20Insights%20Smart%20Detection`)
    expect(portalUrl(TENANT, 'https://evil.example')).toBeNull()
    expect(portalUrl(TENANT, `/subscriptions/${SUB}/resourceGroups/rg/providers/../../x`)).toBeNull()
    expect(portalUrl('tenant', id)).toBeNull()
  })

  it('parses subscriptions and the worst state', () => {
    expect(parseSubscriptions([{ id: SUB, name: 'Test', tenantId: TENANT, isDefault: true }, { id: 'x' }])).toEqual([{ id: SUB, name: 'Test', tenant: TENANT, isDefault: true }])
    expect(worstState([{ state: 'running' }, { state: 'stopped' }])).toBe('stopped')
    expect(worstState([])).toBeNull()
  })
})

describe('terraform', () => {
  it('reads blocks, one-line blocks and tfvars, ignoring comments and nested blocks', () => {
    const blocks = parseHcl(
      `# comment {
variable "env" { default = "dev" }
resource "azurerm_linux_web_app" "api" {
  name = "\${var.prefix}-api" // trailing
  site_config {
    name = "inner"
  }
  tags = {
    a = "b"
  }
  /* block { */
}
`,
      'main.tf'
    )
    expect(blocks.map((b) => [b.kind, b.labels, b.line])).toEqual([
      ['variable', ['env'], 2],
      ['resource', ['azurerm_linux_web_app', 'api'], 3]
    ])
    expect(blocks[0].attrs).toEqual({ default: '"dev"' })
    expect(blocks[1].attrs.name).toBe('"${var.prefix}-api"')
    expect(blocks[1].attrs.tags).toBe('{')
    expect(parseHcl('prefix = "shop"\nenv = "prod"\n', 'prod.tfvars')[0].attrs).toEqual({ prefix: '"shop"', env: '"prod"' })
  })

  const files = [
    {
      file: 'infra/main.tf',
      text: `locals {
  base = "\${var.prefix}-\${var.env}"
}
variable "prefix" { default = "shop" }
variable "env" {}
resource "azurerm_resource_group" "main" {
  name     = "rg-\${local.base}"
  location = "westeurope"
}
resource "azurerm_linux_web_app" "api" {
  name                = "\${local.base}-api"
  resource_group_name = azurerm_resource_group.main.name
}
resource "azurerm_key_vault" "kv" {
  name = "kv-\${random_string.s.result}"
}
resource "azapi_resource" "job" {
  type = "Microsoft.App/jobs@2023-05-01"
  name = "nightly-job"
}
module "web" {
  source = "./modules/web"
  name   = "\${local.base}-web"
}
`
    },
    { file: 'infra/env/dev.tfvars', text: 'env = "dev"\n' },
    { file: 'infra/env/prod.tfvars', text: 'env = "prod"\n' },
    { file: 'infra/modules/web/main.tf', text: 'variable "name" {}\nresource "azurerm_static_web_app" "this" {\n  name = var.name\n}\n' }
  ]

  it('resolves variables per environment, locals and module arguments', () => {
    const { resources, groupNames } = terraformIndex(files)
    const api = resources.find((r) => r.address === 'azurerm_linux_web_app.api')!
    expect(api.arm).toBe('microsoft.web/sites')
    expect(api.names).toEqual([['shop-dev-api'], ['shop-prod-api']])
    expect(resources.find((r) => r.address === 'azurerm_static_web_app.this')!.names).toEqual([['shop-dev-web'], ['shop-prod-web']])
    expect(resources.find((r) => r.address === 'azurerm_key_vault.kv')!.names).toEqual([['kv-', null]])
    expect(resources.find((r) => r.address === 'azapi_resource.job')!.arm).toBe('microsoft.app/jobs')
    expect(suggestGroups(groupNames, [{ subscription: SUB, name: 'RG-shop-prod' }, { subscription: SUB, name: 'other' }])).toEqual([`${SUB}/RG-shop-prod`])
  })

  it('reads objects from tfvars and passes them through module chains', () => {
    const { resources, groupNames } = terraformIndex([
      { file: 'env/qa/terraform.tfvars', text: 'platform = {\n  "subscription_id" : "x",\n  "resource_group_name" : "Aipi.Main-Test-Rg",\n  "ips" : [\n    "1.2.3.4",\n  ],\n}\n' },
      { file: 'env/qa/main.tf', text: 'variable "platform" {\n  type = object({\n    resource_group_name = string\n  })\n}\nmodule "app" {\n  source      = "../../modules/stack"\n  environment = "qa"\n  platform    = var.platform\n}\n' },
      { file: 'modules/stack/main.tf', text: 'data "azurerm_resource_group" "main" {\n  name = var.platform.resource_group_name\n}\nlocals {\n  project = "aipi"\n}\nmodule "kv" {\n  source              = "../keyvault"\n  project             = local.project\n  environment         = var.environment\n  resource_group_name = var.platform.resource_group_name\n}\n' },
      { file: 'modules/keyvault/main.tf', text: 'resource "azurerm_key_vault" "main" {\n  name                = "${var.project}-main-${var.environment}-kv"\n  resource_group_name = var.resource_group_name\n}\n' }
    ])
    expect(resources).toEqual([{ address: 'azurerm_key_vault.main', file: 'modules/keyvault/main.tf', line: 1, arm: 'microsoft.keyvault/vaults', names: [['aipi-main-qa-kv']] }])
    expect(groupNames).toContainEqual(['Aipi.Main-Test-Rg'])
  })

  it('links resources to the blocks that deploy them', () => {
    const { resources } = terraformIndex(files)
    expect(linkTerraform(resources, 'microsoft.web/sites', 'shop-prod-api')).toEqual([{ file: 'infra/main.tf', line: 10, address: 'azurerm_linux_web_app.api', exact: true }])
    expect(linkTerraform(resources, 'microsoft.keyvault/vaults', 'kv-x7a9')).toEqual([{ file: 'infra/main.tf', line: 14, address: 'azurerm_key_vault.kv', exact: false }])
    // The name of another type, or a name no block has, links nothing.
    expect(linkTerraform(resources, 'microsoft.storage/storageaccounts', 'shop-prod-api')).toEqual([])
    expect(linkTerraform(resources, 'microsoft.web/sites', 'shop-test-api')).toEqual([])
    expect(templateMatches(['kv-', null], 'kv-')).toBe(false)
  })

  it('parses Resource Graph rows with links', () => {
    const { resources: tf } = terraformIndex(files)
    const rows = [
      { id: `/subscriptions/${SUB}/resourceGroups/rg-shop-prod/providers/Microsoft.Web/sites/shop-prod-api`, name: 'shop-prod-api', type: 'microsoft.web/sites', kind: 'app,linux', location: 'westeurope', resourceGroup: 'rg-shop-prod', state: 'Running', host: 'shop-prod-api.azurewebsites.net' },
      { id: 'bad', name: 'x' }
    ]
    const [r, ...rest] = parseResources(rows, tf)
    expect(rest).toEqual([])
    expect(r).toMatchObject({ name: 'shop-prod-api', state: 'running', url: 'https://shop-prod-api.azurewebsites.net/', tf: [{ address: 'azurerm_linux_web_app.api' }] })
    const groups = parseGroups({ subscription: SUB, groups: ['rg-shop-prod', 'gone'] }, [{ name: 'rg-shop-prod', location: 'westeurope', provisioning: 'Succeeded' }], tf)
    expect(groups.map((g) => [g.name, g.state, g.missing, g.tf.length])).toEqual([
      ['rg-shop-prod', 'ok', false, 1],
      ['gone', 'unknown', true, 0]
    ])
  })
})
