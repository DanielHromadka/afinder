// Real Electron checks of Dev mode: isolated settings with a temporary TypeScript project as the open project,
// the code graph (worker analysis, focus, opening the source at its line) and TextMate highlighting in the
// opened file. AFINDER_SMOKE_ARTIFACTS=<dir> saves screenshots.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'afinder-devmode-'))
const project = path.join(directory, 'shop')
fs.mkdirSync(path.join(project, 'src', 'lib'), { recursive: true })
fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@lib/*': ['src/lib/*'] } } }))
fs.writeFileSync(path.join(project, 'src', 'lib', 'price.ts'), `/** Price with VAT. */\nexport function withVat(net: number): number {\n  return round(net * 1.21)\n}\n\nexport const round = (n: number): number => Math.round(n * 100) / 100\n`)
fs.writeFileSync(path.join(project, 'src', 'cart.ts'), `import { withVat } from '@lib/price'\n\nexport class Cart {\n  items: number[] = []\n  total(): number {\n    return this.items.reduce((sum, n) => sum + withVat(n), 0)\n  }\n}\n`)
fs.writeFileSync(path.join(project, 'src', 'App.tsx'), `import { Cart } from './cart'\n\nexport function Total({ cart }: { cart: Cart }) {\n  return <strong>{cart.total()}</strong>\n}\n\nexport function App() {\n  const cart = new Cart()\n  return <main><Total cart={cart} /></main>\n}\n`)

// Checks: the project's own tools, borrowed from aFinder's node_modules (Vitest, TypeScript, ESLint).
fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'shop', private: true, type: 'module', devDependencies: { vitest: '*', typescript: '*', eslint: '*' } }))
fs.symlinkSync(path.join(__dirname, '..', 'node_modules'), path.join(project, 'node_modules'), 'junction')
fs.writeFileSync(path.join(project, 'src', 'price.test.ts'), `import { describe, expect, it } from 'vitest'\nimport { withVat } from './lib/price'\n\ndescribe('withVat', () => {\n  it('adds VAT', () => {\n    expect(withVat(100)).toBe(121)\n  })\n  it('rounds to cents', () => {\n    expect(withVat(0.1)).toBe(0.13)\n  })\n})\n`)
fs.writeFileSync(path.join(project, 'src', 'bad.ts'), `export const count: number = 'many'\n`)
fs.writeFileSync(path.join(project, 'src', 'jsx.d.ts'), `declare namespace JSX { interface IntrinsicElements { [name: string]: unknown } }\n`)
fs.writeFileSync(path.join(project, 'util.js'), `const unused = 1\nexport const used = 2\n`)
fs.writeFileSync(path.join(project, 'eslint.config.mjs'), `export default [{ ignores: ['**/*.ts', '**/*.tsx', 'node_modules/**'] }, { files: ['**/*.js'], rules: { 'no-unused-vars': 'error' } }]\n`)
fs.writeFileSync(path.join(project, 'tsconfig.json'), JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@lib/*': ['src/lib/*'] }, strict: true, noEmit: true, jsx: 'preserve', module: 'esnext', moduleResolution: 'bundler', target: 'es2022', types: [] }, include: ['src'] }))

fs.writeFileSync(path.join(project, 'src', 'run.ts'), `function withVat(net: number): number {\n  const gross = net * 1.21\n  return Math.round(gross * 100) / 100\n}\nconst items: number[] = [100, 0.1]\nlet total = 0\nfor (const n of items) total += withVat(n)\nconsole.log('total', total)\n`)
// Terraform for the Azure view: a group and a web app named from variables, one name per environment.
fs.mkdirSync(path.join(project, 'infra', 'env'), { recursive: true })
fs.writeFileSync(path.join(project, 'infra', 'main.tf'), `variable "env" {}\nlocals {\n  base = "shop-\${var.env}"\n}\n\nresource "azurerm_resource_group" "main" {\n  name     = "rg-\${local.base}"\n  location = "westeurope"\n}\n\nresource "azurerm_linux_web_app" "api" {\n  name                = "\${local.base}-api"\n  resource_group_name = azurerm_resource_group.main.name\n}\n`)
fs.writeFileSync(path.join(project, 'infra', 'env', 'prod.tfvars'), 'env = "prod"\n')
// A repository with one committed state and one change an "agent" made since, for the review.
const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: project, encoding: 'utf8' })
fs.writeFileSync(path.join(project, '.gitignore'), 'node_modules\n')
git('init', '-q', '-b', 'main')
git('config', 'user.email', 'smoke@example.com')
git('config', 'user.name', 'Smoke Test')
git('add', '-A')
git('commit', '-q', '-m', 'Shop')
fs.appendFileSync(path.join(project, 'src', 'lib', 'price.ts'), `\nexport const VAT = 0.21\n`)

// A stand-in for Claude Code in print mode: keeps the prompt and answers in Claude's JSON format, a completion
// for a completion prompt (it has the cursor marker), else an explanation in Markdown.
const promptFile = path.join(directory, 'explain-prompt.txt')
const completePromptFile = path.join(directory, 'complete-prompt.txt')
const fakeClaude = path.join(directory, 'fake-claude.sh')
fs.writeFileSync(fakeClaude, `#!/bin/sh
p=$(cat)
case "$p" in
  *'<|cursor|>'*) printf '%s' "$p" > '${completePromptFile}'; printf '%s\\n' '{"type":"result","is_error":false,"result":"(): number {"}' ;;
  *) printf '%s' "$p" > '${promptFile}'; printf '%s\\n' '{"type":"result","is_error":false,"result":"**What it is**\\nA method of \`Cart\` that sums the items.\\n\\n- adds VAT to each"}' ;;
