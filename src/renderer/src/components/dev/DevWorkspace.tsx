import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t, tos } from '@shared/i18n'
import { compactTokens, shortModel, type SessionStatus } from '@shared/consoleStatus'
import type { CodeGraph } from '@shared/codeGraph'
import { overall, type CiStatus } from '@shared/devCi'
import { worstState, type AzureScope } from '@shared/devAzure'
import { AGENT_NAMES, type AgentKind, type AgentSession } from '@shared/agentSessions'
import { openAgentKey, type OpenAgent } from '@shared/agentRestore'
import { jiraKeyOf, sanitizeJiraUrl } from '@shared/devJira'
import { nextRun, type DevTask } from '@shared/devTasks'
import type { GitStatus } from '@shared/git'
import { baseName, isInside, joinPath, pathKey } from '@shared/paths'
import { devUrl } from '@shared/devBrowser'
import type { FileEntry, TerminalProfiles, ThemeId } from '@shared/types'
import { setTerminalLinkHandler, type TerminalLink } from '../../lib/terminalLinks'
import { QuickLook } from '../QuickLook'
import { formatDate } from '../../lib/format'
import type { DevTaskScheduler } from '../../app/useDevTaskScheduler'
import type { MenuItem, MenuState } from '../ContextMenu'
import { PROFILE_BADGE, SessionSlot, useStatuses, type ConsoleSession } from '../ConsolePanel'
import { AzureIcon, DevAzure, type AzureViewState } from './DevAzure'
import { DevBrowser, emptyBrowser, type BrowserState } from './DevBrowser'
import { DevChecks, emptyChecks, type ChecksState } from './DevChecks'
import { DevCi, RUN_ICON } from './DevCi'
import { DevDebugger } from './DevDebugger'
import { DevCodeGraph } from './DevCodeGraph'
import { DevExplorer, type OpenRequest } from './DevExplorer'
import { DevHistory } from './DevHistory'
import { DevReview } from './DevReview'
import { DevTasks, scheduleLabel } from './DevTasks'

// Dev mode (the "dev" workspace): many projects with several AI agents each, in the style of Cursor's Agents
// Window and BridgeSpace. Projects and their agents on the left, the active project's agent terminals as a
// grid of tiles in the middle, its files and changes on the right. Sessions are the console's own
// (useConsoleSessions); a session belongs to the deepest project folder its working directory lies in.

const api = window.api

/** Key of the pseudo-project holding sessions that are in no project's folder. */
const OTHER = ''
/** Git status of every project is re-read this often, so the sidebar follows the agents' work. */
const GIT_POLL_MS = 8000
/** GitHub Actions of every project, through gh: often enough to see a run finish, rarely enough to be cheap. */
const CI_POLL_MS = 60_000
/** While a run of the shown project is running. */
const CI_POLL_RUNNING_MS = 15_000
/** Azure resources of the shown project, while the Azure view is open. */
const AZURE_POLL_MS = 60_000

interface Props {
  projects: string[]
  /** The shown project (a path from `projects`, or '' for sessions outside every project). */
  active: string
  sessions: ConsoleSession[]
  /** The session whose terminal has the keyboard. */
  focused: string | null
  theme: string
  /** The folder the classic view shows: offered as the first project. */
  currentFolder: string
  onSelectProject(path: string): void
  onAddProject(path: string): void
  /** Opens the folder picker (an aFinder tab in a modal) and adds the chosen folder. */
  onChooseFolder(): void
  onRemoveProject(path: string): void
  onFocusSession(id: string | null): void
  onCloseSession(id: string): void
  /** Menu items starting agents (Claude Code, Codex, OpenCode, Terminal) in the folder. */
  agentItems(cwd: string): MenuItem[]
  onExit(): void
  /** Scheduled agent tasks of every project (@shared/devTasks). */
  tasks: DevTask[]
  onTasksChange(tasks: DevTask[]): void
  scheduler: DevTaskScheduler
  profiles: TerminalProfiles | null
  /** Jira URL of each project (@shared/devJira); null removes one. */
  jira: Record<string, string>
  onJiraChange(project: string, url: string | null): void
  /** Azure subscription and resource groups of each project (@shared/devAzure); null removes one. */
  azure: Record<string, AzureScope>
  onAzureChange(project: string, scope: AzureScope | null): void
  /** Resumes an earlier agent conversation; false when it did not start. */
  onResumeSession(session: AgentSession): Promise<boolean>
  /** Conversations that were open before aFinder quit or the computer restarted; shown dimmed in their projects. */
  restorable: OpenAgent[]
  onRestore(entries: OpenAgent[]): void
  onDismissRestorable(entries: OpenAgent[]): void
  /** Starts an AI agent in the folder with the prompt (Debug with agent). */
  onStartAgent(cwd: string, prompt: string, title: string): void
  showMenu(menu: MenuState): void
  showError(err: unknown): void
}

