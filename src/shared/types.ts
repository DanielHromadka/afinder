// Types shared by main, preload and renderer: the domain types live in ./model (re-exported here, so
// everything imports from '@shared/types'), the channel names in ./ipcChannels and their typing in
// ./ipcContract; this file keeps the API the renderer sees as window.api.

import type { ActivityPage, ActivityQuery, ActivityStatus } from './activity'
import type { OpenAgent } from './agentRestore'
import type { AgentKind, AgentSession } from './agentSessions'
import type { Automation, AutomationDraft, AutomationProposal } from './automation'
import type { DeviceKind } from './companion/crypto'
import type { ComposeAction, ContainerAction, DockerContainer, DockerDiskUsage, DockerImage, DockerInspect, DockerNetwork, DockerPruneKind, DockerStatus, DockerStreamEvent, DockerUsage, DockerVolume } from './docker'
import type { DoomStatus } from './doom'
import type { AssistantApplied, AssistantApply, AssistantPlan, AssistantRequest, AssistantStatus } from './fileAssistant'
import type { CodeGraph } from './codeGraph'
import type { CiStatus } from './devCi'
import type { AzureActivity, AzureLogEvent, AzureLogRow, AzureScope, AzureSetup, AzureStatus } from './devAzure'
import type { Breakpoint, DebugCommand, DebugEvent, DebugScope, DebugVariable } from './devDebug'
import type { ExplainRequest } from './codeExplain'
import type { CompleteRequest } from './codeComplete'
import type { ChecksSupport, Problem, TestReport } from './devChecks'
import type { CommitDetails, DiffSource, FileDiff, GitAction, GitBlame, GitFile, GitStatus, GraphCommit, RepoState } from './git'
import type { FileEntry, FileKind, Listing, Place, ScreenshotMode, ScreenshotResult, SearchBatch, SearchRequest, SheetPreview, SizeUpdate, TailChunk, TailInfo } from './model/files'
import type { BtcQuote, CompanionStatus, FeedbackDraft, McpStatus, McpView, SystemInfo } from './model/services'
import type { Settings, WindowHandover } from './model/settings'
import type { AgentInfo, RunTarget, TerminalData, TerminalExit, TerminalProfile, TerminalProfiles } from './model/terminal'
import type { ClipboardEntry, DiskNode, DuplicateGroup, FileHashes, ImageFile, SysInfo, SysProcess, SysSample, SysSensors, ToolsProgress } from './model/tools'
import type { ArchiveRequest, ConflictPolicy, FileClipboard, TransferPlan, TransferProgress, TransferRequest } from './model/transfer'
import type { RecentFile } from './recents'
import type { ReleaseNote } from './releaseNotes'
import type { RemoteConnection, RemoteMount, RemoteSecrets } from './remote'
import type { StockMatch, StockQuote } from './stocks'
import type { Note, Todo } from './todos'
import type { Rates } from './tools/rates'

export * from './model/files'
export * from './model/settings'
export * from './model/terminal'
export * from './model/transfer'
export * from './model/tools'

/** A stretch of recognised speech, in seconds from the start of the file. */
export interface TranscriptSegment {
  start: number
  end: number
  text: string
}
export * from './model/services'
export * from './ipcChannels'

