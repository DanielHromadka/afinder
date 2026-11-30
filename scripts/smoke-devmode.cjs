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
// A repository with one committed state and one change an "agent" made since, for the review.
const git = (...args) => require('node:child_process').execFileSync('git', args, { cwd: project, encoding: 'utf8' })
fs.writeFileSync(path.join(project, '.gitignore'), 'node_modules\n')
git('init', '-q', '-b', 'main')
git('config', 'user.email', 'smoke@example.com')
git('config', 'user.name', 'Smoke Test')
git('add', '-A')
git('commit', '-q', '-m', 'Shop')
fs.appendFileSync(path.join(project, 'src', 'lib', 'price.ts'), `\nexport const VAT = 0.21\n`)

// A stand-in for Claude Code in print mode: keeps the prompt, answers with Markdown in Claude's JSON format.
const promptFile = path.join(directory, 'explain-prompt.txt')
const fakeClaude = path.join(directory, 'fake-claude.sh')
fs.writeFileSync(fakeClaude, `#!/bin/sh\ncat > '${promptFile}'\nprintf '%s\\n' '{"type":"result","is_error":false,"result":"**What it is**\\nA method of \`Cart\` that sums the items.\\n\\n- adds VAT to each"}'\n`, { mode: 0o755 })
process.env.AFINDER_CLAUDE_CMD = fakeClaude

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
    console.log('Dev mode smoke test passed')
  } catch (err) {
    console.error(err)
    exitCode = 1
  } finally {
    app.quit()
  }
})