export function projectOf(cwd: string, projects: string[]): string {
  let best = OTHER
  for (const p of projects) if (isInside(cwd, p) && p.length > best.length) best = p
  return best
}

const ATTENTION_FIRST: Record<SessionStatus, number> = { waiting: 0, working: 1, running: 2, idle: 3, ready: 4, ended: 5, exited: 6 }

export function DevWorkspace(p: Props): React.JSX.Element {
  const { statuses, attention } = useStatuses(p.sessions, p.focused, true)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [maximized, setMaximized] = useState<string | null>(null)
  const [explorer, setExplorer] = useState(true)
  const [git, setGit] = useState<Record<string, GitStatus | null>>({})
  const [view, setView] = useState<'agents' | 'review' | 'browser' | 'graph' | 'checks' | 'debug' | 'ci' | 'azure' | 'tasks' | 'history'>('agents')
  /** The task the Tasks view selects when opened from the sidebar's overview. */
  const [taskFocus, setTaskFocus] = useState<{ id: string; seq: number } | null>(null)
  /** The Jira URL being typed in the header (null: not editing). */
  const [jiraDraft, setJiraDraft] = useState<string | null>(null)
  const [debugRequest, setDebugRequest] = useState<{ path: string; seq: number } | null>(null)
  const [ci, setCi] = useState<Record<string, { status: CiStatus | null; error: string | null; loading: boolean }>>({})
  const [browsers, setBrowsers] = useState<Record<string, BrowserState>>({})
  const [azure, setAzure] = useState<Record<string, AzureViewState>>({})
  /** Checks by project, kept while Dev mode is open. */
  const [checks, setChecks] = useState<Record<string, ChecksState>>({})
  /** Code graphs by project, kept while Dev mode is open; analysed only on request. */
  const [graphs, setGraphs] = useState<Record<string, { graph: CodeGraph | null; loading: boolean; error: string | null }>>({})
  const [open, setOpen] = useState<OpenRequest | null>(null)
  /** A file from an agent's output in Quick Look. */
  const [quick, setQuick] = useState<FileEntry | null>(null)

  const byProject = useMemo(() => {
    const map = new Map<string, ConsoleSession[]>()
    for (const s of p.sessions) {
      const key = projectOf(s.cwd, p.projects)
      map.set(key, [...(map.get(key) ?? []), s])
    }
    return map
  }, [p.sessions, p.projects])
  const others = byProject.get(OTHER) ?? []
  const restorableBy = useMemo(() => {
    const map = new Map<string, OpenAgent[]>()
    for (const e of p.restorable) {
      const key = projectOf(e.cwd, p.projects)
      map.set(key, [...(map.get(key) ?? []), e])
    }
    return map
  }, [p.restorable, p.projects])
  const othersRestorable = restorableBy.get(OTHER) ?? []
  const tiles = byProject.get(p.active) ?? []

  // Branch and changes of every project; the explorer marks changed files with the same answer.
  const projectsKey = p.projects.join('\n')
  useEffect(() => {
    let alive = true
    const projects = projectsKey ? projectsKey.split('\n') : []
    const read = (): void => {
      for (const path of projects) {
        void api.gitStatus(path).then(
          (status) => alive && setGit((g) => ({ ...g, [path]: status })),
          () => alive && setGit((g) => ({ ...g, [path]: null }))
        )
      }
    }
    read()
    const timer = setInterval(read, GIT_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [projectsKey])

  // CI of every project: one gh call pair each, one project after another.
  const readCi = (path: string): Promise<void> => {
    setCi((c) => ({ ...c, [path]: { status: c[path]?.status ?? null, error: null, loading: true } }))
    return api.ci.status(path).then(
      (status) => setCi((c) => ({ ...c, [path]: { status, error: null, loading: false } })),
      (err: unknown) => setCi((c) => ({ ...c, [path]: { status: c[path]?.status ?? null, error: err instanceof Error ? err.message : String(err), loading: false } }))
    )
  }
  useEffect(() => {
    let alive = true
    const projects = projectsKey ? projectsKey.split('\n') : []
    const read = async (): Promise<void> => {
      for (const path of projects) {
        if (!alive) return
        await readCi(path)
      }
    }
    void read()
    const timer = setInterval(() => void read(), CI_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [projectsKey])
  const activeRunning = ci[p.active]?.status?.runs.some((r) => r.state === 'running' || r.state === 'queued') ?? false
  useEffect(() => {
    if (!activeRunning || !p.active) return
    const root = p.active
    const timer = setInterval(() => void readCi(root), CI_POLL_RUNNING_MS)
    return () => clearInterval(timer)
  }, [activeRunning, p.active])

  // Azure of the shown project: read when its view opens and every minute while it stays open.
  const activeScope = p.active ? (p.azure[p.active] ?? null) : null
  const scopeKey = activeScope ? JSON.stringify(activeScope) : ''
  const readAzure = (root: string, scope: AzureScope): Promise<void> => {
    setAzure((a) => ({ ...a, [root]: { status: a[root]?.status ?? null, error: null, loading: true } }))
    return api.azure.status(root, scope).then(
      (status) => setAzure((a) => ({ ...a, [root]: { status, error: null, loading: false } })),
      (err: unknown) => setAzure((a) => ({ ...a, [root]: { status: a[root]?.status ?? null, error: err instanceof Error ? err.message : String(err), loading: false } }))
    )
  }
  useEffect(() => {
    if (view !== 'azure' || !p.active || !scopeKey) return
    const root = p.active
    const scope = JSON.parse(scopeKey) as AzureScope
    void readAzure(root, scope)
    const timer = setInterval(() => void readAzure(root, scope), AZURE_POLL_MS)
    return () => clearInterval(timer)
  }, [view, p.active, scopeKey])
  const azureState = activeScope ? worstState(azure[p.active]?.status?.resources ?? []) : null

  // Files and addresses in the agents' output: ⌘/Ctrl-click shows a file in the explorer (or a local dev server
  // in the browser view), a click offers the other ways to open it.
  const linkRef = useRef<(link: TerminalLink, event: MouseEvent) => void>(() => undefined)
  linkRef.current = (link, event) => {
    const quickOrPanel = (): void => {
      if (link.kind !== 'file') return
      if (p.active === OTHER) return setQuick(link.entry)
      setExplorer(true)
      setOpen({ path: link.entry.path, line: link.line ?? 0, seq: Date.now(), entry: link.entry })
    }
    const toBrowser = (url: string): void => {
      const root = p.active
      setBrowsers((b) => ({ ...b, [root]: { ...(b[root] ?? emptyBrowser()), url, reload: (b[root]?.reload ?? 0) + 1 } }))
      setView('browser')
    }
    const direct = event.metaKey || event.ctrlKey
    const at = { x: event.clientX, y: event.clientY }
    if (link.kind === 'url') {
      const local = p.active !== OTHER ? devUrl(link.url) : null
      if (direct) return local ? toBrowser(local) : void api.terminalLinks.openUrl(link.url).catch(p.showError)
      return p.showMenu({
        ...at,
        items: [
          { label: t('termLink.devBrowser'), disabled: !local, onClick: () => local && toBrowser(local) },
          { label: t('termLink.systemBrowser'), onClick: () => void api.terminalLinks.openUrl(link.url).catch(p.showError) },
          'separator',
          { label: t('termLink.copyUrl'), onClick: () => void api.copyText(link.url).catch(p.showError) }
        ]
      })
    }
    const { entry } = link
    if (entry.isDir) {
      if (direct) return void api.reveal(entry.path).catch(p.showError)
      return p.showMenu({
        ...at,
        items: [
          { label: tos('action.reveal'), onClick: () => void api.reveal(entry.path).catch(p.showError) },
          { label: t('action.copyPath'), onClick: () => void api.copyText(entry.path).catch(p.showError) }
        ]
      })
    }
    if (direct) return quickOrPanel()
    p.showMenu({
      ...at,
      items: [
        { label: t('termLink.preview'), disabled: p.active === OTHER, onClick: quickOrPanel },
        { label: t('termLink.quickLook'), onClick: () => setQuick(entry) },
        { label: t('termLink.browser'), onClick: () => void api.terminalLinks.openInBrowser(entry.path).catch(p.showError) },
        { label: t('termLink.app'), onClick: () => void api.open(entry.path).catch(p.showError) },
        { label: tos('action.reveal'), onClick: () => void api.reveal(entry.path).catch(p.showError) },
        'separator',
        { label: t('action.copyPath'), onClick: () => void api.copyText(entry.path).catch(p.showError) }
      ]
    })
  }
  useEffect(() => setTerminalLinkHandler((link, event) => linkRef.current(link, event)), [])

  // A maximized tile that went away (closed, other project) gives the grid back.
  const tileKey = tiles.map((s) => s.id).join()
  useEffect(() => {
    if (maximized && !tileKey.split(',').includes(maximized)) setMaximized(null)
  }, [maximized, tileKey])

  const shown = maximized ? tiles.filter((s) => s.id === maximized) : tiles
  const columns = shown.length <= 1 ? 1 : shown.length <= 4 ? 2 : shown.length <= 9 ? 3 : 4
  const rows = Math.max(1, Math.ceil(shown.length / columns))

  const menuBelow = (e: React.MouseEvent, items: MenuItem[]): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    p.showMenu({ x: r.left, y: r.bottom + 2, items })
  }
  const addMenu = (e: React.MouseEvent): void => {
    const current = p.currentFolder
    const known = p.projects.some((x) => pathKey(x) === pathKey(current))
    menuBelow(e, [
      { label: t('dev.addCurrent', { name: baseName(current) || current }), disabled: known, title: current, onClick: () => p.onAddProject(current) },
      { label: t('dev.chooseFolder'), onClick: p.onChooseFolder }
    ])
  }
  const projectMenu = (path: string, e: React.MouseEvent): void => {
    e.preventDefault()
    p.showMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: t('dev.newAgent'), items: p.agentItems(path) },
        { label: t('dev.openInFinder'), onClick: () => void api.open(path).catch(p.showError) },
        'separator',
        { label: t('dev.removeProject'), onClick: () => p.onRemoveProject(path) }
      ]
    })
  }
  const toggle = (key: string): void =>
    setCollapsed((set) => {
      const next = new Set(set)
      if (!next.delete(key)) next.add(key)
      return next
    })

  const agents = p.sessions.filter((s) => s.profile !== 'shell' && s.exitCode === null)
  const count = (status: SessionStatus): number => agents.filter((s) => statuses[s.id] === status).length

  const renderAgent = (s: ConsoleSession): React.ReactNode => {
    const status = statuses[s.id] ?? 'ready'
    const a = s.agent
    const flagged = attention.has(s.id)
    return (
      <div
        key={s.id}
        className={`dv-agent${s.id === p.focused ? ' current' : ''}${flagged ? ' attention' : ''}`}
        title={s.cwd}
        onMouseDown={(e) => {
          if (e.button === 1) return p.onCloseSession(s.id)
          if (e.button !== 0) return
          p.onFocusSession(s.id)
        }}
      >
        <span className={`status-dot ${status}${flagged ? ' attention' : ''}`} />
        <div className="dv-agent-text">
          <div className="dv-agent-name">
            <span className={`console-badge ${s.profile}`}>{PROFILE_BADGE[s.profile]}</span>
            <span className="dv-ellipsis">{a?.thread || s.title}</span>
          </div>
          <div className="dv-agent-sub dv-ellipsis">
            {flagged && status !== 'waiting' ? t('console.status.done') : t(`console.status.${status}` as const)}
            {a?.activity && status !== 'ended' && status !== 'exited' ? ` · ${a.activity}` : ''}
          </div>
        </div>
        <button className="dv-icon-btn dv-hover-only" title={t('console.close')} onMouseDown={(e) => e.stopPropagation()} onClick={() => p.onCloseSession(s.id)}>
          ✕
        </button>
      </div>
    )
  }

  /** A conversation from before the restart: one click resumes it as a tile. */
  const renderRestorable = (e: OpenAgent): React.ReactNode => {
    const installed = p.profiles?.[e.agent] !== false
    return (
      <div
        key={openAgentKey(e)}
        className={`dv-agent dv-restorable${installed ? '' : ' unavailable'}`}
        title={installed ? `${e.cwd}\n${formatDate(e.seen)}` : t('console.notInstalled', { name: AGENT_NAMES[e.agent] })}
        onClick={() => installed && p.onRestore([e])}
      >
        <span className="status-dot ended" />
        <div className="dv-agent-text">
          <div className="dv-agent-name">
            <span className={`console-badge ${e.agent}`}>{PROFILE_BADGE[e.agent]}</span>
            <span className="dv-ellipsis">{e.title ?? AGENT_NAMES[e.agent]}</span>
          </div>
          <div className="dv-agent-sub dv-ellipsis">{t('dev.restore.status')}</div>
        </div>
        <button
          className="dv-icon-btn dv-hover-only"
          title={t('dev.restore.dismiss')}
          onClick={(ev) => {
            ev.stopPropagation()
            p.onDismissRestorable([e])
          }}
        >
          ✕
        </button>
      </div>
    )
  }
  const renderRestorables = (list: OpenAgent[]): React.ReactNode =>
    list.length > 0 && (
      <>
        {list.map(renderRestorable)}
        {list.length > 1 && (
          <button className="dv-restore-all" onClick={() => p.onRestore(list.filter((e) => p.profiles?.[e.agent] !== false))}>
            ⟲ {t('dev.restore.all')}
          </button>
        )}
      </>
    )

  const renderProject = (path: string): React.ReactNode => {
    const list = byProject.get(path) ?? []
    const earlier = restorableBy.get(path) ?? []
    const status = git[path]
    const changes = status ? Object.values(status.files).filter((state) => state !== 'ignored').length : 0
    const working = list.filter((s) => statuses[s.id] === 'working').length
    const waiting = list.filter((s) => statuses[s.id] === 'waiting' || attention.has(s.id)).length
    const open = !collapsed.has(path)
    const ciState = overall(ci[path]?.status?.runs ?? [], status?.branch)
    return (
      <div key={path} className={`dv-project${path === p.active ? ' current' : ''}`}>
        <div
          className="dv-project-head"
          title={path}
          onClick={() => p.onSelectProject(path)}
          onContextMenu={(e) => projectMenu(path, e)}
        >
          <button
            className={`dv-twisty${open ? ' open' : ''}`}
            onClick={(e) => {
              e.stopPropagation()
              toggle(path)
            }}
          >
            ›
          </button>
          <div className="dv-project-text">
            <div className="dv-project-name dv-ellipsis">{baseName(path) || path}</div>
            {status?.branch && (
              <div className="dv-project-branch dv-ellipsis">
                ⎇ {status.branch}
                {changes > 0 && <span className="dv-changes"> · {t('dev.changesCount', { count: changes })}</span>}
              </div>
            )}
          </div>
          {ciState && (
            <span className={`dv-ci-icon ${ciState}`} title={t('devCi.sidebar', { state: t(`devCi.state.${ciState}`) })}>
              {RUN_ICON[ciState]}
            </span>
          )}
          {working > 0 && (
            <span className="dv-pill working" title={t('console.summary.working')}>
              {working}
            </span>
          )}
          {waiting > 0 && (
            <span className="dv-pill waiting" title={t('console.summary.waiting')}>
              {waiting}
            </span>
          )}
          <button
            className="dv-icon-btn"
            title={t('dev.newAgent')}
            onClick={(e) => {
              e.stopPropagation()
              menuBelow(e, p.agentItems(path))
            }}
          >
            +
          </button>
        </div>
        {open && list.length + earlier.length > 0 && (
          <div className="dv-agents">
            {[...list].sort((x, y) => ATTENTION_FIRST[statuses[x.id] ?? 'ready'] - ATTENTION_FIRST[statuses[y.id] ?? 'ready']).map(renderAgent)}
            {renderRestorables(earlier)}
          </div>
        )}
      </div>
    )
  }

  const analyse = (root: string): void => {
    setGraphs((g) => ({ ...g, [root]: { graph: g[root]?.graph ?? null, loading: true, error: null } }))
    void api.codeGraph(root).then(
      (graph) => setGraphs((g) => ({ ...g, [root]: { graph, loading: false, error: null } })),
      (err: unknown) => setGraphs((g) => ({ ...g, [root]: { graph: g[root]?.graph ?? null, loading: false, error: err instanceof Error ? err.message : String(err) } }))
    )
  }
  const openSource = (file: string, line: number): void => {
    setExplorer(true)
    setOpen({ path: joinPath(p.active, file.split('/').join(p.active.includes('\\') ? '\\' : '/')), line, seq: Date.now() })
  }
  const graphState = graphs[p.active]
  const projectTasks = p.tasks.filter((x) => x.project === p.active)

  const activeName = p.active === OTHER ? t('dev.otherSessions') : baseName(p.active) || p.active
  const activeGit = p.active ? git[p.active] : null
  const activeCiState = overall(ci[p.active]?.status?.runs ?? [], activeGit?.branch)
  const jiraKey = p.active ? jiraKeyOf(activeGit?.branch) : null
  const jiraUrl = p.active ? (p.jira[p.active] ?? null) : null
  const saveJira = (): void => {
    if (jiraDraft === null) return
    const url = sanitizeJiraUrl(jiraDraft)
    if (jiraDraft.trim() && !url) return p.showError(new Error(t('devJira.invalid')))
    p.onJiraChange(p.active, url)
    setJiraDraft(null)
  }
  const jiraMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    p.showMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: t('devJira.change'), onClick: () => setJiraDraft(jiraUrl ?? '') },
        { label: t('devJira.remove'), disabled: !jiraUrl, onClick: () => p.onJiraChange(p.active, null) }
      ]
    })
  }
  const installed: Record<AgentKind, boolean> = { claude: p.profiles?.claude === true, codex: p.profiles?.codex === true, opencode: p.profiles?.opencode === true }
  // The sidebar's overview: enabled tasks of every project, the next run first.
  const scheduled = p.tasks
    .filter((x) => x.enabled)
    .map((x) => ({ task: x, next: nextRun(x) }))
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity))
  const showTask = (x: DevTask): void => {
    p.onSelectProject(x.project)
    setTaskFocus({ id: x.id, seq: Date.now() })
    setView('tasks')
  }
  const changeCount = activeGit ? Object.values(activeGit.files).filter((state) => state !== 'ignored').length : 0

  return (
    <div className="dev-workspace">
      <aside className="dv-sidebar">
        <div className="dv-side-head">
          <span>{t('dev.projects')}</span>
          <button className="dv-icon-btn" title={t('dev.addProject')} onClick={addMenu}>
            +
          </button>
        </div>
        <div className="dv-project-list">
          {p.projects.map(renderProject)}
          {others.length + othersRestorable.length > 0 && (
            <div className={`dv-project${p.active === OTHER ? ' current' : ''}`}>
              <div className="dv-project-head" onClick={() => p.onSelectProject(OTHER)}>
                <span className="dv-twisty open">›</span>
                <div className="dv-project-text">
                  <div className="dv-project-name dv-muted">{t('dev.otherSessions')}</div>
                </div>
              </div>
              <div className="dv-agents">
                {others.map(renderAgent)}
                {renderRestorables(othersRestorable)}
              </div>
            </div>
          )}
          {p.projects.length === 0 && others.length + othersRestorable.length === 0 && <div className="dv-side-empty">{t('dev.noProjects')}</div>}
        </div>
        {scheduled.length > 0 && (
          <div className="dv-side-tasks">
            <div className="dv-side-head">
              <span>{t('dev.scheduled')}</span>
            </div>
            {scheduled.map(({ task: x, next }) => {
              const running = p.scheduler.sessionOf(x.id)
              return (
                <div key={x.id} className="dv-side-task" title={`${x.project}\n${scheduleLabel(x.schedule)}`} onClick={() => showTask(x)}>
                  <span className={`console-badge ${x.agent}`}>{PROFILE_BADGE[x.agent]}</span>
                  <div className="dv-agent-text">
                    <div className="dv-ellipsis">{x.name}</div>
                    <div className="dv-agent-sub dv-ellipsis">
                      {running ? t('devTask.running') : next !== null ? `⏰ ${formatDate(Math.max(next, Date.now()))}` : t('devTask.noNext')} · {baseName(x.project) || x.project}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
        <div className="dv-side-foot">
          <button className="dv-exit" onClick={p.onExit} title={t('devMode.off')}>
            ⎋ {t('dev.exit')}
          </button>
        </div>
      </aside>

      <main className="dv-center">
        <div className="dv-center-head">
          <span className="dv-center-title dv-ellipsis">{activeName}</span>
          {activeGit?.branch && (
            <span className="dv-branch dv-ellipsis" title={activeGit.branch}>
              ⎇ {activeGit.branch}
            </span>
          )}
          {jiraKey && jiraDraft === null && (
            <button
              className={`dv-jira${jiraUrl ? '' : ' unset'}`}
              title={jiraUrl ? t('devJira.open', { key: jiraKey }) : t('devJira.setHint')}
              onClick={() => (jiraUrl ? void api.ci.openJira(jiraUrl, jiraKey).catch(p.showError) : setJiraDraft(''))}
              onContextMenu={jiraMenu}
            >
              ◆ {jiraKey}
            </button>
          )}
          {jiraDraft !== null && (
            <form
              className="dv-jira-form"
              onSubmit={(e) => {
                e.preventDefault()
                saveJira()
              }}
            >
              <input
                className="dv-input"
                autoFocus
                value={jiraDraft}
                placeholder={t('devJira.placeholder')}
                aria-label={t('devJira.url')}
                onChange={(e) => setJiraDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setJiraDraft(null))}
              />
              <button className="dv-btn primary" type="submit">
                {t('devJira.save')}
              </button>
              <button className="dv-btn" type="button" onClick={() => setJiraDraft(null)}>
                {t('dialog.cancel')}
              </button>
            </form>
          )}
          {p.active !== OTHER && (
            <div className="dv-segment" role="tablist">
              <button role="tab" aria-selected={view === 'agents'} className={view === 'agents' ? 'on' : ''} onClick={() => setView('agents')}>
                {t('dev.view.agents')}
                {tiles.length > 0 && <span className="dv-pill">{tiles.length}</span>}
              </button>
              <button role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'on' : ''} onClick={() => setView('history')}>
                {t('dev.view.history')}
              </button>
              <button role="tab" aria-selected={view === 'review'} className={view === 'review' ? 'on' : ''} onClick={() => setView('review')}>
                {t('dev.view.review')}
                {changeCount > 0 && <span className="dv-pill">{changeCount}</span>}
              </button>
              <button role="tab" aria-selected={view === 'browser'} className={view === 'browser' ? 'on' : ''} onClick={() => setView('browser')}>
                {t('dev.view.browser')}
              </button>
              <button role="tab" aria-selected={view === 'debug'} className={view === 'debug' ? 'on' : ''} onClick={() => setView('debug')}>
                {t('dev.view.debug')}
              </button>
              <button role="tab" aria-selected={view === 'ci'} className={view === 'ci' ? 'on' : ''} onClick={() => setView('ci')}>
                {t('dev.view.ci')}
                {activeCiState && activeCiState !== 'success' && <span className={`dv-ci-icon ${activeCiState}`}>{RUN_ICON[activeCiState]}</span>}
              </button>
              <button role="tab" aria-selected={view === 'azure'} className={view === 'azure' ? 'on' : ''} onClick={() => setView('azure')}>
                {t('dev.view.azure')}
                {(azureState === 'failed' || azureState === 'provisioning') && <AzureIcon state={azureState} />}
              </button>
              <button role="tab" aria-selected={view === 'graph'} className={view === 'graph' ? 'on' : ''} onClick={() => setView('graph')}>
                {t('dev.view.graph')}
              </button>
              <button role="tab" aria-selected={view === 'checks'} className={view === 'checks' ? 'on' : ''} onClick={() => setView('checks')}>
                {t('dev.view.checks')}
                {(checks[p.active]?.report?.failed ?? 0) > 0 && <span className="dv-pill failed">{checks[p.active]!.report!.failed}</span>}
              </button>
              <button role="tab" aria-selected={view === 'tasks'} className={view === 'tasks' ? 'on' : ''} onClick={() => setView('tasks')}>
                {t('dev.view.tasks')}
                {projectTasks.some((x) => x.enabled) && <span className="dv-pill">{projectTasks.filter((x) => x.enabled).length}</span>}
              </button>
            </div>
          )}
          <span className="dv-spacer" />
          {p.active !== OTHER && (
            <button className="dv-btn" onClick={(e) => menuBelow(e, p.agentItems(p.active))}>
              + {t('dev.newAgent')}
            </button>
          )}
          <button className={`dv-icon-btn${explorer ? ' on' : ''}`} title={t('dev.togglePanel')} aria-pressed={explorer} onClick={() => setExplorer(!explorer)}>
            ◨
          </button>
        </div>
        {view === 'graph' && p.active !== OTHER && (
          <DevCodeGraph
            key={p.active}
            root={p.active}
            graph={graphState?.graph ?? null}
            loading={graphState?.loading ?? false}
            error={graphState?.error ?? null}
            onAnalyse={() => analyse(p.active)}
            onOpen={openSource}
          />
        )}
        {/* Mounted while the project is shown, so a running program keeps its state across views. */}
        {p.active !== OTHER && (
          <div className="dv-view-host" hidden={view !== 'debug'}>
            <DevDebugger key={p.active} root={p.active} visible={view === 'debug'} request={debugRequest} theme={p.theme} showError={p.showError} />
          </div>
        )}
        {view === 'ci' && p.active !== OTHER && (
          <DevCi
            key={p.active}
            root={p.active}
            branch={activeGit?.branch ?? null}
            status={ci[p.active]?.status}
            error={ci[p.active]?.error ?? null}
            loading={ci[p.active]?.loading ?? false}
            onRefresh={() => void readCi(p.active)}
            onAgent={(prompt, title) => {
              p.onStartAgent(p.active, prompt, title)
              setView('agents')
            }}
            showError={p.showError}
          />
        )}
        {view === 'azure' && p.active !== OTHER && (
          <DevAzure
            key={p.active}
            root={p.active}
            scope={activeScope}
            state={azure[p.active]}
            onRefresh={() => activeScope && void readAzure(p.active, activeScope)}
            onScope={(scope) => {
              setAzure((a) => ({ ...a, [p.active]: { status: null, error: null, loading: false } }))
              p.onAzureChange(p.active, scope)
            }}
            onOpenFile={openSource}
            showMenu={p.showMenu}
            showError={p.showError}
          />
        )}
        {view === 'review' && p.active !== OTHER && (
          <DevReview
            key={p.active}
            root={p.active}
            onOpen={(path) => {
              setExplorer(true)
              setOpen({ path, line: 0, seq: Date.now() })
            }}
            onAgent={(prompt, title) => {
              p.onStartAgent(p.active, prompt, title)
              setView('agents')
            }}
            showError={p.showError}
          />
        )}
        {view === 'browser' && p.active !== OTHER && (
          <DevBrowser
            key={p.active}
            root={p.active}
            state={browsers[p.active] ?? emptyBrowser()}
            onState={(update) => {
              const root = p.active
              setBrowsers((b) => ({ ...b, [root]: update(b[root] ?? emptyBrowser()) }))
            }}
            agents={tiles.filter((s) => s.profile !== 'shell' && s.exitCode === null)}
            onSendToAgent={(id, text) => {
              api.terminal.write(id, text)
              setView('agents')
              p.onFocusSession(id)
            }}
            onStartAgent={(prompt, title) => {
              p.onStartAgent(p.active, prompt, title)
              setView('agents')
            }}
            showMenu={p.showMenu}
            showError={p.showError}
          />
        )}
        {view === 'checks' && p.active !== OTHER && (
          <DevChecks
            key={p.active}
            root={p.active}
            state={checks[p.active] ?? emptyChecks()}
            onState={(update) => {
              const root = p.active
              setChecks((c) => ({ ...c, [root]: update(c[root] ?? emptyChecks()) }))
            }}
            onOpen={openSource}
            onDebug={(prompt, title) => {
              p.onStartAgent(p.active, prompt, title)
              setView('agents')
            }}
          />
        )}
        {view === 'history' && p.active !== OTHER && (
          <DevHistory
            key={p.active}
            root={p.active}
            installed={installed}
            onResume={(s) =>
              p.onResumeSession(s).then((ok) => {
                if (ok) setView('agents')
                return ok
              })
            }
          />
        )}
        {view === 'tasks' && p.active !== OTHER && (
          <DevTasks
            key={`${p.active}:${taskFocus?.seq ?? 0}`}
            initialTask={taskFocus?.id}
            project={p.active}
            tasks={projectTasks}
            profiles={p.profiles}
            onChange={(list) => p.onTasksChange([...p.tasks.filter((x) => x.project !== p.active), ...list])}
            onRunNow={(task) => void p.scheduler.runNow(task)}
            sessionOf={p.scheduler.sessionOf}
            onShowSession={(id) => {
              setView('agents')
              p.onFocusSession(id)
            }}
            onOpenFile={(path) => {
              setExplorer(true)
              setOpen({ path, line: 0, seq: Date.now() })
            }}
            showMenu={p.showMenu}
          />
        )}
        {/* The tiles stay mounted under the other views: terminals keep their place and size. */}
        <div className="dv-grid" hidden={view !== 'agents' && p.active !== OTHER} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
          {shown.map((s) => {
            const status = statuses[s.id] ?? 'ready'
            const a = s.agent
            const percent = a?.contextTokens && a.contextWindow ? Math.min(100, Math.round((a.contextTokens / a.contextWindow) * 100)) : null
            return (
              <section
                key={s.id}
                className={`dv-tile${s.id === p.focused ? ' current' : ''}${attention.has(s.id) ? ' attention' : ''} ${status}`}
                onMouseDownCapture={() => s.id !== p.focused && p.onFocusSession(s.id)}
              >
                <header className="dv-tile-head" onDoubleClick={() => setMaximized(maximized === s.id ? null : s.id)}>
                  <span className={`status-dot ${status}`} />
                  <span className={`console-badge ${s.profile}`}>{PROFILE_BADGE[s.profile]}</span>
                  <span className="dv-tile-title dv-ellipsis" title={s.cwd}>
                    {a?.thread || s.title}
                  </span>
                  <span className="dv-tile-status">{t(`console.status.${status}` as const)}</span>
                  {a?.model && <span className="dv-tile-meta">{shortModel(a.model)}</span>}
                  {percent !== null && (
                    <span className={`dv-tile-meta${percent >= 90 ? ' full' : percent >= 70 ? ' high' : ''}`} title={t('console.context', { used: a!.contextTokens!.toLocaleString(), total: a!.contextWindow!.toLocaleString(), percent })}>
                      {compactTokens(a!.contextTokens!)} · {percent} %
                    </span>
                  )}
                  <button className="dv-icon-btn" title={t(maximized === s.id ? 'dev.restore' : 'dev.maximize')} onClick={() => setMaximized(maximized === s.id ? null : s.id)}>
                    {maximized === s.id ? '❐' : '□'}
                  </button>
                  <button className="dv-icon-btn" title={t('console.close')} onClick={() => p.onCloseSession(s.id)}>
                    ✕
                  </button>
                </header>
                {a?.activity && status !== 'ended' && status !== 'exited' && <div className="dv-tile-activity dv-ellipsis">{a.activity}</div>}
                <SessionSlot id={s.id} className="dv-tile-screen" />
              </section>
            )
          })}
          {shown.length === 0 && (
            <div className="dv-empty">
              {p.projects.length === 0 ? (
                <>
                  <h2>{t('dev.welcome')}</h2>
                  <p>{t('dev.noProjects')}</p>
                  <div className="dv-empty-actions">
                    <button className="dv-btn primary" onClick={() => p.onAddProject(p.currentFolder)}>
                      {t('dev.addCurrent', { name: baseName(p.currentFolder) || p.currentFolder })}
                    </button>
                    <button className="dv-btn" onClick={() => p.onChooseFolder()}>
                      {t('dev.chooseFolder')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2>{activeName}</h2>
                  <p>{t('dev.noAgents')}</p>
                  <div className="dv-empty-actions">
                    {p.active !== OTHER &&
                      p.agentItems(p.active).map((item, i) =>
                        item === 'separator' || 'items' in item ? null : (
                          <button key={i} className={`dv-btn${i === 0 ? ' primary' : ''}`} disabled={item.disabled} onClick={item.onClick}>
                            {item.label}
                          </button>
                        )
                      )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      {explorer && p.active !== OTHER && <DevExplorer
          key={p.active}
          root={p.active}
          git={activeGit ?? null}
          theme={p.theme}
          showError={p.showError}
          open={open}
          onDebug={(path) => {
            setDebugRequest({ path, seq: Date.now() })
            setView('debug')
          }}
        />}

      <footer className="dv-status">
        <span>{t('dev.summary.projects', { count: p.projects.length })}</span>
        <span>{t('dev.summary.agents', { count: agents.length })}</span>
        <span className="dv-status-item working">
          <span className="status-dot working" /> {t('console.status.working')}: {count('working')}
        </span>
        <span className="dv-status-item waiting">
          <span className="status-dot waiting" /> {t('console.status.waiting')}: {count('waiting')}
        </span>
        <span className="dv-spacer" />
        <span className="dv-muted dv-ellipsis">{p.active}</span>
      </footer>
      {quick &&
        createPortal(
          <QuickLook
            entry={quick}
            theme={p.theme as ThemeId}
            position={{ index: 0, count: 1 }}
            onStep={() => undefined}
            onOpen={() => {
              setQuick(null)
              void api.open(quick.path).catch(p.showError)
            }}
            onClose={() => setQuick(null)}
            onError={p.showError}
            readOnly
            editing={false}
            onEditingChange={() => undefined}
          />,
          document.body
        )}
    </div>
  )
}
