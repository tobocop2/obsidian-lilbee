import {
    type ItemView,
    type Menu,
    type MenuItem,
    Notice,
    Plugin,
    type TAbstractFile,
    TFile,
    TFolder,
    type WorkspaceLeaf,
} from "obsidian";
import {
    AgentWiring,
    CLAUDIAN_OUTCOME,
    isClaudianInstalled,
    isClaudianLoaded,
    reloadClaudian,
    type AgentWireOutcome,
} from "./agent-integration";
import { LilbeeClient, SessionTokenError, hasStatusLine, isClientError } from "./api";
import type { Result } from "./result";
import { node } from "./node";
import { exportDatasetToDisk, importDatasetFromDisk } from "./dataset-io";
import { electronDialog } from "./utils/file-dialog";
import { CHAT_EXPORT_EXTENSION } from "./utils/session";
import { exportDiagnostics } from "./diagnostics-export";
import { hasNvidiaDevice, readEngineBackend, readFleetDevices } from "./engine-backend";
import { ErrorJournal } from "./error-journal";
import {
    ServerBinary,
    ServerUpdateBusyError,
    getLatestRelease,
    checkForUpdate,
    isDownloadCanceled,
    migrateFlatBinary,
} from "./server-binary";
import type { DownloadProgress, EnsureResult, ReleaseInfo } from "./server-binary";
import { ScopeHeldError, ServerManager, askServerToExit, readScopeOwner, serverIsLive } from "./server-manager";
import { executeUninstall, planUninstall } from "./server-uninstall";
import { readSessionToken, resolveExternalDataRoot } from "./session-token";
import { LilbeeSettingTab } from "./settings";
import { VaultRegistry, computeVaultId, resolveSharedRoot, sharedBinDir, sharedModelsDir } from "./vault-registry";
import { AGENT_PICKER_RESULT, AgentPickerModal } from "./views/agent-picker-modal";
import {
    AGENT_SELECTION,
    CONFIG_KEY,
    DEFAULT_AGENT_INTEGRATION,
    DEFAULT_SETTINGS,
    DOT_STATE,
    ENSURE_SOURCE,
    CAPABILITY,
    ERROR_NAME,
    LOGS_DIR,
    LOG_FILE,
    MANAGED_CONSENT_RESULT,
    MANAGED_PHASE,
    MODEL_INFO_SOURCE,
    MODEL_TASK,
    REQUEST_OUTCOME,
    SERVER_MODE,
    SERVER_STATE,
    SERVER_VARIANT,
    SETUP_OUTCOME,
    SSE_EVENT,
    cudaVersionUnknown,
    SYNC_TRIGGER,
    TASK_STATUS,
    TASK_TYPE,
    type AgentClient,
    type BatchProgressPayload,
    type CrawlLogin,
    type CrawlRenderMode,
    type DiagnosticsContext,
    type DotState,
    type EngineBackend,
    type GpuDetection,
    type GpuInfo,
    CHAT_STATUS,
    type ChatStatus,
    type HealthResponse,
    type LibraryUpgrade,
    UPGRADE_PHASE,
    type HealthWarning,
    type LilbeeSettings,
    type ManagedServerProgressHandler,
    type ModelShowResponse,
    type RequestOutcome,
    type ServerMode,
    type SetupOutcome,
    type ServerState,
    type ServerVariant,
    type StorageMoveTarget,
    type SetupDonePayload,
    type SetupProgressPayload,
    type SetupStartPayload,
    INDETERMINATE_PROGRESS,
    type AddDone,
    type IndexMismatch,
    type SyncDone,
    type SSEEvent,
    type WarmProgress,
    type SyncOptions,
    type SyncTrigger,
    type TaskEntry,
    type WikiBuildResult,
    type WikiPagePayload,
    type WikiPhasePayload,
    type UninstallPlan,
    type VaultAdapter,
    type SkippedSource,
    MANAGED_DOCS_PREFIX,
    SETTING_SOURCE,
    type ConfigSourcesResponse,
    UPLOAD_REFUSED_EXTENSIONS,
} from "./types";
import { AGENT_LABELS, MESSAGES } from "./locales/en";
import { displayLabelForRef, extractHfRepo } from "./utils/model-ref";
import { applyConfig } from "./utils/reindex";
import { isVersionOlder } from "./min-server-version";
import {
    errorMessage,
    extractServerErrorDetail,
    extractSseErrorMessage,
    formatDiskSize,
    HEALTH_FAILURE_STREAK_THRESHOLD,
    HEALTH_PROBE_INTERVAL_MS,
    NOTICE_DURATION_MS,
    NOTICE_ERROR_DURATION_MS,
    NOTICE_PERMANENT,
    openPluginSettingsById,
    percentOfBytes,
    sessionTokenInvalidMessage,
    supportsPlacement,
    supportsSessionExport,
    supportsSessionFork,
    supportsSessions,
    isUpgradeRunning,
    sameWarnings,
    warmStatusText,
    STREAM_IDLE_TIMEOUT_MS,
} from "./utils";
import { StreamIdleError, withIdleTimeout } from "./utils/idle";
import { CatalogModal } from "./views/catalog-modal";
import { ManagedConsentModal } from "./views/managed-consent-modal";
import { ModelInfoModal } from "./views/model-info-modal";
import { ModelPickerModal } from "./views/model-picker-modal";
import { ChatView, VIEW_TYPE_CHAT } from "./views/chat-view";
import { CrawlModal } from "./views/crawl-modal";
import { DocumentsModal } from "./views/documents-modal";
import { SearchModal } from "./views/search-modal";
import { SetupWizard } from "./views/setup-wizard";
import { TaskCenterView, VIEW_TYPE_TASKS } from "./views/task-center";
import { WikiView, VIEW_TYPE_WIKI } from "./views/wiki-view";
import { MemoriesView, openMemoriesView, VIEW_TYPE_MEMORIES } from "./views/memories-view";
import { PlacementView, VIEW_TYPE_PLACEMENT, revealPlacementBeside } from "./views/placement-view";
import { RememberModal } from "./views/remember-modal";
import { LintModal } from "./views/lint-modal";
import { DraftModal } from "./views/draft-modal";
import { ConfirmModal } from "./views/confirm-modal";
import { UpdateAvailableModal } from "./views/update-available-modal";
import { StatusModal } from "./views/status-modal";
import { GatekeeperModal } from "./views/gatekeeper-modal";
import { TaskQueue, FLASH_WINDOW_MS as TASK_FLASH_WINDOW_MS } from "./task-queue";
import { WikiSync } from "./wiki-sync";
import {
    activeProfileName,
    chooseProfile,
    deleteProfile,
    discardProfileChanges,
    duplicateProfile,
    exportProfile,
    importProfile,
    pickProfileFor,
    PROFILE_ACTION,
    renameProfile,
    saveProfileAs,
    updateProfile,
} from "./profiles";
import type { ProfileAction } from "./profiles";
import { ProfileLibraryModal } from "./views/profile-library-modal";
import { dismissAnalyzeTip, maybeShowAnalyzeTip, runAnalyze } from "./analyze";

const BYTES_PER_MB = 1_000_000;

const PENDING_SYNC_HINT_DEBOUNCE_MS = 1000;
/** How long a taken-over server gets to exit after agreeing to stop. */
const TAKE_OVER_SHUTDOWN_TIMEOUT_MS = 10_000;

// How long terminateOwningProcess waits for the previous owner to exit.

const SUPPORTED_SYNC_EXTENSIONS = new Set(["md", "pdf", "txt", "html"]);

// A single /api/add/upload request is bounded server-side by file count and
// body size, so large folders upload in sequential batches that stay under both.
const UPLOAD_BATCH_MAX_FILES = 90;
const UPLOAD_BATCH_MAX_BYTES = 8 * BYTES_PER_MB;

const basename = (p: string): string => p.slice(p.lastIndexOf("/") + 1);

function formatSetupDetail(downloaded: number, total: number | null): string {
    const dlMB = (downloaded / BYTES_PER_MB).toFixed(1);
    if (total === null) {
        return MESSAGES.STATUS_TASK_SETUP_PROGRESS_INDETERMINATE.replace("{downloaded}", dlMB);
    }
    const totalMB = (total / BYTES_PER_MB).toFixed(1);
    return MESSAGES.STATUS_TASK_SETUP_PROGRESS.replace("{downloaded}", dlMB).replace("{total}", totalMB);
}

function summarizeSyncResult(done: AddDone): string {
    const parts: string[] = [];
    if (done.added.length > 0) parts.push(`${done.added.length} added`);
    if (done.updated.length > 0) parts.push(`${done.updated.length} updated`);
    if (done.removed.length > 0) parts.push(`${done.removed.length} removed`);
    if (done.failed.length > 0) parts.push(`${done.failed.length} failed`);
    if (done.skipped.length > 0) parts.push(`${done.skipped.length} skipped`);
    if (done.held_out.length > 0) parts.push(`${done.held_out.length} held out`);
    if (done.tracked.length > 0) parts.push(`${done.tracked.length} already tracked`);
    if (done.absorbed.length > 0) parts.push(MESSAGES.SYNC_PART_FOLDERS_TAKEN_IN(done.absorbed.length));
    return parts.join(", ");
}

/** One notice for each kind of refusal; true when the add refused anything. */
function noticeAddRefusals(done: AddDone): boolean {
    const kinds: [string[], (names: string) => string][] = [
        [done.name_taken, MESSAGES.NOTICE_ADD_NAME_TAKEN],
        [done.overlapping, MESSAGES.NOTICE_ADD_OVERLAPPING],
        [done.errors, MESSAGES.NOTICE_ADD_REFUSED],
    ];
    let refused = false;
    for (const [names, message] of kinds) {
        if (names.length === 0) continue;
        new Notice(message(names.join(", ")), NOTICE_ERROR_DURATION_MS);
        refused = true;
    }
    return refused;
}

/** Warn about a lost held-out list and about an index the server can no longer search; true when the index warning showed. */
function noticeSyncProblems(done: AddDone): boolean {
    if (done.skip_records_error) new Notice(done.skip_records_error, NOTICE_ERROR_DURATION_MS);
    if (!done.index_mismatch) return false;
    new Notice(done.index_mismatch.message, NOTICE_ERROR_DURATION_MS);
    return true;
}

/** Forward-slash form of a path with no trailing separator. */
function posixPath(p: string): string {
    return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/** Whether a legacy local prompt is safe to push into `key`: the server's value is still
 *  provably the built-in default. A server old enough to omit `/api/config/sources` is
 *  trusted only when it doesn't report the key at all; a reported value with no source
 *  behind it may be a real user edit, so it is left alone. */
function promptStillAtDefault(
    key: string,
    sources: ConfigSourcesResponse | null,
    currentValue: string | undefined,
): boolean {
    if (sources !== null) return sources.sources[key] === SETTING_SOURCE.BUILT_IN;
    return currentValue === undefined;
}

/** Task-center label for a sync, distinguishing the recovery variants. */
function syncTaskLabel(options?: SyncOptions): string {
    if (options?.forceRebuild) return MESSAGES.COMMAND_SYNC_REBUILD;
    if (options?.retrySkipped) return MESSAGES.COMMAND_SYNC_RETRY_SKIPPED;
    return MESSAGES.COMMAND_SYNC;
}

function countRecentByStatus(completed: readonly TaskEntry[], status: TaskEntry["status"]): number {
    const now = Date.now();
    return completed.filter(
        (t) => t.status === status && t.completedAt !== null && now - t.completedAt < TASK_FLASH_WINDOW_MS,
    ).length;
}

/**
 * Tracks combined file-level + intra-file progress for sync/add streams.
 *
 * Server emits FILE_START per file with `current_file/total_files`, plus
 * EXTRACT (pages within a file) and EMBED (chunks within a file). We split
 * each file's work budget 50/50 between extract and embed so the bar advances
 * smoothly instead of snapping to file boundaries.
 */
export class FileProgressTracker {
    private totalFiles = 1;
    private currentFile = 0;
    private extractFraction = 0;
    private embedFraction = 0;

    startFile(current: number, total: number): void {
        this.currentFile = current;
        this.totalFiles = Math.max(1, total);
        this.extractFraction = 0;
        this.embedFraction = 0;
    }

    completeFile(current: number, total: number): void {
        this.currentFile = current + 1;
        this.totalFiles = Math.max(1, total);
        this.extractFraction = 0;
        this.embedFraction = 0;
    }

    setExtractFraction(page: number, totalPages: number): void {
        if (totalPages <= 0) return;
        this.extractFraction = Math.max(0, Math.min(1, page / totalPages));
    }

    setEmbedFraction(chunk: number, totalChunks: number): void {
        if (totalChunks <= 0) return;
        this.embedFraction = Math.max(0, Math.min(1, chunk / totalChunks));
    }

    percent(): number {
        const intra = this.extractFraction * 0.5 + this.embedFraction * 0.5;
        const filesDone = Math.max(0, this.currentFile - 1);
        const pct = ((filesDone + intra) / this.totalFiles) * 100;
        return Math.max(0, Math.min(100, Math.round(pct)));
    }
}

const stringList = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : []);

const EMPTY_SYNC: SyncDone = {
    added: [],
    updated: [],
    removed: [],
    unchanged: 0,
    failed: [],
    skipped: [],
    held_out: [],
    index_mismatch: null,
    skip_records_error: null,
};

function ocrStartDetail(data: unknown): string | null {
    const d = (data ?? {}) as { file?: unknown; total_pages?: unknown };
    if (typeof d.file !== "string" || !d.file) return null;
    if (typeof d.total_pages !== "number" || !(d.total_pages > 0)) return null;
    return MESSAGES.STATUS_TASK_OCR.replace("{file}", d.file).replace("{total}", String(d.total_pages));
}

export function parseAddDoneEvent(data: unknown): AddDone | null {
    if (!data || typeof data !== "object") return null;
    const obj = data as Record<string, unknown>;
    // The add outcomes sit on the envelope beside `sync`, never inside it.
    const outcomes = {
        tracked: stringList(obj.tracked),
        name_taken: stringList(obj.name_taken),
        overlapping: stringList(obj.overlapping),
        errors: stringList(obj.errors),
        absorbed: stringList(obj.absorbed),
        already_ingesting: stringList(obj.already_ingesting),
    };
    const sync = obj.sync && typeof obj.sync === "object" ? (obj.sync as Record<string, unknown>) : obj;
    // The server sends no `sync` when nothing reached the corpus.
    const leftOut = [outcomes.name_taken, outcomes.overlapping, outcomes.errors, outcomes.already_ingesting];
    const done = coerceSyncDone(sync) ?? (leftOut.some((names) => names.length > 0) ? EMPTY_SYNC : null);
    return done === null ? null : { ...done, ...outcomes };
}

function coerceSyncDone(obj: Record<string, unknown>): SyncDone | null {
    if (!Array.isArray(obj.added) || !Array.isArray(obj.updated)) return null;
    return {
        added: obj.added as string[],
        updated: obj.updated as string[],
        removed: Array.isArray(obj.removed) ? (obj.removed as string[]) : [],
        unchanged: typeof obj.unchanged === "number" ? obj.unchanged : 0,
        failed: Array.isArray(obj.failed) ? (obj.failed as string[]) : [],
        skipped: Array.isArray(obj.skipped) ? (obj.skipped as string[]) : [],
        held_out: Array.isArray(obj.held_out) ? (obj.held_out as SkippedSource[]) : [],
        index_mismatch: (obj.index_mismatch as IndexMismatch | null | undefined) ?? null,
        skip_records_error:
            typeof obj.skip_records_error === "string" && obj.skip_records_error ? obj.skip_records_error : null,
    };
}

type UploadPayload = { name: string; data: ArrayBuffer };

/** Drop audio and video files before an upload: no server reads them. */
export function dropRefusedUploads(files: UploadPayload[]): { kept: UploadPayload[]; leftOut: number } {
    const kept = files.filter((f) => {
        const name = basename(f.name);
        const dot = name.lastIndexOf(".");
        return dot <= 0 || !UPLOAD_REFUSED_EXTENSIONS.includes(name.slice(dot).toLowerCase());
    });
    return { kept, leftOut: files.length - kept.length };
}

/** Split uploads into batches that stay under the server's per-request file
 *  count and body-size limits. A lone file over the byte budget still gets its
 *  own batch (the server rejects only if it also exceeds its hard cap). */
export function batchUploads(files: UploadPayload[]): UploadPayload[][] {
    const batches: UploadPayload[][] = [];
    let current: UploadPayload[] = [];
    let bytes = 0;
    for (const file of files) {
        const size = file.data.byteLength;
        if (current.length > 0 && (current.length >= UPLOAD_BATCH_MAX_FILES || bytes + size > UPLOAD_BATCH_MAX_BYTES)) {
            batches.push(current);
            current = [];
            bytes = 0;
        }
        current.push(file);
        bytes += size;
    }
    if (current.length > 0) batches.push(current);
    return batches;
}

/** Progress for a settings-driven install/update: a phase line plus a percent when known. */
export type ServerDownloadProgressHandler = (msg: string, percent?: number) => void;

/** "Downloading... 45% (128 MB of 283 MB)", or bytes-only when the server sends no length. */
function downloadMessage(progress: DownloadProgress): string {
    if (progress.done === 0) return MESSAGES.STATUS_DOWNLOAD_STARTING;
    const received = formatDiskSize(progress.done);
    const percent = downloadPercent(progress);
    if (percent === undefined || progress.total === null) return MESSAGES.STATUS_DOWNLOAD_RECEIVED(received);
    return MESSAGES.STATUS_DOWNLOAD_PROGRESS(percent, received, formatDiskSize(progress.total));
}

/** The status bar is narrow: percent only, with the byte detail left to Settings. */
function downloadStatusBar(progress: DownloadProgress): string {
    if (progress.done === 0) return `lilbee: ${MESSAGES.STATUS_DOWNLOAD_STARTING}`;
    const percent = downloadPercent(progress);
    if (percent === undefined) return MESSAGES.STATUS_DOWNLOADING;
    return MESSAGES.STATUS_DOWNLOADING_PERCENT(percent);
}

/** Percent for a progress bar; undefined until bytes arrive, so the bar stays indeterminate while the transfer opens. */
function downloadPercent(progress: DownloadProgress): number | undefined {
    if (progress.done === 0) return undefined;
    return percentOfBytes(progress.done, progress.total);
}

/** ragSystemPrompt/generalSystemPrompt, dropped from LilbeeSettings; may still be in an older data.json. */
interface LegacyPromptSettings {
    ragSystemPrompt?: string;
    generalSystemPrompt?: string;
}

export default class LilbeePlugin extends Plugin {
    settings: LilbeeSettings = { ...DEFAULT_SETTINGS };
    private settingTab: LilbeeSettingTab | null = null;
    private updateRibbonIconEl: HTMLElement | null = null;
    api: LilbeeClient = new LilbeeClient("");
    activeModel = "";
    statusBarEl: HTMLElement | null = null;
    syncPillEl: HTMLElement | null = null;
    chatRibbonIconEl: HTMLElement | null = null;
    serverManager: ServerManager | null = null;
    journal = new ErrorJournal();
    vaultRegistry: VaultRegistry | null = null;
    vaultId = "";
    syncController: AbortController | null = null;
    /** An automatic sync requested while another ran; the running one carries it. */
    private deferredSync: { options?: SyncOptions } | null = null;
    private pendingSyncCount = 0;
    private pendingHintTimeout: number | null = null;
    private previousServerMode: ServerMode = SERVER_MODE.MANAGED;
    /** Compared in `saveSettings()` so an unrelated save doesn't re-request the
     *  server's health. Kept in sync with `previousServerMode` by `recordServerBaseline()`. */
    private previousServerUrl: string | null = null;
    private startingServer = false;
    private serverStartFailed = false;
    private unloaded = false;