esac
`, { mode: 0o755 })
process.env.AFINDER_CLAUDE_CMD = fakeClaude

// One earlier Claude Code conversation in the project, for Dev mode's history (read from CLAUDE_CONFIG_DIR too).
const claudeConfig = path.join(directory, 'claude-config')
const transcripts = path.join(claudeConfig, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'))
fs.mkdirSync(transcripts, { recursive: true })
fs.writeFileSync(path.join(transcripts, '6f1c2b3a-1111-4222-8333-944455556666.jsonl'), JSON.stringify({ type: 'user', cwd: project, message: { content: 'Add VAT to the cart total' } }) + '\n')
process.env.CLAUDE_CONFIG_DIR = claudeConfig

// A stand-in for the GitHub CLI: a failed release and a passing CI on main, the failed log, and reruns noted.
const runsFile = path.join(directory, 'runs.json')
const rerunFile = path.join(directory, 'rerun.txt')
const ago = (min) => new Date(Date.now() - min * 60_000).toISOString()
fs.writeFileSync(runsFile, JSON.stringify([
  { databaseId: 902, workflowName: 'Release', status: 'completed', conclusion: 'failure', headBranch: 'main', headSha: 'a1b2c3d4e5', event: 'push', displayTitle: 'Add the VAT rate', url: 'https://github.com/shop/shop/actions/runs/902', createdAt: ago(5), updatedAt: ago(2) },
  { databaseId: 901, workflowName: 'CI', status: 'completed', conclusion: 'success', headBranch: 'main', headSha: 'a1b2c3d4e5', event: 'push', displayTitle: 'Add the VAT rate', url: 'https://github.com/shop/shop/actions/runs/901', createdAt: ago(5), updatedAt: ago(3) }
]))
const fakeGh = path.join(directory, 'fake-gh.sh')
fs.writeFileSync(fakeGh, `#!/bin/sh
case "$1 $2" in
  "repo view") echo "shop/shop" ;;
  "run list") cat '${runsFile}' ;;
  "run view") printf 'build\\tNotarize\\t2026-11-30T12:02:49.4Z Error: HTTP status code: 403. A required agreement is missing\\n' ;;
  "run rerun") echo "$@" >> '${rerunFile}' ;;
  *) echo "unknown: $@" >&2; exit 1 ;;
esac
`, { mode: 0o755 })
process.env.AFINDER_GH_CMD = fakeGh

// A stand-in for the Azure CLI: one subscription, two groups (the Terraform names one), a running web app and a
// failed database server; Resource Graph queries are told apart by their text.
const SUB = '11111111-2222-4333-8444-555555555555'
const TENANT = '99999999-8888-4777-8666-555555555555'
const rg = `/subscriptions/${SUB}/resourceGroups/rg-shop-prod`
const azAnswers = {
  account: [{ id: SUB, name: 'Shop production', tenantId: TENANT, isDefault: true }],
  allGroups: { data: [{ name: 'rg-shop-prod', location: 'westeurope', subscriptionId: SUB }, { name: 'rg-other', location: 'northeurope', subscriptionId: SUB }] },
  groups: { data: [{ name: 'rg-shop-prod', location: 'westeurope', provisioning: 'Succeeded' }] },
  resources: {
    data: [
      { id: `${rg}/providers/Microsoft.Web/sites/shop-prod-api`, name: 'shop-prod-api', type: 'microsoft.web/sites', kind: 'app,linux', location: 'westeurope', resourceGroup: 'rg-shop-prod', sku: '', provisioning: '', state: 'Running', power: '', host: 'shop-prod-api.azurewebsites.net' },
      { id: `${rg}/providers/Microsoft.Sql/servers/shop-prod-sql`, name: 'shop-prod-sql', type: 'microsoft.sql/servers', kind: '', location: 'westeurope', resourceGroup: 'rg-shop-prod', sku: '', provisioning: 'Failed', state: '', power: '', host: 'shop-prod-sql.database.windows.net' },
      { id: `${rg}/providers/Microsoft.Insights/components/shop-prod-ai`, name: 'shop-prod-ai', type: 'microsoft.insights/components', kind: 'web', location: 'westeurope', resourceGroup: 'rg-shop-prod', sku: '', provisioning: 'Succeeded', state: '', power: '', host: '', appId: '12345678-1234-4234-8234-123456789012' }
    ]
  },
  activity: [
    { eventTimestamp: ago(30), correlationId: 'c1', resourceId: `${rg}/providers/Microsoft.Web/sites/shop-prod-api`, operationName: { localizedValue: 'Restart Web App' }, status: { value: 'Failed', localizedValue: 'Failed' }, caller: 'dev@shop.example', properties: { statusMessage: JSON.stringify({ error: { message: 'The site is locked.' } }) } },
    { eventTimestamp: ago(31), correlationId: 'c1', resourceId: `${rg}/providers/Microsoft.Web/sites/shop-prod-api`, operationName: { localizedValue: 'Restart Web App' }, status: { value: 'Started', localizedValue: 'Started' }, caller: 'dev@shop.example' },
    { eventTimestamp: ago(40), correlationId: 'c2', resourceId: `${rg}/providers/Microsoft.Sql/servers/shop-prod-sql`, operationName: { localizedValue: 'Update SQL server' }, status: { value: 'Succeeded', localizedValue: 'Succeeded' }, caller: 'ci@shop.example' }
  ],
  insights: {
    tables: [{
      columns: ['timestamp', 'itemType', 'severityLevel', 'text', 'detail', 'resultCode', 'success', 'duration', 'cloud_RoleName'].map((name) => ({ name })),
      rows: [[ago(1), 'exception', 3, 'NullReferenceException in CartController', 'System.NullReferenceException', '', null, null, 'shop-prod-api'], [ago(2), 'request', null, 'GET /api/cart', 'https://shop-prod-api.azurewebsites.net/api/cart', '500', 'False', 812.4, 'shop-prod-api']]
    }]
  }
}
for (const [name, value] of Object.entries(azAnswers)) fs.writeFileSync(path.join(directory, `az-${name}.json`), JSON.stringify(value))
const fakeAz = path.join(directory, 'fake-az.sh')
fs.writeFileSync(fakeAz, `#!/bin/sh
a='${directory}/az-'
case "$1 $2" in
  "account list") cat "\${a}account.json" ;;
  "monitor activity-log") cat "\${a}activity.json" ;;
  "webapp log") echo "WARNING: Connected to log-streaming service." >&2; echo "2026-12-04T12:00:00Z info: Cart service started"; sleep 30 ;;
  "rest --method")
    case "$5" in *applicationinsights*) cat "\${a}insights.json"; exit 0 ;; esac
    case "$7" in
      *"resourcecontainers"*"in~"*) cat "\${a}groups.json" ;;
      *"resourcecontainers"*) cat "\${a}allGroups.json" ;;
      *"resources |"*) cat "\${a}resources.json" ;;
      *) echo "ERROR: unknown query" >&2; exit 1 ;;
    esac ;;
  *) echo "ERROR: unknown: $@" >&2; exit 1 ;;