/** API exposed to the renderer as `window.api`. */
export interface AfinderApi {
  homeDir: string
  /** process.platform of the machine: 'darwin', 'win32', 'linux', … */
  platform: string
  /** Mac App Store build: sandboxed, updated by the App Store, disk access granted per folder. */
  mas: boolean
  /** aFinder version, CPU architecture and the runtime versions, shown in Settings → General. */
  about: { version: string; arch: string; electron: string; chrome: string; node: string }
  /** Folder this window was opened with (⌘N), or null for the main window restoring its layout. */
  initialPath: string | null
  list(path: string): Promise<Listing>
  /** Creates "Nová složka" (or "Nová složka N") in parent, returns its full path. */
  mkdir(parent: string): Promise<string>
  /** Creates an empty "Nový soubor.txt" (or "Nový soubor N.txt") in parent, returns its full path. */
  mkfile(parent: string): Promise<string>
  /** Renames an item, returns the new full path. */
  rename(path: string, newName: string): Promise<string>
  /** Renames all items in one go (swaps allowed); returns the new paths. */
  renameMany(items: { path: string; name: string }[]): Promise<string[]>
  trash(paths: string[]): Promise<void>
  open(path: string): Promise<void>
  reveal(path: string): Promise<void>
  openTerminal(path: string): Promise<void>
  places(): Promise<Place[]>
  copyText(text: string): Promise<void>
  readText(): Promise<string>
  /** Sets the folder shown by a view (tab): watches it for changes and computes sizes of the given subfolders. */
  watchSizes(viewId: string, dir: string, subdirs: string[]): Promise<void>
  /** The view is hidden or gone – stop watching its folder. */
  unwatchSizes(viewId: string): void
  /** Starts (or restarts) a recursive search; results arrive via onSearchResults with the same id. */
  search(id: string, request: SearchRequest): Promise<void>
  cancelSearch(id: string): void
  onSearchResults(cb: (batch: SearchBatch) => void): () => void
  onSizes(cb: (updates: SizeUpdate[]) => void): () => void
  onDirChanged(cb: (dir: string) => void): () => void
  /** Puts files on the system clipboard (pasteable in Finder too). */
  writeFileClipboard(paths: string[], cut: boolean): Promise<void>
  /** Reads files from the system clipboard (also files copied in Finder). */
  readFileClipboard(): Promise<FileClipboard>
  planTransfer(request: TransferRequest): Promise<TransferPlan>
  /** Executes a plan, returns paths of the created items. */
  runTransfer(plan: TransferPlan, policy: ConflictPolicy): Promise<string[]>
  cancelTransfer(): void
  /** Runs like a transfer (progress events, cancelTransfer); null when cancelled. */
  createArchive(request: ArchiveRequest): Promise<string | null>
  onTransferProgress(cb: (progress: TransferProgress) => void): () => void
  /** Starts a native drag of the files (can be dropped into Finder and other apps). */
  startDrag(paths: string[]): void
  /** Resolves the path of a File from a drop event. */
  pathForFile(file: File): string
  terminal: {
    /** Installed agents (refresh = ask the shell again). */
    profiles(refresh?: boolean): Promise<TerminalProfiles>
    /** Starts a session in the folder; returns its id. Output arrives via onData. */
    open(profile: TerminalProfile, cwd: string, cols: number, rows: number, prompt?: string): Promise<string>
    /** Past Claude Code / Codex sessions (in the folder, or everywhere with null), newest first. */
    sessions(folder: string | null): Promise<AgentSession[]>
    /** Reopens a past agent session in a new console session in its folder; returns the id. */
    resume(agent: AgentKind, sessionId: string, cwd: string, cols: number, rows: number): Promise<string>
    /** Agent conversations that ran in the console before (aFinder quit, the computer restarted) and run nowhere now. */
    restorable(): Promise<OpenAgent[]>
    /** restorable(), but only for the first window that asks in this run (the offer at start); else empty. */
    restoreOffer(): Promise<OpenAgent[]>
    /** Stops offering these conversations (keys `agent:id`; null = all of them). */
    dismissRestorable(keys: string[] | null): Promise<void>
    onRestorableChanged(cb: () => void): () => void
    /** Ways to run the project of a folder, or a Python file (empty when nothing is runnable). */
    targets(path: string): Promise<RunTarget[]>
    /** Starts a shell session running one of targets(path); returns its id. */
    run(path: string, targetId: string, cols: number, rows: number): Promise<string>
    write(id: string, data: string): void
    resize(id: string, cols: number, rows: number): void
    close(id: string): void
    onData(cb: (d: TerminalData) => void): () => void
    onExit(cb: (e: TerminalExit) => void): () => void
    onAgent(cb: (info: AgentInfo) => void): () => void
  }
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<void>
  /** Real local paths for the items: archive members extracted, remote items downloaded (cached). */
  localCopies(paths: string[]): Promise<string[]>
  fileAssistant: {
    status(): Promise<AssistantStatus>
    download(): Promise<AssistantStatus>
    analyze(input: AssistantRequest): Promise<AssistantPlan>
    apply(input: AssistantApply): Promise<AssistantApplied>
    cancel(): Promise<void>
    clearTags(): Promise<void>
    pickFolder(): Promise<string | null>
    onChanged(callback: () => void): () => void
  }
  activity: {
    visit(folder: string): Promise<void>
    query(query: ActivityQuery): Promise<ActivityPage>
    note(folder: string, title: string, content: string): Promise<void>
    status(): Promise<ActivityStatus>
    check(): Promise<ActivityStatus>
    download(): Promise<ActivityStatus>
    rebuild(): Promise<void>
    clear(): Promise<void>
    export(query: ActivityQuery): Promise<boolean>
    onChanged(cb: () => void): () => void
  }
  automations: {
    list(): Promise<Automation[]>
    generate(description: string, cwd: string, language: string): Promise<AutomationProposal>
    save(id: string | null, draft: AutomationDraft): Promise<string>
    enable(id: string, enabled: boolean): Promise<void>
    run(id: string): Promise<void>
    cancel(id: string): Promise<void>
    remove(id: string): Promise<void>
    onChanged(cb: () => void): () => void
  }
  ai: {
    /** New names for the items from Claude Code (print mode, no tools – it sees only the names). */
    suggestNames(items: { name: string; isDir: boolean }[], hint: string, language: string): Promise<string[]>
    /** Dev mode: what a clicked symbol is and what it is for, in Markdown (Claude Code, no tools, sees only the excerpt). */
    explainCode(request: ExplainRequest): Promise<string>
    /** Dev mode's inline completion at the cursor ('' = none); a newer call cancels a running one. */
    completeCode(request: CompleteRequest): Promise<string>
  }
  /** Another window changed the settings (theme, favorites, …); carries all of them. */
  onSettingsChanged(cb: (settings: Settings) => void): () => void
  /** Git status of the folder's repository, limited to the folder; null outside a repository or without git. */
  gitStatus(path: string): Promise<GitStatus | null>
  /** The file's committed (HEAD) version; null outside a repository, for ignored files or without git. */
  gitFile(path: string): Promise<GitFile | null>
  /** Last commit of each line of the file; null outside a repository, for untracked files or without git. */
  gitBlame(path: string): Promise<GitBlame | null>
  /** The repository containing the folder, for the source control area; null outside one or without git. */
  gitRepo(path: string): Promise<RepoState | null>
  /** Runs a source control action in the folder's repository; resolves with git's output. */
  gitAction(path: string, action: GitAction): Promise<string>
  /** Both versions of a changed file in the folder's repository, for the diff view. */
  gitDiff(path: string, source: DiffSource): Promise<FileDiff>
  /** Commits of one branch, or of all branches when ref is null, newest first in topological order. */
  gitGraph(path: string, ref: string | null, limit: number): Promise<GraphCommit[]>
  /** Message, author and changed files of a commit. */
  gitCommit(path: string, hash: string): Promise<CommitDetails>
  /** Dev mode: who calls whom in the folder's JavaScript / TypeScript code (analysed in a worker). */
  codeGraph(root: string): Promise<CodeGraph>
  /** Dev mode's Checks: the project's tests, type errors and lint problems, run with its own tools. */
  checks: {
    support(root: string): Promise<ChecksSupport>
    /** All tests, one file's, or one test (by its name) of a file. */
    tests(root: string, file: string | null, name: string | null): Promise<TestReport>
    problems(root: string, kind: 'typecheck' | 'lint'): Promise<Problem[]>
    cancel(root: string): void
  }
  /** Dev mode's browser (a localhost iframe): running dev servers, and a screenshot of its area for an agent. */
  devBrowser: {
    ports(): Promise<number[]>
    /** Saves the window area (CSS pixels) as a PNG in <project>/.afinder/screens; resolves to its path. */
    capture(project: string, rect: { x: number; y: number; width: number; height: number }): Promise<string>
    /** Opens a local dev server address in the system browser. */
    openExternal(url: string): Promise<void>
  }
  /** Dev mode's CI and deployments: GitHub Actions runs through the GitHub CLI (gh). */
  ci: {
    status(root: string): Promise<CiStatus>
    failedLog(root: string, runId: number): Promise<string>
    rerun(root: string, runId: number): Promise<void>
    /** Opens a run on github.com in the system browser. */
    open(url: string): Promise<void>
    /** Opens the Jira issue `key` at the project's Jira `base` URL in the system browser (@shared/devJira). */
    openJira(base: string, key: string): Promise<void>
  }
  /** Dev mode's Azure view: resources of the project's resource groups through the Azure CLI (az), linked to its Terraform. */
  azure: {
    /** Subscriptions and resource groups to choose the scope from, with those the project's Terraform names. */
    setup(root: string): Promise<AzureSetup>
    status(root: string, scope: AzureScope): Promise<AzureStatus>
    /** Opens a resource or group (ARM id) in the Azure portal of the tenant. */
    openPortal(tenant: string, id: string): Promise<void>
    /** Opens a resource's web address in the system browser. */
    openUrl(url: string): Promise<void>
    /** The last week of the activity log of a group, or of one resource (by its id). */
    activity(id: string): Promise<AzureActivity[]>
    /** The last day of an Application Insights resource's telemetry, of one cloud role (null: all). */
    insights(appId: string, role: string | null, errorsOnly: boolean): Promise<AzureLogRow[]>
    /** Starts a web app's live log; lines come through onLog with the returned id until stopLog. */
    startLog(id: string, type: string): Promise<string>
    stopLog(stream: string): void
    onLog(callback: (event: AzureLogEvent) => void): () => void
  }
  /** Links in terminal output (@shared/terminalLinks). */
  terminalLinks: {
    /** For each link text, the file or folder it names relative to `cwd`, or null. */
    resolve(cwd: string, texts: string[]): Promise<(FileEntry | null)[]>
    /** Opens a file in the default web browser (not the default app for its type). */
    openInBrowser(path: string): Promise<void>
    /** Opens an http(s) address in the system browser. */
    openUrl(url: string): Promise<void>
  }
  /** Dev mode's debugger: a project's JS/TS file under `node --inspect-brk`, driven over the DevTools protocol. */
  debug: {
    /** Starts the program with the breakpoints set; resolves with the session id. */
    start(root: string, program: string, breakpoints: Breakpoint[]): Promise<string>
    command(id: string, command: DebugCommand): Promise<void>
    /** Replaces one file's breakpoints in the running session. */
    setBreakpoints(id: string, file: string, lines: number[]): Promise<void>
    scopes(id: string, frame: number): Promise<DebugScope[]>
    properties(id: string, objectId: string): Promise<DebugVariable[]>
    /** In the paused frame, or globally (frame null). */
    evaluate(id: string, frame: number | null, expression: string): Promise<DebugVariable>
    stop(id: string): void
    onEvent(cb: (event: DebugEvent) => void): () => void
  }
  /** Looks for a newer version now and tells the user the result in a dialog. */
  checkForUpdates(): Promise<void>
  /** "What's new": notes bundled with this build; `pending` is true once after an update. */
  releaseNotes: {
    list(): Promise<ReleaseNote[]>
    pending(): Promise<boolean>
  }
  /** aFinder as the system's file manager (opens folders from other apps); `supported` only in the installed app. */
  defaultApp: {
    status(): Promise<{ supported: boolean; isDefault: boolean }>
    /** Takes over (or gives back to Finder / Explorer / the desktop's file manager); resolves to the new state. */
    set(on: boolean): Promise<boolean>
  }
  /** Mac App Store build: folders the sandbox lets aFinder into (empty elsewhere), asking for one, removing one. */
  diskAccess: { list(): Promise<string[]>; grant(suggested?: string): Promise<string | null>; revoke(path: string): Promise<void> }
  /**
   * Offline speech to text (Whisper). The caller decodes the media and sends 30 s windows of 16 kHz mono
   * audio to chunk(); finish() writes `name.srt` or `name.txt` next to the file.
   */
  transcribe: {
    status(): Promise<Record<'base' | 'small', boolean>>
    /** Downloads the model's pinned files; progress (0–100) arrives through onProgress. */
    download(model: 'base' | 'small'): Promise<void>
    onProgress(callback: (percent: number) => void): () => void
    begin(path: string, model: 'base' | 'small', language: string | null): Promise<string>
    chunk(id: string, samples: Float32Array, offset: number): Promise<TranscriptSegment[]>
    finish(id: string, format: 'srt' | 'txt'): Promise<{ path: string }>
    abort(id: string): Promise<void>
  }
  tools: {
    /** Long jobs run in a worker; `id` (from the caller) names the job for progress and cancel. */
    hash(id: string, path: string): Promise<FileHashes>
    duplicates(id: string, dir: string): Promise<DuplicateGroup[]>
    /** Photos below dir, for the similar photos search (hashed in the renderer). */
    images(id: string, dir: string): Promise<ImageFile[]>
    diskTree(id: string, dir: string): Promise<DiskNode>
    cancel(id: string): void
    onProgress(callback: (id: string, progress: ToolsProgress) => void): () => void
    /** CNB exchange rates (cached for an hour). */
    rates(): Promise<Rates>
    /** PNG bytes of an image the renderer cannot decode itself (e.g. HEIC on macOS). */
    decodeImage(path: string): Promise<Uint8Array>
    /** Saves image bytes into dir under a free name; returns the new file's path. */
    saveImage(dir: string, name: string, data: Uint8Array): Promise<string>
    pick(kind: 'file' | 'folder' | 'image', multiple?: boolean): Promise<string[]>
    clipboard(): Promise<ClipboardEntry[]>
    clearClipboard(): Promise<void>
    onClipboard(callback: (entries: ClipboardEntry[]) => void): () => void
  }
  /** The Task Manager tool: readings from a worker, polled while the tool is visible. */
  sys: {
    sample(): Promise<SysSample>
    processes(): Promise<SysProcess[]>
    sensors(): Promise<SysSensors>
    info(): Promise<SysInfo>
    /** Ends a process (SIGTERM, or SIGKILL when forced; Windows terminates either way). */
    kill(pid: number, force: boolean): Promise<void>
  }
  /** The Docker area: the engine API over its local socket, see src/main/services/docker.ts. */
  docker: {
    status(): Promise<DockerStatus>
    startDesktop(): Promise<void>
    containers(): Promise<DockerContainer[]>
    /** CPU and memory of the running containers. */
    usage(): Promise<DockerUsage[]>
    action(id: string, action: ContainerAction): Promise<void>
    inspect(id: string): Promise<DockerInspect>
    /** Opens a shell in the container as a console session; returns the session id. */
    shell(id: string, cols: number, rows: number): Promise<string>
    images(): Promise<DockerImage[]>
    removeImage(id: string, force: boolean): Promise<void>
    /** Starts pulling; progress and the end come through onStream with the returned id. */
    pull(image: string): Promise<string>
    volumes(): Promise<DockerVolume[]>
    removeVolume(name: string): Promise<void>
    networks(): Promise<DockerNetwork[]>
    removeNetwork(id: string): Promise<void>
    diskUsage(): Promise<DockerDiskUsage>
    /** Bytes freed. */
    prune(kind: DockerPruneKind): Promise<number>
    /** Runs `docker compose` on a project; resolves with its output. */
    compose(project: string, action: ComposeAction): Promise<string>
    /** The compose file in a folder, or null. */
    composeFile(folder: string): Promise<string | null>
    composeUp(folder: string): Promise<string>
    /** Streams (ids for onStream and stop): logs from the last `tail` lines (0 = all), stats, engine events. */
    logs(id: string, tail: number, timestamps: boolean): Promise<string>
    stats(id: string): Promise<string>
    events(): Promise<string>
    stop(streamId: string): void
    onStream(callback: (event: DockerStreamEvent) => void): () => void
    /** Asks where to save and writes the text; false when cancelled. */
    saveLogs(name: string, text: string): Promise<boolean>
    openPort(port: number): Promise<void>
  }
  /** The Doom add-on in the Games panel: downloaded only on request, see src/shared/doom.ts. */
  doom: {
    status(): Promise<DoomStatus>
    download(): Promise<DoomStatus>
    cancel(): Promise<void>
    remove(): Promise<DoomStatus>
    onChanged(callback: (status: DoomStatus) => void): () => void
  }
  feedback: {
    /** Sends the report to the feedback service; rejects with a readable message. */
    send(draft: FeedbackDraft): Promise<void>
  }
  /** CPU, memory, uptime and the disk of the folder. */
  systemInfo(path: string): Promise<SystemInfo>
  /** Bitcoin price in USD (cached for a few minutes); null when offline. */
  btcPrice(): Promise<BtcQuote | null>
  /** Prices and changes of the symbols (cached for a few minutes); unknown ones are left out. */
  stockQuotes(symbols: string[]): Promise<StockQuote[]>
  /** Symbols matching a company name or ticker. */
  stockSearch(query: string): Promise<StockMatch[]>
  /** Takes a screenshot into the folder (or Pictures); null when cancelled. */
  screenshot(folder: string | null, mode: ScreenshotMode): Promise<ScreenshotResult | null>
  /** Puts the image file on the clipboard as a picture. */
  copyImage(path: string): Promise<void>
  recents: {
    list(): Promise<(RecentFile & { kind: FileKind })[]>
    forget(path: string): Promise<void>
    clear(): Promise<void>
    onChanged(cb: () => void): () => void
  }
  /** The Todo area's list and the notes pinned to files, shared by every window. */
  todos: {
    list(): Promise<Todo[]>
    /** Adds the item or replaces the one with the same id. */
    save(todo: Todo): Promise<void>
    remove(id: string): Promise<void>
    clearDone(): Promise<void>
    notes(): Promise<Note[]>
    /** Sets the note of a file or folder; an empty text removes it. */
    saveNote(path: string, text: string): Promise<void>
    /** To-dos or notes changed. */
    onChanged(cb: () => void): () => void
  }