    /** True once onunload ran; UI that outlives the instance must stop reporting. */
    isUnloaded(): boolean {
        return this.unloaded;
    }
    // Guards chat-leaf creation against re-entrant duplicate tabs while setViewState is in flight (issue #169).
    private openingChatLeaf = false;
    // Same re-entrancy guard for the placement view's main-area tab and beside-chat split.
    private openingPlacementLeaf = false;
    taskQueue: TaskQueue = new TaskQueue();
    /** Paths whose most-recent add failed — retry skips the reindex confirm. */
    private failedAddPaths = new Set<string>();
    get wikiEnabled(): boolean {
        return this.settings.wikiEnabled;
    }
    /** True while the setup wizard owns the screen; nothing else may take the foreground. */
    setupWizardOpen = false;
    /** Set when agent pairing wanted the screen and the wizard had it. */
    private agentPickerDeferred = false;
    wikiPageCount = 0;
    wikiDraftCount = 0;
    wikiSync: WikiSync | null = null;
    private healthProbeHandle: number | null = null;
    private serverUnreachable = false;
    // True when the server is up but the chat role is still cold-loading (from /api/health).
    private chatStatus: ChatStatus = CHAT_STATUS.READY;
    private chatError: string | null = null;
    /** The library upgrade the last health probe saw running; null once it ends. */
    private libraryUpgrade: LibraryUpgrade | null = null;
    /** Degradations from the last health probe; surfaces read this. */
    healthWarnings: HealthWarning[] = [];
    private warmController: AbortController | null = null;
    // While > 0, probeServerHealth() bails: llama.cpp serializes requests,
    // so /api/health stalls behind the active stream and would falsely flip
    // the status bar to error.
    private chatInFlight = 0;
    // Counts consecutive failed probes against HEALTH_FAILURE_STREAK_THRESHOLD.
    private healthFailureStreak = 0;
    // True once a health probe has validated status "ok". External readiness
    // belongs to the probe, never to a model-list response.
    private healthValidated = false;
    // External-mode server version, refreshed by refreshExternalServerVersion()
    // and the health probe; managed mode reads the recorded install version
    // instead.
    private externalServerVersion = "";
    // Bumped by every request that can write externalServerVersion (a launch/
    // switch refresh or a probe tick), so a response that resolves out of
    // order can tell it was superseded and skip the write. Same shape as
    // ServerManager's startGeneration.
    private externalVersionGeneration = 0;
    // The managed server has reached READY at least once this session. Until
    // it has, a failing health probe means "still coming up", not "error" —
    // so a fresh install / first-run wizard doesn't flash a red error pill
    // while the binary downloads and the server boots.
    private serverEverReady = false;
    /** A prompt data.json carried before the plugin stopped mirroring it; null once migrated. */
    private pendingPromptMigration: { rag: string; general: string } | null = null;
    /** The in-flight migration attempt, so a second `configureApi()` before it resolves joins it
     *  instead of firing a duplicate write. */
    private promptMigrationInFlight: Promise<void> | null = null;