esac
`, { mode: 0o755 })
process.env.AFINDER_AZ_CMD = fakeAz
// The console's shell: prints what an agent would (a file reference and a dev server), then waits. Scripts
// (`-c`, the login PATH) go to the real shell.
const fakeShell = path.join(directory, 'fake-shell.sh')
fs.writeFileSync(fakeShell, `#!/bin/sh
for a in "$@"; do [ "$a" = "-c" ] && exec /bin/sh "$@"; done
printf 'Edited src/cart.ts:3 and http://localhost:5173/ done\\n'
exec sleep 600
`, { mode: 0o755 })
process.env.SHELL = fakeShell
// Links leave for the system browser: noted instead.
const opened = []
require('electron').shell.openExternal = async (url) => {
  opened.push(url)
}

const userData = path.join(directory, 'userData')
fs.mkdirSync(userData)
fs.writeFileSync(
  path.join(userData, 'settings.json'),
  JSON.stringify({ language: 'en', theme: 'apple', autoUpdate: false, tourOffered: true, lastPath: project, activeWorkspace: 'dev', devProjects: [project], devActiveProject: project })
)
app.setPath('userData', userData)

let exitCode = 0
app.once('will-quit', () => {
  fs.rmSync(directory, { recursive: true, force: true })
  app.exit(exitCode)
})
require(path.resolve(process.env.AFINDER_APP_ROOT ?? path.join(__dirname, '..'), 'out/main/index.js'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, message, ms = 20000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await sleep(80)
  }
  throw new Error(message)
}

app.whenReady().then(async () => {
  try {
    const win = await until(async () => {
      const w = BrowserWindow.getAllWindows()[0]
      return w && !w.webContents.isLoading() && (await w.webContents.executeJavaScript('!!document.querySelector(".dev-workspace")')) ? w : false
    }, 'Dev mode did not open from the settings')
    const js = (code) =>
      win.webContents.executeJavaScript(code).catch((e) => {
        console.error('Failed in page:', code.slice(0, 200))
        throw e
      })
    const shot = async (name) => {
      if (!process.env.AFINDER_SMOKE_ARTIFACTS) return
      fs.mkdirSync(process.env.AFINDER_SMOKE_ARTIFACTS, { recursive: true })
      fs.writeFileSync(path.join(process.env.AFINDER_SMOKE_ARTIFACTS, `dev-${name}.png`), (await win.webContents.capturePage()).toPNG())
    }
    win.webContents.on('console-message', (e) => { if (e.level === 'error') console.error('Renderer:', String(e.message).slice(0, 600)) })
    win.setSize(1440, 900)
    await sleep(300)

    // No toolbar, address bar or status bar; the project with its branch-less header and the explorer.
    assert.equal(await js(`[...document.querySelectorAll('.slot.dev-hidden')].every(s => s.offsetParent === null)`), true, 'Classic chrome shown in Dev mode')
    assert.equal(await js(`document.querySelector('.dv-project-name').textContent`), 'shop')
    await until(() => js(`document.querySelectorAll('.dv-explorer .dv-tree-row').length >= 2`), 'Explorer did not list the project')
    await shot('1-empty')

    // Code graph: analyse in the worker, then the most called symbol is the focus.
    await js(`[...document.querySelectorAll('.dv-segment button')].find(b => b.textContent.includes('Code graph')).click()`)
    await until(() => js(`!!document.querySelector('.dv-graph .dv-btn.primary')`), 'Code graph intro missing')
    await js(`document.querySelector('.dv-graph .dv-btn.primary').click()`)
    await until(() => js(`!!document.querySelector('.dv-graph-svg .dv-node.focus')`), 'Code graph did not render', 60000)
    const names = await js(`[...document.querySelectorAll('.dv-graph-item')].map(i => i.textContent).join('|')`)
    assert.match(names, /withVat/, 'withVat missing from the most called')
    // Focus withVat: Cart.total calls it (through the @lib alias), it calls round.
    await js(`[...document.querySelectorAll('.dv-graph-item')].find(i => i.textContent.includes('withVat')).click()`)
    await until(() => js(`document.querySelector('.dv-node.focus .dv-node-name').textContent.includes('withVat')`), 'Focus did not move')
    const nodes = await js(`[...document.querySelectorAll('.dv-node title')].map(n => n.textContent.split('\\n')[0]).join('|')`)
    // Two levels each way: Total calls Cart.total (by its unique method name), App is a third level out.
    for (const n of ['Cart.total', 'round', 'Total']) assert.ok(nodes.includes(n), `${n} missing around withVat: ${nodes}`)
    assert.ok(await js(`document.querySelectorAll('.dv-edge').length >= 3`), 'Edges missing')
    await sleep(300)
    await shot('2-graph')
    const inView = await js(`(() => { const f = document.querySelector('.dv-node.focus').getBoundingClientRect(); const c = document.querySelector('.dv-graph-canvas').getBoundingClientRect(); return f.left >= c.left && f.right <= c.right })()`)
    assert.equal(inView, true, 'The focus is scrolled out of view')

    // Double-click opens the source at the line, highlighted by the TextMate grammar.
    await js(`[...document.querySelectorAll('.dv-node')].find(n => n.textContent.includes('Cart.total')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await until(() => js(`(document.querySelector('.dv-explorer .dv-file-head')?.textContent ?? '').includes('cart.ts:5')`), 'Source did not open at the line')
    await until(() => js(`!!document.querySelector('.dv-file .monaco-editor .view-line')`), 'Editor did not render', 30000)
    // TextMate tokens get many distinct colours (Monarch would give TypeScript only a few).
    const colours = await until(async () => {
      const n = await js(`new Set([...document.querySelectorAll('.dv-file .view-line span span')].map(s => getComputedStyle(s).color)).size`)
      return n >= 5 ? n : false
    }, 'Source is not highlighted', 20000)
    assert.ok(colours >= 5)
    await sleep(300)
    await shot('3-source')

    // Explain: a real click on `total` shows ✨ Explain; it sends the excerpt to the AI and shows the answer.
    const word = await until(() => js(`(() => { const span = [...document.querySelectorAll('.dv-file .view-line span span')].find(s => s.textContent === 'total'); if (!span) return null; const r = span.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`), '`total` not rendered')
    win.focus()
    win.webContents.sendInputEvent({ type: 'mouseDown', x: word.x, y: word.y, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x: word.x, y: word.y, button: 'left', clickCount: 1 })
    await until(() => js(`!!document.querySelector('.dv-explain-chip')`), 'Explain button did not appear')
    await js(`document.querySelector('.dv-explain-chip').click()`)
    await until(() => js(`(document.querySelector('.dv-explain-body')?.textContent ?? '').includes('sums the items')`), 'Explanation did not show', 30000)
    assert.equal(await js(`document.querySelector('.dv-explain-body h4').textContent`), 'What it is', 'Answer not rendered as Markdown')
    assert.equal(await js(`document.querySelector('.dv-explain-body code').textContent`), 'Cart')
    const sent = fs.readFileSync(promptFile, 'utf8')
    assert.ok(sent.includes('`total` on line 5 of cart.ts'), 'Prompt does not name the symbol')
    assert.ok(sent.includes('    5 >   total(): number {'), 'Prompt lacks the marked line')
    await sleep(200)
    await shot('3b-explain')
    await js(`document.querySelector('.dv-explain-head .dv-icon-btn:last-child').click()`)
    await until(() => js(`!document.querySelector('.dv-explain-popup')`), 'Explanation did not close')

    // Checks: the project's tests (one passes, one fails), then its type error and lint problem.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.includes('Checks')).click()`)
    await until(() => js(`!!document.querySelector('.dv-checks .dv-btn.primary:not(:disabled)')`), 'Checks did not find Vitest')
    await js(`document.querySelector('.dv-checks .dv-btn.primary').click()`)
    await until(() => js(`!!document.querySelector('.dv-checks-summary')`), 'Tests did not report', 90000)
    const summary = await js(`document.querySelector('.dv-checks-summary').textContent`)
    assert.match(summary, /✓ 1.*✗ 1/, `Unexpected test summary: ${summary}`)
    await js(`[...document.querySelectorAll('.dv-check-row.test')].find(r => r.textContent.includes('rounds to cents')).click()`)
    await until(() => js(`(document.querySelector('.dv-checks-detail pre')?.textContent ?? '').includes('0.13')`), 'Failure message missing')
    assert.ok(await js(`[...document.querySelectorAll('.dv-checks-detail .dv-btn')].some(b => b.textContent.includes('Debug with agent'))`), 'Debug with agent missing')
    assert.ok(!(await js(`document.querySelector('.dv-checks-detail pre').textContent`)).includes('node_modules'), 'Runner frames left in the failure')
    assert.equal(await js(`document.querySelector('.dv-check-row.file .dv-ellipsis').textContent`), 'src/price.test.ts', 'Test file path not relative')
    await sleep(200)
    await shot('5-tests')
    await js(`[...document.querySelectorAll('.dv-checks .dv-segment button')].find(b => b.textContent.includes('Problems')).click()`)
    await js(`[...document.querySelectorAll('.dv-checks .dv-btn')].find(b => b.textContent.includes('Run checks')).click()`)
    await until(() => js(`document.querySelectorAll('.dv-check-row.problem').length >= 2`), 'Problems missing', 90000)
    const problems = await js(`[...document.querySelectorAll('.dv-check-row.problem')].map(r => r.textContent).join('|')`)
    assert.match(problems, /TS2322/, `Type error missing: ${problems}`)
    assert.match(problems, /no-unused-vars/, `Lint problem missing: ${problems}`)
    const heads = await js(`[...document.querySelectorAll('.dv-check-row.file')].map(r => r.textContent).join('|')`)
    assert.ok(!heads.includes('/private/') && !heads.includes(project), `Problem paths not relative: ${heads}`)
    assert.equal(await js(`document.querySelectorAll('.dv-check-row.problem').length`), 2, 'Unexpected problems')
    await sleep(200)
    await shot('6-problems')

    // Review: the agent's change waits with its diff, Accept stages it, Commit commits it.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.includes('Changes')).click()`)
    await until(() => js(`[...document.querySelectorAll('.dv-review-row')].some(r => r.textContent.includes('src/lib/price.ts'))`), 'Change not listed for review')
    await until(() => js(`(document.querySelector('.dv-project-branch')?.textContent ?? '').includes('changes: 1')`), 'Sidebar counts more than the real changes')
    await until(() => js(`!!document.querySelector('.dv-review-diff .monaco-diff-editor')`), 'Diff did not render', 30000)
    await sleep(400)
    await shot('7-review')
    await js(`document.querySelector('.dv-review-row .dv-row-action.accept').click()`)
    await until(() => js(`(document.querySelector('.dv-review-files')?.textContent ?? '').includes('Accepted')`), 'Accept did not stage the change')
    await js(`(() => { const ta = document.querySelector('.dv-review-commit textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(ta, 'Add the VAT rate'); ta.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await until(() => js(`!document.querySelector('.dv-review-commit .dv-btn').disabled`), 'Commit stays disabled')
    await js(`document.querySelector('.dv-review-commit .dv-btn').click()`)
    await until(() => git('log', '-1', '--format=%s').trim() === 'Add the VAT rate', 'Commit did not happen')

    // Debugger: a breakpoint clicked into the margin of a TS file stops the real program there, with its variables,
    // a watch, a step (F10), and the output once it runs to the end.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.includes('Debugger')).click()`)
    await js(`(() => { const i = document.querySelector('.dv-debug .dv-url input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'src/run.ts'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    const lineNo = await until(() => js(`(() => { const n = [...document.querySelectorAll('.dv-debug-editor .line-numbers')].find(e => e.textContent.trim() === '3'); if (!n) return null; const r = n.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } })()`), 'Program not shown in the debugger editor', 30000)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: lineNo.x, y: lineNo.y, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x: lineNo.x, y: lineNo.y, button: 'left', clickCount: 1 })
    await until(() => js(`document.querySelector('.dv-debug-side')?.textContent.includes('src/run.ts:3')`), 'Breakpoint not set by the margin click')
    await sleep(1000)
    await js(`[...document.querySelectorAll('.dv-debug .dv-btn')].find(b => b.textContent.includes('Start debugging')).click()`)
    await until(() => js(`document.querySelector('.dv-debug-state')?.classList.contains('paused')`), 'Program did not stop at the breakpoint', 30000)
    assert.ok(await js(`document.querySelector('.dv-frame.current')?.textContent.includes('withVat')`), 'Paused frame is not withVat')
    await until(() => js(`[...document.querySelectorAll('.dv-var')].some(v => v.textContent.replace(/\\s/g, '') === 'gross121')`), 'Variables do not show gross = 121')
    assert.ok(await js(`[...document.querySelectorAll('.dv-var')].some(v => v.textContent.replace(/\\s/g, '') === 'net100')`), 'net = 100 missing')
    assert.ok(await js(`!!document.querySelector('.dv-debug-editor .dv-paused-line')`), 'Paused line not marked')
    await js(`(() => { const i = document.querySelector('.dv-watch-input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'gross * 2'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await until(() => js(`[...document.querySelectorAll('.dv-var')].some(v => v.querySelector('.dv-var-name')?.textContent === 'gross * 2' && v.querySelector('.dv-var-value')?.textContent === '242')`), 'Watch did not evaluate')
    await sleep(300)
    await shot('7c-debugger')
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F10' })
    await until(() => js(`document.querySelector('.dv-debug-state')?.classList.contains('paused')`), 'Step over did not pause again', 15000)
    for (let i = 0; i < 6 && !(await js(`document.querySelector('.dv-debug-state')?.classList.contains('idle')`)); i++) {
      await js(`[...document.querySelectorAll('.dv-debug .dv-btn')].find(b => b.textContent.includes('Continue'))?.click()`)
      await sleep(400)
    }
    await until(() => js(`(document.querySelector('.dv-debug-output pre')?.textContent ?? '').includes('total 121.12')`), 'Program output missing', 20000)
    await until(() => js(`(document.querySelector('.dv-debug-output pre')?.textContent ?? '').includes('The program ended (code 0)')`), 'Program did not end', 20000)

    // CI: the sidebar flags the failed release, the CI view shows deployments, the failed log and reruns it.
    await until(() => js(`!!document.querySelector('.dv-project-head .dv-ci-icon.failure')`), 'Sidebar shows no CI failure', 30000)
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.startsWith('CI')).click()`)
    await until(() => js(`[...document.querySelectorAll('.dv-ci-card')].some(c => c.textContent.includes('Release') && c.classList.contains('failure'))`), 'Deployment card missing')
    await js(`[...document.querySelectorAll('.dv-ci-card')].find(c => c.textContent.includes('Release')).click()`)
    await until(() => js(`(document.querySelector('.dv-ci-log')?.textContent ?? '').includes('required agreement is missing')`), 'Failed log missing')
    assert.ok(!(await js(`document.querySelector('.dv-ci-log').textContent`)).includes('Notarize\t'), 'Log keeps the gh prefixes')
    assert.equal(await js(`[...document.querySelectorAll('.dv-ci-actions .dv-btn')].find(b => b.textContent.includes('Fix CI with agent')).disabled`), false, 'Fix with agent disabled')
    await sleep(200)
    await shot('7b-ci')
    await js(`[...document.querySelectorAll('.dv-ci-actions .dv-btn')].find(b => b.textContent.includes('Run again')).click()`)
    await until(() => fs.existsSync(rerunFile) && fs.readFileSync(rerunFile, 'utf8').includes('run rerun 902 --failed'), 'Rerun did not reach gh')

    // Azure: the scope picker checks the group the Terraform names; the view shows state, address, the portal
    // link and opens the Terraform block that deploys a resource.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.startsWith('Azure')).click()`)
    await until(() => js(`document.querySelectorAll('.dv-az-check').length === 2`), 'Azure scope picker lists no groups')
    const checkedGroups = await js(`[...document.querySelectorAll('.dv-az-check')].filter(l => l.querySelector('input').checked).map(l => l.textContent)`)
    assert.equal(checkedGroups.length, 1, `Suggested groups: ${checkedGroups}`)
    assert.ok(checkedGroups[0].includes('rg-shop-prod') && checkedGroups[0].includes('in Terraform'), `Wrong suggestion: ${checkedGroups}`)
    await js(`[...document.querySelectorAll('.dv-az-setup .dv-btn')].find(b => b.textContent === 'Save').click()`)
    await until(() => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).devAzure?.[project]?.groups?.[0] === 'rg-shop-prod', 'Azure scope not saved')
    await until(() => js(`document.querySelectorAll('.dv-az-row').length === 3`), 'Azure resources missing')
    assert.ok(await js(`document.querySelector('.dv-az-grouprow')?.textContent.includes('rg-shop-prod')`), 'Group row missing')
    assert.ok(await js(`!!document.querySelector('.dv-az-row .dv-az-icon')`), 'Resource icons missing')
    assert.ok(await js(`document.querySelector('.dv-az-row.running a')?.textContent === 'shop-prod-api.azurewebsites.net'`), 'Web app address is not a link')
    assert.ok(await js(`document.querySelector('.dv-az-row.failed')?.textContent.includes('shop-prod-sql')`), 'Failed server not marked')
    assert.ok(await js(`!!document.querySelector('.dv-center-head .dv-segment .dv-ci-icon.failure')`), 'Azure tab does not flag the failure')
    assert.ok(await js(`(document.querySelector('.dv-az .dv-graph-bar')?.textContent ?? '').includes('Shop production')`), 'Subscription name missing')
    // Sorting by state puts the failed server first.
    await js(`[...document.querySelectorAll('.dv-az-list .col-header')].find(h => h.textContent.startsWith('State')).click()`)
    await until(() => js(`document.querySelector('.dv-az-row')?.textContent.includes('shop-prod-sql')`), 'Sorting by state did not put the failure first')
    // The detail: overview with the portal, the activity log with the failure's reason, App Insights and the live log.
    await js(`document.querySelector('.dv-az-row.running').click()`)
    await until(() => js(`(document.querySelector('.dv-az-detail')?.textContent ?? '').includes('App Service')`), 'Detail did not open')
    await js(`[...document.querySelectorAll('.dv-az-detail .dv-btn')].find(b => b.textContent.includes('Open in the Azure portal')).click()`)
    await until(() => opened.some((u) => u === `https://portal.azure.com/#@${TENANT}/resource${rg}/providers/Microsoft.Web/sites/shop-prod-api`), `Portal link not opened: ${opened}`)
    await js(`[...document.querySelectorAll('.dv-az-tabs button')].find(b => b.textContent === 'Activity').click()`)
    await until(() => js(`(document.querySelector('.dv-az-event.failed')?.textContent ?? '').includes('The site is locked.')`), 'Activity log without the failure')
    assert.equal(await js(`document.querySelectorAll('.dv-az-event').length`), 1, 'Activity log not filtered to the resource or not merged by operation')
    await js(`[...document.querySelectorAll('.dv-az-tabs button')].find(b => b.textContent === 'Logs').click()`)
    await until(() => js(`(document.querySelector('.dv-az-log.failed')?.textContent ?? '').includes('NullReferenceException')`), 'App Insights telemetry missing')
    await shot('7d-azure')
    await js(`[...document.querySelectorAll('.dv-az-mode button')].find(b => b.textContent === 'Live').click()`)
    await js(`[...document.querySelectorAll('.dv-az-detail .dv-btn')].find(b => b.textContent.includes('Start live log')).click()`)
    await until(() => js(`(document.querySelector('.dv-az-stream')?.textContent ?? '').includes('Cart service started')`), 'Live log did not stream')
    await js(`[...document.querySelectorAll('.dv-az-detail .dv-btn')].find(b => b.textContent.includes('Stop')).click()`)
    await until(() => js(`!![...document.querySelectorAll('.dv-az-detail .dv-btn')].find(b => b.textContent.includes('Start live log'))`), 'Live log did not stop')
    await shot('7e-azure-live')
    await js(`[...document.querySelectorAll('.dv-az-tabs button')].find(b => b.textContent === 'Overview').click()`)
    await js(`[...document.querySelectorAll('.dv-az-detail .dv-btn')].find(b => b.textContent.includes('Open site')).click()`)
    await until(() => opened.includes('https://shop-prod-api.azurewebsites.net/'), 'Web address not opened')
    assert.equal(await js(`document.querySelector('.dv-az-row.failed .dv-az-tf')`), null, 'Server linked to a block that does not deploy it')
    await js(`document.querySelector('.dv-az-row.running .dv-az-tf').click()`)
    await until(() => js(`(document.querySelector('.dv-explorer .dv-file-head')?.textContent ?? '').includes('main.tf:11')`), 'Terraform block did not open at its line')
    // The AI completion at the end types into cart.ts: open it again from the code graph.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.startsWith('Code graph')).click()`)
    await until(() => js(`!![...document.querySelectorAll('.dv-node')].find(n => n.textContent.includes('Cart.total'))`), 'Code graph not shown again')
    await js(`[...document.querySelectorAll('.dv-node')].find(n => n.textContent.includes('Cart.total')).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await until(() => js(`(document.querySelector('.dv-explorer .dv-file-head')?.textContent ?? '').includes('cart.ts:5')`), 'cart.ts did not open again')

    // Links in a terminal's output: a click on a file offers the ways to open it, the panel preview opens it at its
    // line; a local address offers Dev mode's browser.
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.startsWith('Agents')).click()`)
    await js(`[...document.querySelectorAll('.dv-center-head .dv-btn')].find(b => b.textContent.includes('New agent')).click()`)
    await until(() => js('!!document.querySelector(".context-menu")'), 'New agent menu missing')
    await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => /terminal/i.test(el.textContent)).click()`)
    await until(() => js(`[...document.querySelectorAll('.dv-tile .xterm-rows > div')].some(r => r.textContent.includes('src/cart.ts:3'))`), 'Terminal output missing', 30000)
    // The middle of a text in the terminal, through a Range over the row's text nodes.
    const textAt = (text) =>
      js(`(() => {
        const row = [...document.querySelectorAll('.dv-tile .xterm-rows > div')].find(r => r.textContent.includes(${JSON.stringify(text)}))
        let at = row.textContent.indexOf(${JSON.stringify(text)}) + 2
        const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (at < n.length) { const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + 1); const b = r.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) } }
          at -= n.length
        }
      })()`)
    const clickText = async (text) => {
      const at = await textAt(text)
      for (const dx of [-3, 0]) {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: at.x + dx, y: at.y })
        await sleep(150)
      }
      await until(() => js(`!!document.querySelector('.dv-tile .xterm-screen .xterm-underline-1, .dv-tile .xterm .xterm-cursor-pointer')`), `${text} is not a link`, 8000)
      win.webContents.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'left', clickCount: 1 })
      win.webContents.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'left', clickCount: 1 })
      await until(() => js('!!document.querySelector(".context-menu")'), `No menu for ${text}`)
    }
    await clickText('src/cart.ts:3')
    const fileMenu = await js(`[...document.querySelectorAll('.context-menu .menu-item')].map(el => el.textContent).join('|')`)
    for (const label of ['Preview in the panel', 'Open in a window', 'Open in the browser', 'Open in its app']) assert.ok(fileMenu.includes(label), `${label} missing: ${fileMenu}`)
    await shot('8-terminal-link')
    await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => el.textContent.includes('Preview in the panel')).click()`)
    await until(() => js(`(document.querySelector('.dv-explorer .dv-file-head')?.textContent ?? '').includes('cart.ts:3')`), 'Link did not open the file at its line')
    await clickText('http://localhost:5173/')
    assert.equal(await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => el.textContent.includes("Open in Dev mode's browser"))?.disabled`), false, 'Dev browser not offered for a local address')
    await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => el.textContent.includes("Open in Dev mode's browser")).click()`)
    await until(() => js(`document.querySelector('.dv-browser-frame iframe')?.src === 'http://localhost:5173/'`), 'Address did not open in the browser view')

    // Browser: a local "dev server" shows in the frame; the screenshot for an agent lands as a PNG in the project.
    const server = require('node:http').createServer((_req, res) => res.end('<!doctype html><body style="background:#2563eb;color:#fff;font:40px sans-serif">Shop dev server</body>'))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    await js(`[...document.querySelectorAll('.dv-center-head .dv-segment button')].find(b => b.textContent.includes('Browser')).click()`)
    await until(() => js(`!!document.querySelector('.dv-browser .dv-url input')`), 'Browser view missing')
    await js(`(() => { const i = document.querySelector('.dv-browser .dv-url input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '${port}'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await until(() => js(`document.querySelector('.dv-browser-frame iframe')?.src === 'http://localhost:${port}/'`), 'Frame did not open the dev server')
    await sleep(800)
    await js(`[...document.querySelectorAll('.dv-browser .dv-btn')].find(b => b.textContent.includes('Screenshot for agent')).click()`)
    const saved = await until(() => js(`document.querySelector('.dv-browser-note code')?.textContent ?? ''`), 'Screenshot not saved')
    assert.ok(saved.includes(`${path.sep}.afinder${path.sep}screens${path.sep}`), `Screenshot outside the project: ${saved}`)
    const png = fs.readFileSync(saved)
    assert.equal(png.subarray(1, 4).toString(), 'PNG', 'Screenshot is not a PNG')
    assert.ok(png.length > 2000, 'Screenshot is empty')
    assert.equal(git('status', '--porcelain', '--', '.afinder').trim(), '', 'Screenshots show up as git changes')
    await until(() => js(`[...document.querySelectorAll('.context-menu .menu-item')].some(el => el.textContent.includes('New agent with the screenshot'))`), 'Agent menu missing')
    await shot('8-browser')
    await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
    // Anything but a local server is refused.
    await js(`(() => { const i = document.querySelector('.dv-browser .dv-url input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'https://example.com'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await until(() => js(`!!document.querySelector('.error-dialog, [role="alertdialog"]')`), 'A remote address was not refused')
    await js(`document.querySelector('.modal-backdrop .tb-close').click()`)
    await until(() => js(`!document.querySelector('.modal-backdrop')`), 'The error did not close')
    assert.equal(await js(`document.querySelector('.dv-browser-frame iframe').src`), `http://localhost:${port}/`)
    server.close()

    // Scheduled tasks: a template fills the structured brief, the preview is the agent's prompt, saving stores it.
    // Nothing is run here: on a developer's machine that would start a real agent.
    await js(`[...document.querySelectorAll('.dv-segment button')].find(b => b.textContent.includes('Tasks')).click()`)
    await until(() => js(`!!document.querySelector('.dv-tasks .dv-empty .dv-btn')`), 'Tasks view missing')
    await js(`document.querySelector('.dv-tasks .dv-empty .dv-btn').click()`)
    await until(() => js('!!document.querySelector(".context-menu")'), 'Template menu missing')
    await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => el.textContent.includes('Morning project overview')).click()`)
    await until(() => js(`document.querySelector('.dv-task-title')?.value === 'Morning project overview'`), 'Template did not fill the task')
    assert.equal(await js(`document.querySelectorAll('.dv-brief-part textarea').length`), 9, 'Brief parts missing')
    await js(`document.querySelector('.dv-prompt-preview').open = true`)
    const prompt = await js(`document.querySelector('.dv-prompt-preview pre').textContent`)
    for (const part of ['## Goal', '## Where to look', '## What not to do', '## Rules', '.afinder/reports/morning-project-overview-']) assert.ok(prompt.includes(part), `Prompt lacks ${part}`)
    await js(`[...document.querySelectorAll('.dv-task-toolbar .dv-btn')].find(b => b.textContent === 'Save').click()`)
    await until(() => js(`document.querySelectorAll('.dv-task').length === 1`), 'Saved task not listed')
    await js(`document.querySelector('.dv-task .dv-switch input').click()`)
    await until(() => js(`(document.querySelector('.dv-task')?.textContent ?? '').includes('Next run')`), 'Enabled task shows no next run')
    const stored = await until(() => {
      const tasks = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).devTasks ?? []
      return tasks.length === 1 && tasks[0].enabled ? tasks[0] : false
    }, 'Task not saved to the settings')
    assert.equal(stored.schedule.kind, 'daily')
    assert.equal(stored.project, project)
    await sleep(300)
    await shot('4-tasks')

    // The sidebar lists the enabled tasks of every project; a click opens it in the Tasks view.
    await until(() => js(`(document.querySelector('.dv-side-task')?.textContent ?? '').includes('Morning project overview')`), 'Sidebar does not list the scheduled task')
    await js(`[...document.querySelectorAll('.dv-segment button')].find(b => b.textContent.includes('Agents')).click()`)
    await js(`document.querySelector('.dv-side-task').click()`)
    await until(() => js(`(document.querySelector('.dv-task.current')?.textContent ?? '').includes('Morning project overview')`), 'Sidebar task did not open in the Tasks view')

    // History: the project's earlier agent conversations, from the agents' own transcripts. Not resumed here:
    // that would start the real Claude Code.
    await js(`[...document.querySelectorAll('.dv-segment button')].find(b => b.textContent.includes('History')).click()`)
    await until(() => js(`(document.querySelector('.dv-history-row')?.textContent ?? '').includes('Add VAT to the cart total')`), 'History does not list the earlier conversation')
    assert.equal(await js(`document.querySelectorAll('.dv-history-row').length`), 1, 'History lists conversations of other folders')

    // The branch's Jira issue: found in the branch name, linked once the project's Jira address is set.
    git('checkout', '-q', '-b', 'feature/SHOP-42-export')
    await until(() => js(`(document.querySelector('.dv-jira.unset')?.textContent ?? '').includes('SHOP-42')`), 'Header shows no Jira issue for the branch')
    await js(`document.querySelector('.dv-jira').click()`)
    await until(() => js(`!!document.querySelector('.dv-jira-form input')`), 'Jira address form missing')
    await js(`(() => { const i = document.querySelector('.dv-jira-form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'jira.example.com/'); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await until(() => JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8')).devJira?.[project] === 'https://jira.example.com', 'Jira address not saved')
    await until(() => js(`document.querySelector('.dv-jira:not(.unset)')?.title === 'Open SHOP-42 in Jira'`), 'Jira issue is not a link')
    await shot('4b-history-jira')

    // AI completion in the editor (cart.ts is still open): off until ✨ AI is on; while editing, typing asks the
    // AI, the answer shows as grey text and Tab accepts it. Last, since it leaves cart.ts changed.
    const fileButton = (label) => `[...document.querySelectorAll('.dv-explorer .dv-file .preview-tools .xp-button')].find(b => b.textContent.includes(${JSON.stringify(label)}))`
    // Edit is disabled while the file (re)loads, e.g. after the branch switch above.
    await until(() => js(`${fileButton('Edit')}?.disabled === false`), 'Edit button stays disabled')
    await js(`${fileButton('Edit')}.click()`)
    await until(() => js(`!!(${fileButton('Done')})`), 'Edit did not start editing')
    await js(`${fileButton('AI')}.click()`)
    assert.equal(await js(`${fileButton('AI')}.classList.contains('pressed')`), true, '✨ AI did not turn on')
    // Monaco takes typed text through EditContext, which gets nothing while another app is in front.
    if (process.platform === 'darwin') app.focus({ steal: true })
    win.focus()
    win.webContents.focus()
    await until(() => js('document.hasFocus()'), 'Window did not get the focus')
    const key = (keyCode, modifiers = []) => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
      if (keyCode.length === 1) win.webContents.sendInputEvent({ type: 'char', keyCode, modifiers })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    }
    // A real click at the end of line 1 (the hidden debugger keeps an editor of its own, so not just any focus).
    // A line is as wide as the longest one, so the click stays inside the editor's visible area.
    const lineEnd = await js(`(() => { const r = document.querySelector('.dv-explorer .dv-file .view-line').getBoundingClientRect(); const e = document.querySelector('.dv-explorer .dv-file .monaco-editor').getBoundingClientRect(); return { x: Math.round(Math.min(r.right, e.right - 30)), y: Math.round(r.top + r.height / 2) } })()`)
    win.webContents.sendInputEvent({ type: 'mouseDown', x: lineEnd.x, y: lineEnd.y, button: 'left', clickCount: 1 })
    win.webContents.sendInputEvent({ type: 'mouseUp', x: lineEnd.x, y: lineEnd.y, button: 'left', clickCount: 1 })
    await until(() => js(`!!document.activeElement?.closest('.dv-explorer .dv-file .monaco-editor')`), 'Editor did not take the focus')
    // Typed like a person: keys sent at once arrive as one edit, which Monaco does not count as typing.
    for (const c of 'count') {
      key(c)
      await sleep(80)
    }
    await until(() => js(`!!document.querySelector('.dv-explorer .dv-file .ghost-text, .dv-explorer .dv-file .ghost-text-decoration')`), 'No grey completion shown', 30000).catch(async (err) => {
      // Where it stopped: was the AI asked (prompt file), what did it say (status line), what was typed.
      const state = await js(`({ status: document.querySelector('.dv-explorer .dv-file .preview-status, .dv-explorer .dv-file .status')?.textContent ?? null, line: document.querySelector('.dv-explorer .dv-file .view-line')?.textContent, focus: document.activeElement?.className })`)
      console.error('AI completion state:', JSON.stringify({ asked: fs.existsSync(completePromptFile), ...state }))
      throw err
    })
    const sentCompletion = fs.readFileSync(completePromptFile, 'utf8')
    assert.ok(sentCompletion.includes('count<|cursor|>'), 'Completion prompt lacks the cursor after the typed text')
    await shot('5-ai-complete')
    key('Tab')
    await until(() => js(`[...document.querySelectorAll('.dv-explorer .dv-file .view-line')].some(l => l.textContent.replace(/\\u00a0/g, ' ').includes('count(): number {'))`), 'Tab did not accept the completion')

    // Choose folder: an aFinder tab in a modal (no system dialog), starting in the current folder.
    await js(`document.querySelector('.dv-icon-btn[title="Add project"]').click()`)
    await until(() => js('!!document.querySelector(".context-menu")'), 'Add project menu missing')
    await js(`[...document.querySelectorAll('.context-menu .menu-item')].find(el => el.textContent.includes('Choose folder')).click()`)
    const row = (name) => `[...document.querySelectorAll('.folder-picker .row[data-path]')].find(r => r.dataset.path.endsWith(${JSON.stringify(name)}))`
    await until(() => js(`!!document.querySelector('.folder-picker .addressbar input')`), 'Folder picker did not open')
    // The address bar of the picker's tab navigates like any other.
    await js(`(() => { const i = document.querySelector('.folder-picker .addressbar input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(project)}); i.dispatchEvent(new Event('input', { bubbles: true })); i.form.requestSubmit() })()`)
    await until(() => js(`!!(${row('src')})`), 'Folder picker did not open the project')
    assert.equal(await js(`!!document.querySelector('.folder-picker .addressbar') && !!document.querySelector('.folder-picker .fp-tree').childElementCount`), true, 'Picker lacks the address bar or the tree')
    await js(`${row('src')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await until(() => js(`!!(${row('price.test.ts')})`), 'Double-click did not open the folder in the picker')
    // The tab's keyboard works inside the modal: Up goes back to the project.
    await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', code: 'ArrowUp', ${process.platform === 'darwin' ? 'metaKey' : 'altKey'}: true, bubbles: true }))`)
    await until(() => js(`!!(${row('src')})`), 'Up key did not work inside the picker')
    await js(`${row('src')}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
    await until(() => js(`(document.querySelector('.folder-picker .fp-buttons .primary')?.textContent ?? '').includes('src')`), 'Choose button does not name the folder')
    await shot('6-folder-picker')
    await js(`document.querySelector('.folder-picker .fp-buttons .primary').click()`)
    await until(() => js(`!document.querySelector('.folder-picker')`), 'Picker did not close')
    await until(() => {
      const s = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'))
      return s.devProjects?.length === 2 && s.devActiveProject === path.join(project, 'src')
    }, 'Chosen folder not added as a project')
    console.log('Dev mode smoke test passed')
  } catch (err) {
    console.error(err)
    exitCode = 1
  } finally {
    app.quit()
  }
})