  preview: {
    /** Word document converted to HTML (no scripts; render it sandboxed anyway). */
    docx(path: string): Promise<string>
    sheet(path: string, index?: number): Promise<SheetPreview>
    /** OS thumbnail as a data URL (macOS and Windows), or null. */
    thumbnail(path: string, size: number): Promise<string | null>
    /** Writes edited text; rejects if the file changed since `modified` unless force. Returns the new mtime. */
    save(path: string, text: string, modified: number, bom: boolean, force?: boolean): Promise<number>
    /**
     * Writes an edited image: in place (rejects if changed since `modified` unless force), or with copy
     * next to it as `name (edited).ext`. Returns where it went and its mtime.
     */
    saveImage(path: string, data: Uint8Array, opts: { modified?: number; force?: boolean; copy?: boolean }): Promise<{ path: string; modified: number }>
    /**
     * Writes a video made from the one at path next to it, streamed in positioned chunks while the
     * renderer encodes it: begin, write…, then finish (or abort, which leaves nothing behind). A cut
     * lands as `name (cut).ext`; with convertTo (mp4, webm, mov, or m4a, ogg, wav for the sound alone) a
     * conversion lands as `name.<convertTo>`; `merged` joins several videos into `name (joined).mp4`.
     */
    writeVideo: {
      begin(path: string, convertTo?: string, merged?: boolean): Promise<string>
      write(id: string, position: number, data: Uint8Array): Promise<void>
      finish(id: string): Promise<{ path: string; modified: number }>
      abort(id: string): Promise<void>
    }
  }
  mcp: {
    /** Server state and the bearer token agents need. */
    info(): Promise<McpStatus & { token: string }>
    /** Replaces the token; agents configured with the old one stop working. */
    newToken(): Promise<McpStatus & { token: string }>
    /** The focused tab tells the main process what it shows. */
    reportView(view: McpView): void
    /** An agent asked to show a folder. */
    onOpen(cb: (path: string) => void): () => void
  }
  companion: {
    status(): Promise<CompanionStatus>
    /** Shows a new pairing QR code or link (valid for a few minutes). */
    pair(kind: DeviceKind): Promise<CompanionStatus>
    cancelPair(): Promise<void>
    /** Confirms or refuses the phone waiting in `request`. */
    answer(accept: boolean): Promise<void>
    setWrite(id: string, write: boolean): Promise<void>
    setScreen(id: string, screen: boolean): Promise<void>
    setControl(id: string, control: boolean): Promise<void>
    /** Ends the screen session that is running. */
    stopScreen(): Promise<void>
    remove(id: string): Promise<void>
    onChanged(cb: (status: CompanionStatus) => void): () => void
  }
  tail: {
    /** Starts following a local file (last 64 KB, then appends) or reading a device / FIFO. */
    start(path: string): Promise<TailInfo>
    stop(id: string): void
    onData(cb: (chunk: TailChunk) => void): () => void
  }
  remote: {
    /** Saved connections with their mount folders. */
    list(): Promise<RemoteMount[]>
    /** Creates (empty id) or updates a connection; empty secrets keep the saved ones. Returns the id. */
    save(connection: RemoteConnection, secrets: RemoteSecrets): Promise<string>
    remove(id: string): Promise<void>
    /** Connects with these settings and lists the root; rejects with the reason. */
    test(connection: RemoteConnection, secrets: RemoteSecrets): Promise<void>
    disconnect(id: string): Promise<void>
    /** Lets the user choose a private key file; null when cancelled. */
    pickKey(): Promise<string | null>
    /** Connections were added, changed, removed, connected or disconnected. */
    onChanged(cb: () => void): () => void
    /** Pairing with aFinder on another computer: starts from its pairing link and resolves with the code
     * both computers show; `pairWait` resolves with the new connection (to save) once the other side accepted. */
    pairStart(uri: string): Promise<{ sas: string; name: string }>
    pairWait(): Promise<RemoteConnection>
    pairCancel(): Promise<void>
    /** Opens the remote desktop window of an aFinder connection. */
    openDesktop(id: string): Promise<void>
  }
  window: {
    /** Opens another aFinder window showing the folder. */
    open(path: string): void
    minimize(): void
    toggleMaximize(): void
    close(): void
    /** Native full screen on/off – macOS hides the traffic lights there. */
    onFullScreen(cb: (on: boolean) => void): () => void
    /** Answers main's request for this window's state before it is replaced (see WindowHandover). */
    onHandover(collect: () => Omit<WindowHandover, 'output'> | null): () => void
    /** The state the window this one replaces handed over, once; null for an ordinary new window. */
    takeHandover(): Promise<WindowHandover | null>
  }
}