    async onload(): Promise<void> {
        this.registerErrorCapture();
        await this.loadSettings();

        // Dead instances skip unload and leave their pills behind; a reload
        // then stacks another set beside them. Sweep our markers first.
        this.sweepStaleChrome();

        this.statusBarEl = this.addStatusBarItem();
        this.statusBarEl.addClass("lilbee-status-pill", "lilbee-clickable");
        this.statusBarEl.setAttribute("aria-label", MESSAGES.LABEL_STATUSBAR_OPEN_SETTINGS);
        this.statusBarEl.addEventListener("click", () => this.openPluginSettings());

        // A separate, visually distinct sync pill (refresh glyph + count) that
        // only appears when the vault has documents the server hasn't ingested.
        // Keeping it off the main status pill lets the green "running" state
        // stay clean and prominent; this pill is a sync affordance, not a
        // second status icon. Clicking it triggers a sync.
        this.syncPillEl = this.addStatusBarItem();
        this.syncPillEl.addClass("lilbee-sync-pill");
        this.syncPillEl.addClass("lilbee-clickable");
        this.syncPillEl.hide();
        this.syncPillEl.setAttribute("aria-label", MESSAGES.TOOLTIP_PENDING_SYNC_HINT);
        this.syncPillEl.addEventListener("click", () => void this.triggerSync());

        this.chatRibbonIconEl = this.addRibbonIcon("messages-square", MESSAGES.LABEL_RIBBON_OPEN_CHAT, () =>
            this.activateChatView(),
        );
        this.chatRibbonIconEl.addClass("lilbee-ribbon-icon", "lilbee-ribbon-chat");
        // Guard against Obsidian holding stale view registrations from a
        // previous plugin instance that didn't unload cleanly (e.g. an
        // onload that threw before registerView ran, or a disable that
        // skipped its unregister callback). registerView throws on
        // duplicate registration; wrap so the new instance still loads.
        const safeRegisterView = (type: string, factory: (leaf: WorkspaceLeaf) => ItemView): void => {
            try {
                this.registerView(type, factory);
            } catch (err) {
                if (!(err instanceof Error) || !/existing view type/.test(err.message)) throw err;
            }
        };
        safeRegisterView(VIEW_TYPE_CHAT, (leaf) => new ChatView(leaf, this));
        safeRegisterView(VIEW_TYPE_TASKS, (leaf) => new TaskCenterView(leaf, this));
        safeRegisterView(VIEW_TYPE_WIKI, (leaf) => new WikiView(leaf, this));
        safeRegisterView(VIEW_TYPE_MEMORIES, (leaf) => new MemoriesView(leaf, this));
        safeRegisterView(VIEW_TYPE_PLACEMENT, (leaf) => new PlacementView(leaf, this));
        this.settingTab = new LilbeeSettingTab(this.app, this);
        this.addSettingTab(this.settingTab);
        this.taskQueue.onChange(() => this.updateStatusBarFromQueue());
        this.taskQueue.onChange(() => this.schedulePersistHistory());
        // Add/sync/crawl tasks completing is when the server's set of known
        // documents changes, so re-count pending sync then. Vault file events
        // alone miss it: adding a file fires a create event (pill appears),
        // but nothing fires when the ingest finishes (pill would never clear).
        this.taskQueue.onChange(() => this.schedulePendingSyncHint());
        this.registerCommands();
        this.registerProfileCommands();
        this.registerAnalyzeCommands();

        this.registerEvent(
            this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
                menu.addItem((item: MenuItem) => {
                    item.setTitle(MESSAGES.COMMAND_ADD_TO_LILBEE)
                        .setIcon("plus-circle")
                        .onClick(() => this.addToLilbee(file));
                });
            }),
        );

        // On first-ever load (setupCompleted === false), defer server start
        // to the wizard's Server step. Otherwise users see the binary download
        // fire before they've even picked managed vs. external, and the
        // wizard arrives at the Model step against a server that isn't
        // actually ready yet (empty catalog, failed reads).
        if (this.settings.setupCompleted) {
            if (this.settings.serverMode === SERVER_MODE.MANAGED && this.serverUninstalled) {
                // The user removed the server on purpose. Wait to be asked.
                this.showNotInstalledStatus();
            } else if (this.settings.serverMode === SERVER_MODE.MANAGED) {
                void this.ensureManagedConsentThenStart().then((outcome) => {
                    // If the user opts into external mode from the consent modal,
                    // drop them on the plugin's external-server settings.
                    if (outcome.kind === SETUP_OUTCOME.SWITCHED_TO_EXTERNAL) this.openPluginSettings();
                    if (outcome.kind === SETUP_OUTCOME.STARTED) void this.afterManagedStart();
                });
            } else {
                this.configureApi(this.settings.serverUrl);
                this.setStatusConnecting();
                void this.fetchActiveModel();
                void this.warnExternalServerOutdated();
            }
        }

        // A run left part-way records a server but not a finished wizard, so the remaining steps still run.
        if (!this.settings.wizardCompleted) {
            new SetupWizard(this.app, this).open();
        }

        this.registerPendingSyncHintWatchers();
        void this.updatePendingSyncHint();

        this.startHealthProbe();

        // No view is force-opened here: Obsidian restores whatever leaves the
        // user left open. New users get the chat panel once, from the wizard.

        // Defend against duplicate sidebar leaves persisted in workspace.json
        // from prior sessions. activateChatView() is idempotent for one leaf,
        // but Obsidian restores whatever was saved, so a workspace that ended
        // up with two chat panes restores both.
        this.app.workspace.onLayoutReady(() => {
            this.dedupeLilbeeLeaves();
        });
    }

    /** Remove lilbee pills + ribbon icons a dead instance left behind, across every reachable document. */
    private sweepStaleChrome(): void {
        const docs = new Set<Document>();
        if (typeof activeDocument !== "undefined") docs.add(activeDocument);
        if (typeof document !== "undefined") docs.add(document);
        for (const doc of docs) {
            // The first selector catches pills from before the marker class;
            // the second catches everything carrying one.
            doc.querySelectorAll(".status-bar-item.plugin-lilbee").forEach((el) => el.remove());
            doc.querySelectorAll(".lilbee-status-pill, .lilbee-sync-pill, .lilbee-ribbon-icon").forEach((el) =>
                el.remove(),
            );
        }
    }

    /** Collapse multiple lilbee-chat / -tasks / -wiki leaves to one of each. */
    private dedupeLilbeeLeaves(): void {
        for (const type of [VIEW_TYPE_CHAT, VIEW_TYPE_TASKS, VIEW_TYPE_WIKI, VIEW_TYPE_MEMORIES, VIEW_TYPE_PLACEMENT]) {
            const leaves = this.app.workspace.getLeavesOfType(type);
            for (let i = 1; i < leaves.length; i++) leaves[i].detach();
        }
        this.app.workspace.requestSaveLayout?.();
    }

    async startManagedServer(
        onProgress?: ManagedServerProgressHandler,
        allowTakeOver = true,
        signal?: AbortSignal,
    ): Promise<void> {
        if (this.startingServer) return;
        const registry = this.vaultRegistry;
        if (!registry) return;
        if (this.serverUninstalled) {
            this.showNotInstalledStatus();
            return;
        }
        this.startingServer = true;
        this.serverStartFailed = false;

        try {
            const sharedRoot = registry.sharedRoot;
            // Wired before the binary ensure so download failures and early
            // lifecycle lines persist to logs/plugin.log, not just memory.
            this.journal.setLogDir(node.join(registry.resolveDataDir(this.vaultId), LOGS_DIR));

            // A server predating the OS locks cannot refuse our spawn, so scan
            // for a live server another vault started and offer the same
            // take-over the refusal path does — instead of spawning next to it.
            const foreignDataDir = await this.findLiveForeignServer(registry);
            if (foreignDataDir !== null) {
                // Negotiate outside this call's startingServer window.
                window.setTimeout(() => {
                    void this.negotiateTakeOver(registry, onProgress, allowTakeOver, foreignDataDir, signal);
                }, 0);
                return;
            }

            const binary = new ServerBinary(sharedBinDir(sharedRoot));
            const installed = await this.ensureBinaryWithUi(binary, onProgress, signal);
            if (installed === null) return;
            this.recordDownloadedBinary(installed);
            // A spawn after unload would leak a server no plugin instance tracks.
            if (this.unloaded) return;

            try {
                this.serverManager = this.buildServerManager(installed.path, registry, sharedRoot);
                this.updateStatusBar(MESSAGES.STATUS_STARTING, DOT_STATE.PRIMARY);
                this.setStatusClass("lilbee-status-starting");
                onProgress?.({ phase: MANAGED_PHASE.STARTING, message: MESSAGES.STATUS_STARTING_SERVER });
                await this.serverManager.start();
                this.reconcileRecordedVersion();
                this.configureApi(this.serverManager.serverUrl);
                void this.fetchActiveModel();
                void this.configureManagedStorage();
                void this.runAgentBoot();
                this.recordReadyState();
                onProgress?.({ phase: MANAGED_PHASE.READY, message: "" });
            } catch (err) {
                if (err instanceof ScopeHeldError) {
                    this.serverManager = null;
                    // Recurse outside this call's startingServer window.
                    window.setTimeout(() => {
                        void this.negotiateTakeOver(registry, onProgress, allowTakeOver, null, signal);
                    }, 0);
                    return;
                }
                this.showError("failed to start server", err);
                onProgress?.({ phase: MANAGED_PHASE.ERROR, message: errorMessage(err, String(err)) });
            }
        } finally {
            this.startingServer = false;
        }
    }

    /**
     * Another vault's server holds the shared root — found by a refused spawn
     * (*knownOwnerDataDir* null, owner read from the scope sidecar) or by the
     * pre-spawn scan for servers predating the locks. Ask the user, ask that
     * server to exit over its API, then start again — the server-side lock
     * grace rides out the handoff. One round only: a second refusal lands in
     * the quiet "serving another vault" state instead of a loop.
     */
    private async negotiateTakeOver(
        registry: VaultRegistry,
        onProgress?: ManagedServerProgressHandler,
        allowTakeOver = true,
        knownOwnerDataDir: string | null = null,
        signal?: AbortSignal,
    ): Promise<void> {
        const owner: { dataDir: string; pid: number | null } | null = knownOwnerDataDir
            ? { dataDir: knownOwnerDataDir, pid: null }
            : readScopeOwner(registry.sharedRoot);
        const ownerName = owner ? await this.resolveOwnerName(owner.dataDir) : MESSAGES.LABEL_UNKNOWN_VAULT;
        if (owner) {
            this.updateStatusBar(MESSAGES.STATUS_LOCKED_BY_OTHER(ownerName), DOT_STATE.MUTED);
            this.setStatusClass("lilbee-status-muted");
        }
        if (!allowTakeOver) {
            this.updateStatusBar(MESSAGES.STATUS_LOCKED_BY_OTHER(ownerName), DOT_STATE.MUTED);
            onProgress?.({
                phase: MANAGED_PHASE.ERROR,
                message: MESSAGES.NOTICE_TAKE_OVER_DECLINED(ownerName),
            });
            return;
        }
        const takeOver = await this.confirmTakeOver(ownerName);
        if (!takeOver) {
            this.journal.lifecycle(`take-over of the shared root declined (owner: ${ownerName})`);
            new Notice(MESSAGES.NOTICE_TAKE_OVER_DECLINED(ownerName));
            this.updateStatusBar(MESSAGES.STATUS_LOCKED_BY_OTHER(ownerName), DOT_STATE.MUTED);
            onProgress?.({
                phase: MANAGED_PHASE.ERROR,
                message: MESSAGES.NOTICE_TAKE_OVER_DECLINED(ownerName),
            });
            return;
        }
        this.journal.lifecycle(
            `take-over accepted: asking the server of ${ownerName}${owner?.pid != null ? ` (pid ${owner.pid})` : ""} to exit`,
        );
        if (owner && !(await askServerToExit(owner.dataDir, TAKE_OVER_SHUTDOWN_TIMEOUT_MS))) {
            this.journal.lifecycle(`take-over failed: the server of ${ownerName} did not stop when asked`);
            new Notice(MESSAGES.NOTICE_TAKE_OVER_TIMEOUT);
            this.updateStatusBar(MESSAGES.STATUS_LOCKED_BY_OTHER(ownerName), DOT_STATE.MUTED);
            return;
        }
        this.journal.lifecycle(`take-over complete: the server of ${ownerName} is gone; starting ours`);
        new Notice(MESSAGES.NOTICE_TAKE_OVER_SUCCESS(ownerName));
        await this.startManagedServer(onProgress, false, signal);
    }

    /**
     * After a spawn, make the recorded version match what the binary reported.
     * A wrong record would otherwise make adoption replace our own healthy
     * server on every plugin reload. Never reconciled from an adopted server:
     * its version may be the stale one a later start is meant to replace.
     */
    private reconcileRecordedVersion(): void {
        const sm = this.serverManager;
        if (!sm || sm.isAdopted || !sm.spawnedVersion) return;
        const reported = sm.spawnedVersion.replace(/^v/, "");
        const recorded = this.getSharedLilbeeVersion();
        if (recorded.replace(/^v/, "") === reported) return;
        this.setSharedLilbeeVersion(`v${reported}`);
        this.journal.lifecycle(
            `recorded server version corrected to v${reported}${recorded ? ` (was ${recorded})` : ""}`,
        );
    }

    /** Data dir of a live server another vault started, or null. Our own live server is the adopt path, not a foreigner. */
    private async findLiveForeignServer(registry: VaultRegistry): Promise<string | null> {
        const ourDataDir = registry.resolveDataDir(this.vaultId);
        if (await serverIsLive(ourDataDir)) return null;
        const others = registry.list().map((e) => registry.resolveDataDir(e.id));
        const foreign = others.filter((dataDir) => dataDir !== ourDataDir);
        const live = await Promise.all(
            foreign.map(async (dataDir) => ((await serverIsLive(dataDir)) ? dataDir : null)),
        );
        return live.find((dataDir) => dataDir !== null) ?? null;
    }

    /** Display name of the registered vault whose server serves *dataDir*. */
    private lookupVaultNameByDataDir(dataDir: string): string {
        const registry = this.vaultRegistry;
        const entry = registry?.list().find((e) => registry.resolveDataDir(e.id) === dataDir);
        return entry?.displayName ?? MESSAGES.LABEL_UNKNOWN_VAULT;
    }

    /** Poll the registry for the owner vault's display name for up to two seconds. */
    private resolveOwnerName(dataDir: string): Promise<string> {
        const deadline = Date.now() + 2000;
        return new Promise((resolve) => {
            const poll = () => {
                const name = this.lookupVaultNameByDataDir(dataDir);
                if (name !== MESSAGES.LABEL_UNKNOWN_VAULT || Date.now() >= deadline) {
                    resolve(name);
                    return;
                }
                window.setTimeout(poll, 100);
            };
            poll();
        });
    }

    /** If another vault owns the shared root, show "serving <vault>" and return true. */
    private refreshLockedByOtherStatus(): boolean {
        const registry = this.vaultRegistry;
        if (!registry) return false;
        const owner = readScopeOwner(registry.sharedRoot);
        if (owner === null) return false;
        const ourDataDir = registry.resolveDataDir(this.vaultId);
        if (owner.dataDir === ourDataDir) return false;
        const ownerName = this.lookupVaultNameByDataDir(owner.dataDir);
        this.updateStatusBar(MESSAGES.STATUS_LOCKED_BY_OTHER(ownerName), DOT_STATE.MUTED);
        this.setStatusClass("lilbee-status-muted");
        return true;
    }

    /**
     * Gate run before a first-time managed binary download. When the binary is
     * already present we start straight away; otherwise we ask for consent and
     * route on the user's choice (download / switch-to-external / cancel).
     */
    async ensureManagedConsentThenStart(
        onProgress?: ManagedServerProgressHandler,
        signal?: AbortSignal,
    ): Promise<SetupOutcome> {
        const registry = this.vaultRegistry;
        if (!registry) return { kind: SETUP_OUTCOME.CANCELED };

        const binDir = sharedBinDir(registry.sharedRoot);
        const binaryPresent = new ServerBinary(binDir).installed() !== null;
        if (binaryPresent && !this.serverUninstalled) {
            // True up the baseline before starting, the way the branches below do.
            this.recordServerBaseline();
            await this.startManagedServer(onProgress, true, signal);
            return { kind: SETUP_OUTCOME.STARTED, mode: SERVER_MODE.MANAGED };
        }

        // The gate owns the server lifecycle for each outcome, so it persists
        // directly via persistAll() rather than saveSettings() — the latter
        // would fire its own startManagedServer on a mode switch and race ours.
        const result = await new ManagedConsentModal(this.app, this.settings.includeDevBuilds, binDir).openConsent();
        if (result.kind === MANAGED_CONSENT_RESULT.DOWNLOAD) {
            this.settings.serverMode = SERVER_MODE.MANAGED;
            this.recordServerBaseline();
            await this.persistAll();
            this.setServerUninstalled(false);
            await this.startManagedServer(onProgress, true, signal);
            return { kind: SETUP_OUTCOME.STARTED, mode: SERVER_MODE.MANAGED };
        }
        if (result.kind === MANAGED_CONSENT_RESULT.EXTERNAL) {
            this.settings.serverMode = SERVER_MODE.EXTERNAL;
            this.recordServerBaseline();
            await this.persistAll();
            this.configureApi(this.settings.serverUrl);
            void this.refreshExternalServerVersion();
            this.setStatusReady();
            new Notice(MESSAGES.NOTICE_SWITCHED_TO_EXTERNAL);
            // Navigation to the external server settings is the caller's job:
            // onload opens the plugin Settings tab; the wizard reveals its own
            // inline URL/token fields. The gate itself never leaves the app.
            return { kind: SETUP_OUTCOME.SWITCHED_TO_EXTERNAL };
        }
        new Notice(MESSAGES.NOTICE_SERVER_DOWNLOAD_CANCELED);
        return { kind: SETUP_OUTCOME.CANCELED };
    }

    private buildServerManager(binaryPath: string, registry: VaultRegistry, sharedRoot: string): ServerManager {
        return new ServerManager({
            binaryPath,
            dataDir: registry.resolveDataDir(this.vaultId),
            sharedRoot,
            modelsDir: sharedModelsDir(sharedRoot),
            installedVersion: this.getSharedLilbeeVersion(),
            onStateChange: (state) => this.handleServerStateChange(state),
            onRestartsExhausted: (output: string) => {
                if (this.serverStartFailed) return;
                console.error(`[lilbee] server crashed; output:\n${output}`);
                this.journal.record("server-crash", MESSAGES.ERROR_SERVER_CRASHED, output || undefined);
                const detail = output ? `\n${output.split("\n").slice(-5).join("\n")}` : "";
                const notice = new Notice(`${MESSAGES.ERROR_SERVER_CRASHED}${detail}`, NOTICE_PERMANENT);
                this.attachExportLink(notice);
            },
            onScopeHeld: () => {
                // Another vault took the root while this server was down. The
                // restart path has no take-over of its own, so route it into the
                // same negotiation a first start uses instead of dying silently.
                const registry = this.vaultRegistry;
                if (!registry) return;
                this.serverManager = null;
                void this.negotiateTakeOver(registry);
            },
            onShutdownFailure: (err: Error) => {
                new Notice(`${MESSAGES.ERROR_SERVER_SHUTDOWN_FAILED}: ${err.message}`);
            },
            onJournal: (message: string) => this.journal.lifecycle(message),
        });
    }

    private async confirmTakeOver(ownerName: string): Promise<boolean> {
        const modal = new ConfirmModal(this.app, MESSAGES.CONFIRM_TAKE_OVER(ownerName));
        modal.open();
        return modal.result;
    }

    /** Aborts the in-flight server download, if any. Set while a download runs. */
    private downloadController: AbortController | null = null;

    /** The controller for one download. A caller's signal aborts it too, so the caller owns the download it asked for. */
    private startDownloadController(signal?: AbortSignal): AbortController {
        const controller = new AbortController();
        // A listener never fires for a signal that aborted before this point, so read it as well.
        signal?.addEventListener("abort", () => controller.abort(), { once: true });
        if (signal?.aborted) controller.abort();
        this.downloadController = controller;
        return controller;
    }

    private finishDownload(): void {
        this.downloadController = null;
    }

    /** True while a server binary is downloading, so the UI can offer to stop it. */
    isDownloadingServer(): boolean {
        return this.downloadController !== null;
    }

    /** Stop an in-flight server download. The partial file is discarded; any installed binary stays. */
    cancelServerDownload(): void {
        this.downloadController?.abort();
    }

    private async ensureBinaryWithUi(
        binary: ServerBinary,
        onProgress?: ManagedServerProgressHandler,
        signal?: AbortSignal,
    ): Promise<EnsureResult | null> {
        const missing = binary.installed() === null;
        if (missing) {
            this.updateStatusBar(MESSAGES.STATUS_DOWNLOADING, DOT_STATE.PRIMARY);
            this.setStatusClass("lilbee-status-downloading");
            onProgress?.({ phase: MANAGED_PHASE.DOWNLOADING, message: MESSAGES.STATUS_DOWNLOADING });
            this.updateStatusBar(`lilbee: ${MESSAGES.STATUS_FETCHING_RELEASE}`, DOT_STATE.PRIMARY);
            onProgress?.({ phase: MANAGED_PHASE.DOWNLOADING, message: MESSAGES.STATUS_FETCHING_RELEASE });
        }
        const ensure = (release: string | undefined, controller: AbortController): Promise<EnsureResult> =>
            binary.ensure({
                includeDev: this.settings.includeDevBuilds,
                release,
                onProgress: (progress) => {
                    this.updateStatusBar(downloadStatusBar(progress), DOT_STATE.PRIMARY);
                    onProgress?.({
                        phase: MANAGED_PHASE.DOWNLOADING,
                        message: downloadMessage(progress),
                        percent: downloadPercent(progress),
                    });
                },
                onQuarantineFailed: () => this.showGatekeeperHelp(),
                signal: controller.signal,
            });
        try {
            const downloaded = missing ? await this.downloadNewestBinary(ensure, signal) : null;
            const installed = downloaded ?? (await ensure(undefined, this.startDownloadController(signal)));
            this.finishDownload();
            this.setStatusClass(null);
            return installed;
        } catch (err) {
            this.finishDownload();
            // Unloading aborted it, and the UI it would report to is gone.
            if (this.unloaded) return null;
            this.setStatusClass(null);
            // Cancelling is a choice, not a failure: say so plainly and skip the error journal.
            if (isDownloadCanceled(err)) {
                new Notice(MESSAGES.NOTICE_DOWNLOAD_CANCELED);
                this.updateStatusBar(MESSAGES.STATUS_NOT_INSTALLED, DOT_STATE.MUTED, false);
            } else {
                this.showError("failed to download server", err);
            }
            onProgress?.({ phase: MANAGED_PHASE.ERROR, message: errorMessage(err, String(err)) });
            return null;
        }
    }

    /** First run: download the newest release as the one binary install in flight. While another
     *  install runs, wait for it instead and return null. */
    private async downloadNewestBinary(
        ensure: (release: string, controller: AbortController) => Promise<EnsureResult>,
        signal?: AbortSignal,
    ): Promise<EnsureResult | null> {
        const running = this.binaryInstall;
        if (running) {
            await running.done;
            return null;
        }
        const controller = this.startDownloadController(signal);
        const tag = getLatestRelease(this.settings.includeDevBuilds).then((release) => release.tag);
        return this.claimBinaryInstall(tag, async () => ensure(await tag, controller));
    }

    /** Tell the user how to allow the unsigned server when macOS Gatekeeper blocks it. */
    private showGatekeeperHelp(): void {
        new GatekeeperModal(this.app).open();
    }

    /** Remember which release and build a download installed; best-effort, the server runs either way. */
    private recordDownloadedBinary(installed: EnsureResult): void {
        if (installed.source !== ENSURE_SOURCE.DOWNLOAD) return;
        try {
            this.recordInstalledBinary(installed);
        } catch (err) {
            this.journal.lifecycle(`could not record the downloaded server version: ${errorMessage(err, String(err))}`);
        }
    }

    /** Record the release, the build, and the probe that chose it in the shared config. */
    private recordInstalledBinary(installed: EnsureResult): void {
        this.setSharedLilbeeVersion(installed.release);
        this.setSharedLilbeeVariant(installed.variant, installed.detection);
        if (installed.detection)
            this.journalGpuDetection("gpu detection at install", installed.variant, installed.detection);
    }

    /** Persist the registry entry once the server is up. */
    private recordReadyState(): void {
        const sm = this.serverManager;
        const registry = this.vaultRegistry;
        if (!sm || !registry) return;
        const now = Date.now();
        const existing = registry.get(this.vaultId);
        registry.upsert({
            id: this.vaultId,
            displayName: existing?.displayName ?? this.getVaultDisplayName(),
            dataDir: sm.dataDir,
            obsidianVaultPath: this.getVaultBasePath(),
            addedAt: existing?.addedAt ?? now,
            lastActiveAt: now,
        });
    }

    /** Wiring state for the settings status line; the token it wrote dies with the server. */
    lastAgentWrite: AgentWireOutcome | null = null;

    private agentWiring(): AgentWiring {
        return new AgentWiring(this.app, this.api);
    }

    /**
     * Rewrite the paired agent's config, then offer the picker if nothing is
     * paired yet. Started with `void` during boot, so it absorbs its own
     * failures rather than surfacing as an unhandled rejection.
     */
    private async runAgentBoot(): Promise<void> {
        try {
            const { agent, keepConfigFresh } = this.settings.agentIntegration;
            if (agent !== AGENT_SELECTION.NONE) {
                if (keepConfigFresh) await this.applyAgentWiring(agent, { silent: true });
                return;
            }
            await this.maybeShowAgentPicker();
        } catch (err) {
            this.journal.lifecycle(`agent integration failed: ${errorMessage(err, String(err))}`);
        }
    }

    /**
     * Fetch *client*'s config and write it into the vault. A boot refresh passes
     * `silent` so a healthy rewrite says nothing; failures always surface.
     */
    async applyAgentWiring(client: AgentClient, opts?: { silent?: boolean }): Promise<void> {
        const result = await this.agentWiring().apply(client);
        if (result.isErr()) {
            new Notice(MESSAGES.NOTICE_AGENT_CONFIG_FAILED(errorMessage(result.error, String(result.error))));
            return;
        }
        this.lastAgentWrite = result.value;
        if (!opts?.silent) {
            const label = AGENT_LABELS[client];
            new Notice(
                result.value.path === null
                    ? MESSAGES.NOTICE_AGENT_CONNECTED_GLOBAL(label)
                    : MESSAGES.NOTICE_AGENT_CONNECTED(label),
            );
        }
        if (result.value.claudian === CLAUDIAN_OUTCOME.WRITTEN && isClaudianLoaded(this.app)) {
            this.offerClaudianReload();
        }
        this.refreshSettingsTab();
    }

    /** Claudian caches its data file at load, so a change only lands after a reload. */
    private offerClaudianReload(): void {
        this.offerAction(
            MESSAGES.NOTICE_CLAUDIAN_UPDATED,
            MESSAGES.BUTTON_RELOAD_CLAUDIAN,
            () => void reloadClaudian(this.app),
        );
    }

    /** A notice that stays up until the user takes its action or dismisses it. */
    private offerAction(message: string, label: string, act: () => void): void {
        const notice = new Notice(message, NOTICE_PERMANENT);
        const link = notice.messageEl.createEl("a", { text: label });
        link.addEventListener("click", () => {
            notice.hide();
            act();
        });
    }

    /** Offer the picker the first time lilbee sees an agent CLI on this machine. */
    private async maybeShowAgentPicker(): Promise<void> {
        if (this.settings.agentIntegration.pickerShown) return;
        // Deferred, not dropped: the wizard re-offers pairing on close.
        if (this.setupWizardOpen) {
            this.agentPickerDeferred = true;
            return;
        }
        const index = await this.api.getAgentConfigIndex();
        if (index.isErr()) return;
        const detections = index.value.clients;
        if (!detections.some((d) => d.cli_detected)) return;
        if (this.unloaded) return;

        const modal = new AgentPickerModal(this.app, detections, isClaudianInstalled(this.app));
        const choice = await modal.openPicker();
        if (choice.kind === AGENT_PICKER_RESULT.DISMISS) {
            this.settings.agentIntegration.pickerShown = true;
            await this.persistAgentIntegration();
            return;
        }
        // Connecting answers the question; `remember` decides only whether the selection is kept.
        this.settings.agentIntegration.pickerShown = true;
        if (choice.remember) this.settings.agentIntegration.agent = choice.client;
        await this.persistAgentIntegration();
        await this.applyAgentWiring(choice.client);
    }

    /** Offer the agent pairing the setup wizard pushed aside, now that it has the screen back. */
    async resumeDeferredAgentPicker(): Promise<void> {
        if (!this.agentPickerDeferred) return;
        this.agentPickerDeferred = false;
        await this.runAgentBoot();
    }

    /** Agent settings never change the server mode, so they skip saveSettings' restart logic. */
    async persistAgentIntegration(): Promise<void> {
        await this.persistAll();
        this.refreshSettingsTab();
    }

    /** This vault's server data directory, or null before the registry loads. */
    private ownDataDir(): string | null {
        const registry = this.vaultRegistry;
        return registry ? registry.resolveDataDir(this.vaultId) : null;
    }

    /** Where the managed server keeps content when it is not stored in the vault. */
    private serverOwnedDocumentsDir(): string | null {
        const dataDir = this.ownDataDir();
        return dataDir === null ? null : node.join(dataDir, "documents");
    }

    /** Tell the managed server where to keep content: under the vault, or in its own data dir. */
    async configureManagedStorage(): Promise<void> {
        if (this.settings.serverMode !== SERVER_MODE.MANAGED) return;
        const target = this.wantedStorageLayout();
        if (target === null) return;
        if (this.alreadyRefusedStorage(target)) {
            this.journal.lifecycle("storage move skipped: the server already refused this layout");
            return;
        }
        if (await this.serverStorageMatches(target)) return;
        await this.sendStorageMove(target);
    }

    /** The layout the plugin wants, or null while the data dir is unknown. */
    private wantedStorageLayout(): StorageMoveTarget | null {
        // Opting out names the data dir explicitly; the server has no reset for documents_dir.
        const storeInVault = this.settings.storeContentInVault;
        const vaultBase = this.getVaultBasePath();
        const documentsDir = storeInVault ? `${vaultBase}/lilbee` : this.serverOwnedDocumentsDir();
        if (documentsDir === null) return null;
        return { documentsDir, vaultBase: storeInVault ? vaultBase : null };
    }

    /** True when the server already refused this exact layout. */
    private alreadyRefusedStorage(target: StorageMoveTarget): boolean {
        const refused = this.settings.rejectedStorageMove;
        return (
            refused !== null && refused.documentsDir === target.documentsDir && refused.vaultBase === target.vaultBase
        );
    }

    /** True when the server already has this layout. An unreadable config counts as a match. */
    private async serverStorageMatches(target: StorageMoveTarget): Promise<boolean> {
        let current: Record<string, unknown>;
        try {
            current = await this.api.config();
        } catch {
            new Notice(MESSAGES.ERROR_STORAGE_CHECK_FAILED, NOTICE_ERROR_DURATION_MS);
            return true;
        }
        const currentDocs = typeof current.documents_dir === "string" ? current.documents_dir : "";
        const currentVault = typeof current.vault_base === "string" ? current.vault_base : null;
        return currentDocs === target.documentsDir && currentVault === target.vaultBase;
    }

    /** Move the server's storage, clearing any remembered refusal once it lands. */
    private async sendStorageMove(target: StorageMoveTarget): Promise<void> {
        const notice = new Notice(MESSAGES.NOTICE_STORAGE_REORGANIZING, NOTICE_PERMANENT);
        try {
            await applyConfig(this, {
                documents_dir: target.documentsDir,
                vault_base: target.vaultBase,
            });
            notice.hide();
            this.settings.rejectedStorageMove = null;
            await this.persistAll();
            new Notice(MESSAGES.NOTICE_STORAGE_REORGANIZED);
        } catch (err) {
            notice.hide();
            await this.reportStorageMoveFailure(target, err);
        }
    }

    /** Say why a move failed, and remember a layout the server itself refused. */
    private async reportStorageMoveFailure(target: StorageMoveTarget, err: unknown): Promise<void> {
        // Only a 4xx is a refusal; a 5xx or an unanswered request is retried next start.
        const message = errorMessage(err, String(err));
        const answered = hasStatusLine(err);
        const refused = isClientError(err);
        if (refused) {
            this.settings.rejectedStorageMove = target;
            await this.persistAll();
        }

        // A status line is not a reason: show the server's detail when it answered.
        const reason = answered ? extractServerErrorDetail(message) : message;
        const dataDir = this.ownDataDir();
        const logPath = dataDir === null ? null : node.join(dataDir, LOGS_DIR, LOG_FILE.SERVER);
        new Notice(MESSAGES.NOTICE_STORAGE_REORGANIZE_FAILED(reason, logPath, !refused), NOTICE_ERROR_DURATION_MS);
        console.error("[lilbee] storage reorganisation failed", err);
    }

    /** True when the shared bin dir holds a server binary this vault can run. */
    isServerInstalled(): boolean {
        const registry = this.vaultRegistry;
        if (!registry) return false;
        return new ServerBinary(sharedBinDir(registry.sharedRoot)).installed() !== null;
    }

    /** Size what an uninstall would delete, so the confirmation can list it. */
    planServerUninstall(): UninstallPlan | null {
        const registry = this.vaultRegistry;
        if (!registry) return null;
        return planUninstall(registry.sharedRoot, registry.resolveDataDir(this.vaultId));
    }

    /**
     * Delete the server binary, the shared models, and this vault's index, then
     * remember the choice so no later launch downloads the server again.
     * Returns the bytes freed. Vault documents are never touched.
     */
    async uninstallServer(plan: UninstallPlan): Promise<number> {
        const registry = this.vaultRegistry;
        if (!registry) return 0;

        // The binary and the models are shared. Deleting them under another
        // vault's running server would break it mid-query.
        const owner = readScopeOwner(registry.sharedRoot);
        const ownDataDir = registry.resolveDataDir(this.vaultId);
        if (owner !== null && owner.dataDir !== ownDataDir) {
            throw new Error(MESSAGES.ERROR_UNINSTALL_SERVER_IN_USE(this.lookupVaultNameByDataDir(owner.dataDir)));
        }

        await this.serverManager?.stop();
        this.serverManager = null;
        // A server orphaned by a crashed Obsidian still writes to the data dir;
        // ask it to exit before deleting the tree out from under it.
        if (owner !== null) await askServerToExit(owner.dataDir, TAKE_OVER_SHUTDOWN_TIMEOUT_MS);

        await executeUninstall(plan, registry.sharedRoot, ownDataDir);

        registry.saveConfig({
            ...registry.loadConfig(),
            lilbeeVersion: "",
            lilbeeVariant: "",
            lilbeeDetection: null,
            serverAutoUpdate: true,
            serverUninstalled: true,
        });
        this.serverUninstalled = true;
        this.serverEverReady = false;
        this.serverUnreachable = false;
        this.showNotInstalledStatus();
        return plan.totalBytes;
    }

    /** Download *release* and start it, clearing an earlier uninstall. */
    async installServer(release: ReleaseInfo, onProgress?: ServerDownloadProgressHandler): Promise<void> {
        this.setServerUninstalled(false);
        await this.updateServer(release, onProgress);
    }

    private showNotInstalledStatus(): void {
        this.updateStatusBar(MESSAGES.STATUS_NOT_INSTALLED, DOT_STATE.MUTED, false);
        this.setStatusClass(null);
    }

    /** Journal which build the GPU probe chose and why. */
    private journalGpuDetection(context: string, variant: ServerVariant, detection: GpuDetection): void {
        this.journal.lifecycle(
            `${context}: ${MESSAGES.LABEL_SERVER_BUILD(variant)} build. ` + MESSAGES.DESC_GPU_DETECTION(detection),
        );
    }

    async checkForUpdate(): Promise<{ available: boolean; release?: ReleaseInfo }> {
        const release = await getLatestRelease(this.settings.includeDevBuilds);
        this.journalGpuDetection("gpu detection at update check", release.variant, release.detection);
        const versionChanged = checkForUpdate(this.getSharedLilbeeVersion(), release.tag);
        // A known installed variant that differs from the detected one means the
        // hardware-appropriate build changed (e.g. an NVIDIA driver was added).
        const installedVariant = this.getSharedLilbeeVariant();
        const variantChanged = installedVariant !== "" && installedVariant !== release.variant;
        if (versionChanged || variantChanged) {
            return { available: true, release };
        }
        return { available: false };
    }

    /** Once per plugin version, fetch the latest server release and install it if newer. */
    private async autoUpdateServerBinary(): Promise<void> {
        const registry = this.vaultRegistry;
        if (!registry) return;
        if (this.serverUninstalled) return;
        const config = registry.loadConfig();
        if (!config.serverAutoUpdate) {
            this.journal.lifecycle("automatic server update skipped: turned off in settings");
            await this.remindServerUpdate(config.serverUpdateReminder);
            return;
        }
        if (config.lastUpdateCheckPluginVersion === this.manifest.version) return;
        let result: { available: boolean; release?: ReleaseInfo };
        try {
            result = await this.checkForUpdate();
        } catch {
            // offline or rate-limited; the next load retries
            return;
        }
        registry.saveConfig({ ...config, lastUpdateCheckPluginVersion: this.manifest.version });
        if (!result.available || !result.release) return;
        const release = result.release;
        // A build switch keeps the version it already has, so naming the version would
        // report an update to the version the user is on. Name the build instead.
        const installedVariant = this.getSharedLilbeeVariant();
        const build =
            installedVariant !== "" && installedVariant !== release.variant
                ? MESSAGES.LABEL_SERVER_BUILD(release.variant)
                : null;
        const notice = new Notice(
            build ? MESSAGES.NOTICE_SERVER_SWITCHING_BUILD(build) : MESSAGES.NOTICE_SERVER_AUTO_UPDATING(release.tag),
            NOTICE_PERMANENT,
        );
        try {
            await this.updateServer(release);
            new Notice(
                build ? MESSAGES.NOTICE_SERVER_SWITCHED_BUILD(build) : MESSAGES.NOTICE_SERVER_AUTO_UPDATED(release.tag),
            );
        } catch (err) {
            if (this.unloaded) return;
            if (err instanceof ServerUpdateBusyError) new Notice(err.message);
            else new Notice(MESSAGES.NOTICE_SERVER_AUTO_UPDATE_FAILED, NOTICE_ERROR_DURATION_MS);
        } finally {
            notice.hide();
        }
    }

    /** Work that needs a running server, in order: the update check, then the build cross-check. */
    private async afterManagedStart(): Promise<void> {
        await this.autoUpdateServerBinary();
        await this.offerCudaBuild();
    }

    /** The installed build against the devices the running server reports. A default
     *  build chosen without the driver's CUDA version, on a host reporting an NVIDIA
     *  card, gets the CUDA build offered once. */
    private async offerCudaBuild(): Promise<void> {
        const registry = this.vaultRegistry;
        if (!registry) return;
        const config = registry.loadConfig();
        if (config.cudaBuildOffered) return;
        if (this.getSharedLilbeeVariant() !== SERVER_VARIANT.DEFAULT) return;
        if (!cudaVersionUnknown(this.getSharedGpuDetection())) return;
        let devices: readonly GpuInfo[] | null;
        try {
            devices = await readFleetDevices(this.api);
        } catch (err) {
            this.journal.record("cuda-cross-check", errorMessage(err, String(err)));
            return;
        }
        if (devices === null || !hasNvidiaDevice(devices)) return;
        registry.saveConfig({ ...config, cudaBuildOffered: true });
        const build = MESSAGES.LABEL_SERVER_BUILD(SERVER_VARIANT.DEFAULT);
        this.journal.lifecycle(`cuda cross-check: the server reports an NVIDIA device on the ${build} build`);
        this.offerAction(MESSAGES.NOTICE_CUDA_BUILD_AVAILABLE(build), MESSAGES.BUTTON_OPEN_UPDATE_SETTINGS, () =>
            this.openServerUpdateSettings(),
        );
    }

    /** The single place `externalServerVersion` gets (re)read outside the probe
     *  tick: clears the cached value, then fills it from a fresh health check,
     *  staying "" (which fails open) when the server doesn't answer. Call
     *  whenever the plugin starts pointing at a (re)configured external server,
     *  including a mode or URL switch, not only at launch. Shares a generation
     *  counter with the probe tick, so a response that resolves out of order
     *  (an earlier switch's check answering after a later one) is discarded
     *  instead of overwriting the newer answer. */
    private async refreshExternalServerVersion(): Promise<Result<HealthResponse, Error> | null> {
        const generation = ++this.externalVersionGeneration;
        this.externalServerVersion = "";
        const health = await this.api.health().catch(() => null);
        if (generation === this.externalVersionGeneration && health?.isOk()) {
            this.externalServerVersion = health.value.version;
        }
        return health;
    }

    /** External mode: on launch, tell the user when the running server is not the
     *  latest release. Best-effort — silent when offline or the server is unreachable. */
    private async warnExternalServerOutdated(): Promise<void> {
        try {
            const health = await this.refreshExternalServerVersion();
            if (!health || health.isErr()) return;
            const latest = (await getLatestRelease(this.settings.includeDevBuilds)).tag.replace(/^v/, "");
            if (!latest || !isVersionOlder(health.value.version, latest)) return;
            // NOTICE_PERMANENT keeps it up until the user clicks it away.
            new Notice(MESSAGES.NOTICE_EXTERNAL_SERVER_OUTDATED(health.value.version, latest), NOTICE_PERMANENT);
        } catch {
            // offline, unreachable, or rate-limited — stay quiet
        }
    }

    /** The server binary install in flight (an update, a Settings install, or the first-run
     *  download) and the release it fetches; cleared when it settles. */
    private binaryInstall: { tag: Promise<string>; done: Promise<unknown> } | null = null;

    private claimBinaryInstall<T>(tag: Promise<string>, install: () => Promise<T>): Promise<T> {
        const done = install().finally(() => {
            this.binaryInstall = null;
        });
        this.binaryInstall = { tag, done };
        return done;
    }

    /** Install *release* and restart. One binary install runs at a time: a request for the
     *  release it fetches joins it, and a request for another release is refused. */
    async updateServer(release: ReleaseInfo, onProgress?: ServerDownloadProgressHandler): Promise<void> {
        const running = this.binaryInstall;
        if (running) {
            const runningTag = await running.tag;
            if (runningTag !== release.tag) throw new ServerUpdateBusyError(runningTag);
            await running.done;
            return;
        }
        await this.claimBinaryInstall(Promise.resolve(release.tag), () => this.installRelease(release, onProgress));
    }

    private async installRelease(release: ReleaseInfo, onProgress?: ServerDownloadProgressHandler): Promise<void> {
        const registry = this.vaultRegistry;
        if (!registry) return;
        this.journal.lifecycle(
            `updating server binary: ${this.getSharedLilbeeVersion() || "(unknown)"} -> ${release.tag}`,
        );
        const binary = new ServerBinary(sharedBinDir(registry.sharedRoot));

        // Stop the running server first
        if (this.serverManager) {
            onProgress?.("Stopping server...");
            await this.serverManager.stop();
            this.serverManager = null;
        }

        // Download the new binary (replaces the old one once its checksum clears)
        onProgress?.(MESSAGES.STATUS_DOWNLOAD_STARTING);
        let installed: EnsureResult;
        try {
            installed = await binary.ensure({
                includeDev: this.settings.includeDevBuilds,
                release: release.tag,
                force: true,
                onProgress: (progress) => onProgress?.(downloadMessage(progress), downloadPercent(progress)),
                onQuarantineFailed: () => this.showGatekeeperHelp(),
                signal: this.startDownloadController().signal,
            });
        } finally {
            this.finishDownload();
        }

        this.recordInstalledBinary(installed);
        this.journal.lifecycle(`server binary updated to ${installed.release}`);
        this.clearUpdateIndicator();

        // Restart if in managed mode
        if (this.settings.serverMode === SERVER_MODE.MANAGED) {
            onProgress?.("Starting server...");
            await this.startManagedServer();
        }

        onProgress?.("Update complete.");
    }

    /** Journal lilbee-originated window errors and unhandled rejections. */
    private registerErrorCapture(): void {
        this.registerDomEvent(window, "error", (e: ErrorEvent) => {
            const stack: string = e.error instanceof Error ? (e.error.stack ?? "") : "";
            if (stack.includes("lilbee")) this.journal.record("window", e.message, stack);
        });
        this.registerDomEvent(window, "unhandledrejection", (e: PromiseRejectionEvent) => {
            const reason: unknown = e.reason;
            if (!(reason instanceof Error)) return;
            const stack = reason.stack ?? "";
            if (stack.includes("lilbee")) this.journal.record("unhandledrejection", reason.message, stack);
        });
    }

    private attachExportLink(notice: Notice): void {
        const link = notice.messageEl.createEl("a", { text: MESSAGES.BUTTON_EXPORT_DIAGNOSTICS });
        link.addEventListener("click", () => void this.diagnosticsContext().then(exportDiagnostics));
    }

    /** Snapshot of plugin + server state for the diagnostics collector. The engine
     *  backend is only the server's to answer, so the snapshot asks for it. */
    async diagnosticsContext(): Promise<DiagnosticsContext> {
        return {
            dataDir: this.serverManager?.dataDir ?? null,
            sharedRoot: this.vaultRegistry?.sharedRoot ?? null,
            settings: this.settings,
            journalEntries: this.journal.entries,
            pluginVersion: this.manifest.version,
            serverVersion: this.getSharedLilbeeVersion(),
            serverVariant: this.getSharedLilbeeVariant(),
            gpuDetection: this.getSharedGpuDetection(),
            engineBackend: await this.readEngineBackend(),
            serverState: this.serverManager?.state ?? SERVER_STATE.STOPPED,
            serverUrl: this.serverManager?.serverUrl ?? this.settings.serverUrl,
            serverBinaryPath: this.serverManager?.binaryPath ?? null,
            lastOutput: this.serverManager?.lastOutput ?? "",
        };
    }

    /** The backend the server reports, or null with the reason journalled. */
    private async readEngineBackend(): Promise<EngineBackend | null> {
        try {
            return await readEngineBackend(this.api);
        } catch (err) {
            this.journal.record("engine-backend", errorMessage(err, String(err)));
            return null;
        }
    }

    private showError(label: string, err: unknown): void {
        const detail = errorMessage(err, String(err));
        this.journal.record(label, detail, err instanceof Error ? err.stack : undefined);
        console.error(`[lilbee] ${label}:`, err);
        const output = this.serverManager?.lastOutput;
        if (output) console.error(`[lilbee] server output:\n${output}`);
        const outputTail = output ? `\n${output.split("\n").slice(-5).join("\n")}` : "";
        const notice = new Notice(`lilbee: ${label}: ${detail}${outputTail}`, NOTICE_ERROR_DURATION_MS);
        if (this.serverManager !== null) this.attachExportLink(notice);
        this.updateStatusBar(MESSAGES.STATUS_ERROR, DOT_STATE.ERROR);
        this.setStatusClass(null);
        this.serverStartFailed = true;
    }

    private handleServerStateChange(state: ServerState): void {
        // The managed child fires state transitions even after the user has
        // switched to External mode (e.g. STOPPED on the way out). Painting
        // "stopped" / "starting" / "error" from a now-irrelevant managed
        // process would lie about the user's actually-reachable external
        // server, so external mode owns its own status — set optimistically
        // by saveSettings on the mode switch and corrected by the health
        // probe thereafter.
        if (this.settings.serverMode === SERVER_MODE.EXTERNAL) return;
        switch (state) {
            case SERVER_STATE.READY:
                if (this.serverManager) {
                    this.configureApi(this.serverManager.serverUrl);
                }
                this.serverUnreachable = false;
                this.serverEverReady = true;
                this.setStatusReady();
                this.refreshSettingsTab();
                new Notice(MESSAGES.STATUS_READY, NOTICE_DURATION_MS);
                break;
            case SERVER_STATE.STARTING:
                this.updateStatusBar(MESSAGES.STATUS_STARTING, DOT_STATE.PRIMARY);
                this.setStatusClass("lilbee-status-starting");
                break;
            case SERVER_STATE.ERROR:
                // A clean exit while another vault holds the shared root is a
                // take-over, not a crash. Show "serving <vault>" instead of
                // "error" so the loser knows who won without a restart loop.
                if (this.refreshLockedByOtherStatus()) return;
                this.updateStatusBar(MESSAGES.STATUS_ERROR, DOT_STATE.ERROR);
                this.setStatusClass("lilbee-status-error");
                break;
            case SERVER_STATE.STOPPED:
                this.updateStatusBar(MESSAGES.STATUS_STOPPED, DOT_STATE.MUTED);
                this.setStatusClass(null);
                break;
        }
    }

    private getVaultBasePath(): string {
        const adapter = this.app.vault.adapter as unknown as VaultAdapter;
        return adapter.getBasePath();
    }

    /**
     * Read the lilbee session token.
     *
     * Managed mode: server-manager's dataDir owns the token. `manualToken`
     * is only consulted in external mode -- sending an external-mode paste
     * to the managed server produces a misleading "paste a new token" error.
     *
     * External mode: auto-discovers the user's data root the same way lilbee
     * itself does (LILBEE_DATA env > .lilbee walk-up > platform default).
     */
    readCurrentToken(): string | null {
        if (this.settings.serverMode === SERVER_MODE.MANAGED) {
            return this.serverManager ? readSessionToken(this.serverManager.dataDir) : null;
        }
        if (this.settings.manualToken) {
            return this.settings.manualToken;
        }
        const dataRoot = resolveExternalDataRoot(this.getVaultBasePath());
        return readSessionToken(dataRoot);
    }

    /** Point the API client at *baseUrl* and re-bind the hooks. Updates the
     * existing client instance in place so any caller already mid-await on
     * fetchWithRetry (waiting for the server to come up) sees the new URL
     * land instead of being orphaned on a replaced reference. */
    private configureApi(baseUrl: string): void {
        this.api.setBaseUrl(baseUrl);
        this.api.setTokenProvider(() => this.readCurrentToken());
        this.api.setToken(this.readCurrentToken());
        this.api.setOutcomeCallback((outcome, upgrade) => this.handleRequestOutcome(outcome, upgrade));
        void this.migratePendingPromptsOnce();
    }

    /** Runs `migratePendingPrompts` at most once at a time; a call that arrives while one is
     *  already in flight joins it instead of firing a duplicate write. */
    private migratePendingPromptsOnce(): Promise<void> {
        this.promptMigrationInFlight ??= this.migratePendingPrompts().finally(() => {
            this.promptMigrationInFlight = null;
        });
        return this.promptMigrationInFlight;
    }

    /** Update the status bar to reflect the latest API outcome. */
    private handleRequestOutcome(outcome: RequestOutcome, upgrade: LibraryUpgrade | null = null): void {
        if (outcome === REQUEST_OUTCOME.OK) {
            this.setStatusReady();
            return;
        }
        if (outcome === REQUEST_OUTCOME.LIBRARY_OK) {
            this.libraryUpgrade = null;
            this.setStatusReady();
            return;
        }
        if (outcome === REQUEST_OUTCOME.AUTH_ERROR) {
            this.updateStatusBar(MESSAGES.STATUS_AUTH_ERROR, DOT_STATE.ERROR);
            this.setStatusClass("lilbee-status-error");
            return;
        }
        if (outcome === REQUEST_OUTCOME.UPGRADING) {
            this.paintUpgradingResponse(upgrade);
            return;
        }
        if (outcome === REQUEST_OUTCOME.SERVER_ERROR || outcome === REQUEST_OUTCOME.UNREACHABLE) {
            // Before the managed server has ever reached READY, a failed
            // request means it's still coming up — don't flash a red error.
            if (this.settings.serverMode === SERVER_MODE.MANAGED && !this.serverEverReady) return;
            this.updateStatusBar(MESSAGES.STATUS_ERROR, DOT_STATE.ERROR);
            this.setStatusClass("lilbee-status-error");
        }
        // "starting" is a no-op — the existing startup UI already says so.
    }

    /**
     * Whether lilbee can actually serve requests right now. Managed mode
     * needs a live server-manager that isn't flagged unreachable; external
     * mode trusts the user's server until a probe says otherwise.
     *
     * Server-dependent commands gate their checkCallback on this so the
     * command palette doesn't offer (and silently fail) catalog / chat /
     * crawl / sync while the managed server is stopped — when it's down,
     * the only lilbee command offered is the one that starts it.
     */
    private isLilbeeReady(): boolean {
        if (this.settings.serverMode === SERVER_MODE.EXTERNAL) {
            return !this.serverUnreachable;
        }
        return this.serverManager !== null && !this.serverUnreachable;
    }

    private registerCommands(): void {
        this.addCommand({
            id: "search",
            name: MESSAGES.COMMAND_SEARCH,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new SearchModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "chat",
            name: MESSAGES.COMMAND_CHAT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.activateChatView();
                return true;
            },
        });

        this.addCommand({
            id: "open-memories",
            name: MESSAGES.COMMAND_MEMORIES,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.activateMemoriesView();
                return true;
            },
        });

        this.addCommand({
            id: "open-placement",
            name: MESSAGES.COMMAND_PLACEMENT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.openPlacementGated(() => this.activatePlacementView());
                return true;
            },
        });

        this.addCommand({
            id: "open-placement-beside-chat",
            name: MESSAGES.COMMAND_PLACEMENT_BESIDE_CHAT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                const chatLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)[0];
                if (!chatLeaf) return false;
                if (!checking) void this.openPlacementGated(() => this.openPlacementBesideChat(chatLeaf));
                return true;
            },
        });

        this.addCommand({
            id: "fork-current-chat",
            name: MESSAGES.COMMAND_FORK_CHAT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady() || !this.serverSupportsSessionFork()) return false;
                const chatLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)[0];
                if (!chatLeaf || !(chatLeaf.view instanceof ChatView)) return false;
                const view = chatLeaf.view;
                const sessionId = view.currentSessionId();
                if (!sessionId) return false;
                if (!checking) {
                    this.revealChatLeaf(chatLeaf);
                    void view.forkSession(sessionId);
                }
                return true;
            },
        });

        this.addCommand({
            id: "export-chat-to-file",
            name: MESSAGES.COMMAND_EXPORT_CHAT,
            checkCallback: (checking) => {
                const chatLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)[0];
                if (!chatLeaf || !(chatLeaf.view instanceof ChatView)) return false;
                if (!checking) {
                    this.revealChatLeaf(chatLeaf);
                    void chatLeaf.view.exportToFile();
                }
                return true;
            },
        });

        this.addCommand({
            id: "remember",
            name: MESSAGES.COMMAND_REMEMBER,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new RememberModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "add-file",
            name: MESSAGES.COMMAND_ADD_FILE,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                const file = this.app.workspace.getActiveFile();
                if (!file) return false;
                if (!checking) void this.addToLilbee(file);
                return true;
            },
        });

        this.addCommand({
            id: "add-folder",
            name: MESSAGES.COMMAND_ADD_FOLDER,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                const file = this.app.workspace.getActiveFile();
                const folder = file?.parent;
                if (!folder) return false;
                if (!checking) void this.addToLilbee(folder);
                return true;
            },
        });

        this.addCommand({
            id: "sync",
            name: MESSAGES.COMMAND_SYNC,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.triggerSync();
                return true;
            },
        });

        this.addCommand({
            id: "sync-retry-skipped",
            name: MESSAGES.COMMAND_SYNC_RETRY_SKIPPED,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.triggerSync({ retrySkipped: true });
                return true;
            },
        });

        this.addCommand({
            id: "sync-rebuild",
            name: MESSAGES.COMMAND_SYNC_REBUILD,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) {
                    void (async () => {
                        const confirmModal = new ConfirmModal(this.app, MESSAGES.CONFIRM_SYNC_REBUILD);
                        confirmModal.open();
                        if (await confirmModal.result) void this.triggerSync({ forceRebuild: true });
                    })();
                }
                return true;
            },
        });

        this.addCommand({
            id: "export-dataset",
            name: MESSAGES.COMMAND_EXPORT_DATASET,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void exportDatasetToDisk(this.api);
                return true;
            },
        });

        this.addCommand({
            id: "import-dataset",
            name: MESSAGES.COMMAND_IMPORT_DATASET,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void importDatasetFromDisk(this.app, this.api, this.taskQueue);
                return true;
            },
        });

        this.addCommand({
            id: "catalog",
            name: MESSAGES.COMMAND_CATALOG,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new CatalogModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "model-picker-chat",
            name: MESSAGES.COMMAND_MODEL_PICKER_CHAT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new ModelPickerModal(this.app, this, MODEL_TASK.CHAT).open();
                return true;
            },
        });

        this.addCommand({
            id: "model-picker-embedding",
            name: MESSAGES.COMMAND_MODEL_PICKER_EMBED,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new ModelPickerModal(this.app, this, MODEL_TASK.EMBEDDING).open();
                return true;
            },
        });

        this.addCommand({
            id: "model-info-active-chat",
            name: MESSAGES.COMMAND_MODEL_INFO_CHAT,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.openModelInfoForActiveTask(MODEL_TASK.CHAT);
                return true;
            },
        });

        this.addCommand({
            id: "model-info-active-embedding",
            name: MESSAGES.COMMAND_MODEL_INFO_EMBED,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void this.openModelInfoForActiveTask(MODEL_TASK.EMBEDDING);
                return true;
            },
        });

        this.addCommand({
            id: "crawl",
            name: MESSAGES.COMMAND_CRAWL,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new CrawlModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "documents",
            name: MESSAGES.COMMAND_DOCUMENTS,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) new DocumentsModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "setup",
            name: MESSAGES.COMMAND_SETUP,
            callback: () => new SetupWizard(this.app, this).open(),
        });

        this.addCommand({
            id: "tasks",
            name: MESSAGES.COMMAND_TASKS,
            callback: () => this.activateTaskView(),
        });

        this.addCommand({
            id: "arrange-views",
            name: "Arrange views",
            callback: () => this.arrangeViews(),
        });

        this.addCommand({
            id: "wiki",
            name: MESSAGES.COMMAND_WIKI,
            checkCallback: (checking) => {
                if (!this.wikiEnabled) return false;
                if (!checking) void this.activateWikiView();
                return true;
            },
        });

        this.addCommand({
            id: "wiki-lint",
            name: MESSAGES.COMMAND_WIKI_LINT,
            checkCallback: (checking) => {
                if (!this.wikiEnabled) return false;
                if (!checking) void this.runWikiLint();
                return true;
            },
        });

        this.addCommand({
            id: "wiki-drafts",
            name: MESSAGES.COMMAND_REVIEW_DRAFTS,
            checkCallback: (checking) => {
                if (!this.wikiEnabled) return false;
                if (!checking) new DraftModal(this.app, this).open();
                return true;
            },
        });

        this.addCommand({
            id: "wiki-update",
            name: MESSAGES.COMMAND_WIKI_UPDATE,
            checkCallback: (checking) => {
                if (!this.wikiEnabled) return false;
                if (!checking) void this.runWikiUpdate();
                return true;
            },
        });

        this.addCommand({
            id: "status",
            name: MESSAGES.COMMAND_STATUS,
            callback: () => new StatusModal(this.app, this).open(),
        });

        // Plain callback: exporting diagnostics must work while the server is down.
        this.addCommand({
            id: "export-diagnostics",
            name: MESSAGES.BUTTON_EXPORT_DIAGNOSTICS,
            callback: () => void this.diagnosticsContext().then(exportDiagnostics),
        });

        this.addCommand({
            id: "take-over",
            name: MESSAGES.COMMAND_TAKE_OVER,
            checkCallback: (checking) => {
                if (this.settings.serverMode !== SERVER_MODE.MANAGED) return false;
                if (this.serverManager !== null) return false;
                if (!checking) void this.startManagedServer();
                return true;
            },
        });
    }

    /** One palette entry per profile action, each offered only while the server is ready. */
    private registerProfileCommands(): void {
        for (const command of this.profileCommands()) {
            this.addCommand({
                id: command.id,
                name: command.name,
                checkCallback: (checking) => {
                    if (!this.isLilbeeReady()) return false;
                    if (!checking) command.run();
                    return true;
                },
            });
        }
    }

    /** The profile commands: an action on a picked profile, on the active one, or on no profile. */
    private profileCommands(): Array<{ id: string; name: string; run: () => void }> {
        const pick = (action: ProfileAction, run: (name: string) => unknown) => (): void =>
            void pickProfileFor(this, action, (entry) => void run(entry.name));
        const withActive = (run: (name: string) => unknown) => (): void =>
            void activeProfileName(this).then((name) => {
                if (name !== null) void run(name);
            });
        return [
            {
                id: "profile-choose",
                name: MESSAGES.COMMAND_PROFILE_CHOOSE,
                run: pick(PROFILE_ACTION.APPLY, (name) => chooseProfile(this, name)),
            },
            {
                id: "profile-save-as",
                name: MESSAGES.COMMAND_PROFILE_SAVE_AS,
                run: withActive((name) => saveProfileAs(this, name)),
            },
            {
                id: "profile-update",
                name: MESSAGES.COMMAND_PROFILE_UPDATE,
                run: withActive((name) => updateProfile(this, name)),
            },
            {
                id: "profile-discard",
                name: MESSAGES.COMMAND_PROFILE_DISCARD,
                run: withActive((name) => discardProfileChanges(this, name)),
            },
            {
                id: "profile-manage",
                name: MESSAGES.COMMAND_PROFILE_MANAGE,
                run: () => new ProfileLibraryModal(this).open(),
            },
            { id: "profile-import", name: MESSAGES.COMMAND_PROFILE_IMPORT, run: () => void importProfile(this) },
            {
                id: "profile-export",
                name: MESSAGES.COMMAND_PROFILE_EXPORT,
                run: pick(PROFILE_ACTION.EXPORT, (name) => exportProfile(this, name)),
            },
            {
                id: "profile-duplicate",
                name: MESSAGES.COMMAND_PROFILE_DUPLICATE,
                run: pick(PROFILE_ACTION.DUPLICATE, (name) => duplicateProfile(this, name)),
            },
            {
                id: "profile-rename",
                name: MESSAGES.COMMAND_PROFILE_RENAME,
                run: pick(PROFILE_ACTION.RENAME, (name) => renameProfile(this, name)),
            },
            {
                id: "profile-delete",
                name: MESSAGES.COMMAND_PROFILE_DELETE,
                run: pick(PROFILE_ACTION.DELETE, (name) => deleteProfile(this, name)),
            },
        ];
    }

    /** The analyze command and its tip-dismiss command, each offered only while the server is ready. */
    private registerAnalyzeCommands(): void {
        this.addCommand({
            id: "analyze-vault",
            name: MESSAGES.COMMAND_ANALYZE,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) runAnalyze(this);
                return true;
            },
        });
        this.addCommand({
            id: "analyze-dismiss-tip",
            name: MESSAGES.COMMAND_ANALYZE_DISMISS_TIP,
            checkCallback: (checking) => {
                if (!this.isLilbeeReady()) return false;
                if (!checking) void dismissAnalyzeTip(this);
                return true;
            },
        });
    }

    /**
     * Re-point this vault at a different lilbee data-dir. Used by Settings →
     * "Use existing lilbee data directory" so a user can adopt an existing
     * `lilbee serve` data-dir or one they moved manually from the old layout.
     */
    async adoptDataDir(dataDir: string): Promise<void> {
        const registry = this.vaultRegistry;
        if (!registry) return;
        const existing = registry.get(this.vaultId);
        const now = Date.now();
        registry.upsert({
            id: this.vaultId,
            displayName: existing?.displayName ?? this.getVaultDisplayName(),
            dataDir,
            obsidianVaultPath: this.getVaultBasePath(),
            addedAt: existing?.addedAt ?? now,
            lastActiveAt: now,
        });
        this.journal.lifecycle(`re-pointing this vault at data dir ${dataDir}`);
        if (this.serverManager) {
            await this.serverManager.stop();
            this.serverManager = null;
        }
        if (this.settings.serverMode === SERVER_MODE.MANAGED) {
            await this.startManagedServer();
        }
    }

    onunload(): void {
        this.unloaded = true;
        // Detach our chrome first: nothing below may throw past this point
        // and leave pills behind for the next instance to sit next to.
        this.statusBarEl?.remove();
        this.statusBarEl = null;
        this.syncPillEl?.remove();
        this.syncPillEl = null;
        this.chatRibbonIconEl?.remove();
        this.chatRibbonIconEl = null;
        this.clearUpdateIndicator();
        // A download must not outlive the instance: a re-enabled plugin would race it for the same bin dir.
        this.cancelServerDownload();
        this.finishDownload();
        if (this.pendingHintTimeout) {
            window.clearTimeout(this.pendingHintTimeout);
            this.pendingHintTimeout = null;
        }
        this.taskQueue.dispose();
        if (this.serverManager) {
            this.journal.lifecycle("plugin unloading; killing the managed server before unload");
            this.serverManager.killChildSync();
        }
    }

    /** Mirrors the mode and URL into the `previous*` pair. Call after writing
     *  `settings.serverMode` anywhere outside `saveSettings()` itself. */
    recordServerBaseline(): void {
        this.previousServerMode = this.settings.serverMode;
        this.previousServerUrl = this.settings.serverUrl;
    }

    /** Writes a legacy per-vault prompt once through the settings API, then drops it from settings.
     *  Only ever writes into a key still at the server's built-in default; a value the server
     *  already has from the user, a profile or an env var is left alone. */
    private async migratePendingPrompts(): Promise<void> {
        const pending = this.pendingPromptMigration;
        if (pending === null) return;
        let sources: ConfigSourcesResponse | null;
        let cfg: Awaited<ReturnType<typeof this.api.config>>;
        try {
            [sources, cfg] = await Promise.all([this.api.configSources(), this.api.config()]);
        } catch (err) {
            // Kept for the next successful connection to retry.
            this.journal.lifecycle(
                `could not check the server before migrating a saved system prompt: ${errorMessage(err, String(err))}`,
            );
            return;
        }
        const updates: Record<string, string> = {};
        if (pending.rag && promptStillAtDefault(CONFIG_KEY.RAG_SYSTEM_PROMPT, sources, cfg.rag_system_prompt)) {
            updates[CONFIG_KEY.RAG_SYSTEM_PROMPT] = pending.rag;
        }
        if (
            pending.general &&
            promptStillAtDefault(CONFIG_KEY.GENERAL_SYSTEM_PROMPT, sources, cfg.general_system_prompt)
        ) {
            updates[CONFIG_KEY.GENERAL_SYSTEM_PROMPT] = pending.general;
        }
        if (Object.keys(updates).length > 0) {
            try {
                await applyConfig(this, updates);
            } catch (err) {
                // Kept for the next successful connection to retry.
                this.journal.lifecycle(
                    `could not migrate a saved system prompt to the server: ${errorMessage(err, String(err))}`,
                );
                return;
            }
            new Notice(MESSAGES.NOTICE_PROMPT_MIGRATED);
        }
        this.pendingPromptMigration = null;
        await this.persistAll();
    }

    async loadSettings(): Promise<void> {
        const raw = (await this.loadData()) as
            (LilbeeSettings & LegacyPromptSettings & { taskHistory?: { history?: unknown[] } }) | null;
        this.settings = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
        // Object.assign only merges one level, so a stored agentIntegration would
        // shadow the defaults of any key added to it later.
        this.settings.agentIntegration = { ...DEFAULT_AGENT_INTEGRATION, ...(raw?.agentIntegration ?? {}) };
        // A vault saved before this flag existed recorded a finished wizard in setupCompleted.
        this.settings.wizardCompleted = raw?.wizardCompleted ?? this.settings.setupCompleted;
        // ragSystemPrompt/generalSystemPrompt predate the server-backed prompt rows; a vault saved
        // before that change still carries them in data.json. Queue them for a one-time server
        // write and drop the local copy, which Object.assign above would otherwise carry forward.
        this.pendingPromptMigration =
            raw?.ragSystemPrompt || raw?.generalSystemPrompt
                ? { rag: raw?.ragSystemPrompt ?? "", general: raw?.generalSystemPrompt ?? "" }
                : null;
        delete (this.settings as LilbeeSettings & LegacyPromptSettings).ragSystemPrompt;
        delete (this.settings as LilbeeSettings & LegacyPromptSettings).generalSystemPrompt;
        this.recordServerBaseline();
        this.taskQueue.loadFromJSON(raw?.taskHistory as { history?: import("./types").TaskEntry[] } | undefined);
        this.vaultId = computeVaultId(this.getVaultBasePath());
        this.vaultRegistry = new VaultRegistry(resolveSharedRoot(this.settings.sharedRoot));
        this.serverUninstalled = this.vaultRegistry.loadConfig().serverUninstalled;
        await this.migrateFlatInstall(this.vaultRegistry.sharedRoot);
    }

    /** Move a flat pre-launcher install into the release layout; a probed identity fills an empty record. */
    private async migrateFlatInstall(sharedRoot: string): Promise<void> {
        const recorded = this.getSharedLilbeeVersion();
        try {
            const moved = await migrateFlatBinary(sharedBinDir(sharedRoot), recorded, this.getSharedLilbeeVariant());
            if (moved === null || recorded) return;
            this.setSharedLilbeeVersion(moved.release);
            this.setSharedLilbeeVariant(moved.variant, null);
        } catch (err) {
            this.journal.lifecycle(
                `could not move the installed server into the release layout: ${errorMessage(err, String(err))}`,
            );
        }
    }

    /** Mirrors `SharedConfig.serverUninstalled`; read on every status paint and health probe. */
    private serverUninstalled = false;

    isServerUninstalled(): boolean {
        return this.serverUninstalled;
    }

    setServerUninstalled(uninstalled: boolean): void {
        this.serverUninstalled = uninstalled;
        const reg = this.vaultRegistry;
        if (!reg) return;
        reg.saveConfig({ ...reg.loadConfig(), serverUninstalled: uninstalled });
    }

    getSharedLilbeeVersion(): string {
        return this.vaultRegistry?.loadConfig().lilbeeVersion ?? "";
    }

    setSharedLilbeeVersion(version: string): void {
        const reg = this.vaultRegistry;
        if (!reg) return;
        reg.saveConfig({ ...reg.loadConfig(), lilbeeVersion: version });
    }

    getSharedLilbeeVariant(): ServerVariant | "" {
        return this.vaultRegistry?.loadConfig().lilbeeVariant ?? "";
    }

    /** The GPU probe that chose the installed build, or null when none is recorded. */
    getSharedGpuDetection(): GpuDetection | null {
        return this.vaultRegistry?.loadConfig().lilbeeDetection ?? null;
    }

    setSharedLilbeeVariant(variant: ServerVariant, detection: GpuDetection | null): void {
        const reg = this.vaultRegistry;
        if (!reg) return;
        reg.saveConfig({
            ...reg.loadConfig(),
            lilbeeVariant: variant,
            lilbeeDetection: detection,
            cudaBuildOffered: false,
        });
    }

    isServerAutoUpdateEnabled(): boolean {
        return this.vaultRegistry?.loadConfig().serverAutoUpdate ?? true;
    }

    setServerAutoUpdate(enabled: boolean): void {
        const reg = this.vaultRegistry;
        if (!reg) return;
        const config = reg.loadConfig();
        if (config.serverAutoUpdate === enabled) return;
        reg.saveConfig({ ...config, serverAutoUpdate: enabled });
        this.journal.lifecycle(enabled ? "automatic server updates turned on" : "automatic server updates turned off");
    }

    isServerUpdateReminderEnabled(): boolean {
        return this.vaultRegistry?.loadConfig().serverUpdateReminder ?? true;
    }

    setServerUpdateReminder(enabled: boolean): void {
        const reg = this.vaultRegistry;
        if (!reg) return;
        const config = reg.loadConfig();
        if (config.serverUpdateReminder === enabled) return;
        reg.saveConfig({ ...config, serverUpdateReminder: enabled });
        this.journal.lifecycle(enabled ? "server update reminder turned on" : "server update reminder turned off");
    }

    /** With automatic updates off, point at a newer release instead of installing it. */
    private async remindServerUpdate(showModal: boolean): Promise<void> {
        let result: { available: boolean; release?: ReleaseInfo };
        try {
            result = await this.checkForUpdate();
        } catch {
            return;
        }
        if (!result.available || !result.release) return;
        const release = result.release;
        this.showUpdateIndicator(release);
        if (!showModal) return;
        const installedVariant = this.getSharedLilbeeVariant();
        const build =
            installedVariant !== "" && installedVariant !== release.variant
                ? MESSAGES.LABEL_SERVER_BUILD(release.variant)
                : null;
        // A modal opened before the layout exists is closed with the startup screen.
        this.app.workspace.onLayoutReady(() => {
            new UpdateAvailableModal(this.app, release, build, {
                openSettings: () => this.openServerUpdateSettings(),
                stopReminding: () => this.setServerUpdateReminder(false),
            }).open();
        });
    }

    private showUpdateIndicator(release: ReleaseInfo): void {
        const label = MESSAGES.LABEL_RIBBON_UPDATE_AVAILABLE(release.tag);
        if (this.updateRibbonIconEl) {
            this.updateRibbonIconEl.setAttribute("aria-label", label);
            return;
        }
        this.updateRibbonIconEl = this.addRibbonIcon("arrow-up-circle", label, () => this.openServerUpdateSettings());
        this.updateRibbonIconEl.addClass("lilbee-ribbon-icon", "lilbee-ribbon-update");
    }

    private clearUpdateIndicator(): void {
        this.updateRibbonIconEl?.remove();
        this.updateRibbonIconEl = null;
    }

    openServerUpdateSettings(): void {
        this.openPluginSettings();
        this.settingTab?.scrollToServerUpdate();
    }

    getSharedHfToken(): string {
        return this.vaultRegistry?.loadConfig().hfToken ?? "";
    }

    setSharedHfToken(token: string): void {
        const reg = this.vaultRegistry;
        if (!reg) return;
        reg.saveConfig({ ...reg.loadConfig(), hfToken: token });
    }

    private getVaultDisplayName(): string {
        const path = this.getVaultBasePath();
        const base = path.split("/").filter(Boolean).pop();
        return base ?? "vault";
    }

    private async persistAll(): Promise<void> {
        await this.saveData({ ...this.settings, taskHistory: this.taskQueue.toJSON() });
    }

    private schedulePersistHistory(): void {
        void this.persistAll();
    }

    async saveSettings(): Promise<void> {
        const previousMode = this.previousServerMode;
        const previousUrl = this.previousServerUrl;
        this.recordServerBaseline();
        await this.persistAll();

        if (this.settings.serverMode === SERVER_MODE.MANAGED) {
            if (previousMode !== SERVER_MODE.MANAGED) {
                this.journal.lifecycle("server mode switched to managed; starting the managed server");
                void this.startManagedServer();
            }
        } else {
            if (previousMode === SERVER_MODE.MANAGED) {
                this.journal.lifecycle("server mode switched to external; stopping the managed server");
                void this.serverManager?.stop();
                this.serverManager = null;
            }
            this.configureApi(this.settings.serverUrl);
            // Only a genuine switch needs a fresh read: an unrelated save (a
            // toggle, a token edit) would otherwise re-request the server's
            // health on every save for no reason.
            if (previousMode === SERVER_MODE.MANAGED || previousUrl !== this.settings.serverUrl) {
                void this.refreshExternalServerVersion();
            }
            // The first successful health probe promotes this to "ready"; until
            // then the user sees "connecting..." so a non-lilbee server never
            // briefly claims ready on the strength of a mode switch alone.
            this.setStatusConnecting();
            void this.fetchActiveModel();
        }
    }

    private updateStatusBar(text: string, dotState: DotState | null = null, withModel = true): void {
        if (!this.statusBarEl) return;
        const label = withModel ? displayLabelForRef(this.activeModel) : "";
        const model = label ? ` (${label})` : "";
        this.statusBarEl.empty();
        if (dotState) {
            const dot = this.statusBarEl.createSpan({ cls: `lilbee-statusbar-dot is-${dotState}` });
            dot.setAttribute("aria-hidden", "true");
        }
        this.statusBarEl.createSpan({ text: `${text}${model}` });
    }

    private setStatusClass(cls: string | null): void {
        if (!this.statusBarEl) return;
        this.statusBarEl.classList.remove(
            "lilbee-status-downloading",
            "lilbee-status-starting",
            "lilbee-status-ready",
            "lilbee-status-adding",
            "lilbee-status-error",
            "lilbee-status-muted",
        );
        if (cls) this.statusBarEl.classList.add(cls);
    }

    private setStatusConnecting(): void {
        this.updateStatusBar(MESSAGES.STATUS_CONNECTING, DOT_STATE.PRIMARY);
        this.setStatusClass("lilbee-status-starting");
    }

    private paintUpgradingResponse(upgrade: LibraryUpgrade | null): void {
        if (upgrade === null) {
            this.updateStatusBar(MESSAGES.STATUS_OPENING_LIBRARY, DOT_STATE.PRIMARY);
            this.setStatusClass("lilbee-status-starting");
            return;
        }
        if (isUpgradeRunning(upgrade)) {
            this.libraryUpgrade = upgrade;
            this.paintLibraryUpgrade(upgrade);
            return;
        }
        this.paintLibraryUpgrade(null);
    }

    private paintLibraryUpgrade(upgrade: LibraryUpgrade | null): void {
        const text =
            upgrade?.phase === UPGRADE_PHASE.TABLE && upgrade.tables_total > 0
                ? MESSAGES.STATUS_UPGRADING_PROGRESS(upgrade.tables_done, upgrade.tables_total)
                : MESSAGES.STATUS_UPGRADING;
        this.updateStatusBar(text, DOT_STATE.PRIMARY);
        this.setStatusClass("lilbee-status-starting");
    }

    private setStatusReady(): void {
        // Running work owns the pill. Every successful response lands here, so
        // without this a sync's progress text is repainted as "ready" between
        // queue ticks and the status bar visibly flickers between the two.
        // The queue republishes on every change, so there is nothing to restore.
        if (this.taskQueue.activeAll.length > 0 || this.taskQueue.queued.length > 0) return;
        // A served response says the server answered, not that the chat engine
        // is up. Without this the health probe's own OK outcome repaints "ready"
        // over the pill reflectChatStatus just painted.
        if (this.chatStatus === CHAT_STATUS.LOADING || this.chatStatus === CHAT_STATUS.ERROR) return;
        if (this.libraryUpgrade) return;
        if (this.settings.serverMode === SERVER_MODE.MANAGED && this.serverUninstalled) {
            this.showNotInstalledStatus();
            return;
        }
        // Managed mode without a running serverManager is the "released"
        // state (after switch-to-another-vault or onunload). Stay stuck
        // on STOPPED instead of cheerfully claiming "ready" against a
        // server that isn't running.
        if (this.settings.serverMode === SERVER_MODE.MANAGED && this.serverManager === null) {
            this.updateStatusBar(MESSAGES.STATUS_STOPPED, DOT_STATE.MUTED, false);
            this.setStatusClass(null);
            return;
        }
        // The main pill always shows running status, plainly and prominently.
        // Pending-sync work lives on the separate sync pill, never here.
        const text =
            this.settings.serverMode === SERVER_MODE.EXTERNAL ? MESSAGES.STATUS_READY_EXTERNAL : MESSAGES.STATUS_READY;
        this.updateStatusBar(text);
        this.setStatusClass("lilbee-status-ready");
    }

    private startHealthProbe(): void {
        if (this.healthProbeHandle !== null) return;
        const handle = window.setInterval(() => void this.probeServerHealth(), HEALTH_PROBE_INTERVAL_MS);
        this.registerInterval(handle);
        this.healthProbeHandle = handle;
    }

    private async probeServerHealth(): Promise<void> {
        if (this.taskQueue.activeAll.length > 0) return;
        if (this.startingServer) return;
        if (this.chatInFlight > 0) return;
        // Nothing to probe, and "error" would misread a deliberate uninstall.
        if (this.serverUninstalled) return;
        // Re-read the token before probing — the server writes a fresh one on
        // every restart, and this is the cheapest way to stay in sync.
        this.api.setToken(this.readCurrentToken());
        const generation = ++this.externalVersionGeneration;
        const health = await this.api.health().catch(() => null);
        // A 200 with a non-lilbee JSON body (e.g. {}) parses fine but is not a
        // healthy lilbee server. Only a body carrying status: "ok" counts, so a
        // foreign HTTP server on the configured URL reads as unreachable.
        if (health?.isOk() && health.value.status === "ok") {
            this.healthFailureStreak = 0;
            this.healthValidated = true;
            if (this.settings.serverMode === SERVER_MODE.EXTERNAL && generation === this.externalVersionGeneration) {
                this.externalServerVersion = health.value.version;
            }
            // Only a reconnect refetches the model: a restarted server may be on a different one.
            if (this.serverUnreachable) {
                this.serverUnreachable = false;
                void this.fetchActiveModel();
            }
            const upgrade = health.value.upgrade;
            this.libraryUpgrade = upgrade && isUpgradeRunning(upgrade) ? upgrade : null;
            this.reflectChatStatus(health.value);
            if (this.libraryUpgrade) {
                this.paintLibraryUpgrade(this.libraryUpgrade);
                return;
            }
            // reflectChatStatus early-returns when the chat status is unchanged,
            // so a "connecting..." from a mode switch would never clear. Promote
            // to ready explicitly after a successful probe.
            this.setStatusReady();
            return;
        }
        this.healthFailureStreak += 1;
        this.libraryUpgrade = null;
        if (this.healthFailureStreak < HEALTH_FAILURE_STREAK_THRESHOLD) return;
        // Managed mode, pre-first-ready (fresh install, wizard still
        // downloading/booting): a failing probe is "starting", not "error".
        // Don't paint a red pill. External mode reports errors normally —
        // it points at a server the user already runs.
        if (this.settings.serverMode === SERVER_MODE.MANAGED && !this.serverEverReady) return;
        // Another vault holds the shared root: the server was asked to exit,
        // not down. Show who won and skip the "missing token" notice.
        if (this.refreshLockedByOtherStatus()) return;
        if (this.serverUnreachable) return;
        this.serverUnreachable = true;
        this.updateStatusBar(MESSAGES.STATUS_ERROR, DOT_STATE.ERROR);
        this.setStatusClass("lilbee-status-error");
        this.maybeWarnMissingToken();
    }

    /** The engine state a health snapshot reports. Servers without `chat_status`
     *  only distinguish ready from not-ready, so `chat_ready` stands in. */
    private static chatStatusOf(health: HealthResponse): ChatStatus {
        return health.chat_status ?? (health.chat_ready === false ? CHAT_STATUS.LOADING : CHAT_STATUS.READY);
    }

    /** Reflect the chat engine's state from a health snapshot. `not_started` is
     *  not a fault and not a wait: nothing is loading because nothing asked it to,
     *  and the next request warms it. */
    private reflectChatStatus(health: HealthResponse): void {
        const status = LilbeePlugin.chatStatusOf(health);
        this.chatError = health.chat_error ?? null;
        const warnings = health.warnings ?? [];
        if (!sameWarnings(this.healthWarnings, warnings)) {
            this.healthWarnings = warnings;
            this.refreshOpenChatWarnings();
        }
        if (status === this.chatStatus) return;
        this.chatStatus = status;
        this.syncWarmStream();
        if (status === CHAT_STATUS.LOADING) {
            this.updateStatusBar(MESSAGES.STATUS_WARMING, DOT_STATE.PRIMARY);
            this.setStatusClass("lilbee-status-starting");
            return;
        }
        if (status === CHAT_STATUS.ERROR) {
            this.updateStatusBar(MESSAGES.STATUS_CHAT_FAILED, DOT_STATE.ERROR);
            this.setStatusClass("lilbee-status-error");
            return;
        }
        this.setStatusReady();
    }

    /** Follow the cold-load stream while the engine is loading, and drop it as
     *  soon as it is not. Only `loading` has progress to report. */
    private syncWarmStream(): void {
        if (this.chatStatus !== CHAT_STATUS.LOADING) {
            this.warmController?.abort();
            this.warmController = null;
            return;
        }
        if (this.warmController) return;
        const controller = new AbortController();
        this.warmController = controller;
        void this.consumeWarmStream(controller);
    }

    private async consumeWarmStream(controller: AbortController): Promise<void> {
        try {
            for await (const event of this.api.warmStream(controller.signal)) {
                if (event.event !== SSE_EVENT.WARM) continue;
                if (this.warmController !== controller) return;
                this.paintWarmProgress(event.data as WarmProgress);
            }
        } catch {
            // Stream refused or dropped: the health probe still drives the pill.
        } finally {
            if (this.warmController === controller) this.warmController = null;
        }
    }

    /** Paint one warm snapshot onto the status pill. */
    private paintWarmProgress(snapshot: WarmProgress): void {
        if (this.chatStatus !== CHAT_STATUS.LOADING) return;
        this.updateStatusBar(warmStatusText(snapshot), DOT_STATE.PRIMARY);
        this.setStatusClass("lilbee-status-starting");
    }

    notifyChatStart(): void {
        this.chatInFlight += 1;
    }

    notifyChatEnd(): void {
        if (this.chatInFlight > 0) this.chatInFlight -= 1;
    }

    private missingTokenNoticeFired = false;

    private maybeWarnMissingToken(): void {
        if (this.missingTokenNoticeFired) return;
        if (this.readCurrentToken() !== null) return;
        this.missingTokenNoticeFired = true;
        const msg =
            this.settings.serverMode === SERVER_MODE.MANAGED
                ? MESSAGES.NOTICE_NO_TOKEN_MANAGED
                : MESSAGES.NOTICE_NO_TOKEN_EXTERNAL;
        new Notice(msg, NOTICE_DURATION_MS);
    }

    private updateStatusBarFromQueue(): void {
        const allActive = this.taskQueue.activeAll;
        const queued = this.taskQueue.queued;
        const completed = this.taskQueue.completed;

        if (allActive.length === 0 && queued.length === 0) {
            const recent = completed[0];
            if (recent && recent.completedAt !== null && Date.now() - recent.completedAt < TASK_FLASH_WINDOW_MS) {
                this.renderStatusFlash(recent, completed);
                return;
            }
            this.setStatusReady();
            return;
        }

        if (allActive.length === 0 && queued.length > 0) {
            this.updateStatusBar(
                `lilbee: ${MESSAGES.STATUS_TASKS_QUEUED_ONLY.replace("{count}", String(queued.length))}`,
                DOT_STATE.PRIMARY,
            );
            this.setStatusClass("lilbee-status-adding");
            return;
        }

        const first = allActive[0];
        const pct = first.progress > 0 ? first.progress : 0;
        const suffix = queued.length > 0 ? ` +${queued.length}` : "";
        // Writing a wiki page reports no phases, so it runs indeterminate. It
        // was still being rendered here as "0%", which is the one number that
        // is certainly wrong for a job that is actively running.
        const indeterminate = first.progress <= INDETERMINATE_PROGRESS;

        if (allActive.length === 1) {
            const text = indeterminate
                ? MESSAGES.STATUS_TASK_RUNNING_SINGLE_INDETERMINATE.replace("{name}", first.name)
                : MESSAGES.STATUS_TASK_RUNNING_SINGLE.replace("{name}", first.name).replace("{pct}", String(pct));
            this.updateStatusBar(`lilbee: ${text}${suffix}`, DOT_STATE.PRIMARY);
        } else {
            const text = indeterminate
                ? MESSAGES.STATUS_TASKS_RUNNING_PLURAL_INDETERMINATE.replace(
                      "{count}",
                      String(allActive.length),
                  ).replace("{name}", first.name)
                : MESSAGES.STATUS_TASKS_RUNNING_PLURAL.replace("{count}", String(allActive.length))
                      .replace("{name}", first.name)
                      .replace("{pct}", String(pct));
            this.updateStatusBar(`lilbee: ${text}${suffix}`, DOT_STATE.PRIMARY);
        }
        this.setStatusClass("lilbee-status-adding");
    }

    private renderStatusFlash(recent: TaskEntry, completed: readonly TaskEntry[]): void {
        if (recent.status === TASK_STATUS.DONE) {
            const recentDone = countRecentByStatus(completed, TASK_STATUS.DONE);
            const text =
                recentDone > 1
                    ? MESSAGES.STATUS_TASKS_DONE_FLASH.replace("{count}", String(recentDone)).replace(
                          "{name}",
                          recent.name,
                      )
                    : MESSAGES.STATUS_TASK_DONE_FLASH.replace("{name}", recent.name);
            this.updateStatusBar(`lilbee: ${text}`, DOT_STATE.SUCCESS);
            this.setStatusClass("lilbee-status-ready");
            return;
        }
        if (recent.status === TASK_STATUS.FAILED) {
            const recentFailed = countRecentByStatus(completed, TASK_STATUS.FAILED);
            const template = recentFailed > 1 ? MESSAGES.STATUS_TASKS_FAILED_FLASH : MESSAGES.STATUS_TASK_FAILED_FLASH;
            const text = template.replace("{count}", String(recentFailed)).replace("{name}", recent.name);
            this.updateStatusBar(`lilbee: ${text}`, DOT_STATE.ERROR);
            this.setStatusClass("lilbee-status-error");
            return;
        }
        this.setStatusReady();
    }

    async openModelInfoForActiveTask(task: typeof MODEL_TASK.CHAT | typeof MODEL_TASK.EMBEDDING): Promise<void> {
        let cfg: Record<string, unknown>;
        try {
            cfg = await this.api.config();
        } catch {
            new Notice(MESSAGES.NOTICE_NO_ACTIVE_MODEL(task));
            return;
        }
        const key = task === MODEL_TASK.CHAT ? "chat_model" : "embedding_model";
        const ref = typeof cfg[key] === "string" ? cfg[key] : "";
        if (!ref) {
            new Notice(MESSAGES.NOTICE_NO_ACTIVE_MODEL(task));
            return;
        }

        const repo = extractHfRepo(ref);
        const result = await this.api.catalog({ task, search: repo });
        const entry = result.isOk() ? result.value.models.find((e) => e.hf_repo === repo) : undefined;
        if (entry) {
            new ModelInfoModal(this.app, this, { kind: MODEL_INFO_SOURCE.CATALOG, entry }).open();
            return;
        }
        await this.openModelInfoFromServer(ref, task);
    }

    /** The catalog carries no row for the active model, so ask the server what it is serving. */
    private async openModelInfoFromServer(
        ref: string,
        task: typeof MODEL_TASK.CHAT | typeof MODEL_TASK.EMBEDDING,
    ): Promise<void> {
        let details: ModelShowResponse;
        try {
            details = await this.api.showModel(ref);
        } catch {
            new Notice(MESSAGES.NOTICE_MODEL_INFO_UNAVAILABLE(ref));
            return;
        }
        // The server answers with an empty object for a model it cannot describe. A populated
        // answer opens the modal even when none of its fields earns a row.
        if (Object.keys(details).length === 0) {
            new Notice(MESSAGES.NOTICE_MODEL_INFO_UNAVAILABLE(ref));
            return;
        }
        new ModelInfoModal(this.app, this, { kind: MODEL_INFO_SOURCE.SERVER, ref, task, details }).open();
    }

    async fetchActiveModel(): Promise<void> {
        try {
            const models = await this.api.listModels();
            this.activeModel = models.chat.active;
            // Repaint the pill so a new model name shows without claiming
            // ready: only a validated probe promotes to ready.
            if (this.settings.serverMode === SERVER_MODE.EXTERNAL) {
                if (this.healthValidated) this.setStatusReady();
                else this.setStatusConnecting();
            }
            await this.applyReasoningDefaultOnce();
        } catch {
            // Silently fail - will retry on next action
        }

        // Check wiki feature status
        try {
            const wiki = await this.api.wikiStatus();
            if (wiki.isOk()) {
                this.wikiPageCount = wiki.value.pages;
                this.wikiDraftCount = wiki.value.drafts;
            }
        } catch {
            // wiki detection is best-effort
        }

        if (this.wikiEnabled && this.settings.wikiSyncToVault) {
            this.initWikiSync();
            void this.reconcileWiki();
        }
    }

    /** Turn reasoning display on once, the first time we reach a ready server. */
    private async applyReasoningDefaultOnce(): Promise<void> {
        if (this.settings.reasoningDefaulted) return;
        // Patch only when the server reports it explicitly off; older servers omit the key.
        const cfg = await this.api.config();
        if (cfg.show_reasoning === false) {
            await applyConfig(this, { [CONFIG_KEY.SHOW_REASONING]: true });
        }
        this.settings.reasoningDefaulted = true;
        await this.persistAll();
    }

    initWikiSync(): void {
        this.wikiSync = new WikiSync(this.api, this.app.vault.adapter, this.settings.wikiVaultFolder);
    }

    async reconcileWiki(): Promise<void> {
        if (!this.wikiSync) return;
        try {
            const result = await this.wikiSync.reconcile();
            if (result.written > 0 || result.removed > 0) {
                new Notice(MESSAGES.NOTICE_WIKI_SYNC(result.written, result.removed), NOTICE_DURATION_MS);
            }
        } catch {
            // reconcile is best-effort
        }
    }

    private assertActiveModel(): boolean {
        if (this.activeModel) return true;
        new Notice(MESSAGES.NOTICE_NO_CHAT_MODEL);
        return false;
    }

    /** Block chat and ingest only while a request cannot be served. Public so the
     *  chat view gates on it too.
     *
     *  `not_started` passes: the server warms the engine on the next request, so
     *  blocking here would withhold the one call that loads the model. */
    assertFleetReady(): boolean {
        if (this.chatStatus === CHAT_STATUS.LOADING) {
            new Notice(MESSAGES.NOTICE_FLEET_WARMING);
            return false;
        }
        if (this.chatStatus === CHAT_STATUS.ERROR) {
            new Notice(MESSAGES.NOTICE_FLEET_ERROR(this.chatError), NOTICE_DURATION_MS);
            return false;
        }
        return true;
    }

    /** Saved conversations need the /api/sessions routes, which pre-0.6.90 servers don't have. */
    serverSupportsSessions(): boolean {
        return supportsSessions(this.runningServerVersion());
    }

    /** Forking a saved conversation needs the fork route, newer than the other session routes. */
    serverSupportsSessionFork(): boolean {
        return supportsSessionFork(this.runningServerVersion());
    }

    /** Exporting a saved conversation as markdown needs the export route, newer than the other session routes. */
    serverSupportsSessionExport(): boolean {
        return supportsSessionExport(this.runningServerVersion());
    }

    /** Ask the user where to export a chat; null when they cancel. End-to-end runs replace it to skip the native dialog. */
    async chooseChatExportPath(defaultName: string): Promise<string | null> {
        const result = await electronDialog.showSaveDialog({
            defaultPath: defaultName,
            filters: [{ name: MESSAGES.LABEL_MARKDOWN_FILTER, extensions: [CHAT_EXPORT_EXTENSION] }],
        });
        return result.canceled || !result.filePath ? null : result.filePath;
    }

    /** GPU placement needs the /api/placement routes, which pre-0.6.90 servers don't have. */
    serverSupportsPlacement(): boolean {
        return supportsPlacement(this.runningServerVersion());
    }

    /** Managed mode knows the install version up front; external mode caches it from
     *  a health check run at launch, on every mode/URL switch, and on every
     *  health-probe tick, so it always describes the server the plugin currently
     *  points at. Reports "" (which fails open) only until the next such check answers. */
    private runningServerVersion(): string {
        return this.settings.serverMode === SERVER_MODE.MANAGED
            ? this.getSharedLilbeeVersion()
            : this.externalServerVersion;
    }

    private async confirmReindexIfNeeded(name: string): Promise<boolean> {
        try {
            const searchName = name.replace(/\.md$/, "");
            const listing = await this.api.listDocuments(searchName, 1);
            if (listing.documents.length > 0) {
                const modal = new ConfirmModal(this.app, MESSAGES.CONFIRM_REINDEX(searchName));
                modal.open();
                return await modal.result;
            }
        } catch {
            // graceful fallback: proceed with add if check fails
        }
        return true;
    }

    async addExternalFiles(paths: string[]): Promise<void> {
        if (!this.statusBarEl || paths.length === 0) return;
        if (!this.assertActiveModel()) return;
        if (!this.assertFleetReady()) return;
        const label = paths.length === 1 ? paths[0].split("/").pop() || paths[0] : `${paths.length} files`;

        const isRetry = paths.length === 1 && this.failedAddPaths.has(paths[0]);
        if (paths.length === 1 && !isRetry && !(await this.confirmReindexIfNeeded(label))) return;

        // Copy disk-picked files into the vault before indexing so the
        // resulting source lives where the user expects — visible in the
        // file tree, reachable as a native Obsidian file, and eligible for
        // the vault_path deep-link on chat source chips. Skips files whose
        // paths are already inside the vault (right-click "Add to lilbee"
        // routes through here too for single-path external paths).
        const copiedPaths = this.copyExternalFilesToVault(paths);
        if (copiedPaths.length === 0) return;

        new Notice(MESSAGES.STATUS_ADDING.replace("{label}", label));
        if (this.settings.serverMode === SERVER_MODE.EXTERNAL) {
            // A remote server can't read the just-copied local paths, so send
            // the bytes — same upload route as the right-click "Add to lilbee".
            let uploads: UploadPayload[];
            try {
                uploads = this.readUploadsFromDisk(copiedPaths);
            } catch (err) {
                console.error("[lilbee] add failed:", err);
                new Notice(MESSAGES.ERROR_ADD_FAILED_DETAIL(errorMessage(err, MESSAGES.ERROR_CANNOT_CONNECT)));
                return;
            }
            await this.runUpload(uploads, paths, () => this.addExternalFiles(paths));
        } else {
            await this.runAdd(copiedPaths, paths, () => this.addExternalFiles(paths));
        }
    }

    /** Upload payloads for every file under each path, keyed by vault-relative path like collectVaultUploads. */
    private readUploadsFromDisk(paths: string[]): UploadPayload[] {
        const vaultBase = this.getVaultBasePath();
        const out: UploadPayload[] = [];
        const walk = (p: string, relative: string): void => {
            if (node.statSync(p).isDirectory()) {
                for (const child of node.readdirSync(p)) walk(node.join(p, child), `${relative}/${child}`);
            } else {
                const buf = node.readFileSync(p);
                out.push({
                    name: relative,
                    data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
                });
            }
        };
        for (const p of paths) walk(p, this.uploadRootName(p, vaultBase));
        return out;
    }

    /** Vault-relative path of a picked entry; its own name when the entry sits outside the vault. */
    private uploadRootName(p: string, vaultBase: string): string {
        if (!this.isUnderVault(p, vaultBase)) return node.basename(p);
        return posixPath(p).slice(posixPath(vaultBase).length + 1);
    }

    /** Absolute vault paths for each entry: copied into ``<vault>/lilbee/imports/`` unless already under the vault. */
    private copyExternalFilesToVault(paths: string[]): string[] {
        const vaultBase = this.getVaultBasePath();
        const importsDir = node.join(vaultBase, "lilbee", "imports");
        try {
            node.mkdirSync(importsDir, { recursive: true });
        } catch (err) {
            console.error("[lilbee] import dir create failed:", importsDir, err);
            new Notice(MESSAGES.ERROR_FILE_PICKER);
            return [];
        }
        const results: string[] = [];
        for (const source of paths) {
            if (this.isUnderVault(source, vaultBase)) {
                results.push(source);
                continue;
            }
            const name = node.basename(source) || "imported";
            const dest = this.uniqueImportPath(importsDir, name);
            try {
                const isDirectory = node.statSync(source).isDirectory();
                if (isDirectory) {
                    node.cpSync(source, dest, { recursive: true });
                } else {
                    node.copyFileSync(source, dest);
                }
                results.push(dest);
            } catch (err) {
                console.error("[lilbee] import copy failed:", source, err);
                new Notice(MESSAGES.ERROR_FILE_PICKER);
            }
        }
        return results;
    }

    /** True if ``source`` sits under ``vaultBase``, whichever separator either side uses. */
    private isUnderVault(source: string, vaultBase: string): boolean {
        return posixPath(source).startsWith(`${posixPath(vaultBase)}/`);
    }

    /** Append a ``-N`` suffix until ``<dir>/<name>`` doesn't exist on disk. */
    private uniqueImportPath(dir: string, name: string): string {
        const candidate = node.join(dir, name);
        if (!node.existsSync(candidate)) return candidate;
        const dot = name.lastIndexOf(".");
        const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
        for (let n = 1; n < 1000; n++) {
            const next = node.join(dir, `${stem}-${n}${ext}`);
            if (!node.existsSync(next)) return next;
        }
        return node.join(dir, `${stem}-${Date.now()}${ext}`);
    }

    async addToLilbee(file: TAbstractFile): Promise<void> {
        if (!this.statusBarEl) return;
        if (!this.assertActiveModel()) return;
        if (!this.assertFleetReady()) return;
        const absolutePath = `${this.getVaultBasePath()}/${file.path}`;
        // The vault root's name is the empty string and its path is "/", so
        // `?? file.path` doesn't fall back; both have to be checked.
        const name = file.name || file.path || MESSAGES.LABEL_VAULT_ROOT;

        const isRetry = this.failedAddPaths.has(absolutePath);
        // A note is keyed by its vault path, so the check searches for that, not the basename.
        const indexKey = file instanceof TFile && file.path ? file.path : name;
        if (!isRetry && !(await this.confirmReindexIfNeeded(indexKey))) return;

        new Notice(MESSAGES.STATUS_ADDING.replace("{label}", name));
        if (this.settings.serverMode === SERVER_MODE.EXTERNAL) {
            // A remote server can't read this machine's paths, so send the file
            // bytes straight from the vault instead of a server-side path. The
            // read runs before runAdd's guard, so surface a failure here too.
            let uploads: UploadPayload[];
            try {
                uploads = await this.collectVaultUploads(file);
            } catch (err) {
                console.error("[lilbee] add failed:", err);
                new Notice(MESSAGES.ERROR_ADD_FAILED_DETAIL(errorMessage(err, MESSAGES.ERROR_CANNOT_CONNECT)));
                return;
            }
            await this.runUpload(uploads, [absolutePath], () => this.addToLilbee(file));
        } else {
            await this.runAdd([absolutePath], [absolutePath], () => this.addToLilbee(file));
        }
    }

    /** Upload payloads for every file under *file*, keyed by vault-relative path. */
    private async collectVaultUploads(file: TAbstractFile): Promise<UploadPayload[]> {
        const tfiles = file instanceof TFolder ? this.filesInFolder(file) : file instanceof TFile ? [file] : [];
        return Promise.all(tfiles.map(async (f) => ({ name: f.path, data: await this.app.vault.readBinary(f) })));
    }

    private filesInFolder(folder: TFolder): TFile[] {
        const out: TFile[] = [];
        for (const child of folder.children) {
            if (child instanceof TFile) out.push(child);
            else if (child instanceof TFolder) out.push(...this.filesInFolder(child));
        }
        return out;
    }

    /** Ingest by uploading file content (external mode); reuses runAdd's stream loop. */
    private async runUpload(
        files: UploadPayload[],
        retryKeys: string[],
        retry?: () => void | Promise<void>,
    ): Promise<void> {
        const { kept, leftOut } = dropRefusedUploads(files);
        if (leftOut > 0) new Notice(MESSAGES.NOTICE_UPLOAD_LEFT_OUT(leftOut));
        if (kept.length === 0) {
            if (leftOut === 0) new Notice(MESSAGES.STATUS_NOTHING_NEW);
            return;
        }
        await this.runAdd(
            kept.map((f) => f.name),
            retryKeys,
            retry,
            (signal) => this.uploadInBatches(kept, signal),
            "Uploading files",
        );
    }

    /** Upload files in server-safe batches while presenting one continuous
     *  stream: progress counters are renumbered across the whole set, and a
     *  single merged done event is emitted after the last batch. */
    private async *uploadInBatches(files: UploadPayload[], signal: AbortSignal): AsyncGenerator<SSEEvent, void> {
        const batches = batchUploads(files);
        // One request: the server's counters already span the whole set — stream through untouched.
        if (batches.length <= 1) {
            yield* this.api.uploadFiles(files, signal);
            return;
        }
        const total = files.length;
        const merged: AddDone = {
            added: [],
            updated: [],
            removed: [],
            unchanged: 0,
            failed: [],
            skipped: [],
            held_out: [],
            tracked: [],
            name_taken: [],
            overlapping: [],
            errors: [],
            absorbed: [],
            already_ingesting: [],
            index_mismatch: null,
            skip_records_error: null,
        };
        let done = 0;
        let anyRan = false;
        for (const batch of batches) {
            for await (const event of this.api.uploadFiles(batch, signal)) {
                if (event.event === SSE_EVENT.DONE) {
                    anyRan = true;
                    const parsed = parseAddDoneEvent(event.data);
                    if (parsed) {
                        merged.added.push(...parsed.added);
                        merged.updated.push(...parsed.updated);
                        merged.removed.push(...parsed.removed);
                        merged.failed.push(...parsed.failed);
                        merged.skipped.push(...parsed.skipped);
                        merged.held_out.push(...parsed.held_out);
                        merged.tracked.push(...parsed.tracked);
                        merged.name_taken.push(...parsed.name_taken);
                        merged.overlapping.push(...parsed.overlapping);
                        merged.errors.push(...parsed.errors);
                        merged.absorbed.push(...parsed.absorbed);
                        merged.already_ingesting.push(...parsed.already_ingesting);
                        merged.unchanged += parsed.unchanged;
                        // The last batch's verdict is the state the index ends in.
                        merged.index_mismatch = parsed.index_mismatch;
                        // The first failure stands: a later batch that saves cleanly does not undo it.
                        merged.skip_records_error ??= parsed.skip_records_error;
                    }
                } else if (event.event === SSE_EVENT.FILE_START) {
                    const d = event.data as { current_file: number; total_files: number };
                    yield {
                        event: SSE_EVENT.FILE_START,
                        data: { current_file: done + d.current_file, total_files: total },
                    };
                } else if (event.event === SSE_EVENT.BATCH_PROGRESS) {
                    const d = event.data as BatchProgressPayload;
                    yield { event: SSE_EVENT.BATCH_PROGRESS, data: { ...d, current: done + d.current, total } };
                } else {
                    yield event;
                }
            }
            done += batch.length;
        }
        // The server sends no done when every source of a batch is busy.
        if (anyRan) yield { event: SSE_EVENT.DONE, data: merged };
    }

    cancelSync(): void {
        this.syncController?.abort();
        this.syncController = null;
    }

    private async runAdd(
        paths: string[],
        retryKeys: string[] = paths,
        retry?: () => void | Promise<void>,
        makeStream?: (signal: AbortSignal) => AsyncGenerator<SSEEvent, void>,
        label = "Adding files",
    ): Promise<void> {
        void maybeShowAnalyzeTip(this);
        const taskId = this.taskQueue.enqueue(label, TASK_TYPE.ADD, retry);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        for (const p of retryKeys) this.failedAddPaths.delete(p);
        this.syncController = new AbortController();
        this.taskQueue.registerAbort(taskId, this.syncController);

        try {
            const progress = new FileProgressTracker();
            let syncResult: AddDone | null = null;
            let ran = false;
            const busy = new Set<string>();
            const controller = this.syncController;
            const rawStream = makeStream
                ? makeStream(controller.signal)
                : this.api.addFiles(paths, true, controller.signal);
            for await (const event of withIdleTimeout(rawStream, STREAM_IDLE_TIMEOUT_MS, () => controller.abort())) {
                if (event.event === SSE_EVENT.FILE_START) {
                    const d = event.data as { current_file: number; total_files: number };
                    progress.startFile(d.current_file, d.total_files);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_FILE.replace("{current}", String(d.current_file)).replace(
                            "{total}",
                            String(d.total_files),
                        ),
                    );
                } else if (event.event === SSE_EVENT.OCR_START) {
                    const detail = ocrStartDetail(event.data);
                    if (detail !== null) this.taskQueue.update(taskId, progress.percent(), detail);
                } else if (event.event === SSE_EVENT.EXTRACT) {
                    const d = event.data as { page: number; total_pages: number; file: string };
                    progress.setExtractFraction(d.page, d.total_pages);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_EXTRACTING.replace("{file}", d.file)
                            .replace("{page}", String(d.page))
                            .replace("{total}", String(d.total_pages)),
                    );
                } else if (event.event === SSE_EVENT.EMBED) {
                    const d = event.data as { chunk: number; total_chunks: number };
                    progress.setEmbedFraction(d.chunk, d.total_chunks);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_EMBEDDING.replace("{chunk}", String(d.chunk)).replace(
                            "{total}",
                            String(d.total_chunks),
                        ),
                    );
                } else if (event.event === SSE_EVENT.BATCH_PROGRESS) {
                    const d = event.data as BatchProgressPayload;
                    progress.completeFile(d.current, d.total);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_BATCH(d.current, d.total, d.file, d.status),
                    );
                } else if (event.event === SSE_EVENT.DONE) {
                    ran = true;
                    const parsed = parseAddDoneEvent(event.data);
                    if (parsed) syncResult = parsed;
                } else if (event.event === SSE_EVENT.ALREADY_INGESTING) {
                    const d = (event.data ?? {}) as { source?: string };
                    busy.add(typeof d.source === "string" && d.source ? d.source : paths[0]);
                } else if (event.event === SSE_EVENT.ERROR) {
                    const d = event.data as { message?: string } | string;
                    const msg = extractSseErrorMessage(d, MESSAGES.ERROR_UNKNOWN);
                    new Notice(MESSAGES.ERROR_ADD_FAILED_DETAIL(msg));
                    this.taskQueue.fail(taskId, msg);
                    this.markAddFailed(retryKeys);
                    return;
                }
            }

            for (const source of syncResult?.already_ingesting ?? []) busy.add(source);
            if (busy.size > 0) {
                const names = [...busy].join(", ");
                // No done event: every source is busy, so this add ran nothing.
                if (!ran) {
                    new Notice(MESSAGES.NOTICE_ALREADY_INGESTING(names));
                    this.taskQueue.markWaiting(taskId, MESSAGES.STATUS_WAITING_ON_SERVER);
                    return;
                }
                new Notice(MESSAGES.NOTICE_ADD_BUSY(names));
            }

            if (syncResult) {
                const refused = noticeAddRefusals(syncResult);
                if (!noticeSyncProblems(syncResult)) {
                    const summary = summarizeSyncResult(syncResult);
                    if (summary) new Notice(MESSAGES.NOTICE_SYNC_SUMMARY(summary));
                    else if (!refused && busy.size === 0) new Notice(MESSAGES.STATUS_NOTHING_NEW);
                }
            }
            this.taskQueue.complete(taskId);
        } catch (err) {
            if (err instanceof StreamIdleError) {
                new Notice(MESSAGES.ERROR_STREAM_IDLE);
                this.taskQueue.fail(taskId, MESSAGES.ERROR_STREAM_IDLE);
                this.markAddFailed(retryKeys);
            } else if (err instanceof Error && err.name === ERROR_NAME.ABORT_ERROR) {
                new Notice(MESSAGES.STATUS_ADD_CANCELLED);
                this.taskQueue.cancel(taskId);
                this.markAddFailed(retryKeys);
            } else if (err instanceof SessionTokenError) {
                const msg = sessionTokenInvalidMessage(this.settings.serverMode);
                new Notice(msg);
                this.taskQueue.fail(taskId, msg);
                this.markAddFailed(retryKeys);
            } else {
                console.error("[lilbee] add failed:", err);
                const raw = errorMessage(err, MESSAGES.ERROR_CANNOT_CONNECT);
                const msg = extractServerErrorDetail(raw) ?? raw;
                new Notice(MESSAGES.ERROR_ADD_FAILED_DETAIL(msg));
                this.taskQueue.fail(taskId, msg);
                this.markAddFailed(retryKeys);
            }
        } finally {
            this.syncController = null;
        }
    }

    private markAddFailed(paths: string[]): void {
        for (const p of paths) this.failedAddPaths.add(p);
    }

    /** Enqueue a model pull and open the Task Center so the download is visible. */
    enqueuePull(name: string): string | null {
        const taskId = this.taskQueue.enqueue(name, TASK_TYPE.PULL);
        if (taskId !== null) void this.activateTaskView();
        return taskId;
    }

    async activateTaskView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_TASKS);
        if (existing.length > 0) {
            void this.app.workspace.revealLeaf(existing[0]);
            return;
        }
        const leaf = this.app.workspace.getRightLeaf(false);
        if (leaf) {
            await leaf.setViewState({ type: VIEW_TYPE_TASKS, active: true });
            void this.app.workspace.revealLeaf(leaf);
        }
    }

    refreshOpenWikiViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_WIKI)) {
            void (leaf.view as WikiView).refresh();
        }
    }

    async activateMemoriesView(): Promise<void> {
        await openMemoriesView(this.app);
    }

    refreshMemoryViews(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_MEMORIES)) {
            void (leaf.view as MemoriesView).reload();
        }
    }

    /** When the running server predates the /api/placement routes, explain and
     *  offer to jump straight to Settings, where the version picker lives. */
    private async openPlacementGated(open: () => Promise<void>): Promise<void> {
        if (this.serverSupportsPlacement()) {
            await open();
            return;
        }
        const modal = new ConfirmModal(this.app, MESSAGES.PLACEMENT_UPDATE_SERVER_PROMPT);
        modal.open();
        if (await modal.result) this.openPluginSettings();
    }

    /** Open the placement view in a main-area tab (it is wider than the sidebar views). */
    async activatePlacementView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_PLACEMENT);
        if (existing.length > 0) {
            void this.app.workspace.revealLeaf(existing[0]);
            return;
        }
        if (this.openingPlacementLeaf) return;
        this.openingPlacementLeaf = true;
        try {
            // "tab" is the explicit form; the boolean getLeaf(true) is deprecated.
            const leaf = this.app.workspace.getLeaf("tab");
            if (leaf) {
                await leaf.setViewState({ type: VIEW_TYPE_PLACEMENT, active: true });
                void this.app.workspace.revealLeaf(leaf);
            }
        } finally {
            this.openingPlacementLeaf = false;
        }
    }

    private async openPlacementBesideChat(chatLeaf: WorkspaceLeaf): Promise<void> {
        if (this.openingPlacementLeaf) return;
        this.openingPlacementLeaf = true;
        try {
            await revealPlacementBeside(this.app, chatLeaf);
        } finally {
            this.openingPlacementLeaf = false;
        }
    }

    openPluginSettings(): void {
        openPluginSettingsById(this.app, this.manifest.id);
    }

    /**
     * Re-render the Settings tab if (and only if) the open tab is ours.
     * Called whenever server-owned state — active models, persisted config,
     * server reachability — changes from somewhere other than the Settings
     * UI itself, so the rendered controls don't lie about the live state.
     */
    refreshSettingsTab(): void {
        const setting = (this.app as unknown as { setting?: { activeTab?: unknown } }).setting;
        const activeTab = setting?.activeTab;
        if (activeTab instanceof LilbeeSettingTab) {
            activeTab.refresh();
        }
    }

    // Re-sync the model rail in every open chat view after a model is switched
    // elsewhere (e.g. the catalog), so the pills don't show a stale selection.
    /** Repaint the degradation banner in every open chat view. The health probe
     *  owns the data and runs on its own cadence, so the view cannot pull it. */
    refreshOpenChatWarnings(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
            const view = leaf.view;
            if (view instanceof ChatView) view.refreshHealthWarnings();
        }
    }

    refreshOpenChatRails(): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT)) {
            const view = leaf.view;
            if (view instanceof ChatView) view.refreshRail();
        }
    }

    async activateWikiView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_WIKI);
        if (existing.length > 0) {
            void this.app.workspace.revealLeaf(existing[0]);
            return;
        }
        const leaf = this.app.workspace.getRightLeaf(false);
        if (leaf) {
            await leaf.setViewState({ type: VIEW_TYPE_WIKI, active: true });
            void this.app.workspace.revealLeaf(leaf);
        }
    }

    /** Reveal an already-open chat leaf; its rail can predate a model change. */
    private revealChatLeaf(leaf: WorkspaceLeaf): void {
        void this.app.workspace.revealLeaf(leaf);
        if (leaf.view instanceof ChatView) leaf.view.refreshRail();
    }

    async activateChatView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE_CHAT);
        if (existing.length > 0) {
            this.revealChatLeaf(existing[0]);
            return;
        }
        if (this.openingChatLeaf) return;
        this.openingChatLeaf = true;
        try {
            const leaf = this.app.workspace.getRightLeaf(false);
            if (leaf) {
                await leaf.setViewState({ type: VIEW_TYPE_CHAT, active: true });
                void this.app.workspace.revealLeaf(leaf);
            }
        } finally {
            this.openingChatLeaf = false;
        }
    }

    /**
     * Tile the plugin's views as side-by-side columns in the main area: chat and
     * the Task Center always, plus wiki, memories, and placement when they are
     * already open. Reuses open leaves (chat keeps its conversation) and splits
     * any it has to create beside the previous one. Bind a hotkey in Settings → Hotkeys.
     */
    async arrangeViews(): Promise<void> {
        if (this.openingChatLeaf) return;
        this.openingChatLeaf = true;
        try {
            const workspace = this.app.workspace;
            const openChat = workspace.getLeavesOfType(VIEW_TYPE_CHAT)[0] ?? null;
            const included = [
                VIEW_TYPE_CHAT,
                VIEW_TYPE_TASKS,
                VIEW_TYPE_WIKI,
                VIEW_TYPE_MEMORIES,
                VIEW_TYPE_PLACEMENT,
            ].filter(
                (type) =>
                    type === VIEW_TYPE_CHAT || type === VIEW_TYPE_TASKS || workspace.getLeavesOfType(type).length > 0,
            );
            let anchor: WorkspaceLeaf | null = null;
            for (const type of included) {
                let leaf = workspace.getLeavesOfType(type)[0] ?? null;
                if (!leaf) {
                    // Tile as side-by-side columns in the main area: a fresh tab
                    // for the first view, then vertical splits beside it.
                    leaf = anchor ? workspace.createLeafBySplit(anchor, "vertical") : workspace.getLeaf("tab");
                    if (!leaf) continue;
                    await leaf.setViewState({ type, active: true });
                }
                anchor = leaf;
            }
            for (const type of included) {
                const leaf = workspace.getLeavesOfType(type)[0];
                if (leaf === openChat) this.revealChatLeaf(leaf);
                else if (leaf) void workspace.revealLeaf(leaf);
            }
        } finally {
            this.openingChatLeaf = false;
        }
    }

    private registerPendingSyncHintWatchers(): void {
        const handler = (file: TAbstractFile) => {
            if (this.wikiSync?.isWikiPath(file.path)) return;
            // Skip paths the server itself writes into the vault — they're
            // already known sources, not work to sync.
            if (file.path.startsWith(MANAGED_DOCS_PREFIX)) return;
            this.schedulePendingSyncHint();
        };
        const vault = this.app.vault;
        this.registerEvent(vault.on("create", handler));
        this.registerEvent(vault.on("modify", handler));
        this.registerEvent(vault.on("delete", handler));
        this.registerEvent(vault.on("rename", handler));
    }

    private schedulePendingSyncHint(): void {
        if (this.pendingHintTimeout) {
            window.clearTimeout(this.pendingHintTimeout);
        }
        this.pendingHintTimeout = window.setTimeout(() => {
            this.pendingHintTimeout = null;
            // Bail if the plugin was unloaded between scheduling and firing.
            // The statusBarEl guard inside updatePendingSyncHint covers this,
            // but the explicit check here keeps the contract local.
            if (!this.statusBarEl) return;
            void this.updatePendingSyncHint();
        }, PENDING_SYNC_HINT_DEBOUNCE_MS);
    }

    private async countPendingSync(): Promise<number> {
        // Only managed mode with vault storage points the server's documents_dir at
        // <vault>/lilbee; elsewhere Sync can't reconcile these files, so don't count them.
        if (this.settings.serverMode !== SERVER_MODE.MANAGED || !this.settings.storeContentInVault) {
            return 0;
        }
        // The vault adapter can be gone if the timer fires after the host
        // environment teared down (vitest end-of-file cleanup while a real
        // setTimeout was still pending). Bail cleanly instead of crashing.
        const files = this.app?.vault?.getFiles?.();
        if (!Array.isArray(files)) return 0;
        // Only count files inside lilbee's managed document folder
        // (<vault>/lilbee/). That's the scope `Sync vault` actually
        // reconciles. Loose vault notes live outside it and are indexed
        // only via the explicit Add action (which copies them in), so
        // counting them here would show a count that sync can never clear.
        const docFiles = files
            .filter((f) => SUPPORTED_SYNC_EXTENSIONS.has(f.extension.toLowerCase()))
            .filter((f) => f.path.startsWith(MANAGED_DOCS_PREFIX) && !this.wikiSync?.isWikiPath(f.path));
        const known = new Set<string>();
        try {
            // Sources are relative paths; the basename is the key shared with vault files.
            let offset = 0;
            const limit = 100;
            while (true) {
                const page = await this.api.listDocuments(undefined, limit, offset);
                for (const d of page.documents) known.add(basename(d.filename));
                if (!page.has_more || page.documents.length === 0) break;
                offset += page.documents.length;
            }
        } catch {
            // Server offline — leave the hint hidden rather than guessing.
            return 0;
        }
        return docFiles.filter((f) => !known.has(f.name)).length;
    }

    async updatePendingSyncHint(): Promise<void> {
        if (!this.syncPillEl) return;
        const count = await this.countPendingSync();
        if (!this.syncPillEl) return;
        // countPendingSync returns 0 when the server is unreachable, so the
        // pill naturally hides when lilbee isn't up — the main status pill
        // owns the running/stopped state, this one only the sync count.
        this.pendingSyncCount = count;
        if (count > 0) {
            this.syncPillEl.setText(MESSAGES.STATUS_SYNC_PILL(count));
            this.syncPillEl.show();
        } else {
            this.syncPillEl.hide();
        }
    }

    async runWikiLint(): Promise<void> {
        const taskId = this.taskQueue.enqueue("Wiki lint", TASK_TYPE.WIKI);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        try {
            const result = await this.api.wikiLint();
            this.taskQueue.complete(taskId);
            new Notice(MESSAGES.NOTICE_WIKI_LINT_DONE(result.issues.length), NOTICE_DURATION_MS);
            new LintModal(this.app, result.issues).open();
        } catch (err) {
            const msg = errorMessage(err, MESSAGES.ERROR_UNKNOWN);
            this.taskQueue.fail(taskId, msg);
        }
    }

    /**
     * Refresh the wiki across every ingested source.
     *
     * The run issues per-source LLM calls and can take minutes, so the server
     * streams its progress and closes with a `done` event carrying the summary.
     * Aborting stops it at the next source boundary and releases the server's
     * build mutex, so a cancelled run does not block the other wiki commands.
     */
    async runWikiUpdate(): Promise<void> {
        const taskId = this.taskQueue.enqueue(MESSAGES.TASK_WIKI_UPDATE, TASK_TYPE.WIKI);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        const controller = new AbortController();
        this.taskQueue.registerAbort(taskId, controller);
        try {
            let count = 0;
            for await (const event of this.api.wikiUpdate(controller.signal)) {
                if (event.event === SSE_EVENT.WIKI_PAGE) {
                    const d = event.data as WikiPagePayload;
                    // A phase with no unit count reports total 0; -1 keeps the
                    // bar indeterminate rather than dividing by zero.
                    const pct = d.total > 0 ? Math.round((d.current / d.total) * 100) : -1;
                    this.taskQueue.update(taskId, pct, MESSAGES.TASK_WIKI_PAGE(d.label, d.current, d.total));
                } else if (event.event === SSE_EVENT.WIKI_PHASE) {
                    const d = event.data as WikiPhasePayload;
                    this.taskQueue.update(taskId, -1, MESSAGES.TASK_WIKI_PHASE(d.phase));
                } else if (event.event === SSE_EVENT.DONE) {
                    count = (event.data as WikiBuildResult).count;
                } else if (event.event === SSE_EVENT.ERROR) {
                    const d = event.data as { message?: string } | string;
                    throw new Error(extractSseErrorMessage(d, MESSAGES.ERROR_UNKNOWN));
                }
            }
            this.taskQueue.complete(taskId);
            new Notice(MESSAGES.NOTICE_WIKI_UPDATE_DONE(count), NOTICE_DURATION_MS);
            this.refreshOpenWikiViews();
            if (this.wikiSync) {
                void this.reconcileWiki();
            }
        } catch (err) {
            this.taskQueue.fail(taskId, errorMessage(err, MESSAGES.ERROR_UNKNOWN));
        }
    }

    async runWikiPrune(): Promise<void> {
        const modal = new ConfirmModal(this.app, MESSAGES.NOTICE_WIKI_PRUNE_CONFIRM);
        modal.open();
        const confirmed = await modal.result;
        if (!confirmed) return;

        const taskId = this.taskQueue.enqueue("Wiki prune", TASK_TYPE.WIKI);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        try {
            const result = await this.api.wikiPrune();
            this.taskQueue.complete(taskId);
            new Notice(MESSAGES.NOTICE_WIKI_PRUNE_DONE(result.archived), NOTICE_DURATION_MS);
            this.refreshOpenWikiViews();
            // Reconcile vault after pruning
            if (this.wikiSync) {
                void this.reconcileWiki();
            }
        } catch (err) {
            const msg = errorMessage(err, MESSAGES.ERROR_UNKNOWN);
            this.taskQueue.fail(taskId, msg);
        }
    }

    /** Download Chromium so the crawler can render with a browser. True once it is installed. */
    async installCrawlerBrowser(): Promise<boolean> {
        const taskId = this.taskQueue.enqueue(MESSAGES.TASK_CRAWLER_BROWSER_SETUP, TASK_TYPE.SETUP);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return false;
        }
        const controller = new AbortController();
        this.taskQueue.registerAbort(taskId, controller);
        try {
            const error = await this.drainCrawlerSetup(taskId, controller.signal);
            if (error !== null) {
                this.taskQueue.fail(taskId, error);
                new Notice(MESSAGES.ERROR_CRAWLER_SETUP_FAILED.replace("{error}", error));
                return false;
            }
            this.taskQueue.complete(taskId);
            this.api.invalidateCapability(CAPABILITY.CRAWLING_BROWSER);
            new Notice(MESSAGES.NOTICE_CRAWLER_BROWSER_READY, NOTICE_DURATION_MS);
            return true;
        } catch (err) {
            const msg = errorMessage(err, MESSAGES.ERROR_UNKNOWN);
            this.taskQueue.fail(taskId, msg);
            new Notice(MESSAGES.ERROR_CRAWLER_SETUP_FAILED.replace("{error}", msg));
            return false;
        }
    }

    /** A download with no announced total stays indeterminate rather than dividing by zero. */
    private renderSetupProgress(taskId: string, d: SetupProgressPayload): void {
        const pct = d.total_bytes ? (d.downloaded_bytes / d.total_bytes) * 100 : -1;
        this.taskQueue.update(taskId, pct, formatSetupDetail(d.downloaded_bytes, d.total_bytes));
    }

    /** Renders the setup stream onto `taskId`. Returns null on success, else the error text. */
    private async drainCrawlerSetup(taskId: string, signal: AbortSignal): Promise<string | null> {
        let outcome: string | null = MESSAGES.ERROR_CRAWLER_SETUP_INCOMPLETE;
        for await (const event of this.api.setupCrawler(signal)) {
            switch (event.event) {
                case SSE_EVENT.SETUP_START: {
                    const d = event.data as SetupStartPayload;
                    this.taskQueue.update(taskId, 0, formatSetupDetail(0, d.size_estimate_bytes));
                    break;
                }
                case SSE_EVENT.SETUP_PROGRESS:
                    this.renderSetupProgress(taskId, event.data as SetupProgressPayload);
                    break;
                case SSE_EVENT.SETUP_DONE: {
                    const d = event.data as SetupDonePayload;
                    outcome = d.success ? null : (d.error ?? MESSAGES.ERROR_UNKNOWN);
                    break;
                }
            }
        }
        return outcome;
    }

    async runCrawl(
        url: string,
        depth: number | null,
        maxPages: number | null,
        renderMode?: CrawlRenderMode,
        includeSubdomains?: boolean,
        login?: CrawlLogin,
    ): Promise<void> {
        const taskId = this.taskQueue.enqueue(`Crawl ${url}`, TASK_TYPE.CRAWL);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        const controller = new AbortController();
        this.taskQueue.registerAbort(taskId, controller);
        let setupTaskId: string | null = null;
        let setupResolved = false;
        try {
            let pageCount = 0;
            let failedCount = 0;
            const rawStream = this.api.crawl(
                url,
                depth,
                maxPages,
                controller.signal,
                renderMode,
                includeSubdomains,
                login,
            );
            for await (const event of withIdleTimeout(rawStream, STREAM_IDLE_TIMEOUT_MS, () => controller.abort())) {
                switch (event.event) {
                    case SSE_EVENT.SETUP_START: {
                        // Always surface the preparing-crawler stage on the crawl task —
                        // covers both the Chromium download and the first-run browser warmup.
                        this.taskQueue.update(taskId, -1, MESSAGES.STATUS_TASK_CRAWLER_PREPARING);
                        // Only track a separate download sub-task for a real install (one
                        // with a size estimate). The browser warmup has none and would
                        // otherwise show a misleading "0 MB" download.
                        const d = event.data as SetupStartPayload;
                        if (d.size_estimate_bytes && setupTaskId === null) {
                            setupTaskId = this.taskQueue.enqueue("Chromium setup", TASK_TYPE.SETUP);
                            if (setupTaskId !== null) {
                                this.taskQueue.update(setupTaskId, 0, formatSetupDetail(0, d.size_estimate_bytes));
                            }
                        }
                        break;
                    }
                    case SSE_EVENT.SETUP_PROGRESS: {
                        if (setupTaskId === null) break;
                        this.renderSetupProgress(setupTaskId, event.data as SetupProgressPayload);
                        break;
                    }
                    case SSE_EVENT.SETUP_DONE: {
                        const d = event.data as SetupDonePayload;
                        setupResolved = true;
                        if (d.success) {
                            if (setupTaskId !== null) this.taskQueue.complete(setupTaskId);
                            this.taskQueue.update(taskId, -1, "");
                        } else {
                            const err = d.error ?? MESSAGES.ERROR_UNKNOWN;
                            if (setupTaskId !== null) this.taskQueue.fail(setupTaskId, err);
                            this.taskQueue.fail(taskId, MESSAGES.ERROR_CRAWLER_SETUP_FAILED_SHORT);
                            new Notice(MESSAGES.ERROR_CRAWLER_SETUP_FAILED.replace("{error}", err));
                            return;
                        }
                        break;
                    }
                    case SSE_EVENT.CRAWL_START:
                        break;
                    case SSE_EVENT.CRAWL_PAGE: {
                        pageCount++;
                        this.taskQueue.update(taskId, -1, `${pageCount} pages`);
                        break;
                    }
                    case SSE_EVENT.CRAWL_PAGE_FAILED: {
                        failedCount++;
                        break;
                    }
                    case SSE_EVENT.CRAWL_DONE: {
                        const d = event.data as { pages_crawled?: number };
                        this.taskQueue.complete(taskId);
                        new Notice(MESSAGES.NOTICE_CRAWL_DONE(d.pages_crawled ?? pageCount, failedCount));
                        void this.triggerSync(undefined, SYNC_TRIGGER.AUTOMATIC);
                        return;
                    }
                    case SSE_EVENT.CRAWL_ERROR:
                    case SSE_EVENT.ERROR: {
                        const d = event.data as { message?: string };
                        this.taskQueue.fail(taskId, d.message ?? "unknown");
                        new Notice(MESSAGES.ERROR_CRAWL_ERROR.replace("{msg}", d.message ?? "unknown"));
                        return;
                    }
                }
            }
            this.taskQueue.complete(taskId);
        } catch (err) {
            if (setupTaskId !== null && !setupResolved) {
                this.taskQueue.fail(setupTaskId, MESSAGES.ERROR_CRAWLER_SETUP_FAILED_SHORT);
            }
            if (err instanceof StreamIdleError) {
                new Notice(MESSAGES.ERROR_STREAM_IDLE);
                this.taskQueue.fail(taskId, MESSAGES.ERROR_STREAM_IDLE);
                return;
            }
            const msg = errorMessage(err, MESSAGES.ERROR_UNKNOWN);
            this.taskQueue.fail(taskId, msg);
            new Notice(MESSAGES.ERROR_CRAWL_FAILED.replace("{msg}", msg));
        }
    }

    async triggerSync(options?: SyncOptions, trigger: SyncTrigger = SYNC_TRIGGER.USER): Promise<void> {
        if (!this.statusBarEl) return;
        if (trigger === SYNC_TRIGGER.USER) void maybeShowAnalyzeTip(this);
        // One sync at a time: a user trigger reports the running one, an automatic one defers.
        if (this.taskQueue.hasPending(TASK_TYPE.SYNC)) {
            if (trigger === SYNC_TRIGGER.USER) new Notice(MESSAGES.NOTICE_SYNC_IN_PROGRESS);
            else this.deferredSync = { options };
            return;
        }
        const taskId = this.taskQueue.enqueue(syncTaskLabel(options), TASK_TYPE.SYNC);
        if (taskId === null) {
            new Notice(MESSAGES.NOTICE_QUEUE_FULL);
            return;
        }
        this.syncController = new AbortController();
        this.taskQueue.registerAbort(taskId, this.syncController);

        try {
            const progress = new FileProgressTracker();
            let syncResult: AddDone | null = null;
            const controller = this.syncController;
            const rawStream = this.api.syncStream(controller.signal, options);
            for await (const event of withIdleTimeout(rawStream, STREAM_IDLE_TIMEOUT_MS, () => controller.abort())) {
                if (event.event === SSE_EVENT.FILE_START) {
                    const d = event.data as { current_file: number; total_files: number };
                    progress.startFile(d.current_file, d.total_files);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_SYNCING_FILE.replace("{current}", String(d.current_file)).replace(
                            "{total}",
                            String(d.total_files),
                        ),
                    );
                } else if (event.event === SSE_EVENT.OCR_START) {
                    const detail = ocrStartDetail(event.data);
                    if (detail !== null) this.taskQueue.update(taskId, progress.percent(), detail);
                } else if (event.event === SSE_EVENT.EXTRACT) {
                    const d = event.data as { page: number; total_pages: number; file: string };
                    progress.setExtractFraction(d.page, d.total_pages);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_EXTRACTING.replace("{file}", d.file)
                            .replace("{page}", String(d.page))
                            .replace("{total}", String(d.total_pages)),
                    );
                } else if (event.event === SSE_EVENT.EMBED) {
                    const d = event.data as { chunk: number; total_chunks: number };
                    progress.setEmbedFraction(d.chunk, d.total_chunks);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_EMBEDDING.replace("{chunk}", String(d.chunk)).replace(
                            "{total}",
                            String(d.total_chunks),
                        ),
                    );
                } else if (event.event === SSE_EVENT.BATCH_PROGRESS) {
                    const d = event.data as BatchProgressPayload;
                    progress.completeFile(d.current, d.total);
                    this.taskQueue.update(
                        taskId,
                        progress.percent(),
                        MESSAGES.STATUS_TASK_BATCH(d.current, d.total, d.file, d.status),
                    );
                } else if (event.event === SSE_EVENT.DONE) {
                    const parsed = parseAddDoneEvent(event.data);
                    if (parsed) syncResult = parsed;
                } else if (event.event === SSE_EVENT.ERROR) {
                    const d = event.data as { message?: string } | string;
                    const msg = extractSseErrorMessage(d, MESSAGES.ERROR_UNKNOWN);
                    new Notice(MESSAGES.STATUS_SYNC_FAILED);
                    this.taskQueue.fail(taskId, msg);
                    return;
                }
            }

            if (syncResult && !noticeSyncProblems(syncResult)) {
                const summary = summarizeSyncResult(syncResult);
                if (summary) new Notice(MESSAGES.STATUS_SYNCED.replace("{summary}", summary));
            }
            this.taskQueue.complete(taskId);
        } catch (err) {
            if (err instanceof StreamIdleError) {
                new Notice(MESSAGES.ERROR_STREAM_IDLE);
                this.taskQueue.fail(taskId, MESSAGES.ERROR_STREAM_IDLE);
            } else if (err instanceof Error && err.name === ERROR_NAME.ABORT_ERROR) {
                new Notice(MESSAGES.STATUS_SYNC_CANCELLED);
                this.taskQueue.cancel(taskId);
            } else if (err instanceof SessionTokenError) {
                const msg = sessionTokenInvalidMessage(this.settings.serverMode);
                new Notice(msg);
                this.taskQueue.fail(taskId, msg);
            } else {
                console.error("[lilbee] sync failed:", err);
                new Notice(MESSAGES.STATUS_SYNC_FAILED);
                this.taskQueue.fail(taskId, MESSAGES.ERROR_CANNOT_CONNECT);
            }
        } finally {
            this.syncController = null;
            this.schedulePendingSyncHint();
            this.runDeferredSync();
        }
    }

    /** Runs the sync deferred during this one; the sync task is terminal before this fires. */
    private runDeferredSync(): void {
        const deferred = this.deferredSync;
        if (!deferred) return;
        this.deferredSync = null;
        void this.triggerSync(deferred.options, SYNC_TRIGGER.AUTOMATIC);
    }
}
