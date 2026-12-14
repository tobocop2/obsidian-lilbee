import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import { windowStub } from "./window-stub";
import addSummary from "./fixtures/add-summary.json";
import { Notice, TFile, TFolder } from "obsidian";
import { App, MockElement, Plugin, WorkspaceLeaf } from "./__mocks__/obsidian";
import { electronDialog } from "../src/utils/file-dialog";
import {
    CAPABILITY,
    CHAT_STATUS,
    DEFAULT_SETTINGS,
    DEFAULT_SHARED_CONFIG,
    INDETERMINATE_PROGRESS,
    LOGS_DIR,
    LOG_FILE,
    MODEL_INFO_SOURCE,
    MODEL_TASK,
    SETUP_OUTCOME,
    SSE_EVENT,
    SYNC_TRIGGER,
} from "../src/types";
import { HEALTH_PROBE_INTERVAL_MS, STREAM_IDLE_TIMEOUT_MS } from "../src/utils";
import { displayLabelForRef } from "../src/utils/model-ref";
import { VaultRegistry } from "../src/vault-registry";
import { FileProgressTracker } from "../src/main";
import { MESSAGES } from "../src/locales/en";
import { ConfirmModal } from "../src/views/confirm-modal";
import { ChatView } from "../src/views/chat-view";
import { ServerBinary, getLatestRelease } from "../src/server-binary";
import { ManagedConsentModal } from "../src/views/managed-consent-modal";
import { exportDatasetToDisk, importDatasetFromDisk } from "../src/dataset-io";
vi.mock("../src/dataset-io", () => ({
    exportDatasetToDisk: vi.fn().mockResolvedValue(undefined),
    importDatasetFromDisk: vi.fn().mockResolvedValue(undefined),
}));
import { exportDiagnostics } from "../src/diagnostics-export";
import { ok, err } from "../src/result";
vi.mock("../src/diagnostics-export", () => ({
    exportDiagnostics: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/api", async (importOriginal) => ({
    // The status helpers stay real: main.ts classifies a failed config PATCH with them.
    ...(await importOriginal<typeof import("../src/api")>()),
    SessionTokenError: class SessionTokenError extends Error {
        readonly status: number;
        constructor(status: number, body: string) {
            super(`Session token invalid (HTTP ${status}): ${body}`);
            this.name = "SessionTokenError";
            this.status = status;
        }
    },
    LilbeeClient: vi.fn().mockImplementation(function () {
        return {
            status: vi.fn(),
            syncStream: vi.fn(),
            search: vi.fn(),
            ask: vi.fn(),
            chatStream: vi.fn(),
            listModels: vi.fn().mockRejectedValue(new Error("offline")),
            pullModel: vi.fn(),
            setChatModel: vi.fn(),
            setToken: vi.fn(),
            setTokenProvider: vi.fn(),
            setOutcomeCallback: vi.fn(),
            setBaseUrl: vi.fn(),
            health: vi.fn().mockResolvedValue({ isErr: () => false, isOk: () => true, value: { status: "ok" } }),
            // Default config matches the test vault layout so the fire-and-forget
            // configureManagedStorage() in startManagedServer() hits the early
            // no-op exit instead of throwing on a missing method.
            config: vi.fn().mockResolvedValue({ documents_dir: "/test/vault/lilbee", vault_base: "/test/vault" }),
            // Default to "no agent CLIs installed" so the fire-and-forget
            // runAgentBoot() in startManagedServer() stops before the picker.
            getAgentConfigIndex: vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { clients: [] } }),
            getAgentConfig: vi.fn(),
            addFiles: vi.fn(),
            crawl: vi.fn(),
            wikiLint: vi.fn(),
            wikiGenerate: vi.fn(),
            wikiPrune: vi.fn(),
            listDocuments: vi.fn(),
            warmStream: vi.fn(),
            wikiStatus: vi.fn(),
        };
    }),
}));

// We also need to mock the views to avoid loading heavy deps
vi.mock("../src/views/chat-view", () => ({
    VIEW_TYPE_CHAT: "lilbee-chat",
    ChatView: vi.fn().mockImplementation(function () {
        return {};
    }),
}));

vi.mock("../src/views/search-modal", () => ({
    SearchModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/catalog-modal", () => ({
    CatalogModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/model-picker-modal", () => ({
    ModelPickerModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/model-info-modal", () => ({
    ModelInfoModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/crawl-modal", () => ({
    CrawlModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/documents-modal", () => ({
    DocumentsModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/status-modal", () => ({
    StatusModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

vi.mock("../src/views/gatekeeper-modal", () => ({
    GatekeeperModal: vi.fn().mockImplementation(function () {
        return { open: mockGatekeeperOpen };
    }),
}));

vi.mock("../src/views/setup-wizard", () => ({
    SetupWizard: vi.fn().mockImplementation(function () {
        return { open: vi.fn(), close: vi.fn() };
    }),
}));

// Controllable consent-modal result for the managed-mode gate tests. Default
// "download" so the gate proceeds to startManagedServer when the binary is
// absent; per-test overrides exercise the external / cancel branches.
let mockConsentResult: { kind: "download" | "external" | "cancel" } = { kind: "download" };
const mockConsentOpen = vi.fn();
vi.mock("../src/views/managed-consent-modal", () => ({
    ManagedConsentModal: vi.fn().mockImplementation(function () {
        return {
            openConsent: () => {
                mockConsentOpen();
                return Promise.resolve(mockConsentResult);
            },
        };
    }),
}));

// Controllable agent-picker result. The modal has its own tests; here it only
// needs to answer, so the plugin's gating and follow-through are observable.
let mockAgentPickerResult: unknown = { kind: "dismiss" };
const mockAgentPickerOpen = vi.fn();
vi.mock("../src/views/agent-picker-modal", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../src/views/agent-picker-modal")>();
    return {
        ...actual,
        AgentPickerModal: vi.fn().mockImplementation(function () {
            return {
                openPicker: () => {
                    mockAgentPickerOpen();
                    return Promise.resolve(mockAgentPickerResult);
                },
            };
        }),
    };
});

vi.mock("../src/views/wiki-view", () => ({
    VIEW_TYPE_WIKI: "lilbee-wiki",
    WikiView: vi.fn().mockImplementation(function () {
        return { refresh: vi.fn() };
    }),
}));

const mockLintModalOpen = vi.fn();
vi.mock("../src/views/lint-modal", () => ({
    LintModal: vi.fn().mockImplementation(function () {
        return { open: mockLintModalOpen };
    }),
}));

const mockDraftModalOpen = vi.fn();
vi.mock("../src/views/draft-modal", () => ({
    DraftModal: vi.fn().mockImplementation(function () {
        return { open: mockDraftModalOpen };
    }),
}));

let mockConfirmModalResult = true;
// Implementation is (re)applied in beforeEach: vitest 4 drops a factory mock's
// persisted implementation once a test spies on the export and restores it.
vi.mock("../src/views/confirm-modal", () => ({
    ConfirmModal: vi.fn(),
}));

const profileFlows = vi.hoisted(() => ({
    chooseProfile: vi.fn(),
    saveProfileAs: vi.fn(),
    updateProfile: vi.fn(),
    discardProfileChanges: vi.fn(),
    importProfile: vi.fn(),
    exportProfile: vi.fn(),
    duplicateProfile: vi.fn(),
    renameProfile: vi.fn(),
    deleteProfile: vi.fn(),
    pickProfileFor: vi.fn(),
    activeProfileName: vi.fn(),
    libraryOpen: vi.fn(),
}));
vi.mock("../src/profiles", async (importOriginal) => {
    const { libraryOpen: _libraryOpen, ...flows } = profileFlows;
    return { ...(await importOriginal<typeof import("../src/profiles")>()), ...flows };
});
vi.mock("../src/views/profile-library-modal", () => ({
    ProfileLibraryModal: function (this: { open: () => void }) {
        this.open = profileFlows.libraryOpen;
    },
}));

const analyzeFlows = vi.hoisted(() => ({
    runAnalyze: vi.fn(),
    maybeShowAnalyzeTip: vi.fn(),
    dismissAnalyzeTip: vi.fn(),
}));
vi.mock("../src/analyze", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/analyze")>()),
    ...analyzeFlows,
}));

/** What the ServerBinary mock reports as installed and returns from ensure. */
const INSTALLED = {
    path: "/fake/bin/lilbee",
    release: "v0.5.0",
    assetName: "lilbee-linux-x86_64",
    variant: "default",
    source: "cache",
};
const mockEnsure = vi.fn().mockResolvedValue(INSTALLED);
const mockInstalled = vi.fn().mockReturnValue(INSTALLED);
/** A ServerBinary stand-in for calling ensureBinaryWithUi directly. */
const fakeBinary = { installed: mockInstalled, ensure: mockEnsure };
const mockUpdateModalOpen = vi.fn();
const mockUpdateModal = vi.fn();
vi.mock("../src/views/update-available-modal", () => ({
    UpdateAvailableModal: function (this: { open: () => void }, ...args: unknown[]) {
        mockUpdateModal(...args);
        this.open = mockUpdateModalOpen;
    },
}));
const mockGatekeeperOpen = vi.fn();
const mockServerStart = vi.fn().mockResolvedValue(undefined);
const mockServerStop = vi.fn().mockResolvedValue(undefined);
const mockServerKillChildSync = vi.fn();
let mockServerOpts: any = null;

vi.mock("../src/server-binary", async (importOriginal) => ({
    ServerUpdateBusyError: (await importOriginal<typeof import("../src/server-binary")>()).ServerUpdateBusyError,
    ServerBinary: vi.fn().mockImplementation(function () {
        return { installed: mockInstalled, ensure: mockEnsure };
    }),
    migrateFlatBinary: vi.fn().mockResolvedValue(null),
    getLatestRelease: vi.fn(),
    checkForUpdate: vi.fn(),
    listReleases: vi.fn(async () => []),
    isDevBuild: (tag: string) => /\.dev\d*$/i.test(tag),
    isDownloadCanceled: (err: unknown) => err instanceof Error && err.name === "AbortError",
    DownloadCanceledError: class DownloadCanceledError extends Error {
        constructor() {
            super("The lilbee server download was cancelled.");
            this.name = "AbortError";
        }
    },
}));

vi.mock("../src/node", () => ({
    node: {
        homedir: vi.fn(() => "/Users/test"),
        spawn: vi.fn(),
        execFile: vi.fn(),
        existsSync: vi.fn(),
        mkdirSync: vi.fn(),
        writeFileSync: vi.fn(),
        readFileSync: vi.fn(),
        unlinkSync: vi.fn(),
        copyFileSync: vi.fn(),
        cpSync: vi.fn(),
        renameSync: vi.fn(),
        readdirSync: vi.fn(() => [] as string[]),
        rmSync: vi.fn(),
        // Default every stat-ed source to a regular file so pre-existing
        // tests (which only exercise the file path) keep hitting copyFileSync
        // rather than cpSync. Directory tests override this per-test.
        statSync: vi.fn(() => ({ isDirectory: () => false, dev: 1, size: 0 })),
        // Real node:path join/basename — tests exercise cross-platform path
        // normalisation and need the actual behaviour, not a stub.
        join: (...parts: string[]) => parts.join("/").replace(/\/+/g, "/"),
        basename: (p: string) => p.replace(/\\/g, "/").split("/").pop() ?? "",
        // Used by computeVaultId and migration; minimal real-ish behaviour.
        resolve: (p: string) => p.replace(/\/+/g, "/"),
        dirname: (p: string) => {
            const normalized = p.replace(/\/+/g, "/");
            const i = normalized.lastIndexOf("/");
            return i <= 0 ? "/" : normalized.slice(0, i);
        },
        createHash: () => ({
            update: () => ({ digest: () => "abcdef0123456789abcdef0123456789abcdef0123456789" }),
        }),
        processKill: vi.fn(),
    },
}));

let mockLastStderr = "";
let mockIsAdopted = false;
let mockSpawnedVersion = "";
vi.mock("../src/server-manager", () => ({
    ServerManager: vi.fn().mockImplementation(function (opts: any) {
        mockServerOpts = opts;
        return {
            start: mockServerStart,
            stop: mockServerStop,
            killChildSync: mockServerKillChildSync,
            restart: vi.fn(),
            get isAdopted() {
                return mockIsAdopted;
            },
            get spawnedVersion() {
                return mockSpawnedVersion;
            },
            get serverUrl() {
                return "http://127.0.0.1:54321";
            },
            get dataDir() {
                return opts.dataDir;
            },
            get binaryPath() {
                return opts.binaryPath;
            },
            get state() {
                return "ready";
            },
            get lastOutput() {
                return mockLastStderr;
            },
            opts,
        };
    }),
    ScopeHeldError: class ScopeHeldError extends Error {},
    readScopeOwner: vi.fn().mockReturnValue(null),
    requestServerShutdown: vi.fn().mockResolvedValue(true),
    awaitServerGone: vi.fn().mockResolvedValue(true),
    askServerToExit: vi.fn().mockResolvedValue(true),
    serverIsLive: vi.fn().mockResolvedValue(false),
}));

/** Flush the microtask queue so fire-and-forget promises settle. */
const flush = () => new Promise((r) => setTimeout(r, 0));

/** The GPU probe every release now carries, as a host without an NVIDIA driver records it. */
const GPU_DETECTION = {
    nvidia: { status: "missing", error: "nvidia-smi not found" },
    amd: { status: "missing" },
    detectedAt: "2026-01-01T00:00:00.000Z",
};

async function createPlugin(overrideData?: Record<string, unknown>) {
    const { default: LilbeePlugin } = await import("../src/main");
    const app = new App();
    const plugin = new LilbeePlugin(
        app as any,
        {
            id: "lilbee",
            name: "lilbee",
            version: "0.1.0",
            minAppVersion: "1.0.0",
            author: "test",
            description: "test",
        } as any,
    );
    // Default to external mode so tests don't attempt to download/spawn a binary.
    // Also treat setup as complete so the onload server-start path runs —
    // otherwise the wizard-gated first-run branch silences behaviour tests that
    // aren't about the wizard.
    if (overrideData) {
        plugin.loadData = vi.fn().mockResolvedValue({
            setupCompleted: true,
            ...overrideData,
        });
    } else {
        plugin.loadData = vi.fn().mockResolvedValue({
            setupCompleted: true,
            serverMode: "external",
        });
    }
    return plugin;
}

describe("LilbeePlugin", () => {
    beforeEach(() => {
        Notice.clear();
        vi.clearAllMocks();
        vi.useRealTimers();
        mockLastStderr = "";
        mockConfirmModalResult = true;
        vi.mocked(ConfirmModal).mockImplementation(function () {
            return {
                open: vi.fn(),
                get result() {
                    return Promise.resolve(mockConfirmModalResult);
                },
            } as unknown as ConfirmModal;
        });
        mockInstalled.mockReturnValue(INSTALLED);
        vi.mocked(getLatestRelease).mockResolvedValue({ tag: INSTALLED.release } as any);
        mockConsentResult = { kind: "download" };
    });

    afterEach(() => {
        Plugin.clearIntervals();
        vi.useRealTimers();
    });

    describe("onload()", () => {
        it("loads settings, creates API client, sets up status bar", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            expect(plugin.addStatusBarItem).toHaveBeenCalled();
            expect(plugin.addSettingTab).toHaveBeenCalled();
            expect(plugin.registerView).toHaveBeenCalled();
        });

        it("removes stale pills + ribbon icons from prior dead instances during onload", async () => {
            const removeMock = vi.fn();
            const docMock = {
                querySelectorAll: vi.fn().mockImplementation((sel: string) => {
                    if (
                        sel === ".status-bar-item.plugin-lilbee" ||
                        sel === ".lilbee-status-pill, .lilbee-sync-pill, .lilbee-ribbon-icon"
                    ) {
                        return [{ remove: removeMock }, { remove: removeMock }];
                    }
                    return [];
                }),
            };
            const stash = (globalThis as { activeDocument?: unknown }).activeDocument;
            (globalThis as { activeDocument?: unknown }).activeDocument = docMock;
            try {
                const plugin = await createPlugin();
                await plugin.onload();
                expect(docMock.querySelectorAll).toHaveBeenCalledWith(".status-bar-item.plugin-lilbee");
                expect(docMock.querySelectorAll).toHaveBeenCalledWith(
                    ".lilbee-status-pill, .lilbee-sync-pill, .lilbee-ribbon-icon",
                );
                // Two matches per selector, two selectors -> four removes.
                expect(removeMock).toHaveBeenCalledTimes(4);
            } finally {
                (globalThis as { activeDocument?: unknown }).activeDocument = stash;
            }
        });

        it("tags the status pill with its marker class so a later sweep finds it", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            expect(plugin.statusBarEl?.classList.contains("lilbee-status-pill")).toBe(true);
        });

        it("sweeps the fallback document when there is no active document", async () => {
            const removeMock = vi.fn();
            const docMock = {
                querySelectorAll: vi.fn().mockReturnValue([{ remove: removeMock }]),
            };
            const activeStash = (globalThis as { activeDocument?: unknown }).activeDocument;
            const docStash = (globalThis as { document?: unknown }).document;
            delete (globalThis as { activeDocument?: unknown }).activeDocument;
            (globalThis as { document?: unknown }).document = docMock;
            try {
                const plugin = await createPlugin();
                await plugin.onload();
                expect(docMock.querySelectorAll).toHaveBeenCalledWith(".status-bar-item.plugin-lilbee");
                expect(removeMock).toHaveBeenCalledTimes(2);
            } finally {
                if (activeStash !== undefined) {
                    (globalThis as { activeDocument?: unknown }).activeDocument = activeStash;
                }
                if (docStash !== undefined) {
                    (globalThis as { document?: unknown }).document = docStash;
                } else {
                    delete (globalThis as { document?: unknown }).document;
                }
            }
        });

        it("sweeps a shared document only once when it is both documents", async () => {
            const removeMock = vi.fn();
            const docMock = {
                querySelectorAll: vi.fn().mockReturnValue([{ remove: removeMock }]),
            };
            const activeStash = (globalThis as { activeDocument?: unknown }).activeDocument;
            const docStash = (globalThis as { document?: unknown }).document;
            (globalThis as { activeDocument?: unknown }).activeDocument = docMock;
            (globalThis as { document?: unknown }).document = docMock;
            try {
                const plugin = await createPlugin();
                await plugin.onload();
                expect(docMock.querySelectorAll).toHaveBeenCalledTimes(2);
                expect(removeMock).toHaveBeenCalledTimes(2);
            } finally {
                if (activeStash !== undefined) {
                    (globalThis as { activeDocument?: unknown }).activeDocument = activeStash;
                } else {
                    delete (globalThis as { activeDocument?: unknown }).activeDocument;
                }
                if (docStash !== undefined) {
                    (globalThis as { document?: unknown }).document = docStash;
                } else {
                    delete (globalThis as { document?: unknown }).document;
                }
            }
        });

        it("stays out of the way on load when the managed server was uninstalled", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                serverUninstalled: true,
                serverUpdateReminder: true,
            });
            const consent = vi.spyOn(plugin, "ensureManagedConsentThenStart");

            await plugin.onload();

            expect(consent).not.toHaveBeenCalled();
            expect(plugin.isServerUninstalled()).toBe(true);
            loadConfig.mockRestore();
        });

        it("starts the managed server on load when it is installed", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const consent = vi
                .spyOn(plugin, "ensureManagedConsentThenStart")
                .mockResolvedValue({ kind: "canceled" } as any);

            await plugin.onload();

            expect(consent).toHaveBeenCalled();
        });

        it("swallows duplicate-view-type errors from registerView so a stale view registration doesn't crash onload", async () => {
            const plugin = await createPlugin();
            (plugin.registerView as ReturnType<typeof vi.fn>).mockImplementation(() => {
                throw new Error('Attempting to register an existing view type "lilbee-chat"');
            });
            await expect(plugin.onload()).resolves.not.toThrow();
        });

        it("re-throws non-duplicate registerView errors so genuine failures still surface", async () => {
            const plugin = await createPlugin();
            (plugin.registerView as ReturnType<typeof vi.fn>).mockImplementation(() => {
                throw new Error("boom: something unrelated");
            });
            await expect(plugin.onload()).rejects.toThrow("boom");
        });

        it("take-over command is disabled while a server is running and unavailable in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls;
            const takeOver = calls.find((c) => c[0]?.id === "take-over")?.[0];
            expect(takeOver).toBeDefined();
            // Managed mode, no server running yet → available
            (plugin as any).serverManager = null;
            expect(takeOver!.checkCallback(true)).toBe(true);
            // Server running → unavailable (already ours)
            (plugin as any).serverManager = {};
            expect(takeOver!.checkCallback(true)).toBe(false);
            // External mode → unavailable
            plugin.settings.serverMode = "external";
            (plugin as any).serverManager = null;
            expect(takeOver!.checkCallback(true)).toBe(false);
        });

        it("take-over command invokes startManagedServer when not in check mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as any).serverManager = null;
            const startSpy = vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls;
            const takeOver = calls.find((c) => c[0]?.id === "take-over")?.[0];
            expect(takeOver!.checkCallback(false)).toBe(true);
            expect(startSpy).toHaveBeenCalled();
        });

        it("adds all forty-four commands", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            expect(plugin.addCommand).toHaveBeenCalledTimes(44);
            const allIds = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.map((c: any[]) => c[0].id);
            expect(allIds).toContain("model-picker-chat");
            expect(allIds).toContain("model-picker-embedding");
            expect(allIds).toContain("model-info-active-chat");
            expect(allIds).toContain("model-info-active-embedding");
            expect(allIds).toContain("take-over");
            expect(allIds).toContain("export-diagnostics");
            expect(allIds).toContain("analyze-vault");
            expect(allIds).toContain("analyze-dismiss-tip");
            const ids = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.map((c: any[]) => c[0].id);
            expect(ids).toContain("search");
            expect(ids).toContain("chat");
            expect(ids).toContain("add-file");
            expect(ids).toContain("add-folder");
            expect(ids).toContain("sync");
            expect(ids).toContain("sync-retry-skipped");
            expect(ids).toContain("sync-rebuild");
            expect(ids).toContain("export-dataset");
            expect(ids).toContain("import-dataset");
            expect(ids).toContain("catalog");
            expect(ids).toContain("crawl");
            expect(ids).toContain("documents");
            expect(ids).toContain("setup");
            expect(ids).toContain("status");
            expect(ids).toContain("tasks");
            expect(ids).toContain("arrange-views");
            expect(ids).toContain("wiki");
            expect(ids).toContain("wiki-lint");
            expect(ids).toContain("wiki-drafts");
            expect(ids).toContain("wiki-update");
            expect(ids).toContain("open-placement");
            expect(ids).toContain("open-placement-beside-chat");
            expect(ids).toContain("fork-current-chat");
            expect(ids).toContain("export-chat-to-file");
        });

        it("add-file command returns false when no active file", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-file",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("add-file command returns true when active file exists", async () => {
            const plugin = await createPlugin();
            plugin.app.workspace.getActiveFile = vi.fn().mockReturnValue({ path: "test.md", name: "test.md" });
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-file",
            )![0];
            expect(cmd.checkCallback(true)).toBe(true);
        });

        it("add-file command calls addToLilbee when not checking", async () => {
            const plugin = await createPlugin();
            const file = Object.assign(new TFile(), { path: "test.md", name: "test.md" });
            plugin.app.workspace.getActiveFile = vi.fn().mockReturnValue(file);
            await plugin.onload();
            const addSpy = vi.spyOn(plugin as any, "addToLilbee").mockResolvedValue(undefined);
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-file",
            )![0];
            cmd.checkCallback(false);
            expect(addSpy).toHaveBeenCalledWith(file);
        });

        function forkCommand(plugin: any) {
            return (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "fork-current-chat",
            )![0];
        }

        async function pluginWithChat(sessionId: string | null) {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            vi.spyOn(plugin, "serverSupportsSessionFork").mockReturnValue(true);
            const forkSession = vi.fn().mockResolvedValue(undefined);
            const refreshRail = vi.fn();
            const view = Object.assign(Object.create(ChatView.prototype), {
                currentSessionId: () => sessionId,
                forkSession,
                refreshRail,
            });
            const chatLeaf = { view };
            plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (t === "lilbee-chat" ? [chatLeaf] : []));
            plugin.app.workspace.revealLeaf = vi.fn();
            return { plugin, forkSession, chatLeaf, refreshRail };
        }

        it("fork-current-chat forks the open conversation and reveals the chat", async () => {
            const { plugin, forkSession, chatLeaf, refreshRail } = await pluginWithChat("s5");
            const cmd = forkCommand(plugin);

            expect(cmd.name).toBe(MESSAGES.COMMAND_FORK_CHAT);
            expect(cmd.checkCallback(true)).toBe(true);
            expect(forkSession).not.toHaveBeenCalled();
            cmd.checkCallback(false);

            expect(forkSession).toHaveBeenCalledWith("s5");
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(chatLeaf);
            expect(refreshRail).toHaveBeenCalledTimes(1);
        });

        it("fork-current-chat is unavailable while the chat has no saved conversation", async () => {
            const { plugin } = await pluginWithChat(null);

            expect(forkCommand(plugin).checkCallback(true)).toBe(false);
        });

        it("fork-current-chat is unavailable when the open leaf is not a chat view", async () => {
            const { plugin } = await pluginWithChat("s5");
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: {} }]);

            expect(forkCommand(plugin).checkCallback(true)).toBe(false);
        });

        describe("export-chat-to-file", () => {
            async function pluginWithExportableChat() {
                const plugin = await createPlugin();
                await plugin.onload();
                const exportToFile = vi.fn().mockResolvedValue(undefined);
                const refreshRail = vi.fn();
                const view = Object.assign(Object.create(ChatView.prototype), { exportToFile, refreshRail });
                const chatLeaf = { view };
                plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (t === "lilbee-chat" ? [chatLeaf] : []));
                plugin.app.workspace.revealLeaf = vi.fn();
                const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                    (c: any[]) => c[0].id === "export-chat-to-file",
                )![0];
                return { plugin, exportToFile, chatLeaf, cmd, refreshRail };
            }

            it("exports the open chat and reveals it", async () => {
                const { plugin, exportToFile, chatLeaf, cmd, refreshRail } = await pluginWithExportableChat();

                expect(cmd.name).toBe(MESSAGES.COMMAND_EXPORT_CHAT);
                expect(cmd.checkCallback(true)).toBe(true);
                expect(exportToFile).not.toHaveBeenCalled();
                cmd.checkCallback(false);

                expect(exportToFile).toHaveBeenCalledTimes(1);
                expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(chatLeaf);
                expect(refreshRail).toHaveBeenCalledTimes(1);
            });

            it("is unavailable with no chat view open", async () => {
                const { plugin, cmd } = await pluginWithExportableChat();
                plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: {} }]);

                expect(cmd.checkCallback(true)).toBe(false);
            });
        });

        it("fork-current-chat is unavailable with no chat view open", async () => {
            const { plugin } = await pluginWithChat("s5");
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);

            expect(forkCommand(plugin).checkCallback(true)).toBe(false);
        });

        it("fork-current-chat is unavailable on a server without the fork route", async () => {
            const { plugin } = await pluginWithChat("s5");
            vi.spyOn(plugin, "serverSupportsSessionFork").mockReturnValue(false);

            expect(forkCommand(plugin).checkCallback(true)).toBe(false);
        });

        it("fork-current-chat is unavailable while lilbee is not ready", async () => {
            const { plugin } = await pluginWithChat("s5");
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);

            expect(forkCommand(plugin).checkCallback(true)).toBe(false);
        });

        it("open-placement-beside-chat returns false when lilbee is not ready", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "open-placement-beside-chat",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("open-placement-beside-chat returns false when no chat view is open", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "open-placement-beside-chat",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("open-placement-beside-chat splits placement beside the chat leaf", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            const chatLeaf = new WorkspaceLeaf();
            const splitLeaf = new WorkspaceLeaf();
            plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (t === "lilbee-chat" ? [chatLeaf] : []));
            plugin.app.workspace.createLeafBySplit = vi.fn().mockReturnValue(splitLeaf);
            plugin.app.workspace.revealLeaf = vi.fn();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "open-placement-beside-chat",
            )![0];
            expect(cmd.checkCallback(true)).toBe(true);
            cmd.checkCallback(false);
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledWith(chatLeaf, "vertical");
        });

        it("open-placement-beside-chat is a no-op while a placement leaf is already opening", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const chatLeaf = new WorkspaceLeaf();
            plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (t === "lilbee-chat" ? [chatLeaf] : []));
            plugin.app.workspace.createLeafBySplit = vi.fn();
            (plugin as any).openingPlacementLeaf = true;
            await (plugin as any).openPlacementBesideChat(chatLeaf);
            expect(plugin.app.workspace.createLeafBySplit).not.toHaveBeenCalled();
        });

        it("add-folder command returns false when no active file", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-folder",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("add-folder command returns false when file has no parent", async () => {
            const plugin = await createPlugin();
            plugin.app.workspace.getActiveFile = vi.fn().mockReturnValue({ path: "test.md", parent: null });
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-folder",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("add-folder command calls addToLilbee with parent folder when not checking", async () => {
            const plugin = await createPlugin();
            const folder = { path: "notes", name: "notes" };
            const file = { path: "notes/test.md", parent: folder };
            plugin.app.workspace.getActiveFile = vi.fn().mockReturnValue(file);
            await plugin.onload();
            const addSpy = vi.spyOn(plugin as any, "addToLilbee").mockResolvedValue(undefined);
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "add-folder",
            )![0];
            cmd.checkCallback(false);
            expect(addSpy).toHaveBeenCalledWith(folder);
        });

        it("addToLilbee uploads vault content in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).statusBarEl = {};
            vi.spyOn(plugin as any, "assertActiveModel").mockReturnValue(true);
            vi.spyOn(plugin as any, "confirmReindexIfNeeded").mockResolvedValue(true);
            vi.spyOn(plugin as any, "collectVaultUploads").mockResolvedValue([
                { name: "a.py", data: new ArrayBuffer(1) },
            ]);
            const uploadSpy = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            const file = Object.assign(new TFile(), { name: "a.py", path: "src/a.py" });
            await (plugin as any).addToLilbee(file);
            expect(uploadSpy).toHaveBeenCalled();
            expect(runAddSpy).not.toHaveBeenCalled();
        });

        it("runUpload delegates to runAdd with an upload stream factory", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            await (plugin as any).runUpload([{ name: "a.py", data: new ArrayBuffer(1) }], ["/vault/a.py"]);
            expect(runAddSpy.mock.calls[0][0]).toEqual(["a.py"]);
            expect(runAddSpy.mock.calls[0][4]).toBe("Uploading files");
            // Draining the makeStream factory drives uploadInBatches -> api.uploadFiles.
            (plugin as any).api.uploadFiles = vi.fn().mockReturnValue((async function* () {})());
            const stream = (runAddSpy.mock.calls[0][3] as (s: AbortSignal) => AsyncGenerator<unknown>)(
                new AbortController().signal,
            );
            for await (const _ of stream) void _;
            expect((plugin as any).api.uploadFiles).toHaveBeenCalled();
        });

        it("batchUploads splits by file count and byte budget", async () => {
            const { batchUploads } = await import("../src/main");
            // 200 tiny files -> 90/90/20 (under the 90-file cap)
            const many = Array.from({ length: 200 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            expect(batchUploads(many).map((b) => b.length)).toEqual([90, 90, 20]);
            // byte budget forces a split before the count cap
            const big = [
                { name: "a", data: new ArrayBuffer(7 * 1_000_000) },
                { name: "b", data: new ArrayBuffer(7 * 1_000_000) },
            ];
            expect(batchUploads(big).map((b) => b.length)).toEqual([1, 1]);
            // a single oversized file still gets its own batch
            expect(batchUploads([{ name: "big", data: new ArrayBuffer(20 * 1_000_000) }])).toHaveLength(1);
            expect(batchUploads([])).toEqual([]);
        });

        it("uploadInBatches renumbers progress and merges one done event", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            // Each batch reports batch-local counters + its own done summary.
            (plugin as any).api.uploadFiles = vi.fn((batch: { name: string }[]) =>
                (async function* () {
                    yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: batch.length } };
                    yield { event: SSE_EVENT.EMBED, data: { chunk: 1, total_chunks: 2 } };
                    yield {
                        event: SSE_EVENT.BATCH_PROGRESS,
                        data: { file: batch[0].name, status: "added", current: 1, total: batch.length },
                    };
                    yield {
                        event: SSE_EVENT.DONE,
                        data: {
                            added: batch.map((f) => f.name),
                            updated: [],
                            removed: [],
                            unchanged: 0,
                            failed: [],
                            skipped: [],
                            held_out: [{ filename: `${batch[0].name}.pdf`, reason: "no text extracted" }],
                            tracked: [`${batch[0].name}.tracked`],
                            name_taken: [`${batch[0].name}.taken`],
                            overlapping: [`${batch[0].name}.over`],
                            errors: [`${batch[0].name}.err`],
                            absorbed: [`${batch[0].name}.abs`],
                        },
                    };
                })(),
            );
            const events: { event: string; data: any }[] = [];
            for await (const e of (plugin as any).uploadInBatches(files, new AbortController().signal)) events.push(e);
            // 95 files -> two batches (90 + 5)
            expect((plugin as any).api.uploadFiles).toHaveBeenCalledTimes(2);
            // second batch's FILE_START is renumbered against the global total
            const starts = events.filter((e) => e.event === SSE_EVENT.FILE_START);
            expect(starts[0].data).toEqual({ current_file: 1, total_files: 95 });
            expect(starts[1].data).toEqual({ current_file: 91, total_files: 95 });
            expect(events.filter((e) => e.event === SSE_EVENT.BATCH_PROGRESS)[1].data.current).toBe(91);
            // exactly one merged done carrying every file
            const dones = events.filter((e) => e.event === SSE_EVENT.DONE);
            expect(dones).toHaveLength(1);
            expect(dones[0].data.added).toHaveLength(95);
            expect(dones[0].data.held_out.map((h: { filename: string }) => h.filename)).toEqual([
                "f0.py.pdf",
                "f90.py.pdf",
            ]);
            // Every batch's tracked names survive the merge; the sibling path must
            // not drop what the single-request path reports.
            expect(dones[0].data.tracked).toEqual(["f0.py.tracked", "f90.py.tracked"]);
            expect(dones[0].data.name_taken).toEqual(["f0.py.taken", "f90.py.taken"]);
            expect(dones[0].data.overlapping).toEqual(["f0.py.over", "f90.py.over"]);
            expect(dones[0].data.errors).toEqual(["f0.py.err", "f90.py.err"]);
            expect(dones[0].data.absorbed).toEqual(["f0.py.abs", "f90.py.abs"]);
        });

        it("uploadInBatches keeps the first skip_records_error any batch reports", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const files = Array.from({ length: 200 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            const errors = [null, "first lock busy", "second lock busy"];
            let call = 0;
            (plugin as any).api.uploadFiles = vi.fn(() =>
                (async function* () {
                    yield {
                        event: SSE_EVENT.DONE,
                        data: {
                            added: [],
                            updated: [],
                            removed: [],
                            unchanged: 0,
                            failed: [],
                            skipped: [],
                            skip_records_error: errors[call++],
                        },
                    };
                })(),
            );
            const events: { event: string; data: any }[] = [];
            for await (const e of (plugin as any).uploadInBatches(files, new AbortController().signal)) events.push(e);
            expect((plugin as any).api.uploadFiles).toHaveBeenCalledTimes(3);
            const dones = events.filter((e) => e.event === SSE_EVENT.DONE);
            expect(dones[0].data.skip_records_error).toBe("first lock busy");
        });

        it("an upload of two batches shows the skip_records_error one batch reports", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            Notice.clear();
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            let call = 0;
            (plugin as any).api.uploadFiles = vi.fn(() =>
                (async function* () {
                    yield {
                        event: SSE_EVENT.DONE,
                        data: {
                            added: ["a"],
                            updated: [],
                            removed: [],
                            unchanged: 0,
                            failed: [],
                            skipped: [],
                            skip_records_error: call++ === 1 ? "Could not save the held-out list: lock busy" : null,
                        },
                    };
                })(),
            );
            await (plugin as any).runUpload(files, []);
            expect(Notice.instances.map((n) => n.message)).toContain("Could not save the held-out list: lock busy");
        });

        it("uploadInBatches ignores an unparseable done from a batch", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            let call = 0;
            (plugin as any).api.uploadFiles = vi.fn(() =>
                (async function* () {
                    // first batch: valid summary; second batch: malformed (parseAddDoneEvent -> null)
                    yield {
                        event: SSE_EVENT.DONE,
                        data:
                            call++ === 0
                                ? { added: ["a"], updated: [], removed: [], unchanged: 0, failed: [], skipped: [] }
                                : { garbage: true },
                    };
                })(),
            );
            const events: { event: string; data: any }[] = [];
            for await (const e of (plugin as any).uploadInBatches(files, new AbortController().signal)) events.push(e);
            const dones = events.filter((e) => e.event === SSE_EVENT.DONE);
            expect(dones).toHaveLength(1);
            expect(dones[0].data.added).toEqual(["a"]); // the malformed batch contributes nothing
        });

        it("uploadInBatches passes through embed/error events unchanged", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            (plugin as any).api.uploadFiles = vi.fn(() =>
                (async function* () {
                    yield { event: SSE_EVENT.EMBED, data: { chunk: 1, total_chunks: 3 } };
                    yield { event: SSE_EVENT.ERROR, data: { message: "boom" } };
                })(),
            );
            const events: { event: string; data: any }[] = [];
            for await (const e of (plugin as any).uploadInBatches(
                [{ name: "a.py", data: new ArrayBuffer(1) }],
                new AbortController().signal,
            )) {
                events.push(e);
            }
            expect(events.some((e) => e.event === SSE_EVENT.EMBED && e.data.total_chunks === 3)).toBe(true);
            expect(events.some((e) => e.event === SSE_EVENT.ERROR)).toBe(true);
        });

        it("collectVaultUploads keys a single file by its vault path", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.app.vault.readBinary = vi.fn().mockResolvedValue(new ArrayBuffer(2));
            const uploads = await (plugin as any).collectVaultUploads(
                Object.assign(new TFile(), { name: "one.py", path: "src/one.py" }),
            );
            expect((uploads as any[])[0].name).toBe("src/one.py");
        });

        it("collectVaultUploads yields nothing for an abstract entry that is neither file nor folder", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const readBinary = vi.fn();
            plugin.app.vault.readBinary = readBinary;
            const uploads = await (plugin as any).collectVaultUploads({ path: "ghost", name: "ghost" });
            expect(uploads).toEqual([]);
            expect(readBinary).not.toHaveBeenCalled();
        });

        it("addToLilbee sends a server path in managed mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            await plugin.onload();
            (plugin as any).statusBarEl = {};
            vi.spyOn(plugin as any, "assertActiveModel").mockReturnValue(true);
            vi.spyOn(plugin as any, "confirmReindexIfNeeded").mockResolvedValue(true);
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            const uploadSpy = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);
            const file = Object.assign(new TFile(), { name: "a.py", path: "src/a.py" });
            await (plugin as any).addToLilbee(file);
            expect(runAddSpy).toHaveBeenCalled();
            expect(uploadSpy).not.toHaveBeenCalled();
        });

        it("addToLilbee retry re-adds the same file in managed mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            await plugin.onload();
            plugin.activeModel = "llama3";
            const file = Object.assign(new TFile(), { path: "notes/a.md", name: "a.md" });
            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "boom" } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withError());
            await (plugin as any).addToLilbee(file);
            const failed = plugin.taskQueue.completed.find((t) => t.status === "failed");
            expect(failed?.retry).toBeDefined();
            const addSpy = vi.spyOn(plugin as any, "addToLilbee").mockResolvedValue(undefined);
            await failed!.retry!();
            expect(addSpy).toHaveBeenCalledWith(file);
        });

        it("collectVaultUploads reads every file under a folder recursively", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.app.vault.readBinary = vi
                .fn()
                .mockImplementation(async (f: any) => new TextEncoder().encode(f.name).buffer);
            const sub = Object.assign(new TFolder(), {
                name: "sub",
                path: "src/sub",
                children: [Object.assign(new TFile(), { name: "b.py", path: "src/sub/b.py" })],
            });
            const root = Object.assign(new TFolder(), {
                name: "src",
                path: "src",
                // A child that is neither a TFile nor a TFolder is skipped.
                children: [
                    Object.assign(new TFile(), { name: "a.py", path: "src/a.py" }),
                    sub,
                    { name: "ignored", path: "src/ignored" } as unknown as TFile,
                ],
            });
            const uploads = await (plugin as any).collectVaultUploads(root);
            expect((uploads as any[]).map((u) => u.name).sort()).toEqual(["src/a.py", "src/sub/b.py"]);
        });

        it("collectVaultUploads gives same-named notes in different folders distinct keys", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.app.vault.readBinary = vi
                .fn()
                .mockImplementation(async (f: any) => new TextEncoder().encode(f.path).buffer);
            const alpha = Object.assign(new TFolder(), {
                name: "alpha",
                path: "notes/alpha",
                children: [Object.assign(new TFile(), { name: "index.md", path: "notes/alpha/index.md" })],
            });
            const beta = Object.assign(new TFolder(), {
                name: "beta",
                path: "notes/beta",
                children: [Object.assign(new TFile(), { name: "index.md", path: "notes/beta/index.md" })],
            });
            const root = Object.assign(new TFolder(), { name: "notes", path: "notes", children: [alpha, beta] });
            const uploads = await (plugin as any).collectVaultUploads(root);
            const names = (uploads as any[]).map((u) => u.name).sort();
            expect(names).toEqual(["notes/alpha/index.md", "notes/beta/index.md"]);
            expect(new Set(names).size).toBe(2);
        });

        it("the local drop list is the server's list minus what the pinned server indexes", async () => {
            const { UPLOAD_REFUSED_EXTENSIONS } = await import("../src/types");
            const fixture: string[] = (await import("./fixtures/upload-refused-extensions.json")).default;
            for (const ext of UPLOAD_REFUSED_EXTENSIONS) expect(fixture).toContain(ext);
            // The pinned server (0.6.90b420) indexes .svg; only the server at main refuses it.
            const indexedByPinnedServer = [".svg"];
            const leftOut = fixture.filter((ext) => !UPLOAD_REFUSED_EXTENSIONS.includes(ext));
            expect(leftOut).toEqual(indexedByPinnedServer);
        });

        it("dropRefusedUploads keeps files the server accepts and matches the extension like the server", async () => {
            const { dropRefusedUploads } = await import("../src/main");
            const file = (name: string) => ({ name, data: new ArrayBuffer(1) });
            const { kept, leftOut } = dropRefusedUploads([
                file("a.md"),
                file("logo.SVG"),
                file("dir.mp3/readme"),
                file(".mp3"),
                file("talk.MP4"),
                file("noext"),
                file("clip.wav"),
            ]);
            expect(kept.map((f) => f.name)).toEqual(["a.md", "logo.SVG", "dir.mp3/readme", ".mp3", "noext"]);
            expect(leftOut).toBe(2);
        });

        it("runUpload leaves refused files out and says how many", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            Notice.clear();
            await (plugin as any).runUpload(
                [
                    { name: "a.py", data: new ArrayBuffer(1) },
                    { name: "b.svg", data: new ArrayBuffer(1) },
                    { name: "c.mp3", data: new ArrayBuffer(1) },
                    { name: "d.mp4", data: new ArrayBuffer(1) },
                ],
                ["/v"],
            );
            expect(runAddSpy.mock.calls[0][0]).toEqual(["a.py", "b.svg"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.NOTICE_UPLOAD_LEFT_OUT(2)]);
            expect(MESSAGES.NOTICE_UPLOAD_LEFT_OUT(2)).toBe(
                "lilbee: left out 2 files lilbee does not read (audio and video)",
            );
        });

        it("runUpload with only refused files says so and skips runAdd", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            Notice.clear();
            await (plugin as any).runUpload([{ name: "b.mp3", data: new ArrayBuffer(1) }], ["/v"]);
            expect(runAddSpy).not.toHaveBeenCalled();
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.NOTICE_UPLOAD_LEFT_OUT(1)]);
        });

        it("runUpload with no files notices and skips runAdd", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const runAddSpy = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            await (plugin as any).runUpload([], []);
            expect(runAddSpy).not.toHaveBeenCalled();
        });

        it("addToLilbee surfaces a Notice when reading vault content fails in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).statusBarEl = {};
            vi.spyOn(plugin as any, "assertActiveModel").mockReturnValue(true);
            vi.spyOn(plugin as any, "confirmReindexIfNeeded").mockResolvedValue(true);
            vi.spyOn(plugin as any, "collectVaultUploads").mockRejectedValue(new Error("disk gone"));
            const uploadSpy = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);
            const file = Object.assign(new TFile(), { name: "a.py", path: "src/a.py" });
            await (plugin as any).addToLilbee(file);
            expect(uploadSpy).not.toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message.includes("disk gone"))).toBe(true);
        });

        it("export-dataset command is gated on readiness and invokes exportDatasetToDisk", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "export-dataset",
            )![0];
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValueOnce(false);
            expect(cmd.checkCallback(true)).toBe(false);
            expect(cmd.checkCallback(true)).toBe(true);
            expect(exportDatasetToDisk).not.toHaveBeenCalled();
            expect(cmd.checkCallback(false)).toBe(true);
            expect(exportDatasetToDisk).toHaveBeenCalledWith((plugin as any).api);
        });

        it("import-dataset command is gated on readiness and invokes importDatasetFromDisk", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "import-dataset",
            )![0];
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValueOnce(false);
            expect(cmd.checkCallback(true)).toBe(false);
            expect(cmd.checkCallback(true)).toBe(true);
            expect(importDatasetFromDisk).not.toHaveBeenCalled();
            expect(cmd.checkCallback(false)).toBe(true);
            expect(importDatasetFromDisk).toHaveBeenCalledWith(
                (plugin as any).app,
                (plugin as any).api,
                (plugin as any).taskQueue,
            );
        });

        it("sets status bar text to 'lilbee: connecting...' in external mode after onload", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            expect((plugin as any).statusBarEl?.textContent).toBe("lilbee: connecting...");
        });

        it("registers vault watchers for the pending-sync hint plus the file-menu listener", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            // 4 vault events (create/modify/delete/rename) + 1 file-menu = 5
            expect(plugin.registerEvent).toHaveBeenCalledTimes(5);
        });

        it("repoints API client to the loaded serverUrl in place", async () => {
            const plugin = await createPlugin();
            plugin.loadData = vi.fn().mockResolvedValue({
                setupCompleted: true,
                serverMode: "external",
                serverUrl: "http://custom:9999",
            });
            await plugin.onload();
            expect(plugin.api.setBaseUrl).toHaveBeenCalledWith("http://custom:9999");
        });

        it("skips managed server start when setupCompleted is false", async () => {
            // First-run gate: the wizard's Server step is the thing that should
            // kick off the binary download, not the plugin load.
            const plugin = await createPlugin();
            plugin.loadData = vi.fn().mockResolvedValue({ serverMode: "managed", setupCompleted: false });
            mockEnsure.mockClear();
            await plugin.onload();
            await flush();
            expect(mockEnsure).not.toHaveBeenCalled();
        });

        it("skips external-mode API wiring when setupCompleted is false", async () => {
            // Same gate on the external branch — api client creation moves
            // into the wizard's checkExternalAndAdvance flow.
            const { LilbeeClient } = await import("../src/api");
            (LilbeeClient as unknown as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            plugin.loadData = vi.fn().mockResolvedValue({ serverMode: "external", setupCompleted: false });
            await plugin.onload();
            // LilbeeClient is still constructed once by the class field initializer,
            // but NOT a second time by the onload external branch.
            expect(LilbeeClient).toHaveBeenCalledTimes(1);
        });

        it("auto-opens setup wizard when setupCompleted is false", async () => {
            const { SetupWizard } = await import("../src/views/setup-wizard");
            const plugin = await createPlugin({ serverMode: "external", setupCompleted: false });
            await plugin.onload();
            expect(SetupWizard).toHaveBeenCalled();
        });

        it("re-opens the setup wizard when a server answered but the wizard never reached an end", async () => {
            const { SetupWizard } = await import("../src/views/setup-wizard");
            (SetupWizard as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin({
                serverMode: "external",
                setupCompleted: true,
                wizardCompleted: false,
            });
            await plugin.onload();
            expect(SetupWizard).toHaveBeenCalled();
        });

        it("treats a vault recorded before the wizard flag existed as one that finished setup", async () => {
            const { SetupWizard } = await import("../src/views/setup-wizard");
            (SetupWizard as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin({ serverMode: "external", setupCompleted: true });
            await plugin.onload();
            expect(plugin.settings.wizardCompleted).toBe(true);
            expect(SetupWizard).not.toHaveBeenCalled();
        });

        it("does not auto-open setup wizard when setupCompleted is true", async () => {
            const { SetupWizard } = await import("../src/views/setup-wizard");
            (SetupWizard as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin({ serverMode: "external", setupCompleted: true });
            await plugin.onload();
            expect(SetupWizard).not.toHaveBeenCalled();
        });

        it("setup command opens SetupWizard", async () => {
            const plugin = await createPlugin({ serverMode: "external", setupCompleted: true });
            await plugin.onload();
            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "setup",
            )![0];
            expect(cmd.name).toBe("Run setup wizard");
            cmd.callback();
            const { SetupWizard } = await import("../src/views/setup-wizard");
            expect(SetupWizard).toHaveBeenCalled();
        });
    });

    describe("dedupeLilbeeLeaves()", () => {
        it("detaches duplicate lilbee-chat / -tasks / -wiki leaves and keeps one of each", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const detached: number[] = [];
            const fakeLeaf = (i: number) => ({ detach: () => detached.push(i) });
            const leaves: Record<string, ReturnType<typeof fakeLeaf>[]> = {
                "lilbee-chat": [fakeLeaf(1), fakeLeaf(2), fakeLeaf(3)],
                "lilbee-tasks": [fakeLeaf(11), fakeLeaf(12)],
                "lilbee-wiki": [fakeLeaf(21)],
            };
            plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (leaves[t] ?? []) as any);
            plugin.app.workspace.requestSaveLayout = vi.fn();

            (plugin as any).dedupeLilbeeLeaves();

            expect(detached).toEqual([2, 3, 12]);
            expect(plugin.app.workspace.requestSaveLayout).toHaveBeenCalled();
        });

        it("is a no-op when each leaf type has 0 or 1 already", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const detached: number[] = [];
            const fakeLeaf = (i: number) => ({ detach: () => detached.push(i) });
            const leaves: Record<string, ReturnType<typeof fakeLeaf>[]> = {
                "lilbee-chat": [fakeLeaf(1)],
                "lilbee-tasks": [],
                "lilbee-wiki": [fakeLeaf(21)],
            };
            plugin.app.workspace.getLeavesOfType = vi.fn((t: string) => (leaves[t] ?? []) as any);
            plugin.app.workspace.requestSaveLayout = vi.fn();

            (plugin as any).dedupeLilbeeLeaves();

            expect(detached).toEqual([]);
            expect(plugin.app.workspace.requestSaveLayout).toHaveBeenCalled();
        });
    });

    describe("onunload()", () => {
        it("clears the pending-sync hint timeout if one is active", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).schedulePendingSyncHint();
            expect((plugin as any).pendingHintTimeout).not.toBeNull();
            plugin.onunload();
            // After unload the scheduled callback must not run.
            const updateSpy = vi.spyOn(plugin, "updatePendingSyncHint");
            vi.advanceTimersByTime(5000);
            expect(updateSpy).not.toHaveBeenCalled();
            vi.useRealTimers();
        });

        it("does not throw when no timeout is active", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            expect(() => plugin.onunload()).not.toThrow();
        });

        it("detaches status pills and both ribbon icons on unload", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const statusRemove = vi.spyOn(plugin.statusBarEl as unknown as MockElement, "remove");
            const syncRemove = vi.spyOn(plugin.syncPillEl as unknown as MockElement, "remove");
            const chatRemove = vi.spyOn(
                (plugin as unknown as { chatRibbonIconEl: MockElement }).chatRibbonIconEl,
                "remove",
            );
            const updateIcon = new MockElement("div");
            const updateRemove = vi.spyOn(updateIcon, "remove");
            (plugin as unknown as { updateRibbonIconEl: MockElement }).updateRibbonIconEl = updateIcon;

            plugin.onunload();

            expect(statusRemove).toHaveBeenCalled();
            expect(syncRemove).toHaveBeenCalled();
            expect(chatRemove).toHaveBeenCalled();
            expect(updateRemove).toHaveBeenCalled();
            expect(plugin.statusBarEl).toBeNull();
            expect(plugin.syncPillEl).toBeNull();
            expect((plugin as unknown as { chatRibbonIconEl: null }).chatRibbonIconEl).toBeNull();
            expect((plugin as unknown as { updateRibbonIconEl: null }).updateRibbonIconEl).toBeNull();
        });
    });

    describe("loadSettings()", () => {
        it("merges saved data over defaults", async () => {
            const plugin = await createPlugin();
            plugin.loadData = vi.fn().mockResolvedValue({ serverMode: "external", wikiVaultFolder: "notes" });
            await plugin.loadSettings();
            expect(plugin.settings.wikiVaultFolder).toBe("notes");
            expect(plugin.settings.serverUrl).toBe("http://127.0.0.1:7433");
        });

        it("uses defaults when loadData returns null/empty", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.loadData = vi.fn().mockResolvedValue(null);
            await plugin.loadSettings();
            expect(plugin.settings.wikiVaultFolder).toBe(DEFAULT_SETTINGS.wikiVaultFolder);
            expect(plugin.settings.serverMode).toBe("managed");
        });
    });

    describe("saveSettings()", () => {
        it("calls saveData and repoints the API client to the new URL", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.setBaseUrl as ReturnType<typeof vi.fn>).mockClear();

            plugin.settings.serverUrl = "http://newserver:8080";
            await plugin.saveSettings();

            expect(plugin.saveData).toHaveBeenCalledWith(expect.objectContaining({ ...plugin.settings }));
            expect(plugin.api.setBaseUrl).toHaveBeenCalledWith("http://newserver:8080");
        });

        it("clears a stale cached version and re-reads it for the newly configured server", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b446" },
            });
            await plugin.onload();
            await flush();
            expect(plugin.serverSupportsSessionFork()).toBe(true);

            // Point at a different, older server.
            plugin.settings.serverUrl = "http://127.0.0.1:9999";
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });
            await plugin.saveSettings();
            await flush();

            expect(plugin.serverSupportsSessionFork()).toBe(false);
        });

        it("a save that changes neither the URL nor the mode does not re-request the server's health", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b446" },
            });
            await plugin.onload();
            await flush();
            await plugin.saveSettings();
            await flush();
            const health = plugin.api.health as ReturnType<typeof vi.fn>;
            health.mockClear();

            // A later save: still nothing about the server changed.
            await plugin.saveSettings();
            await flush();

            expect(health).not.toHaveBeenCalled();
        });

        it("the very FIRST save after load does not re-request the server's health when nothing changed since load", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b446" },
            });
            await plugin.onload();
            await flush();
            const health = plugin.api.health as ReturnType<typeof vi.fn>;
            health.mockClear();

            // No baseline save first: this is the first saveSettings() call of the
            // plugin's life, saving something unrelated to the server (mode/URL
            // both still exactly what onload/loadSettings recorded).
            await plugin.saveSettings();
            await flush();

            expect(health).not.toHaveBeenCalled();
        });

        it("an earlier switch's health answer cannot overwrite a later switch's, however late it arrives", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            await flush();

            let resolveFirst!: (value: unknown) => void;
            let resolveSecond!: (value: unknown) => void;
            const firstResponse = new Promise((resolve) => {
                resolveFirst = resolve;
            });
            const secondResponse = new Promise((resolve) => {
                resolveSecond = resolve;
            });
            plugin.api.health = vi.fn().mockReturnValueOnce(firstResponse).mockReturnValueOnce(secondResponse);

            // First save: point at a fork-capable server (still in flight).
            plugin.settings.serverUrl = "http://127.0.0.1:8001";
            const firstSave = plugin.saveSettings();
            await flush();
            // Second, later save: point at a server that is NOT fork-capable (also in flight).
            plugin.settings.serverUrl = "http://127.0.0.1:8002";
            const secondSave = plugin.saveSettings();
            await flush();

            // The SECOND (current) request resolves first...
            resolveSecond({ isErr: () => false, isOk: () => true, value: { status: "ok", version: "0.6.90b420" } });
            await flush();
            // ...then the FIRST (stale) request resolves last, with a fork-capable version.
            resolveFirst({ isErr: () => false, isOk: () => true, value: { status: "ok", version: "0.6.90b446" } });
            await flush();
            await Promise.all([firstSave, secondSave]);

            // The stale, out-of-order answer must not win: the current server does not support fork.
            expect(plugin.serverSupportsSessionFork()).toBe(false);
        });

        it("a health-probe tick's answer is not overwritten by an earlier switch's stale response arriving later", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            await flush();

            let resolveSwitch!: (value: unknown) => void;
            const switchResponse = new Promise((resolve) => {
                resolveSwitch = resolve;
            });
            plugin.api.health = vi.fn().mockReturnValueOnce(switchResponse);

            // A switch's request starts (would report a fork-capable server) but is held back.
            plugin.settings.serverUrl = "http://127.0.0.1:8003";
            const save = plugin.saveSettings();
            await flush();

            // A probe tick fires next and resolves immediately, with a NON-fork-capable version.
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });
            await (plugin as any).probeServerHealth();

            // The switch's stale, fork-capable response finally arrives, after the probe already answered.
            resolveSwitch({ isErr: () => false, isOk: () => true, value: { status: "ok", version: "0.6.90b446" } });
            await flush();
            await save;

            expect(plugin.serverSupportsSessionFork()).toBe(false);
        });
    });

    describe("readCurrentToken() priority", () => {
        it("managed mode ignores manualToken and reads from serverManager.dataDir", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const { SERVER_MODE } = await import("../src/types");
            plugin.settings.serverMode = SERVER_MODE.MANAGED;
            plugin.settings.manualToken = "stale-from-external-mode";
            (plugin as any).serverManager = { dataDir: "/some/managed/dir" };
            const sessionToken = await import("../src/session-token");
            const spy = vi.spyOn(sessionToken, "readSessionToken").mockReturnValue("managed-token-xyz");
            try {
                expect((plugin as any).readCurrentToken()).toBe("managed-token-xyz");
                expect(spy).toHaveBeenCalledWith("/some/managed/dir");
            } finally {
                spy.mockRestore();
            }
        });

        it("managed mode returns null when serverManager is absent (even with manualToken set)", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const { SERVER_MODE } = await import("../src/types");
            plugin.settings.serverMode = SERVER_MODE.MANAGED;
            plugin.settings.manualToken = "stale-from-external-mode";
            (plugin as any).serverManager = null;
            expect((plugin as any).readCurrentToken()).toBeNull();
        });

        it("external mode still honors manualToken first", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const { SERVER_MODE } = await import("../src/types");
            plugin.settings.serverMode = SERVER_MODE.EXTERNAL;
            plugin.settings.manualToken = "pasted-token";
            expect((plugin as any).readCurrentToken()).toBe("pasted-token");
        });
    });

    describe("settings initialisation", () => {
        it("settings is a separate object from DEFAULT_SETTINGS", async () => {
            const { default: LilbeePlugin } = await import("../src/main");
            const { DEFAULT_SETTINGS } = await import("../src/types");
            const app = new App();
            const plugin = new LilbeePlugin(
                app as any,
                {
                    id: "lilbee",
                    name: "lilbee",
                    version: "0.1.0",
                    minAppVersion: "1.0.0",
                    author: "test",
                    description: "test",
                } as any,
            );

            expect(plugin.settings).not.toBe(DEFAULT_SETTINGS);
        });
    });

    describe("activateChatView()", () => {
        it("reveals existing leaf when chat view is already open", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([leaf]);

            await (plugin as any).activateChatView();

            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
            expect(plugin.app.workspace.getRightLeaf).not.toHaveBeenCalled();
        });

        it("refreshes the rail when the chat view is already open", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const refreshRail = vi.fn();
            const leaf = Object.assign(new WorkspaceLeaf(plugin.app as any), {
                view: Object.assign(Object.create(ChatView.prototype), { refreshRail }),
            });
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([leaf]);

            await (plugin as any).activateChatView();

            expect(refreshRail).toHaveBeenCalledTimes(1);
        });

        it("sets view state on right leaf when no chat view exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(leaf);

            await (plugin as any).activateChatView();

            expect(leaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-chat", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        });

        it("does not crash when getRightLeaf returns null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(null);

            await expect((plugin as any).activateChatView()).resolves.not.toThrow();
        });

        it("does not open a second chat leaf when re-entered before the first registers (issue #169)", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const rightLeaf = {
                setViewState: vi.fn().mockImplementation(async () => {
                    await Promise.resolve();
                }),
            };
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(rightLeaf);
            plugin.app.workspace.revealLeaf = vi.fn();

            await Promise.all([(plugin as any).activateChatView(), (plugin as any).activateChatView()]);

            expect(plugin.app.workspace.getRightLeaf).toHaveBeenCalledTimes(1);
        });
    });

    describe("memory commands and views", () => {
        function findCmd(plugin: any, id: string) {
            return (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find((c: any[]) => c[0].id === id)![0];
        }

        it("open-memories and remember commands are gated on readiness", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);
            expect(findCmd(plugin, "open-memories").checkCallback(true)).toBe(false);
            expect(findCmd(plugin, "remember").checkCallback(true)).toBe(false);
        });

        it("open-memories command activates the memories view", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            const activate = vi.spyOn(plugin as any, "activateMemoriesView").mockResolvedValue(undefined);
            expect(findCmd(plugin, "open-memories").checkCallback(true)).toBe(true);
            findCmd(plugin, "open-memories").checkCallback(false);
            expect(activate).toHaveBeenCalled();
        });

        it("remember command opens the Remember modal", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            const { RememberModal } = await import("../src/views/remember-modal");
            const openSpy = vi.spyOn(RememberModal.prototype, "open").mockImplementation(() => {});
            expect(findCmd(plugin, "remember").checkCallback(true)).toBe(true);
            expect(openSpy).not.toHaveBeenCalled();
            findCmd(plugin, "remember").checkCallback(false);
            expect(openSpy).toHaveBeenCalled();
            openSpy.mockRestore();
        });

        it("activateMemoriesView reveals an existing leaf", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([leaf]);
            await (plugin as any).activateMemoriesView();
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
            expect(plugin.app.workspace.getRightLeaf).not.toHaveBeenCalled();
        });

        it("activateMemoriesView opens a new right-leaf when none exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(leaf);
            await (plugin as any).activateMemoriesView();
            expect(leaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-memories", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        });

        it("activateMemoriesView does not crash when no right leaf is available", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(null);
            await expect((plugin as any).activateMemoriesView()).resolves.not.toThrow();
        });

        it("refreshMemoryViews reloads each open memories view", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const reload = vi.fn();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: { reload } }]);
            (plugin as any).refreshMemoryViews();
            expect(reload).toHaveBeenCalled();
        });

        it("open-placement command activates the placement view", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            const activate = vi.spyOn(plugin as any, "activatePlacementView").mockResolvedValue(undefined);
            expect(findCmd(plugin, "open-placement").checkCallback(true)).toBe(true);
            findCmd(plugin, "open-placement").checkCallback(false);
            expect(activate).toHaveBeenCalled();
        });

        it("open-placement on a pre-placement server prompts and continues to Settings", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            vi.spyOn(plugin, "serverSupportsPlacement").mockReturnValue(false);
            const activate = vi.spyOn(plugin as any, "activatePlacementView").mockResolvedValue(undefined);
            const openSettings = vi.spyOn(plugin as any, "openPluginSettings").mockImplementation(() => {});
            mockConfirmModalResult = true;
            expect(findCmd(plugin, "open-placement").checkCallback(true)).toBe(true);
            findCmd(plugin, "open-placement").checkCallback(false);
            await flush();
            expect(activate).not.toHaveBeenCalled();
            expect(openSettings).toHaveBeenCalled();
        });

        it("open-placement on a pre-placement server stays put when the prompt is cancelled", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
            vi.spyOn(plugin, "serverSupportsPlacement").mockReturnValue(false);
            const openSettings = vi.spyOn(plugin as any, "openPluginSettings").mockImplementation(() => {});
            mockConfirmModalResult = false;
            findCmd(plugin, "open-placement").checkCallback(false);
            await flush();
            expect(openSettings).not.toHaveBeenCalled();
        });

        it("open-placement command is gated when lilbee is not ready", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);
            expect(findCmd(plugin, "open-placement").checkCallback(false)).toBe(false);
        });

        it("activatePlacementView reveals an existing leaf", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([leaf]);
            await (plugin as any).activatePlacementView();
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
            expect(plugin.app.workspace.getLeaf).not.toHaveBeenCalled();
        });

        it("activatePlacementView opens a new main-area tab when none exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getLeaf = vi.fn().mockReturnValue(leaf);
            await (plugin as any).activatePlacementView();
            expect(plugin.app.workspace.getLeaf).toHaveBeenCalledWith("tab");
            expect(leaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-placement", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        });

        it("activatePlacementView does not crash when no leaf is available", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getLeaf = vi.fn().mockReturnValue(null);
            await expect((plugin as any).activatePlacementView()).resolves.not.toThrow();
        });

        it("activatePlacementView is a no-op while a placement leaf is already opening", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getLeaf = vi.fn();
            (plugin as any).openingPlacementLeaf = true;
            await (plugin as any).activatePlacementView();
            expect(plugin.app.workspace.getLeaf).not.toHaveBeenCalled();
        });

        it("shows a warming pill while the chat engine cold-loads", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus({ status: "ok", version: "1", chat_ready: false });
            expect((plugin.statusBarEl as any)?.textContent).toContain("warming");
        });

        it("ignores repeat warming snapshots", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus({ chat_ready: false });
            (plugin as any).reflectChatStatus({ chat_ready: false });
            expect((plugin.statusBarEl as any)?.textContent).toContain("warming");
        });

        it("reverts to ready once the chat engine is warm", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus({ chat_ready: false });
            (plugin as any).settings.serverMode = "external";
            (plugin as any).reflectChatStatus({ chat_ready: true });
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });
    });

    describe("refreshOpenChatRails()", () => {
        it("refreshes ChatView rails and skips non-chat views", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const refreshRail = vi.fn();
            const chatView = Object.assign(Object.create(ChatView.prototype), { refreshRail });
            const otherView = {};
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: chatView }, { view: otherView }]);

            (plugin as any).refreshOpenChatRails();

            expect(plugin.app.workspace.getLeavesOfType).toHaveBeenCalledWith("lilbee-chat");
            expect(refreshRail).toHaveBeenCalledTimes(1);
        });
    });

    describe("refreshOpenChatWarnings()", () => {
        it("repaints ChatView banners and skips non-chat views", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const refreshHealthWarnings = vi.fn();
            const chatView = Object.assign(Object.create(ChatView.prototype), { refreshHealthWarnings });
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: chatView }, { view: {} }]);

            (plugin as any).refreshOpenChatWarnings();

            expect(refreshHealthWarnings).toHaveBeenCalledTimes(1);
        });

        it("repaints only when the reported set changes", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const repaint = vi.spyOn(plugin as any, "refreshOpenChatWarnings");

            const warn = [{ code: "fts_unavailable", message: "Keyword search is unavailable." }];
            const health = (over: Record<string, unknown>) => ({ status: "ok", version: "1", ...over });

            (plugin as any).reflectChatStatus(health({ chat_ready: true, warnings: warn }));
            expect(repaint).toHaveBeenCalledTimes(1);

            // Same set on the next probe: nothing to repaint.
            (plugin as any).reflectChatStatus(health({ chat_ready: true, warnings: warn }));
            expect(repaint).toHaveBeenCalledTimes(1);

            // Cleared: repaint so the banner disappears.
            (plugin as any).reflectChatStatus(health({ chat_ready: true, warnings: [] }));
            expect(repaint).toHaveBeenCalledTimes(2);
        });
    });

    describe("activateTaskView()", () => {
        it("reveals existing leaf when task view is already open", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([leaf]);

            await (plugin as any).activateTaskView();

            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
            expect(plugin.app.workspace.getRightLeaf).not.toHaveBeenCalled();
        });

        it("sets view state on right leaf when no task view exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const leaf = new WorkspaceLeaf(plugin.app as any);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(leaf);

            await (plugin as any).activateTaskView();

            expect(leaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-tasks", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        });

        it("does not crash when getRightLeaf returns null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(null);

            await expect((plugin as any).activateTaskView()).resolves.not.toThrow();
        });
    });

    describe("enqueuePull()", () => {
        it("enqueues a pull task and opens the Task Center", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const activateSpy = vi.spyOn(plugin as any, "activateTaskView").mockResolvedValue(undefined);

            const taskId = plugin.enqueuePull("Pull org/model");

            expect(taskId).not.toBeNull();
            expect(plugin.taskQueue.active?.name).toBe("Pull org/model");
            expect(plugin.taskQueue.active?.type).toBe("pull");
            expect(activateSpy).toHaveBeenCalledTimes(1);
        });

        it("returns null and leaves the Task Center alone when the pull queue is full", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const activateSpy = vi.spyOn(plugin as any, "activateTaskView").mockResolvedValue(undefined);
            plugin.taskQueue.enqueue = vi.fn(() => null) as any;

            expect(plugin.enqueuePull("Pull org/model")).toBeNull();
            expect(activateSpy).not.toHaveBeenCalled();
        });
    });

    describe("triggerSync()", () => {
        it("updates status bar during sync and flashes done on completion", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* noEvents() {}
            plugin.api.syncStream = vi.fn().mockReturnValue(noEvents());

            await plugin.triggerSync();

            expect((plugin as any).statusBarEl?.textContent).toContain("Done");
        });

        it("threads retry-skipped through to syncStream and labels the task 'Retry skipped documents'", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* noEvents() {}
            plugin.api.syncStream = vi.fn().mockReturnValue(noEvents());

            await plugin.triggerSync({ retrySkipped: true });

            const opts = (plugin.api.syncStream as ReturnType<typeof vi.fn>).mock.calls[0][1];
            expect(opts).toEqual({ retrySkipped: true });
            expect(plugin.taskQueue.completed[0]!.name).toBe(MESSAGES.COMMAND_SYNC_RETRY_SKIPPED);
        });

        it("threads force-rebuild through to syncStream and labels the task 'Rebuild index'", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* noEvents() {}
            plugin.api.syncStream = vi.fn().mockReturnValue(noEvents());

            await plugin.triggerSync({ forceRebuild: true });

            const opts = (plugin.api.syncStream as ReturnType<typeof vi.fn>).mock.calls[0][1];
            expect(opts).toEqual({ forceRebuild: true });
            expect(plugin.taskQueue.completed[0]!.name).toBe(MESSAGES.COMMAND_SYNC_REBUILD);
        });

        it("is a no-op when a sync is already pending", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            // Block the first sync mid-stream so the second call fires while
            // the first is still active.
            async function* hangs() {
                await new Promise<void>(() => {});
            }
            plugin.api.syncStream = vi.fn().mockImplementation(() => hangs());
            void plugin.triggerSync();
            await new Promise((r) => setTimeout(r, 0));
            expect(plugin.api.syncStream).toHaveBeenCalledTimes(1);
            await plugin.triggerSync();
            expect(plugin.api.syncStream).toHaveBeenCalledTimes(1);
        });

        it("tells the user why a second sync did nothing", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* hangs() {
                await new Promise<void>(() => {});
            }
            plugin.api.syncStream = vi.fn().mockImplementation(() => hangs());
            void plugin.triggerSync();
            await new Promise((r) => setTimeout(r, 0));
            Notice.clear();
            // Rebuild and retry-skipped route through the same guard, so the
            // message has to be true for every sync command.
            await plugin.triggerSync({ forceRebuild: true });
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_SYNC_IN_PROGRESS);
        });

        it("stays silent when an automatic trigger finds a sync already pending", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* hangs() {
                await new Promise<void>(() => {});
            }
            plugin.api.syncStream = vi.fn().mockImplementation(() => hangs());
            void plugin.triggerSync();
            await new Promise((r) => setTimeout(r, 0));
            Notice.clear();
            await plugin.triggerSync(undefined, SYNC_TRIGGER.AUTOMATIC);
            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_SYNC_IN_PROGRESS);
            expect(plugin.api.syncStream).toHaveBeenCalledTimes(1);
        });

        it("carries the options of a deferred automatic sync into the follow-up run", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            let releaseFirstSync!: () => void;
            const firstSyncHeld = new Promise<void>((resolve) => (releaseFirstSync = resolve));
            let started!: () => void;
            const syncRunning = new Promise<void>((resolve) => (started = resolve));
            let calls = 0;
            plugin.api.syncStream = vi.fn().mockImplementation(() => {
                const call = ++calls;
                return (async function* () {
                    if (call === 1) {
                        started();
                        await firstSyncHeld;
                    }
                })();
            });

            const firstSync = plugin.triggerSync();
            await syncRunning;
            await plugin.triggerSync({ forceRebuild: true }, SYNC_TRIGGER.AUTOMATIC);
            releaseFirstSync();
            await firstSync;

            const secondCall = (plugin.api.syncStream as ReturnType<typeof vi.fn>).mock.calls[1];
            expect(secondCall?.[1]).toEqual({ forceRebuild: true });
        });

        it("shows Notice with all stats when done event has populated arrays", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["a.md"],
                        updated: ["b.md"],
                        removed: ["c.md"],
                        failed: ["d.md"],
                        unchanged: 0,
                    },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withDone());

            await plugin.triggerSync();

            const msg = Notice.instances[0]?.message ?? "";
            expect(msg).toContain("1 added");
            expect(msg).toContain("1 updated");
            expect(msg).toContain("1 removed");
            expect(msg).toContain("1 failed");
        });

        it("does NOT show Notice when done event has all empty arrays", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withEmptyDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: [], updated: [], removed: [], failed: [], unchanged: 10 },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withEmptyDone());

            await plugin.triggerSync();

            expect(Notice.instances.length).toBe(0);
        });

        it("does NOT show Notice when last event is not 'done'", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withProgress() {
                yield { event: SSE_EVENT.PROGRESS, data: { file: "x.md", current: 1, total: 1 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withProgress());

            await plugin.triggerSync();

            expect(Notice.instances.length).toBe(0);
        });

        it("shows error Notice on API error", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.syncStream = vi.fn().mockImplementation(() => {
                throw new Error("connection refused");
            });

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("sync failed"))).toBe(true);
        });

        it("returns early when statusBarEl is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).statusBarEl = null;

            const syncStreamSpy = vi.spyOn(plugin.api, "syncStream");
            await plugin.triggerSync();

            expect(syncStreamSpy).not.toHaveBeenCalled();
        });

        it("fails the task and shows idle-stream notice when server stops sending events", async () => {
            const { StreamIdleError } = await import("../src/utils/idle");
            const plugin = await createPlugin();
            await plugin.onload();

            async function* throwIdle(): AsyncGenerator<never> {
                throw new StreamIdleError(1);
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(throwIdle());

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("stopped sending events"))).toBe(true);
            expect(plugin.taskQueue.completed[0]?.status).toBe("failed");
        });
    });

    describe("commands", () => {
        async function getCommandCallback(plugin: Awaited<ReturnType<typeof createPlugin>>, id: string) {
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls as Array<
                [{ id: string; callback?: () => void | Promise<void>; checkCallback?: (checking: boolean) => boolean }]
            >;
            const call = calls.find((c) => c[0].id === id);
            const cmd = call?.[0];
            if (!cmd) return undefined;
            // Server-dependent commands now gate on isLilbeeReady() via
            // checkCallback. Mark the managed server live so the gate passes,
            // then return an invoker that fires the command's action
            // (checkCallback(false)) — falling back to a plain callback.
            (plugin as unknown as { serverManager: unknown }).serverManager ??= {};
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = false;
            // checkCallback returns synchronously and detaches the action
            // (void ...). Flush a macrotask so the detached async settles
            // before the test asserts on its effects.
            if (cmd.checkCallback) {
                return async () => {
                    cmd.checkCallback!(false);
                    await new Promise((r) => setTimeout(r, 0));
                };
            }
            return cmd.callback;
        }

        it("lilbee:search opens SearchModal", async () => {
            const { SearchModal } = await import("../src/views/search-modal");
            const plugin = await createPlugin();
            await plugin.onload();

            const cb = await getCommandCallback(plugin, "search");
            cb?.();

            expect(SearchModal).toHaveBeenCalled();
            const instance = (SearchModal as ReturnType<typeof vi.fn>).mock.results[0].value;
            expect(instance.open).toHaveBeenCalled();
        });

        it("lilbee:chat calls activateChatView", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const activateSpy = vi.spyOn(plugin as any, "activateChatView").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "chat");
            cb?.();

            expect(activateSpy).toHaveBeenCalled();
        });

        it("lilbee:sync calls triggerSync", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "sync");
            cb?.();

            expect(syncSpy).toHaveBeenCalled();
        });

        it("lilbee:sync-retry-skipped triggers a retry-skipped sync", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "sync-retry-skipped");
            cb?.();

            expect(syncSpy).toHaveBeenCalledWith({ retrySkipped: true });
        });

        it("lilbee:sync-rebuild triggers a force-rebuild sync after confirmation", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "sync-rebuild");
            await cb?.();

            expect(syncSpy).toHaveBeenCalledWith({ forceRebuild: true });
        });

        it("lilbee:sync-rebuild does nothing when the rebuild is not confirmed", async () => {
            mockConfirmModalResult = false;
            const plugin = await createPlugin();
            await plugin.onload();

            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "sync-rebuild");
            await cb?.();

            expect(syncSpy).not.toHaveBeenCalled();
        });

        it("lilbee:status opens StatusModal", async () => {
            const { StatusModal } = await import("../src/views/status-modal");
            const plugin = await createPlugin();
            await plugin.onload();

            const cb = await getCommandCallback(plugin, "status");
            cb?.();

            expect(StatusModal).toHaveBeenCalled();
        });

        it("lilbee:catalog opens CatalogModal", async () => {
            const { CatalogModal } = await import("../src/views/catalog-modal");
            const plugin = await createPlugin();
            await plugin.onload();

            const cb = await getCommandCallback(plugin, "catalog");
            cb?.();

            expect(CatalogModal).toHaveBeenCalled();
            const instance = (CatalogModal as ReturnType<typeof vi.fn>).mock.results[0].value;
            expect(instance.open).toHaveBeenCalled();
        });

        it("lilbee:model-picker-chat opens ModelPickerModal scoped to chat", async () => {
            const { ModelPickerModal } = await import("../src/views/model-picker-modal");
            const plugin = await createPlugin();
            await plugin.onload();
            const cb = await getCommandCallback(plugin, "model-picker-chat");
            cb?.();
            expect(ModelPickerModal).toHaveBeenCalledWith(expect.anything(), plugin, "chat");
            const inst = (ModelPickerModal as ReturnType<typeof vi.fn>).mock.results.at(-1)!.value;
            expect(inst.open).toHaveBeenCalled();
        });

        it("lilbee:model-picker-embedding opens ModelPickerModal scoped to embedding", async () => {
            const { ModelPickerModal } = await import("../src/views/model-picker-modal");
            const plugin = await createPlugin();
            await plugin.onload();
            const cb = await getCommandCallback(plugin, "model-picker-embedding");
            cb?.();
            expect(ModelPickerModal).toHaveBeenCalledWith(expect.anything(), plugin, "embedding");
        });

        function catalogRow(overrides: Record<string, unknown> = {}) {
            return {
                hf_repo: "qwen/qwen3-8b",
                gguf_filename: "",
                display_name: "Qwen3 8B",
                size_gb: 5,
                min_ram_gb: 8,
                description: "x",
                quality_tier: "balanced",
                installed: true,
                source: "native",
                task: MODEL_TASK.CHAT,
                featured: false,
                downloads: 100,
                param_count: "8B",
                ...overrides,
            };
        }

        function catalogPage(models: Array<Record<string, unknown>>) {
            return ok({ total: models.length, limit: 20, offset: 0, has_more: false, models });
        }

        function stubModelApis(
            plugin: Awaited<ReturnType<typeof createPlugin>>,
            catalog: ReturnType<typeof vi.fn>,
            showModel: ReturnType<typeof vi.fn>,
        ) {
            const api = plugin.api as { catalog?: ReturnType<typeof vi.fn>; showModel?: ReturnType<typeof vi.fn> };
            api.catalog = catalog;
            api.showModel = showModel;
        }

        it("lilbee:model-info-active-chat opens the catalog row that matches the active repo", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            const showModel = vi.fn().mockResolvedValue({ architecture: "qwen3" });
            stubModelApis(plugin, vi.fn().mockResolvedValue(catalogPage([catalogRow()])), showModel);
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({
                    kind: MODEL_INFO_SOURCE.CATALOG,
                    entry: expect.objectContaining({ hf_repo: "qwen/qwen3-8b" }),
                }),
            );
            expect(showModel).not.toHaveBeenCalled();
        });

        it("lilbee:model-info-active-chat asks the server when no catalog row matches the repo", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            const ref = "Qwen/Qwen3-8B-GGUF/Qwen3-8B-Q4_K_M.gguf";
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: ref });
            const showModel = vi.fn().mockResolvedValue({ architecture: "qwen3", context_length: "32768" });
            stubModelApis(plugin, vi.fn().mockResolvedValue(catalogPage([])), showModel);
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(showModel).toHaveBeenCalledWith(ref);
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({ kind: MODEL_INFO_SOURCE.SERVER, ref, task: MODEL_TASK.CHAT }),
            );
            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_NO_ACTIVE_MODEL("chat"));
        });

        it("lilbee:model-info-active-chat asks the server when the catalog search returns another repo", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            const showModel = vi.fn().mockResolvedValue({ architecture: "qwen3" });
            stubModelApis(
                plugin,
                vi.fn().mockResolvedValue(catalogPage([catalogRow({ hf_repo: "qwen/qwen3-4b" })])),
                showModel,
            );
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(showModel).toHaveBeenCalledWith("qwen/qwen3-8b");
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({ kind: MODEL_INFO_SOURCE.SERVER }),
            );
        });

        it("lilbee:model-info-active-chat shows a Notice naming the model when the server has no details", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            stubModelApis(plugin, vi.fn().mockResolvedValue(catalogPage([])), vi.fn().mockResolvedValue({}));
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).not.toHaveBeenCalled();
            expect(Notice.instances.map((n) => n.message)).toContain(
                MESSAGES.NOTICE_MODEL_INFO_UNAVAILABLE("qwen/qwen3-8b"),
            );
        });

        it("lilbee:model-info-active-chat shows a Notice naming the model when the server request fails", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            stubModelApis(
                plugin,
                vi.fn().mockResolvedValue(catalogPage([])),
                vi.fn().mockRejectedValue(new Error("offline")),
            );
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).not.toHaveBeenCalled();
            expect(Notice.instances.map((n) => n.message)).toContain(
                MESSAGES.NOTICE_MODEL_INFO_UNAVAILABLE("qwen/qwen3-8b"),
            );
        });

        it("lilbee:model-info-active-chat shows a Notice when no chat_model is configured", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({});
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).not.toHaveBeenCalled();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_NO_ACTIVE_MODEL("chat"));
        });

        it("lilbee:model-info-active-chat shows a Notice when api.config() throws", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).not.toHaveBeenCalled();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_NO_ACTIVE_MODEL("chat"));
        });

        it("lilbee:model-info-active-chat asks the server when the catalog lookup errors", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            const showModel = vi.fn().mockResolvedValue({ architecture: "qwen3" });
            stubModelApis(plugin, vi.fn().mockResolvedValue(err(new Error("nope"))), showModel);
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(showModel).toHaveBeenCalledWith("qwen/qwen3-8b");
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({ kind: MODEL_INFO_SOURCE.SERVER }),
            );
            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_NO_ACTIVE_MODEL("chat"));
        });

        it("lilbee:model-info-active-embedding resolves embedding_model and asks the server on a miss", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ embedding_model: "BAAI/bge-m3" });
            const showModel = vi.fn().mockResolvedValue({ embedding_length: "1024", architecture: "bert" });
            stubModelApis(
                plugin,
                vi
                    .fn()
                    .mockResolvedValue(
                        catalogPage([catalogRow({ hf_repo: "BAAI/bge-m3-other", task: MODEL_TASK.EMBEDDING })]),
                    ),
                showModel,
            );
            const cb = await getCommandCallback(plugin, "model-info-active-embedding");
            await cb?.();
            expect(showModel).toHaveBeenCalledWith("BAAI/bge-m3");
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({
                    kind: MODEL_INFO_SOURCE.SERVER,
                    ref: "BAAI/bge-m3",
                    task: MODEL_TASK.EMBEDDING,
                }),
            );
            const { modelShowRows } = await import("../src/utils/model-show-rows");
            const source = (ModelInfoModal as ReturnType<typeof vi.fn>).mock.calls[0][2] as {
                details: Record<string, string>;
            };
            expect(modelShowRows(source.details)).toEqual([
                { label: MESSAGES.LABEL_STATUS_ARCHITECTURE, value: "bert" },
                { label: MESSAGES.LABEL_STATUS_EMBEDDING_LENGTH, value: "1024" },
            ]);
        });

        it("lilbee:model-info-active-chat opens the modal for an answer whose fields carry no rows", async () => {
            const { ModelInfoModal } = await import("../src/views/model-info-modal");
            (ModelInfoModal as ReturnType<typeof vi.fn>).mockClear();
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.config as ReturnType<typeof vi.fn>).mockResolvedValue({ chat_model: "qwen/qwen3-8b" });
            const details = { chat_template: "{{ prompt }}" };
            stubModelApis(plugin, vi.fn().mockResolvedValue(catalogPage([])), vi.fn().mockResolvedValue(details));
            const cb = await getCommandCallback(plugin, "model-info-active-chat");
            await cb?.();
            expect(ModelInfoModal).toHaveBeenCalledWith(
                expect.anything(),
                plugin,
                expect.objectContaining({ kind: MODEL_INFO_SOURCE.SERVER, details }),
            );
            expect(Notice.instances.map((n) => n.message)).not.toContain(
                MESSAGES.NOTICE_MODEL_INFO_UNAVAILABLE("qwen/qwen3-8b"),
            );
        });

        function checkOf(plugin: Awaited<ReturnType<typeof createPlugin>>, id: string) {
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls as Array<
                [{ id: string; checkCallback?: (checking: boolean) => boolean }]
            >;
            return calls.find((c) => c[0].id === id)?.[0].checkCallback;
        }

        it("server-dependent commands are hidden when the managed server is down", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as unknown as { serverManager: unknown }).serverManager = null;
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = false;
            // Give add-file/folder a real active file so the gate, not the
            // missing-file guard, is what hides them.
            (plugin.app.workspace.getActiveFile as ReturnType<typeof vi.fn>) = vi.fn(
                () => ({ path: "x.md", parent: { path: "" } }) as never,
            );
            for (const id of [
                "search",
                "chat",
                "add-file",
                "add-folder",
                "sync",
                "sync-retry-skipped",
                "sync-rebuild",
                "catalog",
                "model-picker-chat",
                "model-picker-embedding",
                "model-info-active-chat",
                "model-info-active-embedding",
                "crawl",
                "documents",
            ]) {
                expect(checkOf(plugin, id)!(true)).toBe(false);
            }
        });

        it("server-dependent commands are available once the managed server is up", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as unknown as { serverManager: unknown }).serverManager = {};
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = false;
            expect(checkOf(plugin, "catalog")!(true)).toBe(true);
        });

        it("external mode gates commands on reachability, not a server-manager", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = false;
            expect(checkOf(plugin, "catalog")!(true)).toBe(true);
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = true;
            expect(checkOf(plugin, "catalog")!(true)).toBe(false);
        });

        it("lilbee:tasks calls activateTaskView", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const activateSpy = vi.spyOn(plugin as any, "activateTaskView").mockResolvedValue(undefined);
            const cb = await getCommandCallback(plugin, "tasks");
            cb?.();

            expect(activateSpy).toHaveBeenCalled();
        });

        it("lilbee:crawl opens CrawlModal", async () => {
            const { CrawlModal } = await import("../src/views/crawl-modal");
            const plugin = await createPlugin();
            await plugin.onload();

            const cb = await getCommandCallback(plugin, "crawl");
            cb?.();

            expect(CrawlModal).toHaveBeenCalled();
            const instance = (CrawlModal as ReturnType<typeof vi.fn>).mock.results[0].value;
            expect(instance.open).toHaveBeenCalled();
        });

        it("lilbee:documents opens DocumentsModal", async () => {
            const { DocumentsModal } = await import("../src/views/documents-modal");
            const plugin = await createPlugin();
            await plugin.onload();

            const cb = await getCommandCallback(plugin, "documents");
            cb?.();

            expect(DocumentsModal).toHaveBeenCalled();
            const instance = (DocumentsModal as ReturnType<typeof vi.fn>).mock.results[0].value;
            expect(instance.open).toHaveBeenCalled();
        });
    });

    describe("pending-sync hint vault watchers", () => {
        it("vault event callbacks schedule the pending-sync hint for ordinary paths", async () => {
            const plugin = await createPlugin({ serverMode: "external" });

            const scheduleSpy = vi.spyOn(plugin as any, "schedulePendingSyncHint").mockImplementation(() => {});

            await plugin.onload();

            const vaultOnCalls = (plugin.app.vault.on as ReturnType<typeof vi.fn>).mock.calls as Array<
                [string, (file: { path: string }) => void]
            >;
            expect(vaultOnCalls.length).toBe(4);

            scheduleSpy.mockClear();
            vaultOnCalls[0][1]({ path: "notes/foo.md" });
            expect(scheduleSpy).toHaveBeenCalledTimes(1);
        });

        it("skips paths under lilbee/ — these are managed by the server and re-syncing would loop", async () => {
            const plugin = await createPlugin({ serverMode: "external" });

            const scheduleSpy = vi.spyOn(plugin as any, "schedulePendingSyncHint").mockImplementation(() => {});

            await plugin.onload();

            const vaultOnCalls = (plugin.app.vault.on as ReturnType<typeof vi.fn>).mock.calls as Array<
                [string, (file: { path: string }) => void]
            >;

            scheduleSpy.mockClear();
            vaultOnCalls[0][1]({ path: "lilbee/crawled/example.com/page.md" });
            vaultOnCalls[0][1]({ path: "lilbee/imported/book.pdf" });
            vaultOnCalls[0][1]({ path: "lilbee/wiki/foo.md" });
            expect(scheduleSpy).not.toHaveBeenCalled();
        });

        it("a task-queue change schedules the hint, so the pill clears after an ingest finishes", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const scheduleSpy = vi.spyOn(plugin as any, "schedulePendingSyncHint").mockImplementation(() => {});
            await plugin.onload();

            // Adding a file fires a vault create event (pill appears), but the
            // ingest finishing fires no vault event — only a task-queue change.
            // The pill must re-count then or it would stay amber forever.
            scheduleSpy.mockClear();
            const id = plugin.taskQueue.enqueue("Adding files", "add");
            plugin.taskQueue.complete(id!);
            expect(scheduleSpy).toHaveBeenCalled();
        });

        it("schedulePendingSyncHint debounces by 1000ms and cancels prior schedules", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin, "updatePendingSyncHint").mockResolvedValue(undefined);

            (plugin as any).schedulePendingSyncHint();
            vi.advanceTimersByTime(500);
            (plugin as any).schedulePendingSyncHint();
            vi.advanceTimersByTime(500);
            expect(updateSpy).not.toHaveBeenCalled();
            vi.advanceTimersByTime(500);
            expect(updateSpy).toHaveBeenCalledTimes(1);
            vi.useRealTimers();
        });

        it("timer callback bails when the plugin was disposed mid-debounce", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin, "updatePendingSyncHint").mockResolvedValue(undefined);
            (plugin as any).schedulePendingSyncHint();
            plugin.statusBarEl = null;
            vi.advanceTimersByTime(2000);
            expect(updateSpy).not.toHaveBeenCalled();
            vi.useRealTimers();
        });
    });

    describe("updatePendingSyncHint()", () => {
        it("hides the sync pill in external mode even when lilbee/ files are unsynced", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
                { path: "lilbee/b.pdf", name: "b.pdf", extension: "pdf" },
            ]);
            const listSpy = plugin.api.listDocuments as ReturnType<typeof vi.fn>;
            listSpy.mockClear();
            plugin.syncPillEl!.style.display = "";

            await plugin.updatePendingSyncHint();

            // External servers reconcile their own documents_dir, never the vault,
            // so Sync vault can't ingest these, so the pill must stay hidden.
            expect(plugin.syncPillEl?.style.display).toBe("none");
            expect(listSpy).not.toHaveBeenCalled();
        });

        it("hides the sync pill when managed but vault storage is off", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            plugin.settings.storeContentInVault = false;
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
            ]);
            const listSpy = plugin.api.listDocuments as ReturnType<typeof vi.fn>;
            listSpy.mockClear();
            plugin.syncPillEl!.style.display = "";

            await plugin.updatePendingSyncHint();

            expect(plugin.syncPillEl?.style.display).toBe("none");
            expect(listSpy).not.toHaveBeenCalled();
        });

        it("shows the sync pill with the count when the vault has unknown files", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
                { path: "lilbee/b.pdf", name: "b.pdf", extension: "pdf" },
                { path: "lilbee/c.txt", name: "c.txt", extension: "txt" },
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({
                documents: [{ filename: "a.md", chunk_count: 1, ingested_at: "" }],
                total: 1,
                limit: 100,
                offset: 0,
                has_more: false,
            });

            await plugin.updatePendingSyncHint();

            // The sync pill shows the count; the main status pill is untouched.
            expect(plugin.syncPillEl?.textContent).toBe("⟳ 2");
            expect(plugin.syncPillEl?.style.display).toBe("");
            expect(plugin.statusBarEl?.textContent).not.toContain("to sync");
        });

        it("hides the sync pill when nothing is pending", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({
                documents: [{ filename: "a.md", chunk_count: 1, ingested_at: "" }],
                total: 1,
                limit: 100,
                offset: 0,
                has_more: false,
            });
            plugin.syncPillEl!.style.display = "";

            await plugin.updatePendingSyncHint();

            expect(plugin.syncPillEl?.style.display).toBe("none");
        });

        it("counts only lilbee/ docs, skipping loose notes, unsupported files, and wiki pages", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            plugin.wikiSync = {
                isWikiPath: (p: string) => p.startsWith("lilbee/wiki/"),
                reconcile: vi.fn(),
            } as any;
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" }, // counts
                { path: "lilbee/b.png", name: "b.png", extension: "png" }, // unsupported
                { path: "notes/c.md", name: "c.md", extension: "md" }, // loose note, indexed via Add
                { path: "lilbee/wiki/d.md", name: "d.md", extension: "md" }, // wiki
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({
                documents: [],
                total: 0,
                limit: 100,
                offset: 0,
                has_more: false,
            });

            await plugin.updatePendingSyncHint();

            expect(plugin.syncPillEl?.textContent).toBe("⟳ 1");
        });

        it("pages through listDocuments when has_more is true", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
                { path: "lilbee/b.md", name: "b.md", extension: "md" },
            ]);
            const mock = plugin.api.listDocuments as ReturnType<typeof vi.fn>;
            mock.mockClear();
            mock.mockResolvedValueOnce({
                documents: [{ filename: "a.md", chunk_count: 1, ingested_at: "" }],
                total: 2,
                limit: 100,
                offset: 0,
                has_more: true,
            }).mockResolvedValueOnce({
                documents: [{ filename: "b.md", chunk_count: 1, ingested_at: "" }],
                total: 2,
                limit: 100,
                offset: 1,
                has_more: false,
            });

            await plugin.updatePendingSyncHint();

            expect(mock).toHaveBeenCalledTimes(2);
            expect(plugin.syncPillEl?.style.display).toBe("none");
        });

        it("hides the sync pill when listDocuments rejects (server offline)", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));

            await plugin.updatePendingSyncHint();

            expect(plugin.syncPillEl?.style.display).toBe("none");
        });

        it("renders the sync pill independently of the main status pill", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
                { path: "lilbee/b.md", name: "b.md", extension: "md" },
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockResolvedValue({
                documents: [],
                total: 0,
                limit: 100,
                offset: 0,
                has_more: false,
            });
            const fromQueueSpy = vi.spyOn(plugin as any, "updateStatusBarFromQueue");

            await plugin.updatePendingSyncHint();

            expect(fromQueueSpy).not.toHaveBeenCalled();
            expect(plugin.syncPillEl?.textContent).toBe("⟳ 2");
        });

        it("no-ops if syncPillEl is null", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.syncPillEl = null;
            await expect(plugin.updatePendingSyncHint()).resolves.toBeUndefined();
        });

        it("bails after the await if the pill was torn down mid-flight", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue([
                { path: "lilbee/a.md", name: "a.md", extension: "md" },
            ]);
            (plugin.api.listDocuments as ReturnType<typeof vi.fn>).mockImplementation(async () => {
                plugin.syncPillEl = null; // simulate onunload during the await
                return { documents: [], total: 0, limit: 100, offset: 0, has_more: false };
            });
            await expect(plugin.updatePendingSyncHint()).resolves.toBeUndefined();
        });

        it("hides the sync pill when the vault adapter is gone (timer fired post-teardown)", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.settings.serverMode = "managed";
            (plugin.app.vault.getFiles as ReturnType<typeof vi.fn>).mockReturnValue(undefined);
            await expect(plugin.updatePendingSyncHint()).resolves.toBeUndefined();
            expect(plugin.syncPillEl?.style.display).toBe("none");
        });
    });

    describe("status-bar click routing", () => {
        it("opens settings when the main status pill is clicked", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const settingsSpy = vi.spyOn(plugin, "openPluginSettings").mockImplementation(() => {});

            (plugin.statusBarEl as any).trigger("click");

            expect(settingsSpy).toHaveBeenCalled();
        });

        it("triggers a sync when the sync pill is clicked", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const triggerSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            (plugin.syncPillEl as any).trigger("click");

            expect(triggerSpy).toHaveBeenCalled();
        });
    });

    describe("file-menu integration", () => {
        it("registers file-menu event on load", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const workspaceOnCalls = (plugin.app.workspace.on as ReturnType<typeof vi.fn>).mock.calls as Array<
                [string, ...unknown[]]
            >;
            const fileMenuCall = workspaceOnCalls.find((c) => c[0] === "file-menu");
            expect(fileMenuCall).toBeDefined();
        });

        it("file-menu callback invokes addToLilbee", async () => {
            const plugin = await createPlugin();
            const addSpy = vi.spyOn(plugin as any, "addToLilbee").mockResolvedValue(undefined);
            await plugin.onload();

            const workspaceOnCalls = (plugin.app.workspace.on as ReturnType<typeof vi.fn>).mock.calls as Array<
                [string, ...unknown[]]
            >;
            const fileMenuCall = workspaceOnCalls.find((c) => c[0] === "file-menu");
            const callback = fileMenuCall![1] as (menu: any, file: any) => void;

            let menuItemCallback: (() => void) | null = null;
            const fakeMenu = {
                addItem: (cb: (item: any) => void) => {
                    const fakeItem = {
                        setTitle: () => fakeItem,
                        setIcon: () => fakeItem,
                        onClick: (fn: () => void) => {
                            menuItemCallback = fn;
                            return fakeItem;
                        },
                    };
                    cb(fakeItem);
                },
            };
            const fakeFile = { path: "notes/test.md", name: "test.md" };
            callback(fakeMenu, fakeFile);

            expect(menuItemCallback).not.toBeNull();
            menuItemCallback!();
            expect(addSpy).toHaveBeenCalledWith(fakeFile);
        });

        it("addToLilbee shows Notice and returns when no chat model is set", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_NO_CHAT_MODEL)).toBe(true);
            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("addToLilbee calls api.addFiles with absolute path in managed mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes/test.md", name: "test.md" }));

            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/notes/test.md"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("addToLilbee shows confirmation when file is already indexed and proceeds on confirm", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "test.md", chunk_count: 10, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });

            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");
            mockConfirm.mockImplementation(function (_app: unknown, _msg: string) {
                const inst = { open: vi.fn(), result: Promise.resolve(true), close: vi.fn() };
                return inst as unknown as ConfirmModal;
            });

            async function* noEvents() {}
            plugin.api.uploadFiles = vi.fn().mockReturnValue(noEvents());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes/test.md", name: "test.md" }));

            expect(plugin.api.uploadFiles).toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it("addToLilbee cancels when file is already indexed and user declines", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "test.md", chunk_count: 10, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });

            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");
            mockConfirm.mockImplementation(function (_app: unknown, _msg: string) {
                const inst = { open: vi.fn(), result: Promise.resolve(false), close: vi.fn() };
                return inst as unknown as ConfirmModal;
            });

            plugin.api.addFiles = vi.fn();

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes/test.md", name: "test.md" }));

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it('addToLilbee labels the vault root as "Vault root" when name + path are empty', async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "Vault root", chunk_count: 1, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });
            let capturedMessage = "";
            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");
            mockConfirm.mockImplementation(function (_app: unknown, msg: string) {
                capturedMessage = msg;
                const inst = { open: vi.fn(), result: Promise.resolve(false), close: vi.fn() };
                return inst as unknown as ConfirmModal;
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { name: "", path: "" }));

            expect(capturedMessage).toContain("Vault root");
            mockConfirm.mockRestore();
        });

        it("addToLilbee shows summary Notice on done event", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: ["test.md"], updated: [], removed: [], failed: [], unchanged: 0 },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("1 added"))).toBe(true);
        });

        it("addToLilbee shows error Notice on API failure", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.uploadFiles = vi.fn().mockImplementation(() => {
                throw new Error("connection refused");
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("add failed"))).toBe(true);
        });

        it("an upload the server refuses with a 400 shows the server's reason", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            const body = JSON.stringify({ status_code: 400, detail: "'a.svg': vector graphic, not a document" });
            plugin.api.uploadFiles = vi.fn().mockImplementation(() => {
                throw new Error(`Server responded 400: ${body}`);
            });
            await (plugin as any).runUpload([{ name: "a.svg", data: new ArrayBuffer(1) }], ["/v/a.svg"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([
                MESSAGES.ERROR_ADD_FAILED_DETAIL("'a.svg': vector graphic, not a document"),
            ]);
        });

        it("runAdd parks the task in WAITING state on already_ingesting and leaves failedAddPaths clean", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).getVaultBasePath = () => "/vault";

            async function* alreadyIngesting() {
                yield {
                    event: SSE_EVENT.ALREADY_INGESTING,
                    data: { source: "test.md" },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(alreadyIngesting());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            const waiting = plugin.taskQueue.completed.find((t) => t.status === "waiting");
            expect(waiting).toBeDefined();
            // Retry callback must be dropped so the Task Center does not
            // surface a button that would just collide with the server again.
            expect(waiting?.retry).toBeUndefined();

            // Must NOT mark the path as failed — the server is still
            // ingesting it; a subsequent user-driven add should behave
            // like a normal add, not a retry.
            expect((plugin as any).failedAddPaths.has("/vault/test.md")).toBe(false);

            expect(
                Notice.instances.some((n) => n.message.includes("already ingesting") && n.message.includes("test.md")),
            ).toBe(true);
        });

        it("runAdd falls back to the first request name when the server omits a source name", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).getVaultBasePath = () => "/vault";

            async function* alreadyIngestingNoSource() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: {} };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(alreadyIngestingNoSource());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(
                Notice.instances.some((n) => n.message.includes("already ingesting") && n.message.includes("test.md")),
            ).toBe(true);
        });

        it("runAdd tolerates a null data payload on already_ingesting", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).getVaultBasePath = () => "/vault";

            async function* alreadyIngestingNullData() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: null as unknown as { source?: string } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(alreadyIngestingNullData());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(plugin.taskQueue.completed.some((t) => t.status === "waiting")).toBe(true);
        });

        it("runAdd reads a batch with busy and free sources to the done event", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            const seen: (string | undefined)[] = [];
            async function* mixedBatch() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 1 } };
                seen.push(plugin.taskQueue.active?.detail);
                yield { event: SSE_EVENT.EMBED, data: { chunk: 1, total_chunks: 2 } };
                seen.push(plugin.taskQueue.active?.detail);
                // Only the done event names other.md as busy.
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        ...addSummary.absorbed,
                        absorbed: [],
                        sync: { added: ["free.md"], updated: [] },
                        already_ingesting: ["busy.md", "other.md"],
                    },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(mixedBatch());

            await (plugin as any).runAdd(["/v/busy.md", "/v/other.md", "/v/free.md"]);

            expect(seen).toEqual([
                MESSAGES.STATUS_TASK_FILE.replace("{current}", "1").replace("{total}", "1"),
                MESSAGES.STATUS_TASK_EMBEDDING.replace("{chunk}", "1").replace("{total}", "2"),
            ]);
            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["done"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([
                MESSAGES.NOTICE_ADD_BUSY("busy.md, other.md"),
                MESSAGES.NOTICE_SYNC_SUMMARY("1 added"),
            ]);
            expect((plugin as any).failedAddPaths.size).toBe(0);
        });

        it("runAdd does not report nothing new for a batch that left busy sources out", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* mixedBatch() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                yield {
                    event: SSE_EVENT.DONE,
                    data: { copied: [], errors: [], sync: null, already_ingesting: ["busy.md"] },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(mixedBatch());

            await (plugin as any).runAdd(["/v/busy.md", "/v/free.md"]);

            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["done"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.NOTICE_ADD_BUSY("busy.md")]);
        });

        it("runAdd completes a batch with busy sources when its done event does not parse", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* mixedBatch() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                yield { event: SSE_EVENT.DONE, data: { copied: [], sync: null } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(mixedBatch());

            await (plugin as any).runAdd(["/v/busy.md", "/v/free.md"]);

            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["done"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.NOTICE_ADD_BUSY("busy.md")]);
        });

        it("runAdd fails and marks the free paths on an error after already_ingesting", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* failedBatch() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                yield { event: SSE_EVENT.ERROR, data: { message: "disk full" } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(failedBatch());

            await (plugin as any).runAdd(["/v/busy.md", "/v/free.md"]);

            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["failed"]);
            expect((plugin as any).failedAddPaths.has("/v/free.md")).toBe(true);
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.ERROR_ADD_FAILED_DETAIL("disk full")]);
        });

        it("runAdd parks the task in WAITING state when every source of a batch is busy", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* busyBatch() {
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "a.md" } };
                yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "b.md" } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(busyBatch());

            await (plugin as any).runAdd(["/v/a.md", "/v/b.md"], undefined, vi.fn());

            const [task] = plugin.taskQueue.completed;
            expect(task.status).toBe("waiting");
            expect(task.detail).toBe(MESSAGES.STATUS_WAITING_ON_SERVER);
            expect(task.retry).toBeUndefined();
            expect((plugin as any).failedAddPaths.size).toBe(0);
            expect(Notice.instances.map((n) => n.message)).toEqual([MESSAGES.NOTICE_ALREADY_INGESTING("a.md, b.md")]);
        });

        it("a Task Center cancel after already_ingesting aborts the add", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            let signal!: AbortSignal;
            let reachedWait!: () => void;
            const waiting = new Promise<void>((resolve) => (reachedWait = resolve));
            plugin.api.addFiles = vi.fn((_paths: string[], _force?: boolean, s?: AbortSignal) => {
                signal = s!;
                return (async function* () {
                    yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                    reachedWait();
                    await new Promise((_resolve, reject) => {
                        signal.addEventListener("abort", () =>
                            reject(Object.assign(new Error("Aborted"), { name: "AbortError" })),
                        );
                    });
                })();
            });

            const add = (plugin as any).runAdd(["/v/busy.md", "/v/free.md"]) as Promise<void>;
            await Promise.race([waiting, add]);
            const task = plugin.taskQueue.active;
            expect(task?.canCancel).toBe(true);
            plugin.taskQueue.cancel(task!.id);
            await add;

            expect(signal.aborted).toBe(true);
            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["cancelled"]);
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.STATUS_ADD_CANCELLED);
            expect((plugin as any).failedAddPaths.has("/v/free.md")).toBe(true);
        });

        it("an idle stream after already_ingesting aborts the add", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.useFakeTimers();
            try {
                let signal!: AbortSignal;
                plugin.api.addFiles = vi.fn((_paths: string[], _force?: boolean, s?: AbortSignal) => {
                    signal = s!;
                    return (async function* () {
                        yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "busy.md" } };
                        await new Promise(() => {});
                    })();
                });

                const add = (plugin as any).runAdd(["/v/busy.md", "/v/free.md"]) as Promise<void>;
                await vi.advanceTimersByTimeAsync(STREAM_IDLE_TIMEOUT_MS);
                await add;

                expect(signal.aborted).toBe(true);
                expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["failed"]);
                expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.ERROR_STREAM_IDLE);
            } finally {
                vi.useRealTimers();
            }
        });

        it("an upload keeps the later batches when the first batch has only busy sources", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            Notice.clear();
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            let call = 0;
            plugin.api.uploadFiles = vi.fn(() => {
                const first = call++ === 0;
                return (async function* () {
                    yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: first ? "f0.py" : "f90.py" } };
                    if (first) return;
                    // Only the done event names f91.py as busy.
                    yield {
                        event: SSE_EVENT.DONE,
                        data: { sync: { added: ["f92.py"], updated: [] }, already_ingesting: ["f90.py", "f91.py"] },
                    };
                })();
            });

            await (plugin as any).runUpload(files, []);

            expect(plugin.api.uploadFiles).toHaveBeenCalledTimes(2);
            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["done"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([
                MESSAGES.NOTICE_ADD_BUSY("f0.py, f90.py, f91.py"),
                MESSAGES.NOTICE_SYNC_SUMMARY("1 added"),
            ]);
        });

        it("an upload completes when a batch with only busy sources comes after one that ran", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            Notice.clear();
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            let call = 0;
            plugin.api.uploadFiles = vi.fn(() => {
                const first = call++ === 0;
                return (async function* () {
                    if (first) yield { event: SSE_EVENT.DONE, data: { sync: { added: ["f0.py"], updated: [] } } };
                    else yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: "f90.py" } };
                })();
            });

            await (plugin as any).runUpload(files, []);

            expect(plugin.api.uploadFiles).toHaveBeenCalledTimes(2);
            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["done"]);
            expect(Notice.instances.map((n) => n.message)).toEqual([
                MESSAGES.NOTICE_ADD_BUSY("f90.py"),
                MESSAGES.NOTICE_SYNC_SUMMARY("1 added"),
            ]);
        });

        it("an upload parks the task in WAITING state when every batch has only busy sources", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const files = Array.from({ length: 95 }, (_, i) => ({ name: `f${i}.py`, data: new ArrayBuffer(1) }));
            plugin.api.uploadFiles = vi.fn((batch: { name: string }[]) =>
                (async function* () {
                    yield { event: SSE_EVENT.ALREADY_INGESTING, data: { source: batch[0].name } };
                })(),
            );

            await (plugin as any).runUpload(files, []);

            expect(plugin.api.uploadFiles).toHaveBeenCalledTimes(2);
            expect(plugin.taskQueue.completed.map((t) => t.status)).toEqual(["waiting"]);
        });

        it("addToLilbee returns early when statusBarEl is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).statusBarEl = null;

            const addFilesSpy = vi.spyOn(plugin.api, "addFiles");
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(addFilesSpy).not.toHaveBeenCalled();
        });

        it("addToLilbee shows 'nothing new' Notice when done has empty arrays", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* emptyDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: [], updated: [], removed: [], failed: [], unchanged: 1 },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(emptyDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("adding test.md"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("nothing new to add"))).toBe(true);
        });

        it("addToLilbee warns about an index built by another embedder instead of reporting success", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* mismatchedDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["test.md"],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        index_mismatch: { message: "This index was built with 'nomic'; lilbee uses 'minilm'." },
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(mismatchedDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes("This index was built with 'nomic'"))).toBe(true);
            expect(messages.some((m) => m.includes("1 added"))).toBe(false);
        });

        it("addToLilbee reports already-tracked sources as their own outcome, not as failures", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            // The real /api/add terminal frame: tracked lives on the AddSummary
            // envelope, beside the nested sync summary, not inside it.
            async function* trackedDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: [],
                        skipped: [],
                        tracked: ["notes"],
                        errors: [],
                        sync: {
                            added: [],
                            updated: [],
                            removed: [],
                            unchanged: 3,
                            relocated: [],
                            failed: [],
                            skipped: [],
                            held_out: [],
                            truncated: 0,
                        },
                        already_ingesting: [],
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(trackedDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes", name: "notes" }));

            const summary = Notice.instances.map((n) => n.message).find((m) => m.includes("already tracked"));
            expect(summary).toBe("lilbee: 1 already tracked");
            expect(summary).not.toContain("failed");
            expect(Notice.instances.some((n) => n.message.includes("nothing new to add"))).toBe(false);
        });

        it("addToLilbee falls back to path when name is undefined", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.uploadFiles = vi.fn().mockReturnValue(noEvents());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "deep/test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("adding deep/test.md"))).toBe(true);
        });

        it("runAdd shows error message from Error instance", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.uploadFiles = vi.fn().mockImplementation(() => {
                throw new Error("server returned 500");
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("server returned 500"))).toBe(true);
        });

        it("runAdd shows fallback message for non-Error throw", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.uploadFiles = vi.fn().mockImplementation(() => {
                throw "string error";
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("cannot connect to server"))).toBe(true);
        });

        it("addToLilbee shows failed count in Notice", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withFailed() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: [], updated: [], removed: [], failed: ["bad.pdf"], unchanged: 0 },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withFailed());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "bad.pdf", name: "bad.pdf" }));

            expect(Notice.instances.some((n) => n.message.includes("1 failed"))).toBe(true);
        });

        it("SSE_EVENT.ERROR shows add-failed notice and fails the task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "add exploded" } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withError());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("add exploded"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("SSE_EVENT.ERROR with string data fails the task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: "raw add error" };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withError());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("raw add error"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("SSE_EVENT.ERROR with empty object uses fallback message", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: {} };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withError());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message.includes("unknown error"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });
    });

    describe("addExternalFiles()", () => {
        it("shows Notice and returns when no chat model is set", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "";

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_NO_CHAT_MODEL)).toBe(true);
            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("copies external files into the vault imports dir before indexing", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());

            await plugin.addExternalFiles(["/home/user/doc.pdf", "/tmp/notes.md"]);

            // Each external path is copied into <vault>/lilbee/imports/<name>
            // and the NEW vault-local absolute path is what gets indexed —
            // keeping the source discoverable in Obsidian's file tree.
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/doc.pdf", "/test/vault/lilbee/imports/notes.md"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("uploads the copied bytes instead of paths in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            const { node } = await import("../src/node");
            (node.readFileSync as ReturnType<typeof vi.fn>).mockReturnValueOnce(Buffer.from("print('hi')"));
            const runUploadSpy = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);

            await plugin.addExternalFiles(["/home/user/foo.py"]);

            expect(runUploadSpy).toHaveBeenCalled();
            const uploads = runUploadSpy.mock.calls[0][0] as { name: string; data: ArrayBuffer }[];
            // The copy lands in the vault, so its upload key is the vault path.
            expect(uploads[0].name).toBe("lilbee/imports/foo.py");
            expect(uploads[0].data.byteLength).toBeGreaterThan(0);
            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("surfaces a Notice when reading disk bytes fails in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            const { node } = await import("../src/node");
            (node.readFileSync as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
                throw new Error("EACCES");
            });
            const runUploadSpy = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);

            await plugin.addExternalFiles(["/home/user/foo.py"]);

            expect(runUploadSpy).not.toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message.includes("EACCES"))).toBe(true);
        });

        it("readUploadsFromDisk recurses picked directories and keys files by their path under the pick", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const { node } = await import("../src/node");
            const statSync = node.statSync as ReturnType<typeof vi.fn>;
            const readFileSync = node.readFileSync as ReturnType<typeof vi.fn>;
            statSync.mockImplementation((p: string) => ({ isDirectory: () => p.endsWith("pkg"), dev: 1, size: 1 }));
            (node.readdirSync as ReturnType<typeof vi.fn>).mockReturnValueOnce(["a.py", "b.py"]);
            readFileSync.mockReturnValue(Buffer.from("x"));
            try {
                const uploads = (plugin as any).readUploadsFromDisk(["/root/pkg"]) as { name: string }[];
                expect(uploads.map((u) => u.name).sort()).toEqual(["pkg/a.py", "pkg/b.py"]);
            } finally {
                statSync.mockImplementation(() => ({ isDirectory: () => false, dev: 1, size: 0 }));
                readFileSync.mockReset();
            }
        });

        it("readUploadsFromDisk gives same-named files in nested directories distinct keys", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const { node } = await import("../src/node");
            const statSync = node.statSync as ReturnType<typeof vi.fn>;
            const readFileSync = node.readFileSync as ReturnType<typeof vi.fn>;
            const tree: Record<string, string[]> = {
                "/root/pkg": ["alpha", "beta"],
                "/root/pkg/alpha": ["index.md"],
                "/root/pkg/beta": ["index.md"],
            };
            statSync.mockImplementation((p: string) => ({ isDirectory: () => p in tree, dev: 1, size: 1 }));
            (node.readdirSync as ReturnType<typeof vi.fn>).mockImplementation((p: string) => tree[p]);
            readFileSync.mockReturnValue(Buffer.from("x"));
            try {
                const uploads = (plugin as any).readUploadsFromDisk(["/root/pkg"]) as { name: string }[];
                expect(uploads.map((u) => u.name).sort()).toEqual(["pkg/alpha/index.md", "pkg/beta/index.md"]);
            } finally {
                statSync.mockImplementation(() => ({ isDirectory: () => false, dev: 1, size: 0 }));
                (node.readdirSync as ReturnType<typeof vi.fn>).mockReset();
                readFileSync.mockReset();
            }
        });

        it("readUploadsFromDisk keys a picked vault folder the same way collectVaultUploads does", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const { node } = await import("../src/node");
            const statSync = node.statSync as ReturnType<typeof vi.fn>;
            const readFileSync = node.readFileSync as ReturnType<typeof vi.fn>;
            const tree: Record<string, string[]> = { "/test/vault/notes/sub": ["a.md"] };
            statSync.mockImplementation((p: string) => ({ isDirectory: () => p in tree, dev: 1, size: 1 }));
            (node.readdirSync as ReturnType<typeof vi.fn>).mockImplementation((p: string) => tree[p]);
            readFileSync.mockReturnValue(Buffer.from("x"));
            try {
                const uploads = (plugin as any).readUploadsFromDisk(["/test/vault/notes/sub"]) as { name: string }[];
                expect(uploads.map((u) => u.name)).toEqual(["notes/sub/a.md"]);
            } finally {
                statSync.mockImplementation(() => ({ isDirectory: () => false, dev: 1, size: 0 }));
                (node.readdirSync as ReturnType<typeof vi.fn>).mockReset();
                readFileSync.mockReset();
            }
        });

        it("readUploadsFromDisk keys a Windows vault path with forward slashes and no drive prefix", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            (plugin.app.vault.adapter.getBasePath as ReturnType<typeof vi.fn>).mockReturnValue(
                "C:\\Users\\me\\vault\\",
            );
            const { node } = await import("../src/node");
            const statSync = node.statSync as ReturnType<typeof vi.fn>;
            const readFileSync = node.readFileSync as ReturnType<typeof vi.fn>;
            statSync.mockImplementation(() => ({ isDirectory: () => false, dev: 1, size: 1 }));
            readFileSync.mockReturnValue(Buffer.from("x"));
            try {
                const uploads = (plugin as any).readUploadsFromDisk([
                    "C:\\Users\\me\\vault\\notes\\a.md",
                    "C:/Users/me/vault2/b.md",
                ]) as { name: string }[];
                expect(uploads.map((u) => u.name)).toEqual(["notes/a.md", "b.md"]);
            } finally {
                statSync.mockImplementation(() => ({ isDirectory: () => false, dev: 1, size: 0 }));
                readFileSync.mockReset();
            }
        });

        it("returns early when paths array is empty", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.api.addFiles = vi.fn();

            await plugin.addExternalFiles([]);

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("handles path with trailing slash gracefully", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            plugin.api.addFiles = vi.fn().mockImplementation(async function* () {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: [], updated: [], removed: [], unchanged: 0, failed: [] },
                };
            });

            await plugin.addExternalFiles(["/some/dir/"]);
            expect(plugin.api.addFiles).toHaveBeenCalled();
        });

        it("returns early when statusBarEl is null", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).statusBarEl = null;
            plugin.api.addFiles = vi.fn();

            await plugin.addExternalFiles(["/some/file.pdf"]);

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("shows summary Notice on done event", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: ["doc.pdf"], updated: [], removed: [], failed: [], unchanged: 0 },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withDone());

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("1 added"))).toBe(true);
        });

        it("includes skipped count in summary Notice when server reports skipped files", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withSkipped() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["good.pdf"],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        skipped: ["corrupt.pdf"],
                    },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withSkipped());

            await plugin.addExternalFiles(["/home/user/good.pdf", "/home/user/corrupt.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("1 added"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("1 skipped"))).toBe(true);
        });

        it("includes held-out count in summary Notice when a skip marker holds files out", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withHeldOut() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["good.pdf"],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        skipped: [],
                        held_out: [
                            { filename: "scan.pdf", reason: "no text extracted" },
                            { filename: "empty.md", reason: "file is empty" },
                        ],
                    },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withHeldOut());

            await plugin.addExternalFiles(["/home/user/good.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("1 added, 2 held out"))).toBe(true);
        });

        it("updates status bar on FILE_START during addExternalFiles", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withFileStart() {
                yield { event: SSE_EVENT.FILE_START, data: { file: "doc.pdf", current_file: 2, total_files: 5 } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withFileStart());

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect((plugin as any).statusBarEl?.textContent).toContain("Done");
        });

        it("addExternalFiles shows confirmation when single file is already indexed", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "doc.pdf", chunk_count: 100, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });

            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");
            mockConfirm.mockImplementation(function (_app: unknown, _msg: string) {
                const inst = { open: vi.fn(), result: Promise.resolve(true), close: vi.fn() };
                return inst as unknown as ConfirmModal;
            });

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(plugin.api.addFiles).toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it("addExternalFiles cancels when user declines re-add", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "doc.pdf", chunk_count: 100, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });

            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");
            mockConfirm.mockImplementation(function (_app: unknown, _msg: string) {
                const inst = { open: vi.fn(), result: Promise.resolve(false), close: vi.fn() };
                return inst as unknown as ConfirmModal;
            });

            plugin.api.addFiles = vi.fn();

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it("shows error Notice on API failure", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.addFiles = vi.fn().mockImplementation(() => {
                throw new Error("connection refused");
            });

            await plugin.addExternalFiles(["/some/file.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("add failed"))).toBe(true);
        });

        it("fails the task and shows idle-stream notice when add stream hangs", async () => {
            const { StreamIdleError } = await import("../src/utils/idle");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* throwIdle(): AsyncGenerator<never> {
                throw new StreamIdleError(1);
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(throwIdle());

            await plugin.addExternalFiles(["/some/file.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("stopped sending events"))).toBe(true);
            expect(plugin.taskQueue.completed[0]?.status).toBe("failed");
        });

        it("shows failed count in Notice", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withFailed() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: [], updated: [], removed: [], failed: ["bad.pdf"], unchanged: 0 },
                };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withFailed());

            await plugin.addExternalFiles(["/home/user/bad.pdf"]);

            expect(Notice.instances.some((n) => n.message.includes("1 failed"))).toBe(true);
        });

        it("passes through sources already under the vault root without copying", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockClear();

            await plugin.addExternalFiles(["/test/vault/existing.pdf"]);

            expect(node.copyFileSync).not.toHaveBeenCalled();
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/existing.pdf"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("drops files that fail to copy and proceeds with the rest", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
                throw new Error("perm denied");
            });

            await plugin.addExternalFiles(["/home/user/bad.pdf", "/home/user/good.pdf"]);

            expect(Notice.instances.some((n) => n.message === MESSAGES.ERROR_FILE_PICKER)).toBe(true);
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/good.pdf"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("returns without indexing when every external file fails to copy", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            plugin.api.addFiles = vi.fn();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockImplementation(() => {
                throw new Error("perm denied");
            });

            await plugin.addExternalFiles(["/home/user/a.pdf", "/home/user/b.pdf"]);

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("appends a -N suffix when the target import filename already exists", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockReset();
            (node.existsSync as ReturnType<typeof vi.fn>).mockReset();
            (node.existsSync as ReturnType<typeof vi.fn>).mockImplementation(
                (p: unknown) => p === "/test/vault/lilbee/imports/doc.pdf",
            );

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/doc-1.pdf"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("falls back to a timestamp suffix when 999 sequential collisions are exhausted", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockReset();
            (node.existsSync as ReturnType<typeof vi.fn>).mockReset();
            // Every candidate collides → the loop runs out and the helper
            // has to mint a timestamped fallback name.
            (node.existsSync as ReturnType<typeof vi.fn>).mockReturnValue(true);

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(plugin.api.addFiles).toHaveBeenCalled();
            const call = (plugin.api.addFiles as ReturnType<typeof vi.fn>).mock.calls[0];
            const indexedPaths = call[0] as string[];
            expect(indexedPaths).toHaveLength(1);
            expect(indexedPaths[0]).toMatch(/^\/test\/vault\/lilbee\/imports\/doc-\d+\.pdf$/);
            // Must NOT be the collision-loop form doc-1..doc-999
            expect(indexedPaths[0]).not.toMatch(/\/doc-\d{1,3}\.pdf$/);
        });

        it("appends -N to extensionless filenames without adding a spurious dot", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockReset();
            (node.existsSync as ReturnType<typeof vi.fn>).mockReset();
            (node.existsSync as ReturnType<typeof vi.fn>).mockImplementation(
                (p: unknown) => p === "/test/vault/lilbee/imports/Makefile",
            );

            await plugin.addExternalFiles(["/tmp/Makefile"]);

            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/Makefile-1"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("surfaces a Notice and returns early when the imports dir can't be created", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            plugin.api.addFiles = vi.fn();

            (node.mkdirSync as ReturnType<typeof vi.fn>).mockReset();
            (node.mkdirSync as ReturnType<typeof vi.fn>).mockImplementation(() => {
                throw new Error("EACCES");
            });

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(plugin.api.addFiles).not.toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message === MESSAGES.ERROR_FILE_PICKER)).toBe(true);
        });

        it("detects Windows-style vault-local paths so disk picks on the same drive don't double-copy", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            // Obsidian's getBasePath() returns backslash-separated paths on
            // Windows. A file already inside that vault must be recognised
            // via isUnderVault regardless of which separator it uses.
            (plugin.app.vault.adapter.getBasePath as ReturnType<typeof vi.fn>).mockReturnValue("C:\\Users\\me\\vault");

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            // Prior tests may have left mkdirSync throwing — reset so the
            // imports-dir bootstrap doesn't short-circuit out of copyExternalFilesToVault.
            (node.mkdirSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockClear();

            await plugin.addExternalFiles(["C:\\Users\\me\\vault\\notes\\already-here.md"]);

            expect(node.copyFileSync).not.toHaveBeenCalled();
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["C:\\Users\\me\\vault\\notes\\already-here.md"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("recursively copies picked directories into imports/", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.mkdirSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockClear();
            (node.cpSync as ReturnType<typeof vi.fn>).mockClear();
            (node.statSync as ReturnType<typeof vi.fn>).mockReset();
            (node.statSync as ReturnType<typeof vi.fn>).mockReturnValue({
                isDirectory: () => true,
            });

            await plugin.addExternalFiles(["/home/user/notes-folder"]);

            expect(node.cpSync).toHaveBeenCalledWith(
                "/home/user/notes-folder",
                "/test/vault/lilbee/imports/notes-folder",
                {
                    recursive: true,
                },
            );
            expect(node.copyFileSync).not.toHaveBeenCalled();
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/notes-folder"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("handles a mixed batch of file and directory sources", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.mkdirSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockClear();
            (node.cpSync as ReturnType<typeof vi.fn>).mockClear();
            (node.statSync as ReturnType<typeof vi.fn>).mockReset();
            (node.statSync as ReturnType<typeof vi.fn>).mockImplementation((p: unknown) => ({
                isDirectory: () => p === "/home/user/folder",
            }));

            await plugin.addExternalFiles(["/home/user/doc.pdf", "/home/user/folder"]);

            expect(node.copyFileSync).toHaveBeenCalledWith("/home/user/doc.pdf", "/test/vault/lilbee/imports/doc.pdf");
            expect(node.cpSync).toHaveBeenCalledWith("/home/user/folder", "/test/vault/lilbee/imports/folder", {
                recursive: true,
            });
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/doc.pdf", "/test/vault/lilbee/imports/folder"],
                true,
                expect.any(AbortSignal),
            );
        });

        it("surfaces a Notice when a directory copy fails and keeps the rest of the batch", async () => {
            const { node } = await import("../src/node");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            (node.mkdirSync as ReturnType<typeof vi.fn>).mockReset();
            (node.copyFileSync as ReturnType<typeof vi.fn>).mockClear();
            (node.statSync as ReturnType<typeof vi.fn>).mockReset();
            (node.statSync as ReturnType<typeof vi.fn>).mockImplementation((p: unknown) => ({
                isDirectory: () => p === "/home/user/bad-folder",
            }));
            (node.cpSync as ReturnType<typeof vi.fn>).mockReset();
            (node.cpSync as ReturnType<typeof vi.fn>).mockImplementation(() => {
                throw new Error("EACCES: nested permission denied");
            });

            await plugin.addExternalFiles(["/home/user/bad-folder", "/home/user/good.pdf"]);

            expect(Notice.instances.some((n) => n.message === MESSAGES.ERROR_FILE_PICKER)).toBe(true);
            expect(plugin.api.addFiles).toHaveBeenCalledWith(
                ["/test/vault/lilbee/imports/good.pdf"],
                true,
                expect.any(AbortSignal),
            );
        });
    });

    describe("chat readiness states", () => {
        const health = (over: Record<string, unknown>) => ({
            status: "ok",
            version: "0.6.90b433",
            ...over,
        });

        it("a served response does not repaint ready over the loading pill", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(health({ chat_ready: false, chat_status: CHAT_STATUS.LOADING }));
            // Every successful request lands on this outcome, the health probe included.
            (plugin as any).handleRequestOutcome("ok");
            expect((plugin.statusBarEl as any)?.textContent).toContain("warming");
        });

        it("a served response does not repaint ready over the failed-engine pill", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(
                health({ chat_ready: false, chat_status: CHAT_STATUS.ERROR, chat_error: "boom" }),
            );
            (plugin as any).handleRequestOutcome("ok");
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("ready");
        });

        it("error status blocks with the server's reason, not a wait-and-retry", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const reason =
                "The chat model SmolLM-360M-Instruct.Q4_K_M.gguf loads, but the memory left after " +
                "its weights backs only a 2048-token context. Use a smaller model or a smaller quant.";
            (plugin as any).reflectChatStatus(
                health({ chat_ready: false, chat_status: CHAT_STATUS.ERROR, chat_error: reason }),
            );
            expect((plugin as any).assertFleetReady()).toBe(false);
            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes(reason))).toBe(true);
            expect(messages).not.toContain(MESSAGES.NOTICE_FLEET_WARMING);
        });

        it("not_started lets the request through so the server warms the engine", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(health({ chat_ready: false, chat_status: CHAT_STATUS.NOT_STARTED }));
            expect((plugin as any).assertFleetReady()).toBe(true);
            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_FLEET_WARMING);
        });

        it("not_started does not paint a warming pill", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(health({ chat_ready: false, chat_status: CHAT_STATUS.NOT_STARTED }));
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("warming");
        });

        it("loading still blocks and says so", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(health({ chat_ready: false, chat_status: CHAT_STATUS.LOADING }));
            expect((plugin as any).assertFleetReady()).toBe(false);
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_FLEET_WARMING);
        });

        it("a server without chat_status falls back to the chat_ready bool", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(health({ chat_ready: false }));
            expect((plugin as any).chatStatus).toBe(CHAT_STATUS.LOADING);
            (plugin as any).reflectChatStatus(health({ chat_ready: true }));
            expect((plugin as any).chatStatus).toBe(CHAT_STATUS.READY);
        });

        it("error clears once the engine comes up", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).reflectChatStatus(
                health({ chat_ready: false, chat_status: CHAT_STATUS.ERROR, chat_error: "boom" }),
            );
            expect((plugin as any).assertFleetReady()).toBe(false);
            (plugin as any).settings.serverMode = "external";
            (plugin as any).reflectChatStatus(health({ chat_ready: true, chat_status: CHAT_STATUS.READY }));
            expect((plugin as any).assertFleetReady()).toBe(true);
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });
    });

    describe("cold-load progress stream", () => {
        const loading = { status: "ok", version: "1", chat_ready: false, chat_status: CHAT_STATUS.LOADING };

        async function* warmEvents(...data: Record<string, unknown>[]) {
            for (const d of data) yield { event: SSE_EVENT.WARM, data: d };
        }

        it("paints the read phase with a byte percentage", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.warmStream as any).mockReturnValue(
                warmEvents({
                    phase: "reading_weights",
                    model_ref: "a/b.gguf",
                    bytes_done: 50,
                    bytes_total: 200,
                    detail: null,
                    error: null,
                    elapsed_s: 1,
                }),
            );
            (plugin as any).reflectChatStatus(loading);
            await vi.waitFor(() => {
                expect((plugin.statusBarEl as any)?.textContent).toContain("25%");
            });
        });

        it("names the engine-load phase, which carries no byte signal", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.warmStream as any).mockReturnValue(
                warmEvents({
                    phase: "loading_engine",
                    model_ref: null,
                    bytes_done: 0,
                    bytes_total: 0,
                    detail: null,
                    error: null,
                    elapsed_s: 9,
                }),
            );
            (plugin as any).reflectChatStatus(loading);
            await vi.waitFor(() => {
                expect((plugin.statusBarEl as any)?.textContent).toContain("loading the engine");
            });
        });

        it("ignores events that are not warm snapshots", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.warmStream as any).mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.DONE, data: {} };
                })(),
            );
            (plugin as any).reflectChatStatus(loading);
            await vi.waitFor(() => {
                expect((plugin as any).warmController).toBeNull();
            });
        });

        it("survives a stream the server refuses", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.warmStream as any).mockImplementation(() => {
                throw new Error("no such route");
            });
            (plugin as any).reflectChatStatus(loading);
            await vi.waitFor(() => {
                expect((plugin as any).warmController).toBeNull();
            });
        });

        it("aborts the stream once the engine leaves the loading state", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            let aborted = false;
            (plugin.api.warmStream as any).mockImplementation((signal: AbortSignal) => {
                signal.addEventListener("abort", () => {
                    aborted = true;
                });
                return (async function* () {
                    await new Promise(() => undefined);
                })();
            });
            (plugin as any).reflectChatStatus(loading);
            expect((plugin as any).warmController).not.toBeNull();
            (plugin as any).settings.serverMode = "external";
            (plugin as any).reflectChatStatus({ ...loading, chat_ready: true, chat_status: CHAT_STATUS.READY });
            expect(aborted).toBe(true);
            expect((plugin as any).warmController).toBeNull();
        });

        it("keeps one stream while the engine stays in the loading state", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.api.warmStream as any).mockReturnValue(
                (async function* () {
                    await new Promise(() => undefined);
                })(),
            );
            (plugin as any).reflectChatStatus(loading);
            const first = (plugin as any).warmController;
            (plugin as any).syncWarmStream();
            expect((plugin as any).warmController).toBe(first);
        });

        it("stops reading a stream that a newer one has replaced", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            let painted = 0;
            const snap = {
                phase: "reading_weights",
                model_ref: null,
                bytes_done: 1,
                bytes_total: 2,
                detail: null,
                error: null,
                elapsed_s: 0,
            };
            const replacement = new AbortController();
            (plugin.api.warmStream as any).mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.WARM, data: snap };
                    // A newer sync takes over between the two events.
                    (plugin as any).warmController = replacement;
                    painted += 1;
                    yield { event: SSE_EVENT.WARM, data: snap };
                })(),
            );
            const paint = vi.spyOn(plugin as any, "paintWarmProgress");
            (plugin as any).chatStatus = CHAT_STATUS.LOADING;
            const controller = new AbortController();
            (plugin as any).warmController = controller;
            await (plugin as any).consumeWarmStream(controller);
            expect(paint).toHaveBeenCalledTimes(1);
            expect(painted).toBe(1);
            // The replacement controller survives the old stream finishing.
            expect((plugin as any).warmController).toBe(replacement);
        });

        it("drops a late snapshot from a stream that has been replaced", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).chatStatus = CHAT_STATUS.READY;
            (plugin as any).paintWarmProgress({
                phase: "reading_weights",
                model_ref: null,
                bytes_done: 1,
                bytes_total: 2,
                detail: null,
                error: null,
                elapsed_s: 0,
            });
            expect((plugin.statusBarEl as any)?.textContent ?? "").not.toContain("reading weights");
        });
    });

    describe("wiki counters", () => {
        it("reads pages and drafts from the wiki status route", async () => {
            const plugin = await createPlugin({ wikiEnabled: true });
            await plugin.onload();
            (plugin.api.listModels as any).mockResolvedValue({
                chat: { active: "m", available: [] },
                embedding: { active: null, available: [] },
            });
            (plugin.api.wikiStatus as any).mockResolvedValue(
                ok({
                    wiki_enabled: true,
                    summaries: 7,
                    drafts: 3,
                    pages: 12,
                    lint_errors: 0,
                    lint_warnings: 0,
                }),
            );
            await plugin.fetchActiveModel();
            expect(plugin.wikiPageCount).toBe(12);
            expect(plugin.wikiDraftCount).toBe(3);
        });
    });

    describe("fleet readiness gate", () => {
        it("assertFleetReady blocks and notices while the fleet is warming", async () => {
            const plugin = await createPlugin();
            (plugin as any).chatStatus = CHAT_STATUS.LOADING;
            expect((plugin as any).assertFleetReady()).toBe(false);
            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_FLEET_WARMING)).toBe(true);
            (plugin as any).chatStatus = CHAT_STATUS.READY;
            expect((plugin as any).assertFleetReady()).toBe(true);
        });

        it("falls back to a generic reason when the server sends none", async () => {
            const plugin = await createPlugin();
            (plugin as any).chatStatus = CHAT_STATUS.ERROR;
            (plugin as any).chatError = null;
            expect((plugin as any).assertFleetReady()).toBe(false);
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_FLEET_ERROR(null));
        });

        it("blocks addToLilbee while the fleet is warming", async () => {
            const plugin = await createPlugin();
            (plugin as any).statusBarEl = {};
            plugin.activeModel = "llama3";
            (plugin as any).chatStatus = CHAT_STATUS.LOADING;
            const runUpload = vi.spyOn(plugin as any, "runUpload").mockResolvedValue(undefined);
            const runAdd = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));
            expect(runUpload).not.toHaveBeenCalled();
            expect(runAdd).not.toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_FLEET_WARMING)).toBe(true);
        });

        it("blocks addExternalFiles while the fleet is warming", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            (plugin as any).statusBarEl = {};
            plugin.activeModel = "llama3";
            (plugin as any).chatStatus = CHAT_STATUS.LOADING;
            const runAdd = vi.spyOn(plugin as any, "runAdd").mockResolvedValue(undefined);
            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            expect(runAdd).not.toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_FLEET_WARMING)).toBe(true);
        });
    });

    describe("serverSupportsSessions", () => {
        it("managed mode gates on the recorded install version", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                lilbeeVersion: "v0.6.66b507",
            });
            expect(plugin.serverSupportsSessions()).toBe(false);
            loadConfig.mockReturnValue({ ...DEFAULT_SHARED_CONFIG, lilbeeVersion: "v0.6.91b1.dev5" });
            expect(plugin.serverSupportsSessions()).toBe(true);
            loadConfig.mockRestore();
        });

        it("managed mode fails open while no version is recorded", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
            });
            expect(plugin.serverSupportsSessions()).toBe(true);
            loadConfig.mockRestore();
        });

        it("external mode fails open until a probe caches the server version", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            expect(plugin.serverSupportsSessions()).toBe(true);

            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.66b507" },
            });
            await (plugin as any).probeServerHealth();
            expect(plugin.serverSupportsSessions()).toBe(false);

            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });
            await (plugin as any).probeServerHealth();
            expect(plugin.serverSupportsSessions()).toBe(true);
        });

        it("managed probes leave the external version cache alone", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "ensureManagedConsentThenStart").mockResolvedValue({ kind: "canceled" } as any);
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.66b507" },
            });
            await (plugin as any).probeServerHealth();
            expect((plugin as any).externalServerVersion).toBe("");
        });

        it("probe shows the upgrade progress while health reports an upgrade, then ready once it ends", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const healthWith = (upgrade: unknown) =>
                vi.fn().mockResolvedValue({
                    isErr: () => false,
                    isOk: () => true,
                    value: { status: "ok", version: "0.6.90b449", upgrade },
                });
            plugin.api.health = healthWith({ phase: "table", tables_done: 1, tables_total: 4, elapsed_s: 2 });
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(1, 4));

            plugin.api.health = healthWith({ phase: "waiting", tables_done: 0, tables_total: 0, elapsed_s: 1 });
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_UPGRADING);
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("tables");

            plugin.api.health = healthWith({ phase: "table", tables_done: 0, tables_total: 0, elapsed_s: 1 });
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_UPGRADING);
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("tables");

            plugin.api.health = healthWith(null);
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });

        it("probe treats a finished upgrade as no upgrade", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: {
                    status: "ok",
                    version: "0.6.90b449",
                    upgrade: { phase: "done", tables_done: 4, tables_total: 4, elapsed_s: 9 },
                },
            });
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });

        it("probe with non-ready chat status skips setStatusReady", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).chatStatus = CHAT_STATUS.LOADING;
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", chat_ready: false },
            });
            await (plugin as any).probeServerHealth();
            // Chat is loading: reflectChatStatus paints "warming..." and the
            // probe must not override it with "ready".
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("ready");
        });
    });

    describe("serverSupportsSessionFork", () => {
        it("managed mode gates on the recorded install version", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                lilbeeVersion: "v0.6.90b445",
            });
            expect(plugin.serverSupportsSessionFork()).toBe(false);
            loadConfig.mockReturnValue({ ...DEFAULT_SHARED_CONFIG, lilbeeVersion: "v0.6.90b446" });
            expect(plugin.serverSupportsSessionFork()).toBe(true);
            loadConfig.mockRestore();
        });

        it("external mode learns the version from the startup health check, before the first probe tick", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });
            await plugin.onload();
            await flush();
            // 0.6.90b420 has sessions but not the fork route (floor: 0.6.90b446). Failing
            // open here is what lets Fork appear on an answer and then 404.
            expect(plugin.serverSupportsSessionFork()).toBe(false);
        });
    });

    describe("chooseChatExportPath", () => {
        it("opens the save dialog on the suggested name for markdown files and returns the chosen path", async () => {
            const plugin = await createPlugin();
            const dialog = vi
                .spyOn(electronDialog, "showSaveDialog")
                .mockResolvedValue({ canceled: false, filePath: "/tmp/bees.md" });

            expect(await plugin.chooseChatExportPath("bees-3f2a1b2c.md")).toBe("/tmp/bees.md");
            expect(dialog).toHaveBeenCalledWith({
                defaultPath: "bees-3f2a1b2c.md",
                filters: [{ name: MESSAGES.LABEL_MARKDOWN_FILTER, extensions: ["md"] }],
            });
            dialog.mockRestore();
        });

        it("returns null when the dialog is cancelled", async () => {
            const plugin = await createPlugin();
            const dialog = vi
                .spyOn(electronDialog, "showSaveDialog")
                .mockResolvedValue({ canceled: true, filePath: "/tmp/bees.md" });

            expect(await plugin.chooseChatExportPath("bees.md")).toBeNull();
            dialog.mockRestore();
        });
    });

    describe("serverSupportsSessionExport", () => {
        it("managed mode gates on the recorded install version", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                lilbeeVersion: "v0.6.90b446",
            });
            expect(plugin.serverSupportsSessionExport()).toBe(false);
            loadConfig.mockReturnValue({ ...DEFAULT_SHARED_CONFIG, lilbeeVersion: "v0.6.90b447" });
            expect(plugin.serverSupportsSessionExport()).toBe(true);
            loadConfig.mockRestore();
        });

        it("external mode learns the version from the startup health check, before the first probe tick", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });
            await plugin.onload();
            await flush();
            // 0.6.90b420 has sessions but not the markdown export route (floor: 0.6.90b447).
            // Failing open here is what lets Save to vault attempt the server export and 404.
            expect(plugin.serverSupportsSessionExport()).toBe(false);
        });
    });

    describe("serverSupportsPlacement", () => {
        it("managed mode gates on the recorded install version", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                lilbeeVersion: "v0.6.66b507",
            });
            expect(plugin.serverSupportsPlacement()).toBe(false);
            loadConfig.mockReturnValue({ ...DEFAULT_SHARED_CONFIG, lilbeeVersion: "v0.6.90b420" });
            expect(plugin.serverSupportsPlacement()).toBe(true);
            loadConfig.mockRestore();
        });

        it("fails open while no version is recorded", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
            });
            expect(plugin.serverSupportsPlacement()).toBe(true);
            loadConfig.mockRestore();
        });
    });

    describe("triggerSync event handling", () => {
        it("handles EXTRACT events by updating taskQueue", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withExtract() {
                yield { event: SSE_EVENT.EXTRACT, data: { file: "paper.pdf", page: 5, total_pages: 50 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withExtract());

            await plugin.triggerSync();

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("handles EMBED events by updating taskQueue", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withEmbed() {
                yield { event: SSE_EVENT.EMBED, data: { file: "paper.pdf", chunk: 30, total_chunks: 100 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withEmbed());

            await plugin.triggerSync();

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("handles BATCH_PROGRESS events by advancing the task percent", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withBatchProgress() {
                yield {
                    event: SSE_EVENT.BATCH_PROGRESS,
                    data: { file: "paper.pdf", status: "ingested", current: 1, total: 4 },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withBatchProgress());

            await plugin.triggerSync();

            const batchUpdate = updateSpy.mock.calls.find((call) => String(call[2] ?? "").includes("paper.pdf"));
            expect(batchUpdate).toBeDefined();
            expect(batchUpdate?.[1]).toBe(25); // 1/4 = 25%
            expect(batchUpdate?.[2]).toContain("ingested");
            expect(batchUpdate?.[2]).toContain("1/4");
        });

        it("ocr_start names the file and page count in the sync task update", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withOcr() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 2 } };
                yield { event: SSE_EVENT.OCR_START, data: { file: "scan.pdf", total_pages: 7 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withOcr());

            await plugin.triggerSync();

            const details = updateSpy.mock.calls.map((call) => String(call[2] ?? ""));
            expect(details).toContain("Tesseract OCR on scan.pdf (7 pages in the file)");
            const fileStart = updateSpy.mock.calls[0];
            const ocr = updateSpy.mock.calls[1];
            expect(ocr[1]).toBe(fileStart[1]);
        });

        it("a sync stream with no ocr_start shows nothing named OCR", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withoutOcr() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 1 } };
                yield { event: SSE_EVENT.EXTRACT, data: { file: "a.pdf", page: 1, total_pages: 2 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withoutOcr());

            await plugin.triggerSync();

            const details = updateSpy.mock.calls.map((call) => String(call[2] ?? ""));
            expect(details).toHaveLength(2);
            expect(details.some((detail) => detail.includes("OCR"))).toBe(false);
        });

        it.each([
            ["no data", undefined],
            ["null data", null],
            ["no fields", {}],
            ["zero pages", { file: "scan.pdf", total_pages: 0 }],
            ["an empty file name", { file: "", total_pages: 3 }],
        ])("a malformed ocr_start frame (%s) does not fail the sync task", async (_name, data) => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withBadOcr() {
                yield { event: SSE_EVENT.OCR_START, data };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withBadOcr());

            await plugin.triggerSync();

            expect(updateSpy).not.toHaveBeenCalled();
            expect(plugin.taskQueue.completed.at(-1)?.status).toBe("done");
        });

        it("SSE_EVENT.ERROR shows notice and fails the task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "sync exploded" } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withError());

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("sync failed"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("SSE_EVENT.ERROR with string data shows notice and fails the task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: "raw sync error" };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withError());

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("sync failed"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("SSE_EVENT.ERROR with empty object uses fallback message", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: {} };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withError());

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("sync failed"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });
    });

    describe("runCrawl()", () => {
        it("handles CRAWL_DONE and triggers sync", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_START, data: {} };
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(plugin.api.crawl).toHaveBeenCalledWith(
                "https://example.com",
                0,
                50,
                expect.any(AbortSignal),
                undefined,
                undefined,
                undefined,
            );
            expect(Notice.instances.some((n) => n.message.includes("crawl done"))).toBe(true);
            expect(syncSpy).toHaveBeenCalled();
            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("indexes pages crawled during a running sync without any further user action", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            // Stand-in server: a sync indexes the pages that exist when it starts,
            // so a sync already running cannot see pages a later crawl writes.
            const crawled: string[] = [];
            const indexed: string[] = [];
            let firstSyncStarted!: () => void;
            const syncRunning = new Promise<void>((resolve) => (firstSyncStarted = resolve));
            let releaseFirstSync!: () => void;
            const firstSyncHeld = new Promise<void>((resolve) => (releaseFirstSync = resolve));
            let secondSyncDone!: () => void;
            const secondSyncFinished = new Promise<void>((resolve) => (secondSyncDone = resolve));
            let syncCalls = 0;
            plugin.api.syncStream = vi.fn().mockImplementation(() => {
                const plan = [...crawled];
                const call = ++syncCalls;
                return (async function* () {
                    if (call === 1) {
                        firstSyncStarted();
                        await firstSyncHeld;
                    }
                    indexed.push(...plan);
                    if (call === 2) secondSyncDone();
                })();
            });

            const firstSync = plugin.triggerSync();
            await syncRunning;

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    crawled.push("https://example.com/a");
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com/a" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            await plugin.runCrawl("https://example.com", 0, 50);

            releaseFirstSync();
            await firstSync;

            expect(plugin.api.syncStream).toHaveBeenCalledTimes(2);
            await secondSyncFinished;
            expect(indexed).toEqual(["https://example.com/a"]);
        });

        it("forwards null depth/max_pages to api.crawl for unbounded crawls", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 42 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", null, null);

            expect(plugin.api.crawl).toHaveBeenCalledWith(
                "https://example.com",
                null,
                null,
                expect.any(AbortSignal),
                undefined,
                undefined,
                undefined,
            );
        });

        it("forwards an explicit render mode to api.crawl", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, null, "browser");

            expect(plugin.api.crawl).toHaveBeenCalledWith(
                "https://example.com",
                0,
                null,
                expect.any(AbortSignal),
                "browser",
                undefined,
                undefined,
            );
        });

        it("forwards include-subdomains to api.crawl", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 3 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", null, null, "http", true);

            expect(plugin.api.crawl).toHaveBeenCalledWith(
                "https://example.com",
                null,
                null,
                expect.any(AbortSignal),
                "http",
                true,
                undefined,
            );
        });

        it("forwards the login to api.crawl", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            const login = { authorization: "Bearer t", username: "", password: "", cookie: "" };

            await plugin.runCrawl("https://example.com", 0, null, "http", undefined, login);

            expect(plugin.api.crawl).toHaveBeenCalledWith(
                "https://example.com",
                0,
                null,
                expect.any(AbortSignal),
                "http",
                undefined,
                login,
            );
        });

        it("CRAWL_DONE without pages_crawled uses local pageCount", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com/p1" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: {} };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("1 pages"))).toBe(true);
        });

        it("counts crawl_page_failed events and adds them to the done notice", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com/a" } };
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com/b" } };
                    yield {
                        event: SSE_EVENT.CRAWL_PAGE_FAILED,
                        data: { url: "https://example.com/b", reason: "empty" },
                    };
                    yield {
                        event: SSE_EVENT.CRAWL_PAGE_FAILED,
                        data: { url: "https://example.com/c", reason: "empty" },
                    };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 3 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.map((n) => n.message)).toContain("lilbee: crawl done: 3 pages, 2 failed");
        });

        it("a crawl shows the skip_records_error of the sync that follows", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            plugin.api.syncStream = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.DONE,
                        data: {
                            added: ["a.md"],
                            updated: [],
                            removed: [],
                            failed: [],
                            unchanged: 0,
                            skip_records_error: "Could not save the held-out list: lock busy",
                        },
                    };
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            await vi.waitFor(() =>
                expect(Notice.instances.map((n) => n.message)).toContain("Could not save the held-out list: lock busy"),
            );
        });

        it("leaves 'failed' out of the done notice when no page failed", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com/a" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.map((n) => n.message)).toContain("lilbee: crawl done: 1 pages");
        });

        it("handles CRAWL_ERROR event", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_ERROR, data: { message: "bad url" } };
                })(),
            );

            await plugin.runCrawl("https://bad.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("crawl error"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("handles SSE_EVENT.ERROR event", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.ERROR, data: { message: "server error" } };
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("crawl error"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("handles CRAWL_ERROR without message", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_ERROR, data: {} };
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("unknown"))).toBe(true);
        });

        it("handles network error", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    throw new Error("network error");
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("crawl failed"))).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("fails the task and shows idle-stream notice when crawl stream hangs", async () => {
            const { StreamIdleError } = await import("../src/utils/idle");
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* (): AsyncGenerator<never> {
                    throw new StreamIdleError(1);
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("stopped sending events"))).toBe(true);
            expect(plugin.taskQueue.completed[0]?.status).toBe("failed");
        });

        it("handles non-Error throw", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    throw "string error";
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(Notice.instances.some((n) => n.message.includes("unknown error"))).toBe(true);
        });

        it("completes task when stream ends without explicit DONE", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_START, data: {} };
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("renders a SETUP row on first crawl that finishes before crawl events", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 60_000_000,
                            total_bytes: 180_000_000,
                            detail: "Downloading…",
                        },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 180_000_000,
                            total_bytes: 180_000_000,
                            detail: "Downloading…",
                        },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                    yield { event: SSE_EVENT.CRAWL_START, data: {} };
                    yield { event: SSE_EVENT.CRAWL_PAGE, data: { url: "https://example.com" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 1 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            const setupTasks = plugin.taskQueue.completed.filter((t) => t.type === "setup");
            const crawlTasks = plugin.taskQueue.completed.filter((t) => t.type === "crawl");
            expect(setupTasks.length).toBe(1);
            expect(setupTasks[0]!.status).toBe("done");
            expect(crawlTasks.length).toBe(1);
            expect(crawlTasks[0]!.status).toBe("done");
        });

        it("installCrawlerBrowser drives the setup stream and reports success", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.invalidateCapability = vi.fn();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 90_000_000,
                            total_bytes: 180_000_000,
                            detail: "Downloading…",
                        },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(true);

            const setupTasks = plugin.taskQueue.completed.filter((t) => t.type === "setup");
            expect(setupTasks.length).toBe(1);
            expect(setupTasks[0]!.status).toBe("done");
            expect(plugin.api.invalidateCapability).toHaveBeenCalledWith(CAPABILITY.CRAWLING_BROWSER);
        });

        it("installCrawlerBrowser reports an indeterminate download with no total", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.invalidateCapability = vi.fn();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 5_000_000,
                            total_bytes: null,
                            detail: "Downloading…",
                        },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(true);
            expect(plugin.taskQueue.completed.filter((t) => t.type === "setup")[0]!.status).toBe("done");
        });

        it("installCrawlerBrowser fails the task and reports the server error", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.invalidateCapability = vi.fn();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                    yield {
                        event: SSE_EVENT.SETUP_DONE,
                        data: { component: "chromium", success: false, error: "no disk space" },
                    };
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(false);

            const setup = plugin.taskQueue.completed.find((t) => t.type === "setup");
            expect(setup?.status).toBe("failed");
            expect(Notice.instances.some((n: any) => n.message.includes("no disk space"))).toBe(true);
            expect(plugin.api.invalidateCapability).not.toHaveBeenCalled();
        });

        it("installCrawlerBrowser falls back to a generic error when the server sends none", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: false, error: null } };
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(false);
            expect(plugin.taskQueue.completed.find((t) => t.type === "setup")?.error).toBe(MESSAGES.ERROR_UNKNOWN);
        });

        it("installCrawlerBrowser fails the task when the stream throws", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                    throw new Error("connection reset");
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(false);
            expect(plugin.taskQueue.completed.find((t) => t.type === "setup")?.error).toContain("connection reset");
        });

        it("installCrawlerBrowser reports a full queue instead of starting a download", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin.taskQueue, "enqueue").mockReturnValue(null);
            plugin.api.setupCrawler = vi.fn();

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(false);
            expect(plugin.api.setupCrawler).not.toHaveBeenCalled();
            expect(Notice.instances.some((n: any) => n.message === MESSAGES.NOTICE_QUEUE_FULL)).toBe(true);
        });

        it("installCrawlerBrowser ends without a setup_done when the stream closes early", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.setupCrawler = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                })(),
            );

            await expect(plugin.installCrawlerBrowser()).resolves.toBe(false);
            expect(plugin.taskQueue.completed.find((t) => t.type === "setup")?.status).toBe("failed");
        });

        it("ignores setup_progress when no setup_start was seen", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 10_000_000,
                            total_bytes: 180_000_000,
                            detail: "Downloading…",
                        },
                    };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(plugin.taskQueue.completed.filter((t) => t.type === "setup").length).toBe(0);
        });

        it("ignores a duplicate setup_start", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            expect(plugin.taskQueue.completed.filter((t) => t.type === "setup").length).toBe(1);
        });

        it("shows the warmup on the crawl row without a fake download sub-task when there is no size estimate", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.SETUP_START, data: { component: "chromium", size_estimate_bytes: null } };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 5_000_000,
                            total_bytes: null,
                            detail: "Downloading…",
                        },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            // A warmup with no size estimate must not spawn a Chromium download
            // sub-task (it would render a misleading 0 MB / indeterminate
            // download); the stage surfaces on the crawl row instead, and the
            // crawl still completes cleanly.
            expect(plugin.taskQueue.completed.find((t) => t.type === "setup")).toBeUndefined();
            expect(plugin.taskQueue.completed.some((t) => t.type === "crawl")).toBe(true);
        });

        it("renders an indeterminate detail when a sized setup download streams progress without a total", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    // A real install reports a size estimate up front (so the
                    // download sub-task is created), but a later progress event
                    // can still arrive without a total — formatSetupDetail must
                    // fall back to the indeterminate label.
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 150_000_000 },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: { component: "chromium", downloaded_bytes: 5_000_000, total_bytes: null, detail: "" },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            const setupTask = plugin.taskQueue.completed.find((t) => t.type === "setup");
            expect(setupTask?.status).toBe("done");
        });

        it("fails both setup and crawl rows on setup_done with success=false", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_PROGRESS,
                        data: {
                            component: "chromium",
                            downloaded_bytes: 1_000_000,
                            total_bytes: 180_000_000,
                            detail: "Downloading…",
                        },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_DONE,
                        data: { component: "chromium", success: false, error: "network unreachable" },
                    };
                })(),
            );
            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            const setup = plugin.taskQueue.completed.find((t) => t.type === "setup");
            const crawl = plugin.taskQueue.completed.find((t) => t.type === "crawl");
            expect(setup?.status).toBe("failed");
            expect(setup?.error).toBe("network unreachable");
            expect(crawl?.status).toBe("failed");
            expect(crawl?.error).toContain("Chromium setup failed");
            expect(Notice.instances.some((n) => n.message.includes("Crawler setup failed"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("lilbee setup crawler"))).toBe(true);
            expect(syncSpy).not.toHaveBeenCalled();
        });

        it("uses ERROR_UNKNOWN when setup_done failure omits the error field", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: false, error: null } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            const setup = plugin.taskQueue.completed.find((t) => t.type === "setup");
            expect(setup?.error).toBe("unknown error");
        });

        it("ignores unknown SSE events without erroring", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield { event: SSE_EVENT.CRAWL_START, data: {} };
                    yield { event: "some_future_event", data: { foo: "bar" } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);

            await plugin.runCrawl("https://example.com", 0, 50);

            const crawl = plugin.taskQueue.completed.find((t) => t.type === "crawl");
            expect(crawl?.status).toBe("done");
        });

        it("fails any in-flight setup row when the crawl stream errors mid-setup", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    throw new Error("connection reset");
                })(),
            );

            await plugin.runCrawl("https://example.com", 0, 50);

            const setup = plugin.taskQueue.completed.find((t) => t.type === "setup");
            const crawl = plugin.taskQueue.completed.find((t) => t.type === "crawl");
            expect(setup?.status).toBe("failed");
            expect(crawl?.status).toBe("failed");
        });
    });

    describe("runAdd event handling", () => {
        it("handles EXTRACT events by updating taskQueue", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withExtract() {
                yield { event: SSE_EVENT.EXTRACT, data: { file: "paper.pdf", page: 3, total_pages: 10 } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withExtract());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "paper.pdf", name: "paper.pdf" }));

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("handles EMBED events by updating taskQueue", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withEmbed() {
                yield { event: SSE_EVENT.EMBED, data: { chunk: 5, total_chunks: 20 } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withEmbed());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("ocr_start names the file and page count in the add task update", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withOcr() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 2 } };
                yield { event: SSE_EVENT.OCR_START, data: { file: "scan.pdf", total_pages: 7 } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withOcr());

            await (plugin as any).runAdd(["/v/scan.pdf"]);

            const details = updateSpy.mock.calls.map((call) => String(call[2] ?? ""));
            expect(details).toContain("Tesseract OCR on scan.pdf (7 pages in the file)");
            expect(updateSpy.mock.calls[1][1]).toBe(updateSpy.mock.calls[0][1]);
        });

        it("ocr_start names the file and page count in the upload task update", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withOcr() {
                yield { event: SSE_EVENT.OCR_START, data: { file: "scan.pdf", total_pages: 12 } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withOcr());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "scan.pdf", name: "scan.pdf" }));

            const details = updateSpy.mock.calls.map((call) => String(call[2] ?? ""));
            expect(details).toContain("Tesseract OCR on scan.pdf (12 pages in the file)");
        });

        it("an add stream with no ocr_start shows nothing named OCR", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withoutOcr() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 1 } };
                yield { event: SSE_EVENT.EXTRACT, data: { file: "a.pdf", page: 1, total_pages: 2 } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withoutOcr());

            await (plugin as any).runAdd(["/v/a.pdf"]);

            const details = updateSpy.mock.calls.map((call) => String(call[2] ?? ""));
            expect(details).toHaveLength(2);
            expect(details.some((detail) => detail.includes("OCR"))).toBe(false);
        });

        it.each([
            ["null data", null],
            ["no fields", {}],
            ["zero pages", { file: "scan.pdf", total_pages: 0 }],
        ])("a malformed ocr_start frame (%s) does not fail the add task", async (_name, data) => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withBadOcr() {
                yield { event: SSE_EVENT.OCR_START, data };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withBadOcr());

            await (plugin as any).runAdd(["/v/scan.pdf"]);

            expect(updateSpy).not.toHaveBeenCalled();
            expect(plugin.taskQueue.completed.at(-1)?.status).toBe("done");
        });

        it("handles BATCH_PROGRESS events on add and surfaces the file status", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            const updateSpy = vi.spyOn(plugin.taskQueue, "update");
            async function* withBatch() {
                yield {
                    event: SSE_EVENT.BATCH_PROGRESS,
                    data: { file: "corrupt.pdf", status: "skipped", current: 2, total: 5 },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withBatch());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "corrupt.pdf", name: "corrupt.pdf" }));

            const batchUpdate = updateSpy.mock.calls.find((call) => String(call[2] ?? "").includes("corrupt.pdf"));
            expect(batchUpdate).toBeDefined();
            expect(batchUpdate?.[1]).toBe(40); // 2/5 = 40%
            expect(batchUpdate?.[2]).toContain("skipped");
        });

        it("parses a nested {sync: SyncDone} done payload", async () => {
            Notice.clear();
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withNestedDone() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 1 } };
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: ["test.md"], updated: [], removed: [], unchanged: 0, failed: [] },
                };
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: [],
                        skipped: [],
                        errors: [],
                        sync: { added: ["test.md"], updated: [], removed: [], unchanged: 0, failed: [] },
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withNestedDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(plugin.taskQueue.completed[plugin.taskQueue.completed.length - 1].error).toBeNull();
            const messages = Notice.instances.map((n) => n.message).join(" | ");
            expect(messages).toContain("1 added");
        });

        it("defaults missing removed/unchanged/failed fields in partial SyncDone", async () => {
            Notice.clear();
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* partial() {
                // Minimal shape — added/updated are arrays, rest are missing.
                yield { event: SSE_EVENT.DONE, data: { added: ["x.md"], updated: [] } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(partial());
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "x.md", name: "x.md" }));

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        // Direct unit test for parseAddDoneEvent. The integration tests
        // above cover the happy path but don't assert the exact defaults
        // that `coerceSyncDone` fills in, so this pins down the contract.
        it("parseAddDoneEvent decodes every input shape with stable defaults", async () => {
            const { parseAddDoneEvent } = await import("../src/main");

            expect(
                parseAddDoneEvent({
                    added: ["a"],
                    updated: ["b"],
                    removed: ["c"],
                    unchanged: 2,
                    failed: ["d"],
                    skipped: ["e"],
                    held_out: [{ filename: "f", reason: "no text extracted" }],
                }),
            ).toEqual({
                added: ["a"],
                updated: ["b"],
                removed: ["c"],
                unchanged: 2,
                failed: ["d"],
                skipped: ["e"],
                held_out: [{ filename: "f", reason: "no text extracted" }],
                tracked: [],
                name_taken: [],
                overlapping: [],
                errors: [],
                absorbed: [],
                already_ingesting: [],
                index_mismatch: null,
                skip_records_error: null,
            });

            // Partial SyncDone shape — missing fields get sensible defaults.
            expect(parseAddDoneEvent({ added: ["x"], updated: [] })).toEqual({
                added: ["x"],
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
            });

            // Nested {sync: SyncDone} shape (the second `done` event server sends).
            // `tracked` sits on the envelope, not inside `sync`.
            expect(
                parseAddDoneEvent({
                    copied: [],
                    skipped: [],
                    tracked: ["already-there"],
                    errors: [],
                    sync: { added: ["y"], updated: [], removed: [], unchanged: 1, failed: [], skipped: ["z.pdf"] },
                }),
            ).toEqual({
                added: ["y"],
                updated: [],
                removed: [],
                unchanged: 1,
                failed: [],
                skipped: ["z.pdf"],
                held_out: [],
                tracked: ["already-there"],
                name_taken: [],
                overlapping: [],
                errors: [],
                absorbed: [],
                already_ingesting: [],
                index_mismatch: null,
                skip_records_error: null,
            });

            // The server's mismatch verdict rides through both shapes.
            expect(
                parseAddDoneEvent({
                    added: [],
                    updated: [],
                    index_mismatch: { message: "built with 'nomic', lilbee uses 'minilm'" },
                })?.index_mismatch,
            ).toEqual({ message: "built with 'nomic', lilbee uses 'minilm'" });

            // Malformed inputs return null.
            expect(parseAddDoneEvent(null)).toBeNull();
            expect(parseAddDoneEvent("nope")).toBeNull();
            expect(parseAddDoneEvent({ not: "sync" })).toBeNull();
            expect(parseAddDoneEvent({ added: "not-an-array" })).toBeNull();
        });

        it("parseAddDoneEvent reads the server's own add summary for a refusal and an absorbed folder", async () => {
            const { parseAddDoneEvent } = await import("../src/main");

            const refusal = parseAddDoneEvent(addSummary.refusal);
            expect(refusal).toMatchObject({
                name_taken: addSummary.refusal.name_taken,
                overlapping: addSummary.refusal.overlapping,
                errors: addSummary.refusal.errors,
                absorbed: [],
                added: [],
            });

            const absorbed = parseAddDoneEvent(addSummary.absorbed);
            expect(absorbed).toMatchObject({
                absorbed: addSummary.absorbed.absorbed,
                added: addSummary.absorbed.sync.added,
                skip_records_error: addSummary.absorbed.sync.skip_records_error,
                name_taken: [],
                errors: [],
            });
        });

        it("parseAddDoneEvent reads the refusal fields and an add with no sync", async () => {
            const { parseAddDoneEvent } = await import("../src/main");

            // Nothing reached the corpus: the server sends no `sync`.
            expect(
                parseAddDoneEvent({
                    copied: [],
                    name_taken: ["notes"],
                    overlapping: ["/a/b"],
                    errors: ["x.svg: vector graphic, not a document"],
                    absorbed: ["old"],
                }),
            ).toEqual({
                added: [],
                updated: [],
                removed: [],
                unchanged: 0,
                failed: [],
                skipped: [],
                held_out: [],
                tracked: [],
                name_taken: ["notes"],
                overlapping: ["/a/b"],
                errors: ["x.svg: vector graphic, not a document"],
                absorbed: ["old"],
                already_ingesting: [],
                index_mismatch: null,
                skip_records_error: null,
            });

            // Busy sources alone also make a summary without a sync.
            expect(parseAddDoneEvent({ copied: [], sync: null, already_ingesting: ["busy.md"] })).toMatchObject({
                added: [],
                already_ingesting: ["busy.md"],
            });

            // Refusals beside a sync keep both.
            const withSync = parseAddDoneEvent({
                copied: ["a"],
                name_taken: ["notes"],
                sync: { added: ["a"], updated: [] },
            });
            expect(withSync?.added).toEqual(["a"]);
            expect(withSync?.name_taken).toEqual(["notes"]);

            // Older server: no refusal fields and no sync stays null.
            expect(parseAddDoneEvent({ copied: [], errors: [] })).toBeNull();
        });

        it("addToLilbee shows one notice per kind of refusal and no failure mark", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            async function* refusedDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: [],
                        name_taken: ["notes", "docs"],
                        overlapping: [],
                        errors: ["a.svg: vector graphic, not a document"],
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(refusedDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes", name: "notes" }));

            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain(MESSAGES.NOTICE_ADD_NAME_TAKEN("notes, docs"));
            expect(messages).toContain(MESSAGES.NOTICE_ADD_REFUSED("a.svg: vector graphic, not a document"));
            expect(messages.some((m) => m === MESSAGES.NOTICE_ADD_OVERLAPPING(""))).toBe(false);
            expect(messages.some((m) => m.includes("nothing new to add"))).toBe(false);
            expect((plugin as any).failedAddPaths.size).toBe(0);
        });

        it("addToLilbee adds the folders taken in to the summary, and omits them when none", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            async function* absorbedDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: ["parent"],
                        absorbed: ["a", "b"],
                        errors: [],
                        sync: { added: ["x"], updated: [] },
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(absorbedDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "parent", name: "parent" }));

            expect(Notice.instances.map((n) => n.message)).toContain("lilbee: 1 added, 2 folders taken in");

            Notice.clear();
            const single = absorbedDone;
            plugin.api.uploadFiles = vi.fn().mockReturnValue(
                (async function* () {
                    for await (const e of single()) yield { ...e, data: { ...e.data, absorbed: ["a"] } };
                })(),
            );
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "parent", name: "parent" }));
            expect(Notice.instances.map((n) => n.message)).toContain("lilbee: 1 added, 1 folder taken in");
        });

        it("addToLilbee names overlapping paths and still shows the sync summary", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            async function* overlapDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: ["a"],
                        overlapping: ["/v/inner"],
                        errors: [],
                        sync: { added: ["a"], updated: [] },
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(overlapDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes", name: "notes" }));

            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain(MESSAGES.NOTICE_ADD_OVERLAPPING("/v/inner"));
            expect(messages).toContain("lilbee: 1 added");
        });

        it("addToLilbee from an older server (no refusal fields) shows only the summary", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            async function* oldDone() {
                yield { event: SSE_EVENT.DONE, data: { added: ["a"], updated: [] } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(oldDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "notes", name: "notes" }));

            expect(Notice.instances.map((n) => n.message)).toEqual(["lilbee: adding notes...", "lilbee: 1 added"]);
        });

        it("ignores malformed done payloads that are neither SyncDone nor nested", async () => {
            Notice.clear();
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withBadDone() {
                yield { event: SSE_EVENT.FILE_START, data: { current_file: 1, total_files: 1 } };
                yield { event: SSE_EVENT.DONE, data: { nope: true } };
                yield { event: SSE_EVENT.DONE, data: null };
                yield { event: SSE_EVENT.DONE, data: "not an object" };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withBadDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            // Task completes successfully (no throw) despite malformed payloads.
            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });
    });

    describe("health probe", () => {
        it("transitions status bar to error when /api/health fails, and recovers on next success", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            // Health probe is skipped while tasks are active — make sure none are.
            expect(plugin.taskQueue.activeAll.length).toBe(0);

            // Simulate a broken server: health() returns err Result. Two
            // consecutive failures are needed before the status flips, since
            // a single blip is tolerated.
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => true, isOk: () => false, error: new Error("down") });
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");

            // Running again while already in error state must not flip back.
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");

            // Recovery: health() resolves Ok with status: "ok".
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { status: "ok" } });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "qwen3:4b", catalog: [], installed: [] } });
            plugin.api.status = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });

        it("skips probing while there are active tasks or while the server is starting", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));

            // Enqueue an active task — probe should bail.
            plugin.taskQueue.enqueue("busy", "sync");
            await (plugin as any).probeServerHealth();
            expect(plugin.api.health).not.toHaveBeenCalled();

            plugin.taskQueue.clearHistory();
            plugin.taskQueue.cancel(plugin.taskQueue.activeAll[0].id);

            // Simulate "startingServer" phase.
            (plugin as any).startingServer = true;
            await (plugin as any).probeServerHealth();
            expect(plugin.api.health).not.toHaveBeenCalled();
            (plugin as any).startingServer = false;
        });

        it("calling startHealthProbe twice is a no-op (handle stays the same)", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const handle = (plugin as any).healthProbeHandle;
            (plugin as any).startHealthProbe();
            expect((plugin as any).healthProbeHandle).toBe(handle);
        });

        it("treats a thrown health() as a disconnect (rejected Promise, not an err Result)", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            // api.health() rejects — the probe's `.catch(() => null)` must
            // turn this into an unreachable transition, not an unhandled
            // rejection.
            plugin.api.health = vi.fn().mockRejectedValue(new Error("network disconnect"));
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");
        });

        /** A placement response naming `engine_backend`, with a device only when the
         *  backend has one. The device's own token stays upper case, as the server sends it. */
        const placementOn = (engine_backend: string, device: string | null = null) =>
            ok({
                gpus:
                    device === null
                        ? []
                        : [
                              {
                                  index: 0,
                                  backend: device,
                                  label: `${device}0`,
                                  name: "RTX 4080",
                                  total_bytes: 1,
                                  free_bytes: 1,
                              },
                          ],
                engine_backend,
                roles: [],
                unplaceable: [],
                manual: false,
                spec_json: null,
                rejected_spec_json: null,
            });

        it("reads the backend on every export instead of caching the first answer", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.placement = vi.fn().mockResolvedValue(placementOn("cuda", "CUDA"));
            expect((await plugin.diagnosticsContext()).engineBackend).toBe("cuda");

            // The server comes back on a build that serves no GPU.
            plugin.api.placement = vi.fn().mockResolvedValue(placementOn("cpu"));
            expect((await plugin.diagnosticsContext()).engineBackend).toBe("cpu");
        });

        it("tolerates a single failed probe without flipping to error", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("error");
        });

        it("asks for health and nothing else on every tick", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).serverUnreachable = false;
            plugin.activeModel = "Qwen/Qwen3-4B";
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { chat_ready: true } });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "Qwen/Qwen3-4B", catalog: [], installed: [] } });
            await vi.advanceTimersByTimeAsync(HEALTH_PROBE_INTERVAL_MS * 5);
            expect(plugin.api.health).toHaveBeenCalledTimes(5);
            expect(plugin.api.listModels).not.toHaveBeenCalled();
            vi.useRealTimers();
        });

        it("shows a newly activated model without a probe having run", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).chatStatus = CHAT_STATUS.READY;
            plugin.api.health = vi.fn();
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "Qwen/Qwen3-235B-A22B", catalog: [], installed: [] } });
            await plugin.fetchActiveModel();
            expect(plugin.activeModel).toBe("Qwen/Qwen3-235B-A22B");
            expect((plugin.statusBarEl as any)?.textContent).toContain(displayLabelForRef("Qwen/Qwen3-235B-A22B"));
            expect(plugin.api.health).not.toHaveBeenCalled();
        });

        it("refetches the model on a reconnect, so a restarted server cannot leave a stale label", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).serverUnreachable = true;
            plugin.activeModel = "old";
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { status: "ok", chat_ready: true } });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "Qwen3-235B", catalog: [], installed: [] } });
            await (plugin as any).probeServerHealth();
            await new Promise((r) => setTimeout(r, 0));
            expect(plugin.activeModel).toBe("Qwen3-235B");
        });

        it("resets the failure streak on a successful probe between failures", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { status: "ok" } });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "qwen3:4b", catalog: [], installed: [] } });
            plugin.api.status = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("error");
        });

        it("fires external-mode no-token notice when health fails and token is null", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).readCurrentToken = vi.fn(() => null);
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            Notice.clear();
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_NO_TOKEN_EXTERNAL);
        });

        it("fires managed-mode no-token notice when health fails and token is null", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as any).startingServer = false;
            (plugin as any).serverUnreachable = false;
            // Managed mode only flips to error after the server has been ready
            // at least once — simulate a server that came up then went down.
            (plugin as any).serverEverReady = true;
            (plugin as any).readCurrentToken = vi.fn(() => null);
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            (plugin as any).missingTokenNoticeFired = false;
            (plugin as any).healthFailureStreak = 1;
            Notice.clear();
            await (plugin as any).probeServerHealth();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_NO_TOKEN_MANAGED);
        });

        it("managed mode stays quiet (no error pill) while the server has never been ready", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as any).startingServer = false;
            (plugin as any).serverUnreachable = false;
            (plugin as any).serverEverReady = false;
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            (plugin as any).healthFailureStreak = 5;
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent ?? "").not.toContain("error");
        });

        it("treats a 200 with a non-lilbee JSON body as a probe failure", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            // A 2020 with {} (no status: "ok") is not a lilbee server — the
            // probe must treat it as unreachable, not ready.
            plugin.api.health = vi.fn().mockResolvedValue({ isErr: () => false, isOk: () => true, value: {} });
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");
        });

        it("promotes to ready only after a probe reports status ok", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            // After onload the status is "connecting...", not "ready".
            expect((plugin.statusBarEl as any)?.textContent).toBe("lilbee: connecting...");
            plugin.api.health = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { status: "ok" } });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "qwen3:4b", catalog: [], installed: [] } });
            plugin.api.status = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });

        it("stays connecting when listModels succeeds but the health probe fails", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "qwen3:4b", catalog: [], installed: [] } });
            await plugin.fetchActiveModel();
            expect(plugin.activeModel).toBe("qwen3:4b");
            plugin.api.health = vi.fn().mockResolvedValue({ isErr: () => false, isOk: () => true, value: {} });
            await (plugin as any).probeServerHealth();
            expect((plugin.statusBarEl as any)?.textContent).toContain("connecting");
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("ready");
        });

        it("skips probing while a chat stream is in flight", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue({ isErr: () => false, isOk: () => true, value: {} });
            plugin.api.listModels = vi
                .fn()
                .mockResolvedValue({ chat: { active: "qwen3:4b", catalog: [], installed: [] } });
            plugin.api.status = vi.fn().mockResolvedValue(err(new Error("down")));
            plugin.notifyChatStart();
            await (plugin as any).probeServerHealth();
            expect(plugin.api.health).not.toHaveBeenCalled();
            plugin.notifyChatEnd();
            await (plugin as any).probeServerHealth();
            expect(plugin.api.health).toHaveBeenCalled();
        });

        it("notifyChatEnd never drops chatInFlight below zero", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.notifyChatEnd();
            plugin.notifyChatEnd();
            expect((plugin as any).chatInFlight).toBe(0);
        });

        it("fires the no-token notice at most once per plugin load", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).readCurrentToken = vi.fn(() => null);
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            Notice.clear();
            // Two failed probes to cross the streak threshold and fire once.
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            // Force a re-fire path: clear serverUnreachable so the unreachable
            // transition runs again, then probe again — the notice must still
            // fire only once for the lifetime of this plugin instance.
            (plugin as any).serverUnreachable = false;
            await (plugin as any).probeServerHealth();
            const count = Notice.instances.filter((n) => n.message === MESSAGES.NOTICE_NO_TOKEN_EXTERNAL).length;
            expect(count).toBe(1);
        });

        it("skips the no-token notice when a token exists", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).readCurrentToken = vi.fn(() => "token");
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            (plugin as any).missingTokenNoticeFired = false;
            Notice.clear();
            await (plugin as any).probeServerHealth();
            await (plugin as any).probeServerHealth();
            const fired = Notice.instances.some(
                (n) =>
                    n.message === MESSAGES.NOTICE_NO_TOKEN_MANAGED || n.message === MESSAGES.NOTICE_NO_TOKEN_EXTERNAL,
            );
            expect(fired).toBe(false);
        });

        it("records the probe interval on the mock so afterEach clears it", async () => {
            const clearSpy = vi.spyOn(window, "clearInterval");
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const handle = vi.mocked(plugin.registerInterval).mock.calls[0][0];
            expect(Plugin.intervals).toContain(handle);
            Plugin.clearIntervals();
            expect(clearSpy).toHaveBeenCalledWith(handle);
            expect(Plugin.intervals).toEqual([]);
            clearSpy.mockRestore();
        });
    });

    describe("startup view behavior (issue #173)", () => {
        it("does not force-open chat or the task center on load", async () => {
            const plugin = await createPlugin({ serverMode: "external", setupCompleted: true });
            const getLeaf = vi.fn().mockReturnValue(null);
            const getRightLeaf = vi.fn().mockReturnValue(null);
            plugin.app.workspace.getLeaf = getLeaf;
            plugin.app.workspace.getRightLeaf = getRightLeaf;
            await plugin.onload();
            expect(getLeaf).not.toHaveBeenCalled();
            expect(getRightLeaf).not.toHaveBeenCalled();
        });
    });

    describe("arrangeViews()", () => {
        // Stateful workspace: getLeavesOfType reflects leaves created via
        // setViewState, so the reveal pass finds what the layout pass opened.
        function wireWorkspace(plugin: any, opened: Record<string, unknown[]> = {}) {
            const store: Record<string, any[]> = {
                "lilbee-chat": [],
                "lilbee-tasks": [],
                "lilbee-wiki": [],
                "lilbee-memories": [],
                ...opened,
            };
            const make = () => {
                const leaf: any = {
                    setViewState: vi.fn().mockImplementation(async (s: { type: string }) => {
                        (store[s.type] ??= []).push(leaf);
                    }),
                };
                return leaf;
            };
            plugin.app.workspace.getLeavesOfType = vi.fn().mockImplementation((t: string) => store[t] ?? []);
            plugin.app.workspace.getLeaf = vi.fn().mockImplementation(() => make());
            plugin.app.workspace.createLeafBySplit = vi.fn().mockImplementation(() => make());
            plugin.app.workspace.revealLeaf = vi.fn();
            return store;
        }

        it("opens chat as a main-area tab and tiles the task center beside it", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            wireWorkspace(plugin);
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.getLeaf).toHaveBeenCalledWith("tab");
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledTimes(1);
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledWith(expect.anything(), "vertical");
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledTimes(2);
        });

        it("reveals existing leaves without creating new ones", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            wireWorkspace(plugin, {
                "lilbee-chat": [{ setViewState: vi.fn() }],
                "lilbee-tasks": [{ setViewState: vi.fn() }],
                "lilbee-wiki": [{ setViewState: vi.fn() }],
                "lilbee-memories": [{ setViewState: vi.fn() }],
            });
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.getLeaf).not.toHaveBeenCalled();
            expect(plugin.app.workspace.createLeafBySplit).not.toHaveBeenCalled();
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledTimes(4);
        });

        it("refreshes the rail of a chat leaf that was already open", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const refreshRail = vi.fn();
            const chatLeaf = {
                setViewState: vi.fn(),
                view: Object.assign(Object.create(ChatView.prototype), { refreshRail }),
            };
            wireWorkspace(plugin, { "lilbee-chat": [chatLeaf] });
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(chatLeaf);
            expect(refreshRail).toHaveBeenCalledTimes(1);
        });

        it("does not refresh the rail of a chat leaf it opens", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const store = wireWorkspace(plugin);
            const refreshRail = vi.fn();
            const chatLeaf: any = {
                view: Object.assign(Object.create(ChatView.prototype), { refreshRail }),
                setViewState: vi.fn().mockImplementation(async () => {
                    store["lilbee-chat"].push(chatLeaf);
                }),
            };
            plugin.app.workspace.getLeaf = vi.fn().mockReturnValue(chatLeaf);
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(chatLeaf);
            expect(refreshRail).not.toHaveBeenCalled();
        });

        it("includes wiki and memories only when they are already open", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            wireWorkspace(plugin, {
                "lilbee-wiki": [{ setViewState: vi.fn() }],
                "lilbee-memories": [{ setViewState: vi.fn() }],
            });
            await (plugin as any).arrangeViews();
            // chat (main tab) + tasks (split); wiki + memories reused; reveal all four.
            expect(plugin.app.workspace.getLeaf).toHaveBeenCalledWith("tab");
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledTimes(1);
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledTimes(4);
        });

        it("includes the placement view only when it is already open", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const placementLeaf = { setViewState: vi.fn() };
            wireWorkspace(plugin, { "lilbee-placement": [placementLeaf] });
            await (plugin as any).arrangeViews();
            // chat (main tab) + tasks (split); placement reused; reveal all three.
            expect(plugin.app.workspace.getLeaf).toHaveBeenCalledWith("tab");
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledTimes(1);
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledTimes(3);
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(placementLeaf);
        });

        it("bails per-view when no leaf can be created and does not throw", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getLeaf = vi.fn().mockReturnValue(null);
            plugin.app.workspace.createLeafBySplit = vi.fn().mockReturnValue(null);
            plugin.app.workspace.revealLeaf = vi.fn();
            await expect((plugin as any).arrangeViews()).resolves.not.toThrow();
            expect(plugin.app.workspace.revealLeaf).not.toHaveBeenCalled();
        });

        it("skips a view when its split cannot be created but keeps the anchor", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const store = wireWorkspace(plugin);
            // chat opens as a main tab; the task-center split fails.
            plugin.app.workspace.createLeafBySplit = vi.fn().mockReturnValue(null);
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.createLeafBySplit).toHaveBeenCalledTimes(1);
            expect(store["lilbee-chat"]).toHaveLength(1);
            expect(store["lilbee-tasks"]).toHaveLength(0);
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledTimes(1);
        });

        it("is a no-op while a chat leaf is already opening", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            wireWorkspace(plugin);
            (plugin as any).openingChatLeaf = true;
            await (plugin as any).arrangeViews();
            expect(plugin.app.workspace.getLeaf).not.toHaveBeenCalled();
            expect(plugin.app.workspace.createLeafBySplit).not.toHaveBeenCalled();
        });

        it("is registered as the 'arrange-views' command", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const spy = vi.spyOn(plugin as any, "arrangeViews").mockResolvedValue(undefined);
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls;
            const cmd = calls.map((c) => c[0]).find((c: any) => c.id === "arrange-views");
            expect(cmd).toBeTruthy();
            cmd.callback();
            expect(spy).toHaveBeenCalledTimes(1);
        });
    });

    describe("taskQueue integration", () => {
        it("sync updates taskQueue with progress", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            async function* withFileStart() {
                yield { event: SSE_EVENT.FILE_START, data: { file: "paper.pdf", current_file: 3, total_files: 10 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withFileStart());

            await plugin.triggerSync();

            // Task should be completed in history
            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(plugin.taskQueue.completed[0]!.name).toBe("Sync vault");
        });

        it("add updates taskQueue with progress", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: { added: ["a.md"], updated: [], removed: [], failed: [], unchanged: 0 },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withDone());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(plugin.taskQueue.completed[0]!.name).toBe("Uploading files");
        });
    });

    describe("handleRequestOutcome", () => {
        it("flips status to ready on 'ok'", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).updateStatusBar(MESSAGES.STATUS_ERROR);
            (plugin as any).handleRequestOutcome("ok");
            expect((plugin.statusBarEl as any)?.textContent).toContain("ready");
        });

        it("flips status to auth error on 'auth_error'", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).handleRequestOutcome("auth_error");
            expect((plugin.statusBarEl as any)?.textContent).toContain("auth error");
        });

        it("flips status to error on 'server_error'", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).handleRequestOutcome("server_error");
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");
        });

        it("flips status to error on 'unreachable'", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).handleRequestOutcome("unreachable");
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");
        });

        it("does not change status on 'starting' (existing UI handles startup)", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const before = (plugin.statusBarEl as any)?.textContent;
            (plugin as any).handleRequestOutcome("starting");
            expect((plugin.statusBarEl as any)?.textContent).toBe(before);
        });

        it("shows the upgrade progress, not an error, on 'upgrading' with a running upgrade", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).serverEverReady = true;
            (plugin as any).handleRequestOutcome("upgrading", {
                phase: "table",
                tables_done: 1,
                tables_total: 4,
                elapsed_s: 2,
            });
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(1, 4));
            expect((plugin.statusBarEl as any)?.textContent).not.toContain("error");
        });

        it("shows the opening text on 'upgrading' with no upgrade body", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).serverEverReady = true;
            (plugin as any).handleRequestOutcome("upgrading");
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_OPENING_LIBRARY);
        });

        it("keeps the upgrade pill when a later response reports ok during the upgrade", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: {
                    status: "ok",
                    version: "0.6.90b449",
                    upgrade: { phase: "table", tables_done: 2, tables_total: 5, elapsed_s: 4 },
                },
            });
            await (plugin as any).probeServerHealth();
            (plugin as any).handleRequestOutcome("ok");
            expect((plugin.statusBarEl as any)?.textContent).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(2, 5));
        });

        it("managed mode does not flip to error on 'server_error' before the server has ever been ready", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as any).serverEverReady = false;
            (plugin as any).handleRequestOutcome("server_error");
            expect((plugin.statusBarEl as any)?.textContent ?? "").not.toContain("error");
        });

        it("managed mode flips to error on 'server_error' once the server has been ready", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            (plugin as any).serverEverReady = true;
            (plugin as any).handleRequestOutcome("server_error");
            expect((plugin.statusBarEl as any)?.textContent).toContain("error");
        });
    });

    describe("active model in status bar", () => {
        it("fetchActiveModel sets activeModel without claiming ready before the health probe", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "qwen3:8b", installed: ["qwen3:8b"], catalog: [] },
            });

            plugin.fetchActiveModel();
            await new Promise((r) => setTimeout(r, 0));

            expect(plugin.activeModel).toBe("qwen3:8b");
            expect((plugin as any).statusBarEl?.textContent).toContain("connecting");
            expect((plugin as any).statusBarEl?.textContent).not.toContain("ready");
        });

        it("fetchActiveModel silently fails on API error", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.listModels = vi.fn().mockRejectedValue(new Error("offline"));

            plugin.fetchActiveModel();
            await new Promise((r) => setTimeout(r, 0));

            expect(plugin.activeModel).toBe("");
            expect((plugin as any).statusBarEl?.textContent).toBe("lilbee: connecting...");
        });

        it("turns show_reasoning on the first time the server reports it off, then never again", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["show_reasoning"] });
            plugin.api.updateConfig = updateConfig;
            plugin.api.config = vi.fn().mockResolvedValue({ show_reasoning: false });
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "qwen3:8b", installed: ["qwen3:8b"], catalog: [] },
            });
            const persistSpy = vi.spyOn(plugin as any, "persistAll");
            // Reset so the manual call exercises the first-ready apply branch.
            plugin.settings.reasoningDefaulted = false;

            await plugin.fetchActiveModel();
            expect(updateConfig).toHaveBeenCalledWith({ show_reasoning: true });
            expect(plugin.settings.reasoningDefaulted).toBe(true);
            expect(persistSpy).toHaveBeenCalled();

            // Already applied: a second ready pass doesn't even re-read the config.
            updateConfig.mockClear();
            await plugin.fetchActiveModel();
            expect(updateConfig).not.toHaveBeenCalled();
        });

        it("leaves an already-on server alone but records the default as applied", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateConfig = vi.fn();
            plugin.api.updateConfig = updateConfig;
            plugin.api.config = vi.fn().mockResolvedValue({ show_reasoning: true });
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "x", installed: [], catalog: [] },
            });
            plugin.settings.reasoningDefaulted = false;

            await plugin.fetchActiveModel();
            expect(updateConfig).not.toHaveBeenCalled();
            expect(plugin.settings.reasoningDefaulted).toBe(true);
        });

        it("records the default as applied against an older server that omits show_reasoning", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const updateConfig = vi.fn();
            plugin.api.updateConfig = updateConfig;
            plugin.api.config = vi.fn().mockResolvedValue({});
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "x", installed: [], catalog: [] },
            });
            plugin.settings.reasoningDefaulted = false;

            await plugin.fetchActiveModel();
            expect(updateConfig).not.toHaveBeenCalled();
            expect(plugin.settings.reasoningDefaulted).toBe(true);
        });

        it("loads a settings file holding the retired local keys without error", async () => {
            // Search strictness, the adaptive threshold and topK live on the server now. A
            // data.json written by an older plugin still carries the local copies: nothing reads
            // them and nothing sends them, so the server keeps the values it already has. The
            // stray key rides along in the loaded object (nothing strips it) but LilbeeSettings
            // no longer declares it, so no production code can read it back out.
            const plugin = await createPlugin({
                serverMode: "external",
                topK: 12,
                maxDistance: 0.5,
                adaptiveThreshold: true,
                wikiPruneRaw: true,
                wikiFaithfulnessThreshold: 0.85,
            });
            await plugin.onload();
            const updateConfig = vi.fn();
            plugin.api.updateConfig = updateConfig;
            plugin.api.config = vi.fn().mockResolvedValue({});
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "x", installed: [], catalog: [] },
            });

            await plugin.fetchActiveModel();

            expect(updateConfig).not.toHaveBeenCalled();
            expect((plugin.settings as unknown as { topK?: number }).topK).toBe(12);
            expect(plugin.settings.serverMode).toBe("external");
        });

        it("status bar shows task name during sync and flashes done after", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            async function* withFileStart() {
                yield { event: SSE_EVENT.FILE_START, data: { file: "a.md", current_file: 1, total_files: 2 } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withFileStart());

            await plugin.triggerSync();

            expect((plugin as any).statusBarEl?.textContent).toContain("Done");
        });

        it("taskQueue updates status bar when task is active and flashes on completion", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Sync vault", "sync");
            expect((plugin as any).statusBarEl?.textContent).toContain("Sync vault");

            plugin.taskQueue.complete(id);
            expect((plugin as any).statusBarEl?.textContent).toContain("Done");
            expect((plugin as any).statusBarEl?.textContent).toContain("Sync vault");
        });

        it("status bar flash uses plural copy when multiple tasks done in window", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id1 = plugin.taskQueue.enqueue("Pull A", "pull");
            plugin.taskQueue.complete(id1);
            const id2 = plugin.taskQueue.enqueue("Sync B", "sync");
            plugin.taskQueue.complete(id2);

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("2 tasks done");
        });

        it("taskQueue status bar shows queued count suffix on update", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id1 = plugin.taskQueue.enqueue("Sync vault", "sync");
            plugin.taskQueue.enqueue("Sync again", "sync");
            plugin.taskQueue.update(id1, 50);

            expect((plugin as any).statusBarEl?.textContent).toContain("+1");
        });

        it("status bar shows plural-aware copy with N tasks running", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            plugin.taskQueue.enqueue("Sync vault", "sync");
            plugin.taskQueue.enqueue("Pull demo", "pull");

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("2 tasks running");
            expect(text).toContain("Sync vault");
        });

        it("a successful request does not repaint over a running task", async () => {
            // handleRequestOutcome(OK) fires on every response. During a sync
            // that repainted "ready" over the progress text, and the queue's
            // next tick restored it, so the pill flickered between the two.
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            plugin.taskQueue.enqueue("Sync vault", "sync");
            const during = (plugin as any).statusBarEl?.textContent;
            expect(during).toContain("Sync vault");

            (plugin as any).handleRequestOutcome("ok");

            expect((plugin as any).statusBarEl?.textContent).toBe(during);
        });

        it("status bar shows queued-only count when no active tasks remain", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            // Seed three queued tasks of same type; only one activates
            plugin.taskQueue.enqueue("Task A", "sync");
            plugin.taskQueue.enqueue("Task B", "sync");
            plugin.taskQueue.enqueue("Task C", "sync");

            // Manually null out activeIds so only queued remain (simulates mid-transition state)
            (plugin.taskQueue as any).tasks.clear();
            (plugin.taskQueue as any).activeIds.clear();
            const ids = ["q1", "q2"];
            for (const id of ids) {
                (plugin.taskQueue as any).tasks.set(id, {
                    id,
                    name: id,
                    type: "sync",
                    status: "queued",
                    progress: 0,
                    detail: "",
                    startedAt: Date.now(),
                    completedAt: null,
                    error: null,
                    canCancel: true,
                });
            }
            (plugin.taskQueue as any).queues.set("sync", ids);
            (plugin as any).updateStatusBarFromQueue();

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("2 queued");
        });

        it("status bar omits the percentage for an indeterminate task", async () => {
            // Writing a wiki page reports no phases, so it runs indeterminate.
            // Rendering that as "0%" was the one number certain to be wrong for
            // a job that is actively running.
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Write Amazonis Planitia", "wiki");
            plugin.taskQueue.update(id!, INDETERMINATE_PROGRESS, "writing...");
            (plugin as any).updateStatusBarFromQueue();

            const text = (plugin as any).statusBarEl?.textContent as string;
            expect(text).toContain("Write Amazonis Planitia");
            expect(text).not.toContain("%");
        });

        it("status bar shows failure flash after a pull fails", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Pull demo", "pull");
            plugin.taskQueue.fail(id, "boom");

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("failed");
            expect(text).toContain("Pull demo");
        });

        it("status bar flash uses plural copy when multiple tasks failed in window", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id1 = plugin.taskQueue.enqueue("Pull A", "pull");
            plugin.taskQueue.fail(id1, "boom");
            const id2 = plugin.taskQueue.enqueue("Sync B", "sync");
            plugin.taskQueue.fail(id2, "crash");

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("2 tasks failed");
        });

        it("status bar goes to ready after cancelled task (no flash)", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Sync", "sync");
            plugin.taskQueue.cancel(id);

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("ready");
        });

        it("status bar returns to ready after flash window expires", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Sync", "sync");
            plugin.taskQueue.complete(id);

            // Simulate flash window having expired
            const completed = plugin.taskQueue.completed[0]!;
            (completed as any).completedAt = Date.now() - 10_000;
            (plugin as any).updateStatusBarFromQueue();

            const text = (plugin as any).statusBarEl?.textContent;
            expect(text).toContain("ready");
        });

        it("taskQueue status bar shows progress percentage", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "";

            const id = plugin.taskQueue.enqueue("Sync vault", "sync");
            plugin.taskQueue.update(id, 42);

            expect((plugin as any).statusBarEl?.textContent).toContain("42%");
        });

        it("updateStatusBar no-ops when statusBarEl is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).statusBarEl = null;

            expect(() => {
                (plugin as any).updateStatusBar("test");
            }).not.toThrow();
        });

        it("setStatusClass no-ops when statusBarEl is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin as any).statusBarEl = null;

            expect(() => {
                (plugin as any).setStatusClass("lilbee-status-ready");
            }).not.toThrow();
        });

        it("status bar click opens the lilbee plugin settings tab", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const settingApi = (plugin.app as any).setting as {
                open: ReturnType<typeof vi.fn>;
                openTabById: ReturnType<typeof vi.fn>;
            };
            settingApi.open.mockClear();
            settingApi.openTabById.mockClear();

            const statusBar = (plugin as any).statusBarEl as any;
            statusBar.trigger("click");

            expect(settingApi.open).toHaveBeenCalledTimes(1);
            expect(settingApi.openTabById).toHaveBeenCalledWith(plugin.manifest.id);
        });

        it("status bar carries an aria-label pointing users at settings", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const statusBar = (plugin as any).statusBarEl as any;
            expect(statusBar.attributes["aria-label"]).toBe("Open lilbee settings");
        });

        it("openPluginSettings no-ops when app.setting is unavailable", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            (plugin.app as any).setting = undefined;

            expect(() => plugin.openPluginSettings()).not.toThrow();
        });

        it("registers a single lilbee ribbon icon (chat only, no Task Center icon)", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const chatRibbon = (plugin as any).chatRibbonIconEl as any;
            expect(chatRibbon).toBeTruthy();
            expect(chatRibbon.classList.contains("lilbee-ribbon-chat")).toBe(true);
            const calls = (plugin.addRibbonIcon as ReturnType<typeof vi.fn>).mock.calls;
            expect(calls).toHaveLength(1);
            expect(calls[0]![0]).toBe("messages-square");
            expect(calls.some((c) => c[0] === "list-checks")).toBe(false);
        });

        it("chat ribbon click activates the chat view", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const chatRibbon = (plugin as any).chatRibbonIconEl as any;
            const spy = vi.spyOn(plugin, "activateChatView").mockResolvedValue(undefined);
            chatRibbon.trigger("click");
            expect(spy).toHaveBeenCalled();
            spy.mockRestore();
        });
    });

    describe("ensureManagedConsentThenStart() gate", () => {
        it("skips the modal and starts directly when the binary already exists", async () => {
            mockInstalled.mockReturnValue(INSTALLED);
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            mockServerStart.mockClear();
            mockConsentOpen.mockClear();

            const outcome = await plugin.ensureManagedConsentThenStart();

            expect(mockConsentOpen).not.toHaveBeenCalled();
            expect(mockServerStart).toHaveBeenCalled();
            expect(outcome).toEqual({ kind: "started", mode: "managed" });
        });

        it("opens the modal when the binary is missing; download outcome starts the server", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "download" };
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            mockServerStart.mockClear();
            mockConsentOpen.mockClear();

            const outcome = await plugin.ensureManagedConsentThenStart();

            expect(mockConsentOpen).toHaveBeenCalledTimes(1);
            expect(mockServerStart).toHaveBeenCalled();
            expect(plugin.settings.serverMode).toBe("managed");
            expect(outcome).toEqual({ kind: "started", mode: "managed" });
        });

        it("external outcome flips serverMode, configures the API, and does not start or open a browser", async () => {
            const openSpy = vi.fn();
            vi.stubGlobal("window", windowStub({ open: openSpy }));
            try {
                mockInstalled.mockReturnValue(null);
                mockConsentResult = { kind: "external" };
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                mockServerStart.mockClear();

                const outcome = await plugin.ensureManagedConsentThenStart();

                expect(plugin.settings.serverMode).toBe("external");
                // The gate must NOT navigate to a browser — external mode is
                // configured in-app, not via the GitHub install page.
                expect(openSpy).not.toHaveBeenCalled();
                expect(mockServerStart).not.toHaveBeenCalled();
                expect(outcome).toEqual({ kind: "switched-to-external" });
                expect(Notice.instances.some((n) => n.message.includes("external mode"))).toBe(true);
            } finally {
                vi.unstubAllGlobals();
            }
        });

        it("external outcome clears a stale cached version and re-reads it for the newly configured server", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "external" };
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            // A previous external server left a cached version behind that supports
            // fork; the server this switch points at does not.
            (plugin as any).externalServerVersion = "0.6.90b446";
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b420" },
            });

            await plugin.ensureManagedConsentThenStart();
            await flush();

            expect(plugin.serverSupportsSessionFork()).toBe(false);
        });

        it("an unrelated save after the consent flow's external switch does not re-request the server's health", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "external" };
            const plugin = await createPlugin({ serverMode: "managed" });
            plugin.api.health = vi.fn().mockResolvedValue({
                isErr: () => false,
                isOk: () => true,
                value: { status: "ok", version: "0.6.90b446" },
            });
            await plugin.onload();
            await flush();
            // The URL mirror is stale here, the way it can be before this gate runs;
            // the branch below must resync it, not just the mode.
            (plugin as any).previousServerUrl = "http://stale-before-switch:1";
            const health = plugin.api.health as ReturnType<typeof vi.fn>;
            health.mockClear();

            await plugin.ensureManagedConsentThenStart();
            // The switch's own refresh is expected; only the NEXT, unrelated save matters.
            health.mockClear();

            // Nothing about the server changed since the consent flow's switch.
            await plugin.saveSettings();
            await flush();

            expect(health).not.toHaveBeenCalled();
        });

        it("the DOWNLOAD branch resyncs a stale previous server URL too, not just the mode", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "download" };
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            // The URL mirror is stale here, the way it can be before this gate runs;
            // the branch below must resync it, not just the mode. Managed mode's
            // saveSettings() never reads the URL mirror, so there is no health-call
            // observation to assert here the way the EXTERNAL branch's test does;
            // this checks the mirror the fix writes directly.
            (plugin as any).previousServerUrl = "http://stale-before-download:1";

            await plugin.ensureManagedConsentThenStart();

            expect((plugin as any).previousServerUrl).toBe(plugin.settings.serverUrl);
        });

        it("onload opens the plugin Settings when the user switches to external from the consent modal", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "external" };
            const plugin = await createPlugin({ serverMode: "managed" });
            const settingsSpy = vi.spyOn(plugin, "openPluginSettings").mockImplementation(() => {});
            await plugin.onload();
            await flush();

            expect(settingsSpy).toHaveBeenCalled();
            expect(plugin.settings.serverMode).toBe("external");
        });

        it("hands the modal the same directory the binary installs into", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "cancel" };
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            vi.mocked(ServerBinary).mockClear();
            vi.mocked(ManagedConsentModal).mockClear();

            await plugin.ensureManagedConsentThenStart();

            const installDirs = vi.mocked(ServerBinary).mock.calls.map((call) => call[0]);
            const shown = vi.mocked(ManagedConsentModal).mock.calls[0][2];
            expect(installDirs.length).toBeGreaterThan(0);
            expect(installDirs).toContain(shown);
        });

        it("cancel outcome fires a Notice and leaves managed mode without starting", async () => {
            mockInstalled.mockReturnValue(null);
            mockConsentResult = { kind: "cancel" };
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            mockServerStart.mockClear();

            const outcome = await plugin.ensureManagedConsentThenStart();

            expect(mockServerStart).not.toHaveBeenCalled();
            expect(outcome).toEqual({ kind: "canceled" });
            expect(Notice.instances.some((n) => n.message.includes("Server download canceled"))).toBe(true);
        });

        it("returns canceled when there is no vault registry", async () => {
            mockInstalled.mockReturnValue(null);
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).vaultRegistry = null;
            mockConsentOpen.mockClear();

            const outcome = await plugin.ensureManagedConsentThenStart();

            expect(mockConsentOpen).not.toHaveBeenCalled();
            expect(outcome).toEqual({ kind: "canceled" });
        });

        it("startManagedServer never opens the consent modal (gate owns that)", async () => {
            mockInstalled.mockReturnValue(null);
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            mockConsentOpen.mockClear();

            await plugin.startManagedServer();

            expect(mockConsentOpen).not.toHaveBeenCalled();
        });
    });

    describe("managed server mode", () => {
        it("onload in managed mode ensures the binary and creates the serverManager", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(plugin.serverManager).not.toBeNull();
            expect(mockEnsure).toHaveBeenCalled();
            expect(mockServerStart).toHaveBeenCalled();
        });

        it("managed mode shows download error Notice when ensureBinary fails", async () => {
            mockEnsure.mockRejectedValueOnce(new Error("network timeout"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(Notice.instances.some((n) => n.message.includes("failed to download server"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("network timeout"))).toBe(true);
        });

        it("managed mode shows stringified error when ensureBinary throws non-Error", async () => {
            mockEnsure.mockRejectedValueOnce("string error");

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(Notice.instances.some((n) => n.message.includes("failed to download server"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("string error"))).toBe(true);
        });

        it("managed mode opens the Gatekeeper help modal when clearing quarantine fails", async () => {
            mockGatekeeperOpen.mockClear();
            // Simulate the download succeeding but xattr failing: the callback fires.
            mockEnsure.mockImplementationOnce(async ({ onQuarantineFailed }: any) => {
                onQuarantineFailed?.();
                return INSTALLED;
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(mockGatekeeperOpen).toHaveBeenCalled();
        });

        it("a mode switch to managed with the binary already present does not restart the server on the next unrelated save", async () => {
            mockInstalled.mockReturnValue(INSTALLED);
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            await flush();
            mockServerStart.mockClear();

            // Mirrors the wizard's Managed-card handler: it writes serverMode
            // directly, with no save, before calling this gate.
            plugin.settings.serverMode = "managed";
            await plugin.ensureManagedConsentThenStart();
            mockServerStart.mockClear();

            // Nothing about the server changed since the switch.
            await plugin.saveSettings();
            await flush();

            expect(mockServerStart).not.toHaveBeenCalled();
        });

        it("a refused spawn defers to take-over negotiation instead of an error", async () => {
            const sm = await import("../src/server-manager");
            mockServerStart.mockRejectedValueOnce(new sm.ScopeHeldError("held"));

            const plugin = await createPlugin({ serverMode: "managed" });
            const negotiateSpy = vi.spyOn(plugin as any, "negotiateTakeOver").mockResolvedValue(undefined);
            await plugin.onload();
            await flush();
            await flush(); // the deferred negotiation runs on its own timeout

            expect(negotiateSpy).toHaveBeenCalled();
            expect(plugin.serverManager).toBeNull();
            expect(Notice.instances.some((n) => n.message.includes("failed to start server"))).toBe(false);
        });

        it("managed mode shows start error Notice when serverManager.start fails", async () => {
            mockServerStart.mockRejectedValueOnce(new Error("port in use"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(Notice.instances.some((n) => n.message.includes("failed to start server"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("port in use"))).toBe(true);
        });

        it("managed mode shows stringified error when serverManager.start throws non-Error", async () => {
            mockServerStart.mockRejectedValueOnce(42);

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(Notice.instances.some((n) => n.message.includes("failed to start server"))).toBe(true);
            expect(Notice.instances.some((n) => n.message.includes("42"))).toBe(true);
        });

        it("handleServerStateChange updates status bar for all states", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            expect(stateChange).toBeDefined();

            stateChange("ready");
            expect((plugin as any).statusBarEl?.textContent).toContain("ready");

            stateChange("starting");
            expect((plugin as any).statusBarEl?.textContent).toContain("starting");

            stateChange("error");
            expect((plugin as any).statusBarEl?.textContent).toContain("error");

            stateChange("stopped");
            expect((plugin as any).statusBarEl?.textContent).toContain("stopped");
        });

        it("handleServerStateChange sets correct CSS classes", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const el = (plugin as any).statusBarEl!;
            const stateChange = mockServerOpts?.onStateChange;

            stateChange("starting");
            expect(el.classList.contains("lilbee-status-starting")).toBe(true);
            expect(el.classList.contains("lilbee-status-ready")).toBe(false);

            stateChange("ready");
            expect(el.classList.contains("lilbee-status-ready")).toBe(true);
            expect(el.classList.contains("lilbee-status-starting")).toBe(false);

            stateChange("error");
            expect(el.classList.contains("lilbee-status-ready")).toBe(false);
            expect(el.classList.contains("lilbee-status-starting")).toBe(false);
            expect(el.classList.contains("lilbee-status-downloading")).toBe(false);

            stateChange("stopped");
            expect(el.classList.contains("lilbee-status-ready")).toBe(false);
            expect(el.classList.contains("lilbee-status-starting")).toBe(false);
        });

        it("setStatusReady adds lilbee-status-ready class", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as any).setStatusReady();

            const el = (plugin as any).statusBarEl!;
            expect(el.classList.contains("lilbee-status-ready")).toBe(true);
        });

        it("downloading state sets lilbee-status-downloading class", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockResolvedValueOnce({ ...INSTALLED, source: "download" });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            // After ensureBinary completes, the downloading class should be cleared
            const el = (plugin as any).statusBarEl!;
            expect(el.classList.contains("lilbee-status-downloading")).toBe(false);
        });

        it("starting state sets lilbee-status-starting class during start", async () => {
            let resolveStart!: () => void;
            mockServerStart.mockImplementationOnce(
                () =>
                    new Promise<void>((r) => {
                        resolveStart = r;
                    }),
            );

            const plugin = await createPlugin({ serverMode: "managed" });
            plugin.onload();
            await flush();

            // During start, status bar should have starting class
            const el = (plugin as any).statusBarEl!;
            expect(el.classList.contains("lilbee-status-starting")).toBe(true);

            resolveStart();
            await flush();
        });

        it("onScopeHeld routes a restart refusal into the take-over negotiation", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const onScopeHeld = mockServerOpts?.onScopeHeld;
            expect(onScopeHeld).toBeDefined();
            const negotiate = vi.spyOn(plugin as any, "negotiateTakeOver").mockResolvedValue(undefined);

            onScopeHeld(new Error("another server owns the shared root"));
            await flush();

            expect(negotiate).toHaveBeenCalled();
            // The refused manager is released so the negotiation starts clean.
            expect((plugin as any).serverManager).toBeNull();
        });

        it("onScopeHeld does nothing without a vault registry", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const onScopeHeld = mockServerOpts?.onScopeHeld;
            const negotiate = vi.spyOn(plugin as any, "negotiateTakeOver").mockResolvedValue(undefined);
            (plugin as any).vaultRegistry = null;

            onScopeHeld(new Error("another server owns the shared root"));
            await flush();

            expect(negotiate).not.toHaveBeenCalled();
        });

        it("onRestartsExhausted shows persistent error Notice with stderr", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const onExhausted = mockServerOpts?.onRestartsExhausted;
            expect(onExhausted).toBeDefined();

            onExhausted("bind: address already in use");

            expect(Notice.instances.some((n) => n.message.includes("crashed after multiple restarts"))).toBe(true);
            const notice = Notice.instances.find((n) => n.message.includes("crashed after multiple restarts"));
            expect(notice!.duration).toBe(0);
            expect(notice!.message).toContain("address already in use");
        });

        it("onRestartsExhausted shows notice without stderr detail when stderr is empty", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const onExhausted = mockServerOpts?.onRestartsExhausted;
            onExhausted("");

            const notice = Notice.instances.find((n) => n.message.includes("crashed after multiple restarts"));
            expect(notice).toBeDefined();
            expect(notice!.message).toBe("lilbee: server crashed after multiple restarts");
        });

        it("onRestartsExhausted is suppressed when showError already fired", async () => {
            mockServerStart.mockRejectedValueOnce(new Error("port in use"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            // showError already fired and set serverStartFailed
            const beforeCount = Notice.instances.length;

            const onExhausted = mockServerOpts?.onRestartsExhausted;
            onExhausted("bind: address already in use");

            // No additional notice created
            expect(Notice.instances.length).toBe(beforeCount);
        });

        it("onShutdownFailure shows a notice with the failure message", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const onShutdownFailure = mockServerOpts?.onShutdownFailure;
            expect(onShutdownFailure).toBeDefined();

            onShutdownFailure(new Error("process not found"));

            const notice = Notice.instances.find((n) => n.message.includes("failed to stop"));
            expect(notice).toBeDefined();
            expect(notice!.message).toContain("process not found");
        });

        it("showError includes lastOutput in the notice", async () => {
            mockLastStderr = "fatal: database locked";
            mockServerStart.mockRejectedValueOnce(new Error("startup failed"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const notice = Notice.instances.find((n) => n.message.includes("startup failed"));
            expect(notice).toBeDefined();
            expect(notice!.message).toContain("database locked");
            mockLastStderr = "";
        });

        describe("diagnostics export wiring", () => {
            const exportLink = (notice: Notice): MockElement | undefined =>
                (notice.messageEl as unknown as MockElement).children.find((c) => c.tagName === "A");

            const domHandler = (plugin: unknown, type: string): ((e: unknown) => void) => {
                const events = (plugin as { domEvents: Array<{ type: string; cb: (e: unknown) => void }> }).domEvents;
                const entry = events.find((d) => d.type === type);
                expect(entry).toBeDefined();
                return entry!.cb;
            };

            it("export-diagnostics command invokes exportDiagnostics while the server is down", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                expect((plugin as any).serverManager).toBeNull();
                const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                    (c: any[]) => c[0].id === "export-diagnostics",
                )![0];
                expect(cmd.checkCallback).toBeUndefined();
                (plugin as any).vaultRegistry = null;
                plugin.api.placement = vi.fn().mockResolvedValue(err(new Error("down")));
                cmd.callback();
                await flush();
                expect(exportDiagnostics).toHaveBeenCalledWith(
                    expect.objectContaining({
                        dataDir: null,
                        sharedRoot: null,
                        serverState: "stopped",
                        serverUrl: plugin.settings.serverUrl,
                        lastOutput: "",
                        pluginVersion: "0.1.0",
                        serverVersion: "",
                        engineBackend: null,
                        serverBinaryPath: null,
                    }),
                );
            });

            it("diagnosticsContext reads the live managed server when present", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.4.0");
                plugin.api.placement = vi.fn().mockResolvedValue(err(new Error("down")));
                const ctx = await plugin.diagnosticsContext();
                expect(ctx.dataDir).toBe(mockServerOpts.dataDir);
                expect(ctx.sharedRoot).toBe((plugin as any).vaultRegistry.sharedRoot);
                expect(ctx.serverState).toBe("ready");
                expect(ctx.serverUrl).toBe("http://127.0.0.1:54321");
                expect(ctx.serverVersion).toBe("v0.4.0");
                expect(ctx.journalEntries).toBe(plugin.journal.entries);
                expect(ctx.serverBinaryPath).toBe(mockServerOpts.binaryPath);
            });

            it("diagnosticsContext asks the server which backend its fleet runs on", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                plugin.api.placement = vi.fn().mockResolvedValue(
                    ok({
                        gpus: [
                            {
                                index: 0,
                                backend: "VK",
                                label: "VK0",
                                name: "RTX 4080",
                                total_bytes: 1,
                                free_bytes: 1,
                            },
                        ],
                        engine_backend: "vulkan",
                        roles: [],
                        unplaceable: [],
                        manual: false,
                        spec_json: null,
                        rejected_spec_json: null,
                    }),
                );
                expect((await plugin.diagnosticsContext()).engineBackend).toBe("vulkan");
            });

            it("journals the reason and reports no backend when the read throws", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                plugin.api.placement = vi.fn().mockRejectedValue(new Error("no token provider"));
                expect((await plugin.diagnosticsContext()).engineBackend).toBeNull();
                const entry = plugin.journal.entries.find((e) => e.label === "engine-backend");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("no token provider");
            });

            it("showError records label, message, and stack to the journal", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                (plugin as any).showError("indexing failed", new Error("boom"));
                const entry = plugin.journal.entries.find((e) => e.label === "indexing failed");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("boom");
                expect(entry!.stack).toContain("boom");
            });

            it("showError journals non-Error values with a null stack", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                (plugin as any).showError("weird failure", 42);
                const entry = plugin.journal.entries.find((e) => e.label === "weird failure");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("42");
                expect(entry!.stack).toBeNull();
            });

            it("showError attaches an export link to its notice when a server manager exists", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                (plugin as any).showError("sync failed", new Error("boom"));
                const notice = Notice.instances.find((n) => n.message.includes("sync failed"))!;
                const link = exportLink(notice);
                expect(link).toBeDefined();
                expect(link!.textContent).toBe(MESSAGES.BUTTON_EXPORT_DIAGNOSTICS);
                plugin.api.placement = vi.fn().mockResolvedValue(err(new Error("down")));
                link!.trigger("click");
                await flush();
                expect(exportDiagnostics).toHaveBeenCalled();
            });

            it("showError attaches no export link without a server manager", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                (plugin as any).showError("sync failed", new Error("boom"));
                const notice = Notice.instances.find((n) => n.message.includes("sync failed"))!;
                expect(exportLink(notice)).toBeUndefined();
            });

            it("journals window errors with lilbee in the stack", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                const handler = domHandler(plugin, "error");
                const err = new Error("boom");
                err.stack = "Error: boom\n    at plugin:lilbee:main.js:1:1";
                handler({ message: "boom", error: err });
                const entry = plugin.journal.entries.find((e) => e.label === "window");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("boom");
                expect(entry!.stack).toContain("lilbee");
            });

            it("ignores window errors from other plugins, non-Error errors, and missing stacks", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                const handler = domHandler(plugin, "error");
                const foreign = new Error("other");
                foreign.stack = "Error: other\n    at plugin:other:main.js:1:1";
                handler({ message: "other", error: foreign });
                const stackless = new Error("bare");
                stackless.stack = undefined;
                handler({ message: "bare", error: stackless });
                handler({ message: "string", error: "not an error" });
                expect(plugin.journal.entries.some((e) => e.label === "window")).toBe(false);
            });

            it("journals unhandled rejections with lilbee in the stack", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                const handler = domHandler(plugin, "unhandledrejection");
                const err = new Error("rejected");
                err.stack = "Error: rejected\n    at plugin:lilbee:main.js:2:2";
                handler({ reason: err });
                const entry = plugin.journal.entries.find((e) => e.label === "unhandledrejection");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("rejected");
                expect(entry!.stack).toContain("lilbee");
            });

            it("ignores unhandled rejections from elsewhere, non-Error reasons, and missing stacks", async () => {
                const plugin = await createPlugin();
                await plugin.onload();
                const handler = domHandler(plugin, "unhandledrejection");
                const foreign = new Error("other");
                foreign.stack = "Error: other\n    at plugin:other:main.js:1:1";
                handler({ reason: foreign });
                const stackless = new Error("bare");
                stackless.stack = undefined;
                handler({ reason: stackless });
                handler({ reason: "not an error" });
                expect(plugin.journal.entries.some((e) => e.label === "unhandledrejection")).toBe(false);
            });

            it("onRestartsExhausted logs stderr, journals the crash, and attaches an export link", async () => {
                const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
                try {
                    const plugin = await createPlugin({ serverMode: "managed" });
                    await plugin.onload();
                    await flush();

                    mockServerOpts.onRestartsExhausted("bind: address already in use");

                    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining("bind: address already in use"));
                    const entry = plugin.journal.entries.find((e) => e.label === "server-crash");
                    expect(entry).toBeDefined();
                    expect(entry!.message).toBe(MESSAGES.ERROR_SERVER_CRASHED);
                    expect(entry!.stack).toBe("bind: address already in use");

                    const notice = Notice.instances.find((n) => n.message.includes("crashed after multiple restarts"))!;
                    const link = exportLink(notice);
                    expect(link).toBeDefined();
                    expect(link!.textContent).toBe(MESSAGES.BUTTON_EXPORT_DIAGNOSTICS);
                    plugin.api.placement = vi.fn().mockResolvedValue(err(new Error("down")));
                    link!.trigger("click");
                    await flush();
                    expect(exportDiagnostics).toHaveBeenCalled();
                } finally {
                    consoleSpy.mockRestore();
                }
            });

            it("onRestartsExhausted journals a null stack when stderr is empty", async () => {
                const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
                try {
                    const plugin = await createPlugin({ serverMode: "managed" });
                    await plugin.onload();
                    await flush();
                    mockServerOpts.onRestartsExhausted("");
                    const entry = plugin.journal.entries.find((e) => e.label === "server-crash");
                    expect(entry).toBeDefined();
                    expect(entry!.stack).toBeNull();
                } finally {
                    consoleSpy.mockRestore();
                }
            });

            it("corrects the recorded version after a spawn that reports a different one", async () => {
                mockSpawnedVersion = "0.9.9";
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
                const set = vi.spyOn(plugin, "setSharedLilbeeVersion").mockImplementation(() => {});
                await plugin.onload();
                await flush();
                expect(set).toHaveBeenCalledWith("v0.9.9");
                expect(plugin.journal.entries.map((e) => e.message)).toContain(
                    "recorded server version corrected to v0.9.9 (was v0.1.0)",
                );
                mockSpawnedVersion = "";
            });

            it("a first spawn with no recorded version records what the binary reported", async () => {
                mockSpawnedVersion = "0.9.9";
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("");
                const set = vi.spyOn(plugin, "setSharedLilbeeVersion").mockImplementation(() => {});
                await plugin.onload();
                await flush();
                expect(set).toHaveBeenCalledWith("v0.9.9");
                expect(plugin.journal.entries.map((e) => e.message)).toContain(
                    "recorded server version corrected to v0.9.9",
                );
                mockSpawnedVersion = "";
            });

            it("leaves the record alone when it matches modulo the v prefix", async () => {
                mockSpawnedVersion = "0.1.0";
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
                const set = vi.spyOn(plugin, "setSharedLilbeeVersion").mockImplementation(() => {});
                await plugin.onload();
                await flush();
                expect(set).not.toHaveBeenCalled();
                mockSpawnedVersion = "";
            });

            it("never reconciles from an adopted server", async () => {
                mockIsAdopted = true;
                mockSpawnedVersion = "0.9.9";
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
                const set = vi.spyOn(plugin, "setSharedLilbeeVersion").mockImplementation(() => {});
                await plugin.onload();
                await flush();
                expect(set).not.toHaveBeenCalled();
                mockIsAdopted = false;
                mockSpawnedVersion = "";
            });

            it("reconcile is a no-op without a server manager", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                (plugin as any).serverManager = null;
                expect(() => (plugin as any).reconcileRecordedVersion()).not.toThrow();
            });

            it("passes the recorded installed version to the supervisor", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("v0.7.0");
                await plugin.onload();
                await flush();
                expect(mockServerOpts.installedVersion).toBe("v0.7.0");
            });

            it("routes supervisor journal lines into the plugin journal", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                await plugin.onload();
                await flush();
                mockServerOpts.onJournal("spawned server pid 7");
                const entry = plugin.journal.entries.find((e) => e.label === "lifecycle");
                expect(entry).toBeDefined();
                expect(entry!.message).toBe("spawned server pid 7");
            });

            it("points the journal at <dataDir>/logs when the managed server starts", async () => {
                const plugin = await createPlugin({ serverMode: "managed" });
                const spy = vi.spyOn(plugin.journal, "setLogDir");
                await plugin.onload();
                await flush();
                expect(spy).toHaveBeenCalledWith(`${mockServerOpts.dataDir}/logs`);
            });
        });

        it("ensure progress callback updates status bar", async () => {
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 1, total: 2 });
                return INSTALLED;
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(mockEnsure).toHaveBeenCalled();
        });

        it("shows the download percentage in the status bar and the notice", async () => {
            mockInstalled.mockReturnValue(null);
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            Notice.clear();

            // Re-run the download UI with a progress-carrying callback; onload's own
            // call already consumed the default mock.
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 128_000_000, total: 256_000_000 });
                return INSTALLED;
            });
            const phases: Array<{ message: string; percent?: number }> = [];
            await (plugin as any).ensureBinaryWithUi(fakeBinary, (e: any) => phases.push(e));

            expect(phases).toContainEqual(
                expect.objectContaining({ message: "Downloading... 50% (128 MB of 256 MB)", percent: 50 }),
            );
            // The status bar carries the ambient percentage; no progress toast is raised.
            expect((plugin as any).statusBarEl?.textContent).toContain("lilbee: downloading 50%");
            expect(Notice.instances.some((n) => n.duration === 0)).toBe(false);
        });

        it("raises no progress toast while the binary downloads", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 1, total: 4 });
                onProgress?.({ done: 4, total: 4 });
                return INSTALLED;
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            // Progress is ambient (status bar). Outcomes, not progress, get toasts.
            expect(Notice.instances.some((n) => n.duration === 0)).toBe(false);
        });

        it("does not show download Notice when binary already exists", async () => {
            mockInstalled.mockReturnValueOnce(INSTALLED);

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const downloadNotice = Notice.instances.find((n) => n.duration === 0);
            expect(downloadNotice).toBeUndefined();
        });

        it("raises no progress toast when the download fails", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 1, total: 4 });
                throw new Error("network down");
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(Notice.instances.some((n) => n.duration === 0)).toBe(false);
            expect(Notice.instances.some((n) => n.message.includes("network down"))).toBe(true);
        });

        it("startManagedServer onProgress fires downloading/starting/ready during first boot", async () => {
            mockInstalled.mockReturnValueOnce(null);
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 1, total: null });
                return { ...INSTALLED, source: "download" };
            });
            mockServerStart.mockResolvedValueOnce(undefined);

            const plugin = await createPlugin({ setupCompleted: true, serverMode: "managed" });
            // Stop onload from auto-starting so our direct call owns the lifecycle.
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();

            const progress: { phase: string; message: string }[] = [];
            await plugin.startManagedServer((event: any) => progress.push(event));
            await flush();

            const phases = progress.map((p) => p.phase);
            expect(phases).toContain("downloading");
            expect(phases).toContain("starting");
            expect(phases).toContain("ready");
        });

        it("startManagedServer aborted by unload mid-download never spawns a server", async () => {
            let releaseBinary!: (result: unknown) => void;
            mockEnsure.mockImplementationOnce(() => new Promise((r) => (releaseBinary = r)));

            const plugin = await createPlugin({ setupCompleted: false, serverMode: "managed" });
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();

            const { ServerManager } = await import("../src/server-manager");
            (ServerManager as unknown as ReturnType<typeof vi.fn>).mockClear();
            mockServerStart.mockClear();

            const startPromise = plugin.startManagedServer();
            await flush();
            // The plugin unloads (e.g. a reload) while the binary download is in flight.
            plugin.onunload();
            releaseBinary(INSTALLED);
            await startPromise;
            await flush();

            expect(ServerManager).not.toHaveBeenCalled();
            expect(mockServerStart).not.toHaveBeenCalled();
        });

        it("reports whether it has unloaded, so UI that outlives it can stop reporting", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            expect(plugin.isUnloaded()).toBe(false);
            plugin.onunload();
            expect(plugin.isUnloaded()).toBe(true);
        });

        it("onunload aborts an in-flight download and stays silent about it", async () => {
            const { DownloadCanceledError } = await import("../src/server-binary");
            let seenSignal: AbortSignal | undefined;
            mockInstalled.mockReturnValue(null);
            // Plays the package: the transfer rejects with its cancel error once the signal aborts.
            mockEnsure.mockImplementationOnce(
                ({ signal }: any) =>
                    new Promise((_, reject) => {
                        seenSignal = signal;
                        signal.addEventListener("abort", () => reject(new DownloadCanceledError()));
                    }),
            );
            const plugin = await createPlugin({ setupCompleted: false, serverMode: "managed" });
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();
            const statusSpy = vi.spyOn(plugin as any, "updateStatusBar");
            const events: Array<{ phase: string }> = [];

            const started = plugin.startManagedServer((event: any) => events.push(event));
            await flush();
            expect(plugin.isDownloadingServer()).toBe(true);
            Notice.clear();
            statusSpy.mockClear();
            plugin.onunload();
            await started;

            expect(seenSignal?.aborted).toBe(true);
            expect(plugin.isDownloadingServer()).toBe(false);
            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_DOWNLOAD_CANCELED);
            expect(statusSpy).not.toHaveBeenCalled();
            expect(events.map((e) => e.phase)).not.toContain("error");
        });

        it("onunload while the newest release is looked up aborts the first-run download", async () => {
            const { DownloadCanceledError } = await import("../src/server-binary");
            let seenSignal: AbortSignal | undefined;
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockImplementationOnce(async ({ signal }: any) => {
                seenSignal = signal;
                throw new DownloadCanceledError();
            });
            const plugin = await createPlugin({ setupCompleted: false, serverMode: "managed" });
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();
            let resolveLatest!: (release: unknown) => void;
            vi.mocked(getLatestRelease).mockImplementationOnce(
                () => new Promise((resolve) => (resolveLatest = resolve)) as any,
            );

            const started = plugin.startManagedServer();
            await flush();
            expect(plugin.isDownloadingServer()).toBe(true);
            plugin.onunload();
            resolveLatest({ tag: "v1" });
            await started;

            expect(seenSignal?.aborted).toBe(true);
        });

        it("startManagedServer onProgress emits 'error' phase when ensureBinary rejects", async () => {
            mockInstalled.mockReturnValueOnce(null);
            mockEnsure.mockRejectedValueOnce(new Error("boom"));

            const plugin = await createPlugin({ setupCompleted: false, serverMode: "managed" });
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();

            const progress: { phase: string }[] = [];
            await plugin.startManagedServer((event: any) => progress.push(event));

            expect(progress.map((p) => p.phase)).toContain("error");
        });

        it("startManagedServer onProgress emits 'error' phase when serverManager.start rejects", async () => {
            mockInstalled.mockReturnValueOnce(INSTALLED);
            mockServerStart.mockRejectedValueOnce(new Error("port-in-use"));

            const plugin = await createPlugin({ setupCompleted: false, serverMode: "managed" });
            plugin.loadData = vi.fn().mockResolvedValue({ setupCompleted: false, serverMode: "managed" });
            await plugin.onload();

            const progress: { phase: string }[] = [];
            await plugin.startManagedServer((event: any) => progress.push(event));

            expect(progress.map((p) => p.phase)).toContain("error");
        });

        it("startManagedServer no-ops when already starting", async () => {
            let resolveEnsure!: (v: unknown) => void;
            mockEnsure.mockImplementationOnce(
                () =>
                    new Promise((r) => {
                        resolveEnsure = r;
                    }),
            );

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            // First call is in progress (blocked on ensureBinary)

            // Second call should no-op
            mockEnsure.mockResolvedValueOnce(INSTALLED);
            await plugin.startManagedServer();

            // Let the first call get past the pre-spawn scan to the blocked ensure
            await flush();

            // Unblock the first call
            resolveEnsure(INSTALLED);
            await flush();

            // ensureBinary was only called once (the first time)
            expect(mockEnsure).toHaveBeenCalledTimes(1);
        });

        it("handleServerStateChange ready repoints api to the current server URL", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            expect(stateChange).toBeDefined();

            (plugin.api.setBaseUrl as ReturnType<typeof vi.fn>).mockClear();
            stateChange("ready");

            expect(plugin.api.setBaseUrl).toHaveBeenCalled();
        });

        it("readCurrentToken returns null in managed mode when the server manager is missing", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            // Simulate a transient state where managed mode is configured but
            // the manager hasn't been constructed yet (or was torn down).
            (plugin as any).serverManager = null;
            expect((plugin as any).readCurrentToken()).toBeNull();
        });

        it("readCurrentToken returns manualToken when set", async () => {
            const plugin = await createPlugin({ serverMode: "external", manualToken: "my-manual-token" });
            await plugin.onload();
            await flush();
            expect((plugin as any).readCurrentToken()).toBe("my-manual-token");
        });

        it("handleServerStateChange ready re-reads the session token after a restart", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            expect(stateChange).toBeDefined();

            const expectedTokenPath = `${mockServerOpts.dataDir}/data/server.json`;
            const { node } = await import("../src/node");
            (node.existsSync as ReturnType<typeof vi.fn>).mockImplementation((p: unknown) => p === expectedTokenPath);
            (node.readFileSync as ReturnType<typeof vi.fn>).mockImplementation((p: unknown) =>
                p === expectedTokenPath ? JSON.stringify({ token: "fresh-token-after-restart" }) : "",
            );

            stateChange("ready");
            const setToken = (plugin.api as unknown as { setToken: ReturnType<typeof vi.fn> }).setToken;
            expect(setToken).toHaveBeenCalledWith("fresh-token-after-restart");
        });

        it("handleServerStateChange error sets lilbee-status-error class", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            stateChange("error");
            expect(plugin.statusBarEl?.classList.contains("lilbee-status-error")).toBe(true);
        });

        it("handleServerStateChange error shows STATUS_LOCKED_BY_OTHER when another vault owns the root", async () => {
            const sm = await import("../src/server-manager");
            vi.mocked(sm.readScopeOwner).mockReturnValue({
                dataDir: "/shared/vaults/other",
                pid: 999,
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            stateChange("error");

            expect(plugin.statusBarEl?.textContent).toContain("serving");
            expect(plugin.statusBarEl?.textContent).not.toContain("error");
        });

        it("refreshLockedByOtherStatus returns false when no foreign owner", async () => {
            const sm = await import("../src/server-manager");
            vi.mocked(sm.readScopeOwner).mockReturnValue(null);

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect((plugin as any).refreshLockedByOtherStatus()).toBe(false);
        });

        it("refreshLockedByOtherStatus returns false without a registry", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            (plugin as any).vaultRegistry = null;
            expect((plugin as any).refreshLockedByOtherStatus()).toBe(false);
        });

        it("refreshLockedByOtherStatus returns false when we own the root", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const sm = await import("../src/server-manager");
            const ourDataDir = (plugin as any).vaultRegistry.resolveDataDir((plugin as any).vaultId);
            vi.mocked(sm.readScopeOwner).mockReturnValue({ dataDir: ourDataDir, pid: 1 });

            expect((plugin as any).refreshLockedByOtherStatus()).toBe(false);
        });

        it("health probe shows STATUS_LOCKED_BY_OTHER and skips token notice", async () => {
            const sm = await import("../src/server-manager");
            vi.mocked(sm.readScopeOwner).mockReturnValue({
                dataDir: "/shared/vaults/other",
                pid: 999,
            });
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            // Make the health probe fail so it reaches the locked-by-other check.
            plugin.api.health = vi.fn().mockResolvedValue({ isOk: () => false, isErr: () => true });
            (plugin as any).serverEverReady = true;
            (plugin as any).healthFailureStreak = 1;
            await (plugin as any).probeServerHealth();

            expect(plugin.statusBarEl?.textContent).toContain("serving");
            expect(Notice.instances.some((n) => n.message.includes("session token"))).toBe(false);
        });

        it("handleServerStateChange ready re-renders an open lilbee Settings tab (ydt)", async () => {
            const { LilbeeSettingTab } = await import("../src/settings");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const tab = new LilbeeSettingTab(plugin.app, plugin);
            const display = vi.spyOn(tab, "render").mockImplementation(() => {});
            (plugin.app as any).setting = { activeTab: tab };

            const stateChange = mockServerOpts?.onStateChange;
            stateChange("ready");
            expect(display).toHaveBeenCalled();
        });

        it("handleServerStateChange ready does not call display when active tab is not lilbee (ydt)", async () => {
            const { PluginSettingTab } = await import("obsidian");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const otherTab = new PluginSettingTab(plugin.app, plugin as any);
            const display = vi.spyOn(otherTab, "display").mockImplementation(() => {});
            (plugin.app as any).setting = { activeTab: otherTab };

            const stateChange = mockServerOpts?.onStateChange;
            stateChange("ready");
            expect(display).not.toHaveBeenCalled();
        });

        it("refreshSettingsTab is a no-op when app.setting is undefined (ydt)", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            (plugin.app as any).setting = undefined;
            expect(() => plugin.refreshSettingsTab()).not.toThrow();
        });

        it("refreshSettingsTab is a no-op when activeTab is null (ydt)", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            (plugin.app as any).setting = { activeTab: null };
            expect(() => plugin.refreshSettingsTab()).not.toThrow();
        });

        it("sets status bar to downloading only when binary is missing", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            const statusTexts: string[] = [];
            const origUpdate = (plugin as any).updateStatusBar.bind(plugin);
            (plugin as any).updateStatusBar = (text: string, dot?: string | null) => {
                statusTexts.push(text);
                origUpdate(text, dot);
            };

            mockInstalled.mockReturnValueOnce(null);
            await (plugin as any).startManagedServer();

            expect(statusTexts.some((t) => t.includes("downloading"))).toBe(true);
        });

        it("does not set status bar to downloading when binary exists", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            const statusTexts: string[] = [];
            const origUpdate = (plugin as any).updateStatusBar.bind(plugin);
            (plugin as any).updateStatusBar = (text: string, dot?: string | null) => {
                statusTexts.push(text);
                origUpdate(text, dot);
            };

            await (plugin as any).startManagedServer();

            expect(statusTexts.some((t) => t.includes("downloading"))).toBe(false);
        });

        it("records the release, the build, and the probe of a fresh download", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockResolvedValueOnce({
                ...INSTALLED,
                release: "v0.5.1",
                variant: "cu124",
                source: "download",
                detection: GPU_DETECTION,
            });

            const plugin = await createPlugin({ serverMode: "managed" });
            const setSpy = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});
            const variantSpy = vi.spyOn(plugin as any, "setSharedLilbeeVariant").mockImplementation(() => {});
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("");
            await plugin.onload();
            await flush();

            expect(setSpy).toHaveBeenCalledWith("v0.5.1");
            expect(variantSpy).toHaveBeenCalledWith("cu124", GPU_DETECTION);
            expect(plugin.journal.entries.map((e) => e.message)).toContain(
                "gpu detection at install: CUDA 12.4 build. nvidia-smi did not run: nvidia-smi not found. " +
                    "No AMD compute device.",
            );
        });

        it("leaves the record alone when the binary was already installed", async () => {
            mockEnsure.mockResolvedValueOnce({ ...INSTALLED, source: "cache" });

            const plugin = await createPlugin({ serverMode: "managed" });
            const setSpy = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});
            const variantSpy = vi.spyOn(plugin as any, "setSharedLilbeeVariant").mockImplementation(() => {});
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.4.0");
            await plugin.onload();
            await flush();

            expect(setSpy).not.toHaveBeenCalled();
            expect(variantSpy).not.toHaveBeenCalled();
        });

        it("still starts the server when the downloaded version cannot be recorded", async () => {
            mockEnsure.mockResolvedValueOnce({ ...INSTALLED, source: "download" });

            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {
                throw new Error("EACCES");
            });
            await plugin.onload();
            await flush();

            expect(mockServerStart).toHaveBeenCalled();
            expect(plugin.journal.entries.map((e) => e.message)).toContain(
                "could not record the downloaded server version: EACCES",
            );
        });

        describe("flat pre-launcher install", () => {
            async function migrateMock() {
                const { migrateFlatBinary } = await import("../src/server-binary");
                const migrate = migrateFlatBinary as ReturnType<typeof vi.fn>;
                migrate.mockClear();
                migrate.mockResolvedValue(null);
                return migrate;
            }

            it("is moved once while settings load, before anything checks what is installed", async () => {
                const migrate = await migrateMock();
                mockInstalled.mockClear();
                const plugin = await createPlugin({ serverMode: "managed" });
                vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.4.0");
                vi.spyOn(plugin as any, "getSharedLilbeeVariant").mockReturnValue("cu124");
                await plugin.onload();
                await flush();
                plugin.isServerInstalled();

                expect(migrate).toHaveBeenCalledTimes(1);
                expect(migrate).toHaveBeenCalledWith(expect.stringMatching(/\/bin$/), "v0.4.0", "cu124");
                expect(migrate.mock.invocationCallOrder[0]).toBeLessThan(mockInstalled.mock.invocationCallOrder[0]);
            });

            it("records the release and build a probed binary was filed under", async () => {
                const migrate = await migrateMock();
                migrate.mockResolvedValue({ release: "v0.6.90b432", variant: "default" });
                const plugin = await createPlugin({ serverMode: "external" });
                vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("");
                const setVersion = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});
                const setVariant = vi.spyOn(plugin as any, "setSharedLilbeeVariant").mockImplementation(() => {});

                await plugin.loadSettings();

                expect(setVersion).toHaveBeenCalledWith("v0.6.90b432");
                expect(setVariant).toHaveBeenCalledWith("default", null);
            });

            it("leaves an existing record alone when the recorded version drove the move", async () => {
                const migrate = await migrateMock();
                migrate.mockResolvedValue({ release: "v0.4.0", variant: "cu124" });
                const plugin = await createPlugin({ serverMode: "external" });
                vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.4.0");
                const setVersion = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});

                await plugin.loadSettings();

                expect(setVersion).not.toHaveBeenCalled();
            });

            it("still loads when the move fails, and journals why", async () => {
                const migrate = await migrateMock();
                migrate.mockRejectedValue(new Error("EPERM"));
                const plugin = await createPlugin({ serverMode: "external" });

                await plugin.loadSettings();

                expect(plugin.vaultRegistry).not.toBeNull();
                expect(plugin.journal.entries.map((e) => e.message)).toContain(
                    "could not move the installed server into the release layout: EPERM",
                );
            });
        });

        it("shows the release lookup phase before the first progress event when nothing is installed", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 128, total: 256 });
                return { ...INSTALLED, source: "download" };
            });
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const statusTexts: string[] = [];
            const origUpdate = (plugin as any).updateStatusBar.bind(plugin);
            (plugin as any).updateStatusBar = (text: string, dot?: string | null) => {
                statusTexts.push(text);
                origUpdate(text, dot);
            };
            const messages: string[] = [];

            await plugin.startManagedServer((event: any) => messages.push(event.message));

            const fetching = statusTexts.indexOf(`lilbee: ${MESSAGES.STATUS_FETCHING_RELEASE}`);
            const progress = statusTexts.indexOf(MESSAGES.STATUS_DOWNLOADING_PERCENT(50));
            expect(fetching).toBeGreaterThan(statusTexts.indexOf(MESSAGES.STATUS_DOWNLOADING));
            expect(progress).toBeGreaterThan(fetching);
            expect(messages.indexOf(MESSAGES.STATUS_FETCHING_RELEASE)).toBeLessThan(
                messages.findIndex((m) => m.startsWith("Downloading... 50%")),
            );
        });

        it("shows the bare download phase for the zero-byte event that opens the transfer", async () => {
            mockInstalled.mockReturnValue(null);
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 0, total: 256 });
                onProgress?.({ done: 128, total: 256 });
                return { ...INSTALLED, source: "download" };
            });
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const statusTexts: string[] = [];
            const origUpdate = (plugin as any).updateStatusBar.bind(plugin);
            (plugin as any).updateStatusBar = (text: string, dot?: string | null) => {
                statusTexts.push(text);
                origUpdate(text, dot);
            };
            const events: Array<{ message: string; percent?: number }> = [];

            await plugin.startManagedServer((event: any) => events.push(event));

            const bare = statusTexts.indexOf(`lilbee: ${MESSAGES.STATUS_DOWNLOAD_STARTING}`);
            expect(bare).toBeGreaterThan(statusTexts.indexOf(`lilbee: ${MESSAGES.STATUS_FETCHING_RELEASE}`));
            expect(statusTexts.indexOf(MESSAGES.STATUS_DOWNLOADING_PERCENT(50))).toBeGreaterThan(bare);
            expect(statusTexts).not.toContain(MESSAGES.STATUS_DOWNLOADING_PERCENT(0));
            expect(events).toContainEqual({
                phase: "downloading",
                message: MESSAGES.STATUS_DOWNLOAD_STARTING,
                percent: undefined,
            });
            expect(events.some((e) => e.message.startsWith("Downloading... 0%"))).toBe(false);
        });

        it("skips the release lookup phase when a binary is installed", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const messages: string[] = [];

            await plugin.startManagedServer((event: any) => messages.push(event.message));

            expect(messages).not.toContain(MESSAGES.STATUS_FETCHING_RELEASE);
        });

        it("does not create serverManager when ensureBinary fails", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            mockEnsure.mockRejectedValueOnce(new Error("fail"));
            await plugin.onload();
            await flush();

            expect(plugin.serverManager).toBeNull();
            expect(mockServerStart).not.toHaveBeenCalled();
        });

        it("sets status bar to error when ensureBinary fails", async () => {
            mockEnsure.mockRejectedValueOnce(new Error("fail"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect((plugin as any).statusBarEl?.textContent).toContain("error");
        });

        it("sets status bar to error and clears status classes when serverManager.start fails", async () => {
            mockServerStart.mockRejectedValueOnce(new Error("crash"));

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const el = (plugin as any).statusBarEl!;
            expect(el.textContent).toContain("error");
            expect(el.classList.contains("lilbee-status-starting")).toBe(false);
            expect(el.classList.contains("lilbee-status-ready")).toBe(false);
            expect(el.classList.contains("lilbee-status-downloading")).toBe(false);
        });

        it("take-over prompt resolves the owner name from the registry", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const registry = (plugin as any).vaultRegistry;
            vi.spyOn(registry, "list").mockReturnValue([
                {
                    id: "other",
                    displayName: "vault-new",
                    dataDir: "/shared/vaults/other",
                    obsidianVaultPath: "/path/to/other",
                    addedAt: 0,
                    lastActiveAt: 0,
                },
            ]);
            vi.spyOn(registry, "resolveDataDir").mockImplementation((id) =>
                id === "other" ? "/shared/vaults/other" : registry.resolveDataDir(id),
            );

            const name = await (plugin as any).resolveOwnerName("/shared/vaults/other");
            expect(name).toBe("vault-new");
        });

        it("take-over prompt falls back to 'another vault' when unregistered", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const name = await (plugin as any).resolveOwnerName("/shared/vaults/unknown");
            expect(name).toBe("another vault");
        });

        it("take-over prompt waits for a lagging registry heartbeat instead of 'another vault'", async () => {
            const sm = await import("../src/server-manager");
            vi.mocked(sm.readScopeOwner).mockReturnValue({
                dataDir: "/shared/vaults/other",
                pid: 1234,
            });
            mockConfirmModalResult = false;

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const entry = {
                id: "other",
                displayName: "vault-new",
                dataDir: "/shared/vaults/other",
                obsidianVaultPath: "/path/to/other",
                addedAt: 0,
                lastActiveAt: 0,
            };
            const registry = (plugin as any).vaultRegistry;
            let calls = 0;
            vi.spyOn(registry, "list").mockImplementation(() => (++calls === 1 ? [] : [entry]));
            vi.spyOn(registry, "resolveDataDir").mockImplementation((id: string) =>
                id === "other" ? "/shared/vaults/other" : "/shared/vaults/mine",
            );

            await (plugin as any).negotiateTakeOver(
                (plugin as any).vaultRegistry,
                undefined,
                true,
                "/shared/vaults/other",
            );

            const el = (plugin as any).statusBarEl!;
            expect(el.textContent).toContain("vault-new");
            expect(el.textContent).not.toContain("another vault");
        });

        it("take-over prompt shows STATUS_LOCKED_BY_OTHER while waiting, not 'error'", async () => {
            const sm = await import("../src/server-manager");
            vi.mocked(sm.readScopeOwner).mockReturnValue({
                dataDir: "/shared/vaults/other",
                pid: 1234,
            });
            mockConfirmModalResult = false;

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const registry = (plugin as any).vaultRegistry;
            vi.spyOn(registry, "list").mockReturnValue([
                {
                    id: "other",
                    displayName: "vault-new",
                    dataDir: "/shared/vaults/other",
                    obsidianVaultPath: "/path/to/other",
                    addedAt: 0,
                    lastActiveAt: 0,
                },
            ]);
            vi.spyOn(registry, "resolveDataDir").mockImplementation((id) =>
                id === "other" ? "/shared/vaults/other" : registry.resolveDataDir(id),
            );

            await (plugin as any).negotiateTakeOver(
                (plugin as any).vaultRegistry,
                undefined,
                true,
                "/shared/vaults/other",
            );

            const el = (plugin as any).statusBarEl!;
            expect(el.textContent).toContain("serving");
            expect(el.textContent).not.toContain("error");
        });
    });

    describe("saveSettings mode switching", () => {
        it("managed → external: stops server and nulls managers", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            expect(plugin.serverManager).not.toBeNull();

            plugin.settings.serverMode = "external";
            await plugin.saveSettings();

            expect(mockServerStop).toHaveBeenCalled();
            expect(plugin.serverManager).toBeNull();
        });

        it("external → managed: starts managed server", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            expect(plugin.serverManager).toBeNull();
            mockEnsure.mockClear();

            plugin.settings.serverMode = "managed";
            await plugin.saveSettings();

            // startManagedServer is called via void (fire-and-forget)
            await new Promise((r) => setTimeout(r, 0));

            expect(mockEnsure).toHaveBeenCalled();
        });

        it("2rf: managed → external sets status to 'connecting...', not 'stopped'", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            plugin.settings.serverMode = "external";
            await plugin.saveSettings();
            await flush();

            const text = (plugin as any).statusBarEl?.textContent ?? "";
            expect(text).toContain("connecting");
            expect(text).not.toContain("stopped");
        });

        it("2rf: handleServerStateChange STOPPED is ignored in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            const stateChange = mockServerOpts?.onStateChange;
            // First land READY in managed mode so status starts at "ready"
            stateChange("ready");
            // Switch to external — status should reflect external readiness
            plugin.settings.serverMode = "external";
            await plugin.saveSettings();
            await flush();
            // The managed child fires STOPPED on its way out; that callback
            // must NOT repaint the status as stopped now that we're external.
            stateChange("stopped");

            const text = (plugin as any).statusBarEl?.textContent ?? "";
            expect(text).not.toContain("stopped");
            expect(text).toContain("connecting");
        });
    });

    describe("cancelSync()", () => {
        it("aborts the sync controller and nulls it", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.syncController = new AbortController();
            const abortSpy = vi.spyOn(plugin.syncController, "abort");

            plugin.cancelSync();

            expect(abortSpy).toHaveBeenCalled();
            expect(plugin.syncController).toBeNull();
        });

        it("no-ops when syncController is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.syncController = null;

            expect(() => plugin.cancelSync()).not.toThrow();
        });
    });

    describe("AbortError handling", () => {
        it("runAdd shows 'add cancelled' on AbortError", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            const abortError = new Error("Aborted");
            abortError.name = "AbortError";
            plugin.api.uploadFiles = vi.fn().mockImplementation(async function* () {
                throw abortError;
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(Notice.instances.some((n) => n.message === MESSAGES.STATUS_ADD_CANCELLED)).toBe(true);
        });

        it("triggerSync shows 'sync cancelled' on AbortError", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const abortError = new Error("Aborted");
            abortError.name = "AbortError";
            plugin.api.syncStream = vi.fn().mockImplementation(async function* () {
                throw abortError;
            });

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message.includes("sync cancelled"))).toBe(true);
        });

        it("triggerSync surfaces session-token-invalid notice when the sync stream hits a stale token", async () => {
            const { SessionTokenError } = await import("../src/api");
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.syncStream = vi.fn().mockImplementation(async function* () {
                throw new SessionTokenError(401, "Missing or invalid bearer token");
            });

            await plugin.triggerSync();

            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_SESSION_TOKEN_INVALID)).toBe(true);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("runAdd cancels task in queue on AbortError", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";

            const abortError = new Error("Aborted");
            abortError.name = "AbortError";
            plugin.api.uploadFiles = vi.fn().mockImplementation(async function* () {
                throw abortError;
            });

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            const cancelled = plugin.taskQueue.completed.find((t) => t.status === "cancelled");
            expect(cancelled).toBeDefined();
        });

        it("triggerSync cancels task in queue on AbortError", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const abortError = new Error("Aborted");
            abortError.name = "AbortError";
            plugin.api.syncStream = vi.fn().mockImplementation(async function* () {
                throw abortError;
            });

            await plugin.triggerSync();

            const cancelled = plugin.taskQueue.completed.find((t) => t.status === "cancelled");
            expect(cancelled).toBeDefined();
        });
    });

    describe("recovery from failed adds", () => {
        it("runAdd surfaces the session-token-invalid notice and fails the task on SessionTokenError", async () => {
            const { SessionTokenError } = await import("../src/api");
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            const { node } = await import("../src/node");
            (node.readFileSync as ReturnType<typeof vi.fn>).mockReturnValueOnce(Buffer.from("x"));

            // External mode uploads bytes, so the token error comes off the upload stream.
            plugin.api.uploadFiles = vi.fn().mockImplementation(async function* () {
                throw new SessionTokenError(401, "stale");
            });

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(Notice.instances.some((n) => n.message === MESSAGES.NOTICE_SESSION_TOKEN_INVALID)).toBe(true);
            const failed = plugin.taskQueue.completed.find((t) => t.status === "failed");
            expect(failed).toBeDefined();
            expect(failed?.error).toBe(MESSAGES.NOTICE_SESSION_TOKEN_INVALID);
        });

        it("skips the reindex-confirm prompt when retrying a file whose previous add just failed", async () => {
            const { StreamIdleError } = await import("../src/utils/idle");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            // First attempt: stream goes idle mid-ingest. Server has partial
            // chunks, so listDocuments would normally match and prompt the
            // user with a reindex-confirm on retry.
            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "doc.pdf", chunk_count: 42, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });
            plugin.api.addFiles = vi.fn().mockImplementation(async function* () {
                throw new StreamIdleError(1);
            });
            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);

            // Second attempt for the SAME path: ConfirmModal must NOT open —
            // the retry path skips it so the user can just try again.
            mockConfirm.mockClear();
            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            expect(mockConfirm).not.toHaveBeenCalled();
            expect(plugin.api.addFiles).toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it("addToLilbee retry after a failed add also skips the reindex-confirm prompt", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            (plugin as any).getVaultBasePath = () => "/vault";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "test.md", chunk_count: 3, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });
            plugin.api.uploadFiles = vi.fn().mockImplementation(async function* () {
                throw new Error("boom");
            });
            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);

            mockConfirm.mockClear();
            async function* noEvents() {}
            plugin.api.uploadFiles = vi.fn().mockReturnValue(noEvents());

            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));

            expect(mockConfirm).not.toHaveBeenCalled();
            expect(plugin.api.uploadFiles).toHaveBeenCalled();
            mockConfirm.mockRestore();
        });

        it("clears the retry marker after a successful add so future adds prompt normally again", async () => {
            const { StreamIdleError } = await import("../src/utils/idle");
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";

            plugin.api.listDocuments = vi.fn().mockResolvedValue({
                documents: [{ filename: "doc.pdf", chunk_count: 5, ingested_at: "2026-01-01" }],
                total: 1,
                limit: 1,
                offset: 0,
            });

            // Fail, then succeed, then a third add with the same partial
            // state on server — the third add should show the confirm again
            // because the retry marker was consumed by the successful add.
            plugin.api.addFiles = vi.fn().mockImplementation(async function* () {
                throw new StreamIdleError(1);
            });
            const mockConfirm = vi.spyOn(await import("../src/views/confirm-modal"), "ConfirmModal");

            await plugin.addExternalFiles(["/home/user/doc.pdf"]);

            mockConfirm.mockClear();
            async function* noEvents() {}
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            expect(mockConfirm).not.toHaveBeenCalled();

            // Third add — successful completion cleared the retry marker, so
            // the reindex-confirm prompt is back in play.
            mockConfirm.mockClear();
            plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());
            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            expect(mockConfirm).toHaveBeenCalled();

            mockConfirm.mockRestore();
        });
    });

    describe("onunload with serverManager", () => {
        it("calls serverManager.killChildSync on unload, not the async stop", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            mockServerKillChildSync.mockClear();
            plugin.onunload();

            expect(mockServerKillChildSync).toHaveBeenCalled();
            expect(mockServerStop).not.toHaveBeenCalled();
        });
    });

    describe("external mode status bar label", () => {
        it("shows 'connecting...' in external mode after onload", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            expect((plugin as any).statusBarEl?.textContent).toBe("lilbee: connecting...");
        });

        it("does not show [external] in managed mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            expect((plugin as any).statusBarEl?.textContent).not.toContain("[external]");
        });
    });

    describe("checkForUpdate", () => {
        it("returns available: true when update exists", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({
                tag: "v0.2.0",
                url: "https://example.com",
                variant: "default",
                detection: GPU_DETECTION,
            });
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(true);

            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
            await plugin.onload();
            await flush();

            const result = await plugin.checkForUpdate();
            expect(result.available).toBe(true);
            expect(result.release?.tag).toBe("v0.2.0");
        });

        it("returns available: false when up to date", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({
                tag: "v0.1.0",
                url: "https://example.com",
                variant: "default",
                detection: GPU_DETECTION,
            });
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(false);

            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
            await plugin.onload();
            await flush();

            const result = await plugin.checkForUpdate();
            expect(result.available).toBe(false);
        });

        it("returns available: true when the installed build variant differs from the detected one", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({
                tag: "v0.1.0",
                url: "https://example.com",
                variant: "cu125",
                detection: GPU_DETECTION,
                size: 100,
            });
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(false); // same version

            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
            vi.spyOn(plugin as any, "getSharedLilbeeVariant").mockReturnValue("default");
            await plugin.onload();
            await flush();

            const result = await plugin.checkForUpdate();
            expect(result.available).toBe(true);
            expect(result.release?.variant).toBe("cu125");
        });

        it("journals which build the probe chose and why, at every update check", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({
                tag: "v0.1.0",
                assetUrl: "https://example.com",
                variant: "default",
                detection: GPU_DETECTION,
                sizeBytes: 100,
            });
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(false);

            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            await plugin.checkForUpdate();

            expect(plugin.journal.entries.map((e) => e.message)).toContain(
                "gpu detection at update check: default build. nvidia-smi did not run: nvidia-smi not found. " +
                    "No AMD compute device.",
            );
        });

        it("returns available: false when version and known variant both match", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({
                tag: "v0.1.0",
                url: "https://example.com",
                variant: "cu125",
                detection: GPU_DETECTION,
                size: 100,
            });
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(false);

            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin as any, "getSharedLilbeeVersion").mockReturnValue("v0.1.0");
            vi.spyOn(plugin as any, "getSharedLilbeeVariant").mockReturnValue("cu125");
            await plugin.onload();
            await flush();

            const result = await plugin.checkForUpdate();
            expect(result.available).toBe(false);
        });
    });

    describe("release queries go through the adapter, never GitHub directly", () => {
        const RELEASE = {
            tag: "v0.2.0",
            url: "u",
            variant: "default",
            detection: GPU_DETECTION,
            size: 1,
            digest: null,
        };
        let fetchSpy: ReturnType<typeof vi.fn>;

        beforeEach(() => {
            fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 599, json: async () => ({}) });
            vi.stubGlobal("fetch", fetchSpy);
        });

        afterEach(() => {
            vi.unstubAllGlobals();
        });

        /** Every URL the renderer's fetch saw; the release APIs must not be among them. */
        const fetchedGithub = () => fetchSpy.mock.calls.some(([url]) => String(url).includes("github"));

        it("checkForUpdate asks the adapter", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue(RELEASE);
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(true);
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();

            const result = await plugin.checkForUpdate();

            expect(result.release).toBe(RELEASE);
            expect(getLatestRelease).toHaveBeenCalledWith(plugin.settings.includeDevBuilds);
            expect(fetchedGithub()).toBe(false);
        });

        it("the once-per-plugin-version auto-update asks the adapter", async () => {
            const { getLatestRelease, checkForUpdate } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue(RELEASE);
            (checkForUpdate as ReturnType<typeof vi.fn>).mockReturnValue(true);
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                lilbeeVersion: "v0.1.0",
                lilbeeVariant: "",
                hfToken: "",
                lastUpdateCheckPluginVersion: "",
                serverAutoUpdate: true,
            });
            vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
            const plugin = await createPlugin({ serverMode: "managed" });
            const update = vi.spyOn(plugin, "updateServer").mockResolvedValue(undefined);
            await plugin.onload();
            await flush();

            expect(getLatestRelease).toHaveBeenCalled();
            expect(update).toHaveBeenCalledWith(RELEASE);
            expect(fetchedGithub()).toBe(false);
        });

        it("the external-server-outdated warning asks the adapter", async () => {
            const { ok } = await import("../src/result");
            const { getLatestRelease } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue({ ...RELEASE, tag: "v0.6.74" });
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue(ok({ status: "ok", version: "0.6.60" }));
            await plugin.onload();
            await flush();

            expect(getLatestRelease).toHaveBeenCalled();
            expect(Notice.instances.some((n) => n.message.includes("behind the latest release"))).toBe(true);
            expect(fetchedGithub()).toBe(false);
        });
    });

    describe("external server outdated warning", () => {
        const RELEASE = {
            tag: "v0.6.74",
            url: "u",
            variant: "default",
            detection: GPU_DETECTION,
            size: 1,
            digest: null,
        };

        async function setupExternal(version: string, release: unknown = RELEASE) {
            const { ok } = await import("../src/result");
            const { getLatestRelease } = await import("../src/server-binary");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockResolvedValue(release);
            const plugin = await createPlugin({ serverMode: "external" });
            plugin.api.health = vi.fn().mockResolvedValue(ok({ status: "ok", version }));
            return plugin;
        }

        it("shows a dismissible notice on launch when the server is behind the latest release", async () => {
            const plugin = await setupExternal("0.6.60");
            await plugin.onload();
            await flush();

            const notice = Notice.instances.find((n) => n.message.includes("behind the latest release"));
            expect(notice?.message).toBe(MESSAGES.NOTICE_EXTERNAL_SERVER_OUTDATED("0.6.60", "0.6.74"));
            // permanent → stays until the user dismisses it
            expect(notice?.duration).toBe(0);
        });

        it("stays quiet when the server already runs the latest release", async () => {
            const plugin = await setupExternal("0.6.74");
            await (plugin as any).warnExternalServerOutdated();
            expect(Notice.instances.some((n) => n.message.includes("behind the latest release"))).toBe(false);
        });

        it("stays quiet when the server runs a build newer than the latest release", async () => {
            const plugin = await setupExternal("0.6.90b420.dev722");
            await (plugin as any).warnExternalServerOutdated();
            expect(Notice.instances.some((n) => n.message.includes("behind the latest release"))).toBe(false);
        });

        it("stays quiet when the server is unreachable", async () => {
            const plugin = await setupExternal("0.6.60");
            plugin.api.health = vi.fn().mockResolvedValue(err(new Error("down")));
            await (plugin as any).warnExternalServerOutdated();

            plugin.api.health = vi.fn().mockRejectedValue(new Error("thrown"));
            await (plugin as any).warnExternalServerOutdated();

            expect(Notice.instances.some((n) => n.message.includes("behind the latest release"))).toBe(false);
        });

        it("stays quiet when the release lookup fails or reports no tag", async () => {
            const { getLatestRelease } = await import("../src/server-binary");
            const plugin = await setupExternal("0.6.60");
            (getLatestRelease as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
            await (plugin as any).warnExternalServerOutdated();

            const bare = await setupExternal("0.6.60", { ...RELEASE, tag: "v" });
            await (bare as any).warnExternalServerOutdated();

            expect(Notice.instances.some((n) => n.message.includes("behind the latest release"))).toBe(false);
        });

        it("does not run in managed mode", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const warn = vi.spyOn(plugin as any, "warnExternalServerOutdated");
            await plugin.onload();
            await flush();
            expect(warn).not.toHaveBeenCalled();
        });
    });

    describe("automatic server update on plugin update", () => {
        afterEach(() => {
            vi.restoreAllMocks();
        });

        const RELEASE = {
            tag: "v0.2.0",
            url: "u",
            variant: "default",
            detection: GPU_DETECTION,
            size: 1,
            digest: null,
        };

        const seedSharedConfig = (lastChecked: string) => {
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                lilbeeVersion: "v0.1.0",
                lilbeeVariant: "",
                hfToken: "",
                lastUpdateCheckPluginVersion: lastChecked,
                serverAutoUpdate: true,
            });
            return vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
        };

        it("installs a newer server binary on first load of a new plugin version", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const check = vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: RELEASE });
            const update = vi.spyOn(plugin, "updateServer").mockResolvedValue(undefined);
            const save = seedSharedConfig("");
            await plugin.onload();
            await flush();

            expect(check).toHaveBeenCalled();
            expect(update.mock.calls[0][0]).toBe(RELEASE);
            expect(save).toHaveBeenCalledWith(
                expect.objectContaining({ lastUpdateCheckPluginVersion: plugin.manifest.version }),
            );
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATED(RELEASE.tag));
        });

        it("names the build, not the version, when the update is a build switch", async () => {
            const rocm = { ...RELEASE, tag: "v0.1.0", variant: "rocm" as const };
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: rocm });
            vi.spyOn(plugin, "updateServer").mockResolvedValue(undefined);
            vi.spyOn(plugin as any, "getSharedLilbeeVariant").mockReturnValue("default");
            seedSharedConfig("");
            await plugin.onload();
            await flush();

            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain(MESSAGES.NOTICE_SERVER_SWITCHING_BUILD("ROCm"));
            expect(messages).toContain(MESSAGES.NOTICE_SERVER_SWITCHED_BUILD("ROCm"));
            expect(messages).not.toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATED(rocm.tag));
        });

        it("names the version when the build is unchanged", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: RELEASE });
            vi.spyOn(plugin, "updateServer").mockResolvedValue(undefined);
            vi.spyOn(plugin as any, "getSharedLilbeeVariant").mockReturnValue("default");
            seedSharedConfig("");
            await plugin.onload();
            await flush();

            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATED(RELEASE.tag));
        });

        it("stays quiet when the plugin unloads while the automatic update downloads", async () => {
            const { DownloadCanceledError } = await import("../src/server-binary");
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: RELEASE });
            let cancel!: () => void;
            vi.spyOn(plugin, "updateServer").mockImplementation(
                () => new Promise((_, reject) => (cancel = () => reject(new DownloadCanceledError()))),
            );
            seedSharedConfig("");
            await plugin.onload();
            await flush();

            plugin.onunload();
            cancel();
            await flush();

            expect(Notice.instances.map((n) => n.message)).not.toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATE_FAILED);
        });

        it("skips the check when this plugin version already checked", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const check = vi.spyOn(plugin, "checkForUpdate");
            seedSharedConfig(plugin.manifest.version);
            await plugin.onload();
            await flush();

            expect(check).not.toHaveBeenCalled();
        });

        it("stamps the version without updating when already on the latest release", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: false });
            const update = vi.spyOn(plugin, "updateServer");
            const save = seedSharedConfig("");
            await plugin.onload();
            await flush();

            expect(update).not.toHaveBeenCalled();
            expect(save).toHaveBeenCalledWith(
                expect.objectContaining({ lastUpdateCheckPluginVersion: plugin.manifest.version }),
            );
        });

        it("leaves the version unstamped when the check fails, so the next load retries", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockRejectedValue(new Error("offline"));
            const save = seedSharedConfig("");
            await plugin.onload();
            await flush();

            expect(save).not.toHaveBeenCalled();
        });

        it("shows a failure notice when the automatic update errors", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: RELEASE });
            vi.spyOn(plugin, "updateServer").mockRejectedValue(new Error("disk full"));
            seedSharedConfig("");
            await plugin.onload();
            await flush();

            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATE_FAILED);
        });

        it("names the running update, not a failure, when another release is already updating", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const check = vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: false });
            seedSharedConfig("");
            await plugin.onload();
            await flush();
            let finishOther!: (v: unknown) => void;
            mockEnsure.mockClear();
            mockEnsure.mockImplementationOnce(() => new Promise((r) => (finishOther = r)));
            const other = plugin.updateServer({ ...RELEASE, tag: "v0.1.5" } as any);
            await flush();
            check.mockResolvedValue({ available: true, release: RELEASE });
            Notice.clear();

            await (plugin as any).autoUpdateServerBinary();

            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain(MESSAGES.NOTICE_SERVER_UPDATE_BUSY("v0.1.5"));
            expect(messages).not.toContain(MESSAGES.NOTICE_SERVER_AUTO_UPDATE_FAILED);
            expect(mockEnsure).toHaveBeenCalledTimes(1);
            finishOther(INSTALLED);
            await other;
        });

        it("does not check in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            const check = vi.spyOn(plugin, "checkForUpdate");
            await plugin.onload();
            await flush();

            expect(check).not.toHaveBeenCalled();
        });

        it("does not check when managed startup does not reach the started state", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            vi.spyOn(plugin, "ensureManagedConsentThenStart").mockResolvedValue({ kind: SETUP_OUTCOME.CANCELED });
            const check = vi.spyOn(plugin, "checkForUpdate");
            await plugin.onload();
            await flush();

            expect(check).not.toHaveBeenCalled();
        });

        it("bails when no vault registry exists", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const check = vi.spyOn(plugin, "checkForUpdate");
            (plugin as any).vaultRegistry = null;
            await (plugin as any).autoUpdateServerBinary();

            expect(check).not.toHaveBeenCalled();
        });

        const offConfig = (reminder: boolean) => ({
            lilbeeVersion: "v0.1.0",
            lilbeeVariant: "" as const,
            hfToken: "",
            lastUpdateCheckPluginVersion: "",
            serverAutoUpdate: false,
            serverUninstalled: false,
            serverUpdateReminder: reminder,
        });
        const newer = {
            tag: "v9.9.9",
            variant: "default" as const,
            assetUrl: "https://example.test/lilbee",
            sizeBytes: 1,
            digest: "",
            detection: { nvidia: { status: "skipped" }, amd: { status: "skipped" }, detectedAt: "" },
        };
        const updateLabels = (plugin: { addRibbonIcon: unknown }) =>
            (plugin.addRibbonIcon as ReturnType<typeof vi.fn>).mock.calls
                .map((c) => c[1] as string)
                .filter((label) => label.startsWith("lilbee server v"));

        it("with automatic updates off, a newer release shows the ribbon icon and the reminder", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: newer as any });
            const update = vi.spyOn(plugin, "updateServer").mockResolvedValue();
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(true));
            mockUpdateModal.mockClear();
            mockUpdateModalOpen.mockClear();

            await (plugin as any).autoUpdateServerBinary();

            expect(update).not.toHaveBeenCalled();
            const ribbon = (plugin.addRibbonIcon as ReturnType<typeof vi.fn>).mock.calls.find(
                (c) => c[1] === MESSAGES.LABEL_RIBBON_UPDATE_AVAILABLE("v9.9.9"),
            );
            expect(ribbon?.[0]).toBe("arrow-up-circle");
            expect(mockUpdateModal).toHaveBeenCalledWith(plugin.app, newer, null, expect.any(Object));
            expect(mockUpdateModalOpen).toHaveBeenCalledTimes(1);
            expect(plugin.journal.entries.map((e) => e.message)).toContain(
                "automatic server update skipped: turned off in settings",
            );
        });

        it("opens the reminder only once the layout is ready", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: newer as any });
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(true));
            let ready: (() => void) | null = null;
            (plugin.app.workspace.onLayoutReady as ReturnType<typeof vi.fn>).mockImplementation((cb: () => void) => {
                ready = cb;
            });
            mockUpdateModalOpen.mockClear();

            await (plugin as any).autoUpdateServerBinary();
            expect(mockUpdateModalOpen).not.toHaveBeenCalled();
            ready!();
            expect(mockUpdateModalOpen).toHaveBeenCalledTimes(1);
        });

        it("names the build in the reminder when the detected build differs from the installed one", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({
                available: true,
                release: { ...newer, variant: "cu125" } as any,
            });
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...offConfig(true),
                lilbeeVariant: "default",
            });
            mockUpdateModal.mockClear();

            await (plugin as any).autoUpdateServerBinary();

            expect(mockUpdateModal.mock.calls[0][2]).toBe(MESSAGES.LABEL_SERVER_BUILD("cu125"));
        });

        it("keeps the ribbon icon but skips the modal when the reminder is turned off", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: newer as any });
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(false));
            mockUpdateModalOpen.mockClear();

            await (plugin as any).autoUpdateServerBinary();

            expect(updateLabels(plugin)).toEqual([MESSAGES.LABEL_RIBBON_UPDATE_AVAILABLE("v9.9.9")]);
            expect(mockUpdateModalOpen).not.toHaveBeenCalled();
        });

        it("shows nothing when the server is current or the check fails", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(true));
            mockUpdateModalOpen.mockClear();

            vi.spyOn(plugin, "checkForUpdate").mockResolvedValueOnce({ available: false });
            await (plugin as any).autoUpdateServerBinary();
            vi.spyOn(plugin, "checkForUpdate").mockRejectedValueOnce(new Error("offline"));
            await (plugin as any).autoUpdateServerBinary();

            expect(updateLabels(plugin)).toEqual([]);
            expect(mockUpdateModalOpen).not.toHaveBeenCalled();
        });

        it("a second newer release updates the icon label; an install removes the icon", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(false));
            vi.spyOn(plugin, "checkForUpdate")
                .mockResolvedValueOnce({ available: true, release: newer as any })
                .mockResolvedValueOnce({ available: true, release: { ...newer, tag: "v9.9.10" } as any });

            await (plugin as any).autoUpdateServerBinary();
            await (plugin as any).autoUpdateServerBinary();

            expect(updateLabels(plugin)).toEqual([MESSAGES.LABEL_RIBBON_UPDATE_AVAILABLE("v9.9.9")]);
            const icon = (plugin as any).updateRibbonIconEl as MockElement;
            expect(icon.getAttribute("aria-label")).toBe(MESSAGES.LABEL_RIBBON_UPDATE_AVAILABLE("v9.9.10"));
            const remove = vi.spyOn(icon, "remove");
            (plugin as any).clearUpdateIndicator();
            expect(remove).toHaveBeenCalledTimes(1);
            expect((plugin as any).updateRibbonIconEl).toBeNull();
        });

        it("the ribbon icon and the modal open the update settings", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue(offConfig(true));
            vi.spyOn(plugin, "checkForUpdate").mockResolvedValue({ available: true, release: newer as any });
            const open = vi.spyOn(plugin, "openPluginSettings").mockImplementation(() => {});
            const scroll = vi.fn();
            (plugin as any).settingTab = { scrollToServerUpdate: scroll };
            const setReminder = vi.spyOn(plugin, "setServerUpdateReminder").mockImplementation(() => {});
            mockUpdateModal.mockClear();

            await (plugin as any).autoUpdateServerBinary();
            ((plugin as any).updateRibbonIconEl as MockElement).trigger("click");
            const actions = mockUpdateModal.mock.calls[0][3] as { openSettings: () => void; stopReminding: () => void };
            actions.openSettings();
            actions.stopReminding();

            expect(open).toHaveBeenCalledTimes(2);
            expect(scroll).toHaveBeenCalledTimes(2);
            expect(setReminder).toHaveBeenCalledWith(false);
        });
    });

    describe("post-start CUDA build cross-check", () => {
        const DEFAULT_BUILD = MESSAGES.LABEL_SERVER_BUILD("default");

        /** A device the server's GPU report names. */
        const device = (name: string) => ({
            index: 0,
            backend: "Vulkan",
            label: "Vulkan0",
            name,
            total_bytes: 1,
            free_bytes: 1,
        });

        const reportOf = (names: string[]) =>
            ok({
                gpus: names.map(device),
                roles: [],
                unplaceable: [],
                manual: false,
                spec_json: null,
                rejected_spec_json: null,
            });

        /** The shared config a cross-check reads: the update check is already stamped for this version. */
        const seedConfig = (overrides: Record<string, unknown> = {}) => {
            vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                ...DEFAULT_SHARED_CONFIG,
                lilbeeVariant: "default",
                lastUpdateCheckPluginVersion: "0.1.0",
                ...overrides,
            });
            return vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
        };

        const startWith = async (placement: ReturnType<typeof vi.fn>, overrides: Record<string, unknown> = {}) => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const save = seedConfig(overrides);
            plugin.api.placement = placement;
            await plugin.onload();
            await flush();
            return { plugin, save, placement };
        };

        const offerNotice = () =>
            Notice.instances.find((n) => n.message === MESSAGES.NOTICE_CUDA_BUILD_AVAILABLE(DEFAULT_BUILD));

        it("offers the CUDA build when the default build runs on a host reporting an NVIDIA device", async () => {
            const { save } = await startWith(vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"])));

            expect(offerNotice()).toBeDefined();
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("stays silent when a CUDA build is already installed", async () => {
            const { save, placement } = await startWith(
                vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"])),
                { lilbeeVariant: "cu124" },
            );

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        /** A recorded probe, as the shared config stores it beside the installed build. */
        const detection = (nvidia: Record<string, unknown>) => ({
            nvidia,
            amd: { status: "missing" },
            detectedAt: "2026-01-01T00:00:00.000Z",
        });

        const nvidiaReport = () => vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"]));

        it("stays silent when the probe read a CUDA version below the build floor", async () => {
            const { save, placement } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "detected", cudaCeiling: 1108 }),
            });

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        // Windows ships no CUDA 12.1 build, so the launcher answers a 12.1 driver with the
        // default build. The ceiling clears the floor and the default build is still correct.
        it("stays silent when the probe read a CUDA version the host has no build for", async () => {
            const { save, placement } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "detected", cudaCeiling: 1201 }),
            });

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("stays silent when lilbee ships one build for the platform", async () => {
            const { placement } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "skipped" }),
            });

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
        });

        it("offers when nvidia-smi did not run", async () => {
            const { save } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "missing", error: "nvidia-smi not found" }),
            });

            expect(offerNotice()).toBeDefined();
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("offers when a sandbox hides nvidia-smi", async () => {
            const { save } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "sandboxed" }),
            });

            expect(offerNotice()).toBeDefined();
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("offers when nvidia-smi named no CUDA version", async () => {
            const { save } = await startWith(nvidiaReport(), {
                lilbeeDetection: detection({ status: "unreadable" }),
            });

            expect(offerNotice()).toBeDefined();
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("offers when the install recorded no probe at all", async () => {
            const { save } = await startWith(nvidiaReport(), { lilbeeDetection: null });

            expect(offerNotice()).toBeDefined();
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("re-arms the offer when the same default build is reinstalled", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const save = seedConfig({ cudaBuildOffered: true });
            await plugin.onload();
            await flush();
            save.mockClear();

            plugin.setSharedLilbeeVariant("default", null);

            expect(save).toHaveBeenCalledWith(
                expect.objectContaining({ lilbeeVariant: "default", cudaBuildOffered: false }),
            );
        });

        it("stays silent when the server reports no NVIDIA device", async () => {
            const { save } = await startWith(vi.fn().mockResolvedValue(reportOf(["AMD Radeon RX 7900 XTX"])));

            expect(offerNotice()).toBeUndefined();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("stays silent when the server reports no device at all", async () => {
            const { save } = await startWith(vi.fn().mockResolvedValue(reportOf([])));

            expect(offerNotice()).toBeUndefined();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("stays silent when the device probe is unavailable", async () => {
            const { save } = await startWith(vi.fn().mockResolvedValue(err(new Error("connection refused"))));

            expect(offerNotice()).toBeUndefined();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("journals the reason and stays silent when the device probe throws", async () => {
            const { plugin, save } = await startWith(vi.fn().mockRejectedValue(new Error("aborted")));

            expect(offerNotice()).toBeUndefined();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
            expect(plugin.journal.entries.map((e) => e.message)).toContain("aborted");
        });

        it("does not offer again once the offer is recorded", async () => {
            const { placement, save } = await startWith(
                vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"])),
                { cudaBuildOffered: true },
            );

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
            expect(save).not.toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: true }));
        });

        it("does not cross-check in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            seedConfig();
            const placement = vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"]));
            plugin.api.placement = placement;
            await plugin.onload();
            await flush();

            expect(offerNotice()).toBeUndefined();
            expect(placement).not.toHaveBeenCalled();
        });

        it("the offer opens the server settings", async () => {
            const { plugin } = await startWith(vi.fn().mockResolvedValue(reportOf(["NVIDIA GeForce RTX 4080 SUPER"])));
            const open = vi.spyOn(plugin, "openPluginSettings").mockImplementation(() => {});
            const scroll = vi.fn();
            (plugin as any).settingTab = { scrollToServerUpdate: scroll };

            const notice = offerNotice()!;
            const link = (notice.messageEl as unknown as MockElement).children.find((c) => c.tagName === "A");
            expect(link!.textContent).toBe(MESSAGES.BUTTON_OPEN_UPDATE_SETTINGS);
            link!.trigger("click");

            expect(open).toHaveBeenCalledTimes(1);
            expect(scroll).toHaveBeenCalledTimes(1);
        });

        it("bails when no vault registry exists", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const placement = vi.fn();
            plugin.api.placement = placement;
            (plugin as any).vaultRegistry = null;

            await (plugin as any).offerCudaBuild();

            expect(placement).not.toHaveBeenCalled();
        });

        it("clears the offer record when a newly installed build is recorded", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            const save = seedConfig({ cudaBuildOffered: true });
            await plugin.onload();
            await flush();
            save.mockClear();

            plugin.setSharedLilbeeVariant("cu124", null);

            expect(save).toHaveBeenCalledWith(expect.objectContaining({ cudaBuildOffered: false }));
        });
    });

    describe("server update reminder setting", () => {
        it("defaults to on, persists a change, and journals it once", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            expect(plugin.isServerUpdateReminderEnabled()).toBe(true);
            const save = vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
            plugin.setServerUpdateReminder(false);
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ serverUpdateReminder: false }));
            const messages = () => plugin.journal.entries.map((e) => e.message);
            expect(messages()).toContain("server update reminder turned off");
            const loadConfig = vi
                .spyOn(VaultRegistry.prototype, "loadConfig")
                .mockReturnValue({ ...DEFAULT_SHARED_CONFIG, serverUpdateReminder: false });
            plugin.setServerUpdateReminder(true);
            expect(messages()).toContain("server update reminder turned on");
            loadConfig.mockRestore();
            plugin.setServerUpdateReminder(true);
            expect(save).toHaveBeenCalledTimes(2);
            (plugin as any).vaultRegistry = null;
            expect(plugin.isServerUpdateReminderEnabled()).toBe(true);
            plugin.setServerUpdateReminder(false);
            expect(save).toHaveBeenCalledTimes(2);
            plugin.setServerUpdateReminder(true);
            expect(save).toHaveBeenCalledTimes(2);
            save.mockRestore();
        });
    });

    describe("server auto-update setting", () => {
        it("reads the shared config and defaults to enabled without a registry", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            expect(plugin.isServerAutoUpdateEnabled()).toBe(true);
            (plugin as any).vaultRegistry = null;
            expect(plugin.isServerAutoUpdateEnabled()).toBe(true);
        });

        it("persists a change and journals it once", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const save = vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
            plugin.setServerAutoUpdate(false);
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ serverAutoUpdate: false }));
            expect(plugin.journal.entries.map((e) => e.message)).toContain("automatic server updates turned off");
            save.mockRestore();
        });

        it("re-enabling journals the on message", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const loadConfig = vi.spyOn(VaultRegistry.prototype, "loadConfig").mockReturnValue({
                lilbeeVersion: "",
                lilbeeVariant: "",
                hfToken: "",
                lastUpdateCheckPluginVersion: "",
                serverAutoUpdate: false,
                serverUninstalled: false,
                serverUpdateReminder: true,
            });
            const save = vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
            plugin.setServerAutoUpdate(true);
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ serverAutoUpdate: true }));
            expect(plugin.journal.entries.map((e) => e.message)).toContain("automatic server updates turned on");
            loadConfig.mockRestore();
            save.mockRestore();
        });

        it("an unchanged value writes and journals nothing", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const save = vi.spyOn(VaultRegistry.prototype, "saveConfig").mockImplementation(() => {});
            const entriesBefore = plugin.journal.entries.length;
            plugin.setServerAutoUpdate(true);
            expect(save).not.toHaveBeenCalled();
            expect(plugin.journal.entries).toHaveLength(entriesBefore);
            save.mockRestore();
        });

        it("is a no-op without a vault registry", async () => {
            const plugin = await createPlugin();
            (plugin as any).vaultRegistry = null;
            expect(() => plugin.setServerAutoUpdate(false)).not.toThrow();
        });
    });

    describe("runWikiLint", () => {
        it("success path: completes task, shows notice, opens modal", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const lintResult = {
                task_id: "t1",
                status: "done",
                issues: [{ wiki_page: "a", citation_key: "k", status: "stale_hash", detail: "" }],
                checked_at: null,
            };
            plugin.api.wikiLint = vi.fn().mockResolvedValue(lintResult);

            await plugin.runWikiLint();

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(Notice.instances.some((n) => n.message.includes("lint complete"))).toBe(true);
            expect(mockLintModalOpen).toHaveBeenCalled();
        });

        it("error path: fails the task on exception", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiLint = vi.fn().mockRejectedValue(new Error("lint failed"));

            await plugin.runWikiLint();

            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("error path: handles non-Error thrown value", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiLint = vi.fn().mockRejectedValue("string error");

            await plugin.runWikiLint();

            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });
    });

    describe("wiki-update command", () => {
        function wikiUpdateCmd(plugin: any) {
            return (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-update",
            )![0];
        }

        it("is unavailable while the wiki is off", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = false;
            expect(wikiUpdateCmd(plugin).checkCallback(true)).toBe(false);
        });

        it("is available with the wiki on, and runs the update when invoked", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;
            const spy = vi.spyOn(plugin, "runWikiUpdate").mockResolvedValue(undefined);

            expect(wikiUpdateCmd(plugin).checkCallback(true)).toBe(true);
            expect(spy).not.toHaveBeenCalled();

            expect(wikiUpdateCmd(plugin).checkCallback(false)).toBe(true);
            expect(spy).toHaveBeenCalled();
        });
    });

    describe("runWikiUpdate", () => {
        it("success path: completes task, shows notice, and refreshes wiki views", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const mockRefresh = vi.fn();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: { refresh: mockRefresh } }]);
            async function* updateStream() {
                yield { event: SSE_EVENT.WIKI_PHASE, data: { phase: "extract", total: 0 } };
                yield {
                    event: SSE_EVENT.WIKI_PAGE,
                    data: { label: "notes.md", pages: 2, current: 1, total: 2 },
                };
                yield { event: SSE_EVENT.DONE, data: { paths: ["a.md", "b.md"], entities: 3, count: 2 } };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(updateStream());

            await plugin.runWikiUpdate();

            expect(plugin.api.wikiUpdate).toHaveBeenCalled();
            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(Notice.instances.some((n) => n.message.includes("wiki updated, 2 pages"))).toBe(true);
            expect(mockRefresh).toHaveBeenCalled();
        });

        it("keeps the bar indeterminate for a phase that reports no unit count", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* updateStream() {
                yield {
                    event: SSE_EVENT.WIKI_PAGE,
                    data: { label: "notes.md", pages: 1, current: 1, total: 0 },
                };
                yield { event: SSE_EVENT.DONE, data: { paths: [], entities: 0, count: 0 } };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(updateStream());
            const spy = vi.spyOn(plugin.taskQueue, "update");

            await plugin.runWikiUpdate();

            expect(spy).toHaveBeenCalledWith(expect.any(String), -1, expect.any(String));
        });

        it("shows an unrecognised phase verbatim and ignores unrelated events", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* updateStream() {
                // A phase this build of the plugin has no label for, and an
                // event belonging to another stream: neither should derail the run.
                yield { event: SSE_EVENT.WIKI_PHASE, data: { phase: "reconcile", total: 0 } };
                yield { event: SSE_EVENT.TOKEN, data: "stray" };
                yield { event: SSE_EVENT.DONE, data: { paths: [], entities: 0, count: 0 } };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(updateStream());
            const spy = vi.spyOn(plugin.taskQueue, "update");

            await plugin.runWikiUpdate();

            expect(spy).toHaveBeenCalledWith(expect.any(String), -1, "reconcile");
            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
        });

        it("fails the task when the update request throws", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* failStream() {
                throw new Error("build broke");
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(failStream());

            await plugin.runWikiUpdate();

            expect(plugin.taskQueue.completed.some((t: any) => t.error === "build broke")).toBe(true);
        });

        it("uses the fallback message for a non-Error throw", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* throwStream() {
                throw "nope";
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(throwStream());

            await plugin.runWikiUpdate();

            expect(plugin.taskQueue.completed.some((t: any) => typeof t.error === "string")).toBe(true);
        });

        it("fails the task on an error event mid-stream", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* errStream() {
                yield { event: SSE_EVENT.ERROR, data: { message: "build exploded" } };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(errStream());

            await plugin.runWikiUpdate();

            expect(plugin.taskQueue.completed.some((t: any) => t.error === "build exploded")).toBe(true);
        });

        it("falls back to a generic message for an error event with no message", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* errStream() {
                yield { event: SSE_EVENT.ERROR, data: {} };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(errStream());

            await plugin.runWikiUpdate();

            expect(plugin.taskQueue.completed.some((t: any) => t.status === "failed")).toBe(true);
        });

        it("reconciles the vault when wiki sync is on", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* updateStream() {
                yield { event: SSE_EVENT.DONE, data: { paths: [], entities: 0, count: 1 } };
            }
            plugin.api.wikiUpdate = vi.fn().mockReturnValue(updateStream());
            plugin.wikiSync = {} as any;
            const spy = vi.spyOn(plugin, "reconcileWiki").mockResolvedValue(undefined);

            await plugin.runWikiUpdate();

            expect(spy).toHaveBeenCalled();
        });

        it("notices and returns when the queue is full", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            vi.spyOn(plugin.taskQueue, "enqueue").mockReturnValue(null);
            plugin.api.wikiUpdate = vi.fn();

            await plugin.runWikiUpdate();

            expect(plugin.api.wikiUpdate).not.toHaveBeenCalled();
        });
    });

    describe("runWikiPrune", () => {
        it("returns early when confirm modal is rejected", async () => {
            mockConfirmModalResult = false;
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiPrune = vi.fn();

            await plugin.runWikiPrune();

            expect(plugin.api.wikiPrune).not.toHaveBeenCalled();
            mockConfirmModalResult = true;
        });

        it("success path: completes task, shows notice, and refreshes wiki views", async () => {
            mockConfirmModalResult = true;
            const plugin = await createPlugin();
            await plugin.onload();

            const mockRefresh = vi.fn();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([{ view: { refresh: mockRefresh } }]);

            plugin.api.wikiPrune = vi.fn().mockResolvedValue({ records: [], archived: 5, flagged: 1, reconciled: 0 });

            await plugin.runWikiPrune();

            expect(plugin.taskQueue.completed.length).toBeGreaterThan(0);
            expect(Notice.instances.some((n) => n.message.includes("pruned 5 pages"))).toBe(true);
            expect(mockRefresh).toHaveBeenCalled();
        });

        it("error path: fails the task on exception", async () => {
            mockConfirmModalResult = true;
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiPrune = vi.fn().mockRejectedValue(new Error("prune failed"));

            await plugin.runWikiPrune();

            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("error path: handles non-Error thrown value", async () => {
            mockConfirmModalResult = true;
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiPrune = vi.fn().mockRejectedValue(42);

            await plugin.runWikiPrune();

            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("reports a run that archived nothing", async () => {
            mockConfirmModalResult = true;
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.api.wikiPrune = vi.fn().mockResolvedValue({ records: [], archived: 0, flagged: 0, reconciled: 0 });

            await plugin.runWikiPrune();

            expect(Notice.instances.some((n) => n.message.includes("pruned 0 pages"))).toBe(true);
        });
    });

    describe("activateWikiView", () => {
        it("reveals existing wiki leaf when one exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            const existingLeaf = { view: { refresh: vi.fn() } };
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([existingLeaf]);

            await plugin.activateWikiView();

            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(existingLeaf);
        });

        it("creates a new leaf when none exists", async () => {
            const plugin = await createPlugin();
            await plugin.onload();

            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const mockLeaf = new WorkspaceLeaf();
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(mockLeaf);

            await plugin.activateWikiView();

            expect(mockLeaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-wiki", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(mockLeaf);
        });
    });

    describe("wiki commands", () => {
        it("wiki command returns false when wikiEnabled is false", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = false;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("wiki command returns true when wikiEnabled is true", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki",
            )![0];
            expect(cmd.checkCallback(true)).toBe(true);
        });

        it("wiki-lint command returns false when wikiEnabled is false", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = false;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-lint",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("wiki-lint command returns true when wikiEnabled is true", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-lint",
            )![0];
            expect(cmd.checkCallback(true)).toBe(true);
        });

        it("wiki command calls activateWikiView when not checking", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;
            const spy = vi.spyOn(plugin, "activateWikiView").mockResolvedValue(undefined);

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki",
            )![0];
            cmd.checkCallback(false);
            expect(spy).toHaveBeenCalled();
        });

        it("wiki-lint command calls runWikiLint when not checking", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;
            const spy = vi.spyOn(plugin, "runWikiLint").mockResolvedValue(undefined);

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-lint",
            )![0];
            cmd.checkCallback(false);
            expect(spy).toHaveBeenCalled();
        });

        it("wiki-drafts command returns false when wikiEnabled is false", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = false;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-drafts",
            )![0];
            expect(cmd.checkCallback(true)).toBe(false);
        });

        it("wiki-drafts command returns true when wikiEnabled is true", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-drafts",
            )![0];
            expect(cmd.checkCallback(true)).toBe(true);
        });

        it("wiki-drafts command opens DraftModal when not checking", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.settings.wikiEnabled = true;
            mockDraftModalOpen.mockClear();

            const cmd = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls.find(
                (c: any[]) => c[0].id === "wiki-drafts",
            )![0];
            cmd.checkCallback(false);
            expect(mockDraftModalOpen).toHaveBeenCalled();
        });
    });

    describe("fetchActiveModel — wiki counters", () => {
        it("records the page and draft counts the server reports", async () => {
            const plugin = await createPlugin({ wikiEnabled: true });
            await plugin.onload();
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "llama3", installed: ["llama3"], catalog: [] },
            });
            plugin.api.wikiStatus = vi
                .fn()
                .mockResolvedValue({ isErr: () => false, isOk: () => true, value: { pages: 7, drafts: 2 } });

            await plugin.fetchActiveModel();

            expect(plugin.wikiPageCount).toBe(7);
            expect(plugin.wikiDraftCount).toBe(2);
        });

        it("leaves the counters alone when the server cannot report them", async () => {
            const plugin = await createPlugin({ wikiEnabled: true });
            await plugin.onload();
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "llama3", installed: ["llama3"], catalog: [] },
            });
            plugin.api.wikiStatus = vi
                .fn()
                .mockResolvedValue({ isErr: () => true, isOk: () => false, error: new Error("no wiki") });

            await plugin.fetchActiveModel();

            expect(plugin.wikiPageCount).toBe(0);
            expect(plugin.wikiDraftCount).toBe(0);
        });

        it("is best-effort: a throwing wiki probe does not reject", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "llama3", installed: ["llama3"], catalog: [] },
            });
            plugin.api.wikiStatus = vi.fn().mockRejectedValue(new Error("offline"));

            await expect(plugin.fetchActiveModel()).resolves.toBeUndefined();
            expect(plugin.wikiPageCount).toBe(0);
        });
    });

    describe("wiki vault sync", () => {
        it("fetchActiveModel initializes WikiSync when wikiSyncToVault is true", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiEnabled: true,
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();

            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "llama3", installed: ["llama3"], catalog: [] },
            });
            plugin.api.status = vi.fn().mockResolvedValue({
                isOk: () => true,
                value: { sources: [], total_chunks: 0, wiki: { enabled: true } },
            });
            plugin.api.wikiList = vi.fn().mockResolvedValue([]);

            // Spy on initWikiSync to avoid adapter cast issues in test env
            const initSpy = vi.spyOn(plugin, "initWikiSync").mockImplementation(() => {
                plugin.wikiSync = { reconcile: vi.fn().mockResolvedValue({ written: 0, removed: 0 }) } as any;
            });

            await plugin.fetchActiveModel();

            expect(initSpy).toHaveBeenCalled();
            expect(plugin.wikiSync).not.toBeNull();
        });

        it("fetchActiveModel skips WikiSync when wikiSyncToVault is false", async () => {
            const plugin = await createPlugin({ serverMode: "external", wikiSyncToVault: false });
            await plugin.onload();

            plugin.api.listModels = vi.fn().mockResolvedValue({
                chat: { active: "llama3", installed: ["llama3"], catalog: [] },
            });
            plugin.api.status = vi.fn().mockResolvedValue({
                isOk: () => true,
                value: { sources: [], total_chunks: 0, wiki: { enabled: true } },
            });

            plugin.fetchActiveModel();
            await new Promise((r) => setTimeout(r, 0));

            expect(plugin.wikiSync).toBeNull();
        });

        it("reconcileWiki shows notice when pages were written", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();
            Notice.clear();

            plugin.initWikiSync();
            plugin.wikiSync!.reconcile = vi.fn().mockResolvedValue({ written: 3, removed: 1 });

            await plugin.reconcileWiki();

            expect(
                Notice.instances.some(
                    (n: { message: string }) => n.message.includes("3 written") && n.message.includes("1 removed"),
                ),
            ).toBe(true);
        });

        it("reconcileWiki skips notice when nothing changed", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();
            Notice.clear();

            plugin.initWikiSync();
            plugin.wikiSync!.reconcile = vi.fn().mockResolvedValue({ written: 0, removed: 0 });

            await plugin.reconcileWiki();

            expect(Notice.instances).toHaveLength(0);
        });

        it("reconcileWiki is best-effort on error", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();

            plugin.initWikiSync();
            plugin.wikiSync!.reconcile = vi.fn().mockRejectedValue(new Error("fail"));

            await expect(plugin.reconcileWiki()).resolves.not.toThrow();
        });

        it("reconcileWiki no-ops when wikiSync is null", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.wikiSync = null;

            await expect(plugin.reconcileWiki()).resolves.not.toThrow();
        });

        it("initWikiSync creates a WikiSync instance", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "test-wiki",
            });
            await plugin.onload();

            plugin.initWikiSync();
            expect(plugin.wikiSync).not.toBeNull();
        });

        it("runWikiPrune triggers vault reconcile when wikiSync is set", async () => {
            mockConfirmModalResult = true;
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();
            // Flush async fetchActiveModel which may call initWikiSync
            await new Promise((r) => setTimeout(r, 0));

            plugin.wikiSync = {
                reconcile: vi.fn().mockResolvedValue({ written: 0, removed: 0 }),
                isWikiPath: vi.fn(),
            } as any;

            plugin.api.wikiPrune = vi.fn().mockResolvedValue({ records: [], archived: 1, flagged: 0, reconciled: 0 });

            await plugin.runWikiPrune();
            // void reconcileWiki() is fire-and-forget; flush microtasks
            await new Promise((r) => setTimeout(r, 0));

            expect(plugin.wikiSync!.reconcile as ReturnType<typeof vi.fn>).toHaveBeenCalled();
        });

        it("pending-sync hint excludes wiki folder paths", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                wikiSyncToVault: true,
                wikiVaultFolder: "lilbee-wiki",
            });
            await plugin.onload();

            plugin.wikiSync = { isWikiPath: (p: string) => p.startsWith("lilbee-wiki/"), reconcile: vi.fn() } as any;
            const scheduleSpy = vi.spyOn(plugin as any, "schedulePendingSyncHint").mockImplementation(() => {});

            const vaultHandlers = (plugin.app.vault.on as ReturnType<typeof vi.fn>).mock.calls;
            const createHandler = vaultHandlers.find((c: unknown[]) => c[0] === "create");
            expect(createHandler).toBeDefined();

            scheduleSpy.mockClear();
            createHandler![1]({ path: "lilbee-wiki/summaries/test.md" });
            expect(scheduleSpy).not.toHaveBeenCalled();

            createHandler![1]({ path: "notes/my-note.md" });
            expect(scheduleSpy).toHaveBeenCalledTimes(1);
        });
    });

    describe("updateServer", () => {
        it("stops server, downloads binary, saves version, and restarts", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            const setSpy = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});
            const variantSpy = vi.spyOn(plugin as any, "setSharedLilbeeVariant").mockImplementation(() => {});
            vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("v0.2.9");
            mockEnsure.mockResolvedValueOnce({
                ...INSTALLED,
                release: "v0.3.0",
                variant: "cu125",
                source: "download",
                detection: GPU_DETECTION,
            });

            const progress: string[] = [];
            await plugin.updateServer(
                {
                    tag: "v0.3.0",
                    dev: false,
                    assetName: "lilbee-linux-x86_64-cu125",
                    url: "https://example.com/v0.3.0",
                    variant: "cu125",
                    detection: GPU_DETECTION,
                    size: 256,
                    digest: "test",
                },
                (msg) => progress.push(msg),
            );

            expect(mockServerStop).toHaveBeenCalled();
            // The picker's Reinstall must download again even when the tag is already installed.
            expect(mockEnsure).toHaveBeenCalledWith(
                expect.objectContaining({ release: "v0.3.0", force: true, signal: expect.any(AbortSignal) }),
            );
            expect(setSpy).toHaveBeenCalledWith("v0.3.0");
            expect(variantSpy).toHaveBeenCalledWith("cu125", GPU_DETECTION);
            expect(progress).toContain("Stopping server...");
            // The release is already known here, so the bare download phase follows the stop, as before.
            expect(progress.indexOf(MESSAGES.STATUS_DOWNLOAD_STARTING)).toBeGreaterThan(
                progress.indexOf("Stopping server..."),
            );
            expect(progress).not.toContain(MESSAGES.STATUS_FETCHING_RELEASE);
            expect(progress).toContain("Starting server...");
            expect(progress).toContain("Update complete.");
            const journal = plugin.journal.entries.map((e) => e.message);
            expect(journal).toContain("updating server binary: v0.2.9 -> v0.3.0");
            expect(journal).toContain("server binary updated to v0.3.0");
            expect(journal).toContain(
                "gpu detection at install: CUDA 12.5 build. nvidia-smi did not run: nvidia-smi not found. " +
                    "No AMD compute device.",
            );
        });

        it("turns download bytes into a percentage and a human line", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress({ done: 128_000_000, total: 256_000_000 });
                return INSTALLED;
            });

            const seen: Array<[string, number | undefined]> = [];
            await plugin.updateServer(
                { tag: "v1", url: "https://e/dl", variant: "default", size: 1, digest: null } as any,
                (msg, percent) => seen.push([msg, percent]),
            );

            expect(seen).toContainEqual(["Downloading... 50% (128 MB of 256 MB)", 50]);
        });

        it("keeps the Settings bar indeterminate on the zero-byte event that opens the transfer", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress({ done: 0, total: 256_000_000 });
                onProgress({ done: 128_000_000, total: 256_000_000 });
                return INSTALLED;
            });

            const seen: Array<[string, number | undefined]> = [];
            await plugin.updateServer(
                { tag: "v1", url: "https://e/dl", variant: "default", size: 1, digest: null } as any,
                (msg, percent) => seen.push([msg, percent]),
            );

            // Once before ensure (the release is known), once for the transfer opening.
            expect(seen.filter(([msg]) => msg === MESSAGES.STATUS_DOWNLOAD_STARTING)).toEqual([
                [MESSAGES.STATUS_DOWNLOAD_STARTING, undefined],
                [MESSAGES.STATUS_DOWNLOAD_STARTING, undefined],
            ]);
            expect(seen.some(([msg]) => msg.startsWith("Downloading... 0%"))).toBe(false);
            expect(seen).toContainEqual(["Downloading... 50% (128 MB of 256 MB)", 50]);
        });

        it("reports bytes only when the asset host sends no length", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            vi.spyOn(plugin, "getSharedLilbeeVersion").mockReturnValue("");
            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress({ done: 5_000_000, total: null });
                return INSTALLED;
            });

            const seen: Array<[string, number | undefined]> = [];
            await plugin.updateServer(
                { tag: "v1", url: "https://e/dl", variant: "default", size: 1, digest: null } as any,
                (msg, percent) => seen.push([msg, percent]),
            );

            expect(seen).toContainEqual(["Downloading... 5.00 MB", undefined]);
            expect(plugin.journal.entries.map((e) => e.message)).toContain("updating server binary: (unknown) -> v1");
        });

        it("falls back to a plain downloading label when the size is unknown", async () => {
            mockInstalled.mockReturnValue(null);
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();

            mockEnsure.mockImplementationOnce(async ({ onProgress }: any) => {
                onProgress?.({ done: 5, total: null });
                return INSTALLED;
            });
            await (plugin as any).ensureBinaryWithUi(fakeBinary);

            expect((plugin as any).statusBarEl?.textContent).toContain("lilbee: downloading...");
        });

        it("opens the Gatekeeper help modal when an update can't clear quarantine", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            mockGatekeeperOpen.mockClear();
            mockEnsure.mockImplementationOnce(async ({ onQuarantineFailed }: any) => {
                onQuarantineFailed?.();
                return INSTALLED;
            });

            await plugin.updateServer({
                tag: "v0.3.0",
                url: "https://example.com/v0.3.0",
                variant: "default",
                detection: GPU_DETECTION,
                size: 100,
                digest: "test",
            } as any);

            expect(mockGatekeeperOpen).toHaveBeenCalled();
        });

        it("downloads into the shared bin dir without a managed start first", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            await flush();
            mockEnsure.mockClear();

            await plugin.updateServer({
                tag: "v0.3.0",
                url: "https://example.com",
                variant: "default",
                detection: GPU_DETECTION,
                size: 100,
            } as any);

            expect(mockEnsure).toHaveBeenCalledWith(expect.objectContaining({ release: "v0.3.0" }));
        });

        it("skips restart in external mode", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            await flush();
            const setSpy = vi.spyOn(plugin as any, "setSharedLilbeeVersion").mockImplementation(() => {});
            mockEnsure.mockResolvedValueOnce({ ...INSTALLED, release: "v0.3.0", source: "download" });

            mockServerStart.mockClear();
            await plugin.updateServer({
                tag: "v0.3.0",
                url: "https://example.com",
                variant: "default",
                detection: GPU_DETECTION,
                size: 100,
            } as any);

            expect(mockServerStart).not.toHaveBeenCalled();
            expect(setSpy).toHaveBeenCalledWith("v0.3.0");
        });

        describe("overlapping requests", () => {
            const V1 = { tag: "v1", url: "https://e/v1", variant: "default", size: 1 } as any;
            const V2 = { tag: "v2", url: "https://e/v2", variant: "default", size: 1 } as any;

            async function externalPlugin() {
                const plugin = await createPlugin({ serverMode: "external" });
                await plugin.onload();
                await flush();
                mockEnsure.mockClear();
                return plugin;
            }

            function blockEnsure(): { resolve: (v: unknown) => void; reject: (e: unknown) => void } {
                const gate = { resolve: (_v: unknown) => {}, reject: (_e: unknown) => {} };
                mockEnsure.mockImplementationOnce(
                    () =>
                        new Promise((resolve, reject) => {
                            gate.resolve = resolve;
                            gate.reject = reject;
                        }),
                );
                return gate;
            }

            it("joins the running update for the same release", async () => {
                const plugin = await externalPlugin();
                const gate = blockEnsure();

                const first = plugin.updateServer(V1);
                let secondSettled = false;
                const second = plugin.updateServer(V1).then(() => {
                    secondSettled = true;
                });
                await flush();
                expect(secondSettled).toBe(false);
                gate.resolve(INSTALLED);
                await Promise.all([first, second]);

                expect(mockEnsure).toHaveBeenCalledTimes(1);
                const updating = plugin.journal.entries.filter((e) => e.message.startsWith("updating server binary"));
                expect(updating).toHaveLength(1);
            });

            it("shares a failure with the call that joined it", async () => {
                const plugin = await externalPlugin();
                const gate = blockEnsure();

                const first = plugin.updateServer(V1);
                const second = plugin.updateServer(V1);
                gate.reject(new Error("disk full"));

                await expect(first).rejects.toThrow("disk full");
                await expect(second).rejects.toThrow("disk full");
                expect(mockEnsure).toHaveBeenCalledTimes(1);
            });

            it("refuses another release while one runs, and downloads nothing for it", async () => {
                const plugin = await externalPlugin();
                const gate = blockEnsure();

                const first = plugin.updateServer(V1);
                await expect(plugin.updateServer(V2)).rejects.toThrow(MESSAGES.NOTICE_SERVER_UPDATE_BUSY("v1"));
                expect(mockEnsure).toHaveBeenCalledTimes(1);
                expect(mockEnsure).not.toHaveBeenCalledWith(expect.objectContaining({ release: "v2" }));

                gate.resolve(INSTALLED);
                await first;
            });

            it("starts a fresh update once the previous one succeeded", async () => {
                const plugin = await externalPlugin();

                await plugin.updateServer(V1);
                await plugin.updateServer(V2);

                expect(mockEnsure).toHaveBeenCalledTimes(2);
                expect(mockEnsure).toHaveBeenLastCalledWith(expect.objectContaining({ release: "v2" }));
            });

            it("starts a fresh update once the previous one failed", async () => {
                const plugin = await externalPlugin();
                mockEnsure.mockRejectedValueOnce(new Error("offline"));

                await expect(plugin.updateServer(V1)).rejects.toThrow("offline");
                await plugin.updateServer(V1);

                expect(mockEnsure).toHaveBeenCalledTimes(2);
            });

            describe("with the first-run download", () => {
                beforeEach(() => {
                    mockInstalled.mockReturnValue(null);
                    vi.mocked(getLatestRelease).mockResolvedValue(V1);
                });

                it("joins a Settings install of the newest release to the first-run download", async () => {
                    const plugin = await externalPlugin();
                    const gate = blockEnsure();

                    const start = plugin.startManagedServer();
                    await flush();
                    let installSettled = false;
                    const install = plugin.installServer(V1).then(() => {
                        installSettled = true;
                    });
                    await flush();
                    expect(installSettled).toBe(false);
                    gate.resolve({ ...INSTALLED, source: "download", detection: null });
                    mockInstalled.mockReturnValue(INSTALLED);
                    await Promise.all([start, install]);

                    expect(mockEnsure).toHaveBeenCalledTimes(1);
                    expect(mockEnsure).toHaveBeenCalledWith(expect.objectContaining({ release: "v1" }));
                    expect(mockServerStart).toHaveBeenCalledTimes(1);
                });

                it("refuses a Settings install of another release during the first-run download", async () => {
                    const plugin = await externalPlugin();
                    const gate = blockEnsure();

                    const start = plugin.startManagedServer();
                    await flush();
                    await expect(plugin.installServer(V2)).rejects.toThrow(MESSAGES.NOTICE_SERVER_UPDATE_BUSY("v1"));
                    expect(mockEnsure).toHaveBeenCalledTimes(1);

                    gate.resolve(INSTALLED);
                    await start;
                });

                it("waits for a running Settings install instead of downloading beside it", async () => {
                    const plugin = await externalPlugin();
                    const gate = blockEnsure();

                    const install = plugin.installServer(V2);
                    await flush();
                    const start = plugin.startManagedServer();
                    await flush();
                    expect(mockEnsure).toHaveBeenCalledTimes(1);
                    expect(mockServerStart).not.toHaveBeenCalled();

                    mockInstalled.mockReturnValue(INSTALLED);
                    gate.resolve(INSTALLED);
                    await Promise.all([install, start]);

                    expect(mockEnsure).not.toHaveBeenCalledWith(expect.objectContaining({ release: "v1" }));
                    expect(mockServerStart).toHaveBeenCalledTimes(1);
                });

                it("clears the first-run claim when the newest release cannot be read", async () => {
                    const plugin = await externalPlugin();
                    vi.mocked(getLatestRelease).mockRejectedValueOnce(new Error("offline"));

                    await plugin.startManagedServer();
                    await plugin.installServer(V2);

                    expect(Notice.instances.some((n) => n.message.includes("offline"))).toBe(true);
                    expect(mockEnsure).toHaveBeenCalledTimes(1);
                    expect(mockEnsure).toHaveBeenCalledWith(expect.objectContaining({ release: "v2" }));
                });
            });
        });
    });

    describe("queue-full notices", () => {
        async function setupQueueFull() {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.taskQueue.enqueue = vi.fn(() => null) as any;
            plugin.api.syncStream = vi.fn();
            plugin.api.addFiles = vi.fn();
            plugin.api.crawl = vi.fn();
            plugin.api.wikiLint = vi.fn();
            plugin.api.wikiGenerate = vi.fn();
            plugin.api.wikiPrune = vi.fn();
            Notice.clear();
            return plugin;
        }

        it("triggerSync surfaces NOTICE_QUEUE_FULL and skips API call", async () => {
            const plugin = await setupQueueFull();
            await plugin.triggerSync();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_QUEUE_FULL);
            expect(plugin.api.syncStream).not.toHaveBeenCalled();
        });

        it("runAdd surfaces NOTICE_QUEUE_FULL and skips API call", async () => {
            const plugin = await setupQueueFull();
            await (plugin as any).runAdd(["x.md"]);
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_QUEUE_FULL);
            expect(plugin.api.addFiles).not.toHaveBeenCalled();
        });

        it("runCrawl surfaces NOTICE_QUEUE_FULL and skips API call", async () => {
            const plugin = await setupQueueFull();
            await plugin.runCrawl("https://x", 1, 1);
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_QUEUE_FULL);
            expect(plugin.api.crawl).not.toHaveBeenCalled();
        });

        it("runWikiLint surfaces NOTICE_QUEUE_FULL and skips API call", async () => {
            const plugin = await setupQueueFull();
            await plugin.runWikiLint();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_QUEUE_FULL);
            expect(plugin.api.wikiLint).not.toHaveBeenCalled();
        });

        it("runWikiPrune surfaces NOTICE_QUEUE_FULL and skips API call", async () => {
            const plugin = await setupQueueFull();
            mockConfirmModalResult = true;
            await plugin.runWikiPrune();
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_QUEUE_FULL);
            expect(plugin.api.wikiPrune).not.toHaveBeenCalled();
        });
    });

    describe("configureManagedStorage()", () => {
        async function setupConfiguredPlugin(
            overrides: Record<string, unknown> = {},
            apiOverrides: { config?: any; updateConfig?: any } = {},
        ) {
            const plugin = await createPlugin({
                serverMode: "managed",
                storeContentInVault: true,
                ...overrides,
            });
            await plugin.onload();
            await flush();
            if (plugin.api) {
                if (apiOverrides.config) {
                    (plugin.api as any).config = apiOverrides.config;
                }
                if (apiOverrides.updateConfig) {
                    (plugin.api as any).updateConfig = apiOverrides.updateConfig;
                }
            }
            Notice.clear();
            return plugin;
        }

        it("no-ops in external mode", async () => {
            const updateConfig = vi.fn();
            const plugin = await setupConfiguredPlugin(
                { serverMode: "external", storeContentInVault: true },
                {
                    config: vi.fn().mockResolvedValue({}),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).not.toHaveBeenCalled();
        });

        it("moves content back out of the vault when the toggle is off", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                { storeContentInVault: false },
                {
                    config: vi.fn().mockResolvedValue({
                        documents_dir: "/test/vault/lilbee",
                        vault_base: "/test/vault",
                    }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);
            const patch = updateConfig.mock.calls[0][0] as Record<string, unknown>;
            expect(String(patch.documents_dir)).toContain("documents");
            expect(String(patch.documents_dir)).not.toContain("/test/vault/lilbee");
            expect(patch.vault_base).toBeNull();
        });

        it("does not re-PATCH when content already sits outside the vault", async () => {
            const updateConfig = vi.fn();
            const plugin = await setupConfiguredPlugin({ storeContentInVault: false });
            const docsDir = (plugin as any).serverOwnedDocumentsDir() as string;
            (plugin.api as any).config = vi.fn().mockResolvedValue({ documents_dir: docsDir, vault_base: null });
            (plugin.api as any).updateConfig = updateConfig;
            await plugin.configureManagedStorage();
            expect(updateConfig).not.toHaveBeenCalled();
        });

        it("does nothing when the data dir cannot be resolved", async () => {
            const updateConfig = vi.fn();
            const plugin = await setupConfiguredPlugin(
                { storeContentInVault: false },
                { config: vi.fn().mockResolvedValue({}), updateConfig },
            );
            (plugin as any).vaultRegistry = null;
            await plugin.configureManagedStorage();
            expect(updateConfig).not.toHaveBeenCalled();
        });

        it("PATCHes documents_dir and vault_base when they differ", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({
                        documents_dir: "/old/docs",
                        vault_base: null,
                    }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledWith({
                documents_dir: "/test/vault/lilbee",
                vault_base: "/test/vault",
            });
            expect(Notice.instances.map((n) => n.message)).toContain(MESSAGES.NOTICE_STORAGE_REORGANIZED);
        });

        it("skips PATCH when server already matches desired layout", async () => {
            const updateConfig = vi.fn();
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({
                        documents_dir: "/test/vault/lilbee",
                        vault_base: "/test/vault",
                    }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).not.toHaveBeenCalled();
            expect(Notice.instances).toHaveLength(0);
        });

        it("surfaces a failure Notice when PATCH rejects", async () => {
            const updateConfig = vi.fn().mockRejectedValue(new Error("disk full"));
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({
                        documents_dir: "/old/docs",
                        vault_base: null,
                    }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes("Could not move lilbee storage."))).toBe(true);
            expect(messages.some((m) => m.includes("disk full"))).toBe(true);
            // The server never answered, so there is no refusal to remember.
            expect(plugin.settings.rejectedStorageMove).toBeNull();
            expect(messages.some((m) => m.includes("will not try again"))).toBe(false);
        });

        it("shows the server's own reason and the server log instead of the status code", async () => {
            const updateConfig = vi
                .fn()
                .mockRejectedValue(new Error('Server responded 500: {"detail":"the target folder is read-only"}'));
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            const message = Notice.instances.map((n) => n.message).find((m) => m.includes("Could not move"));
            expect(message).toContain("the target folder is read-only");
            expect(message).toContain(`${LOGS_DIR}/${LOG_FILE.SERVER}`);
            expect(message).not.toContain("500");
        });

        it("drops a status line that carries no reason and still names the server log", async () => {
            const updateConfig = vi.fn().mockRejectedValue(new Error("Server responded 500: Internal server error"));
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            const message = Notice.instances.map((n) => n.message).find((m) => m.includes("Could not move"));
            expect(message).not.toContain("500");
            expect(message).toContain(`${LOGS_DIR}/${LOG_FILE.SERVER}`);
        });

        it("names the data directory generically when the registry is unavailable", async () => {
            const updateConfig = vi.fn().mockRejectedValue(new Error("Server responded 500: nope"));
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            (plugin as any).vaultRegistry = null;
            await plugin.configureManagedStorage();
            const message = Notice.instances.map((n) => n.message).find((m) => m.includes("Could not move"));
            expect(message).toContain(LOG_FILE.SERVER);
            expect(message).toContain("data directory");
        });

        it("re-sends the move at the next start after the server answered 503", async () => {
            const updateConfig = vi
                .fn()
                .mockRejectedValue(
                    new Error('Server responded 503: {"detail":"Close the program that holds config.toml open."}'),
                );
            const serverConfig = { documents_dir: "/old/docs", vault_base: null };
            const first = await setupConfiguredPlugin(
                {},
                { config: vi.fn().mockResolvedValue(serverConfig), updateConfig },
            );
            await first.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);
            expect(first.settings.rejectedStorageMove).toBeNull();

            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes("Close the program that holds config.toml open."))).toBe(true);
            expect(messages.some((m) => m.includes("will not try again"))).toBe(false);

            const second = await setupConfiguredPlugin(
                { ...first.settings },
                { config: vi.fn().mockResolvedValue(serverConfig), updateConfig },
            );
            await second.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(2);
        });

        it("does not remember a refusal when the status line carries no number", async () => {
            const updateConfig = vi.fn().mockRejectedValue(new Error("Server responded"));
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(plugin.settings.rejectedStorageMove).toBeNull();
            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes("will not try again"))).toBe(false);
        });

        it("does not re-send the move at the next start after a failure", async () => {
            const updateConfig = vi
                .fn()
                .mockRejectedValue(new Error('Server responded 422: {"detail":"the move failed"}'));
            const serverConfig = { documents_dir: "/old/docs", vault_base: null };
            const first = await setupConfiguredPlugin(
                {},
                { config: vi.fn().mockResolvedValue(serverConfig), updateConfig },
            );
            await first.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);

            const persisted = (first.saveData as any).mock.calls.at(-1)[0] as Record<string, unknown>;
            expect(persisted.rejectedStorageMove).toEqual({
                documentsDir: "/test/vault/lilbee",
                vaultBase: "/test/vault",
            });

            Notice.clear();
            const second = await setupConfiguredPlugin(persisted, {
                config: vi.fn().mockResolvedValue(serverConfig),
                updateConfig,
            });
            await second.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);
            expect(Notice.instances).toHaveLength(0);
        });

        it("re-sends the move when the wanted documents dir changes", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                { rejectedStorageMove: { documentsDir: "/somewhere/else", vaultBase: "/test/vault" } },
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);
        });

        it("re-sends the move when the wanted vault base changes", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                { rejectedStorageMove: { documentsDir: "/test/vault/lilbee", vaultBase: "/other/vault" } },
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalledTimes(1);
        });

        it("forgets a refused layout once a move succeeds", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                { rejectedStorageMove: { documentsDir: "/somewhere/else", vaultBase: null } },
                {
                    config: vi.fn().mockResolvedValue({ documents_dir: "/old/docs", vault_base: null }),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(plugin.settings.rejectedStorageMove).toBeNull();
            const persisted = (plugin.saveData as any).mock.calls.at(-1)[0] as Record<string, unknown>;
            expect(persisted.rejectedStorageMove).toBeNull();
        });

        it("returns silently when fetching current config fails", async () => {
            const updateConfig = vi.fn();
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockRejectedValue(new Error("server down")),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).not.toHaveBeenCalled();
        });

        it("treats non-string documents_dir/vault_base from server as needing update", async () => {
            const updateConfig = vi.fn().mockResolvedValue({ updated: ["documents_dir", "vault_base"] });
            const plugin = await setupConfiguredPlugin(
                {},
                {
                    config: vi.fn().mockResolvedValue({}),
                    updateConfig,
                },
            );
            await plugin.configureManagedStorage();
            expect(updateConfig).toHaveBeenCalled();
        });
    });

    describe("vitest4 coverage backfill", () => {
        it("registered view factories construct a view for each registered type", async () => {
            const { ChatView } = await import("../src/views/chat-view");
            const { WikiView } = await import("../src/views/wiki-view");
            const plugin = await createPlugin();
            await plugin.onload();
            const factories = (plugin.registerView as ReturnType<typeof vi.fn>).mock.calls;
            const leaf = new WorkspaceLeaf();
            const views = factories.map(([, factory]) => factory(leaf));
            expect(views.every((v: unknown) => v != null)).toBe(true);
            expect(ChatView).toHaveBeenCalledWith(leaf, plugin);
            expect(WikiView).toHaveBeenCalledWith(leaf, plugin);
        });

        it("configureApi wires a token provider and outcome callback that reach the plugin", async () => {
            const plugin = await createPlugin({ serverMode: "external", serverUrl: "http://127.0.0.1:7433" });
            await plugin.onload();
            let tokenProvider: (() => string | null) | undefined;
            let outcomeCallback: ((outcome: string, upgrade: unknown) => void) | undefined;
            plugin.api.setTokenProvider = vi.fn((cb: () => string | null) => {
                tokenProvider = cb;
            });
            plugin.api.setOutcomeCallback = vi.fn((cb: (outcome: string, upgrade: unknown) => void) => {
                outcomeCallback = cb;
            });
            const tokenSpy = vi.spyOn(plugin as any, "readCurrentToken").mockReturnValue("tok-123");
            const outcomeSpy = vi.spyOn(plugin as any, "handleRequestOutcome");

            (plugin as any).configureApi("http://127.0.0.1:9000");

            expect(tokenProvider!()).toBe("tok-123");
            expect(tokenSpy).toHaveBeenCalled();
            const upgrade = { phase: "table", tables_done: 1, tables_total: 3, elapsed_s: 1 };
            outcomeCallback!("upgrading", upgrade);
            expect(outcomeSpy).toHaveBeenCalledWith("upgrading", upgrade);
        });

        it("server-ready state reconfigures the API at the manager URL when a server manager is present", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            (plugin as any).serverManager = { serverUrl: "http://127.0.0.1:55555" };
            (plugin.api.setBaseUrl as ReturnType<typeof vi.fn>).mockClear();
            (plugin as any).handleServerStateChange("ready");
            expect(plugin.api.setBaseUrl).toHaveBeenCalledWith("http://127.0.0.1:55555");
        });

        it("server-ready state with no server manager skips reconfiguring the API", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            (plugin as any).serverManager = null;
            (plugin.api.setBaseUrl as ReturnType<typeof vi.fn>).mockClear();
            (plugin as any).handleServerStateChange("ready");
            expect(plugin.api.setBaseUrl).not.toHaveBeenCalled();
        });

        it("server-dependent command checkCallbacks return true in check mode without firing their actions", async () => {
            const { SearchModal } = await import("../src/views/search-modal");
            const { CatalogModal } = await import("../src/views/catalog-modal");
            const { CrawlModal } = await import("../src/views/crawl-modal");
            const { DocumentsModal } = await import("../src/views/documents-modal");
            const { ModelPickerModal } = await import("../src/views/model-picker-modal");
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            (plugin as unknown as { serverUnreachable: boolean }).serverUnreachable = false;
            (plugin.app.workspace.getActiveFile as ReturnType<typeof vi.fn>) = vi.fn(
                () => ({ path: "x.md", name: "x.md", parent: { path: "" } }) as never,
            );
            const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls as Array<
                [{ id: string; checkCallback?: (checking: boolean) => boolean }]
            >;
            const check = (id: string) => calls.find((c) => c[0].id === id)?.[0].checkCallback;
            for (const id of [
                "search",
                "chat",
                "add-file",
                "add-folder",
                "sync",
                "sync-retry-skipped",
                "sync-rebuild",
                "catalog",
                "model-picker-chat",
                "model-picker-embedding",
                "model-info-active-chat",
                "model-info-active-embedding",
                "crawl",
                "documents",
            ]) {
                expect(check(id)!(true)).toBe(true);
            }
            // Check mode must not open any modal — the action side is gated on !checking.
            expect(SearchModal).not.toHaveBeenCalled();
            expect(CatalogModal).not.toHaveBeenCalled();
            expect(CrawlModal).not.toHaveBeenCalled();
            expect(DocumentsModal).not.toHaveBeenCalled();
            expect(ModelPickerModal).not.toHaveBeenCalled();
        });

        it("saveSettings switching to managed from external starts the managed server", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const startSpy = vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            plugin.settings.serverMode = "managed";
            (plugin as any).previousServerMode = "external";
            await plugin.saveSettings();
            expect(startSpy).toHaveBeenCalled();
        });

        it("saveSettings already in managed mode does not restart the managed server", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            await flush();
            const startSpy = vi.spyOn(plugin, "startManagedServer").mockResolvedValue(undefined);
            plugin.settings.serverMode = "managed";
            (plugin as any).previousServerMode = "managed";
            await plugin.saveSettings();
            expect(startSpy).not.toHaveBeenCalled();
        });

        it("startHealthProbe schedules a probe that runs on the interval", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.onload();
            const probeSpy = vi.spyOn(plugin as any, "probeServerHealth").mockResolvedValue(undefined);
            (plugin as any).healthProbeHandle = null;
            (plugin as any).startHealthProbe();
            await vi.advanceTimersByTimeAsync(120_000);
            expect(probeSpy).toHaveBeenCalled();
            vi.useRealTimers();
        });

        it("activateWikiView opens a wiki view in a fresh right leaf", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            const leaf = new WorkspaceLeaf();
            leaf.setViewState = vi.fn().mockResolvedValue(undefined);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(leaf);
            await plugin.activateWikiView();
            expect(leaf.setViewState).toHaveBeenCalledWith({ type: "lilbee-wiki", active: true });
            expect(plugin.app.workspace.revealLeaf).toHaveBeenCalledWith(leaf);
        });

        it("activateWikiView is a no-op when no right leaf is available", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.app.workspace.getLeavesOfType = vi.fn().mockReturnValue([]);
            plugin.app.workspace.getRightLeaf = vi.fn().mockReturnValue(null);
            (plugin.app.workspace.revealLeaf as ReturnType<typeof vi.fn>).mockClear();
            await plugin.activateWikiView();
            expect(plugin.app.workspace.revealLeaf).not.toHaveBeenCalled();
        });

        it("runAdd ignores stream events it has no handler for and still completes", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            async function* withUnhandled() {
                yield { event: SSE_EVENT.PROGRESS, data: { file: "x", current: 1, total: 1 } };
                yield { event: SSE_EVENT.DONE, data: { added: ["x.md"], updated: [], removed: [], failed: [] } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withUnhandled());
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));
            expect(plugin.taskQueue.completed.some((t) => t.status === "done")).toBe(true);
        });

        it("addExternalFiles stores a retry that re-runs the external add", async () => {
            const plugin = await createPlugin({ serverMode: "managed" });
            await plugin.onload();
            plugin.activeModel = "llama3";
            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "boom" } };
            }
            plugin.api.addFiles = vi.fn().mockReturnValue(withError());
            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            const failed = plugin.taskQueue.completed.find((t) => t.status === "failed");
            expect(failed?.retry).toBeDefined();
            const addSpy = vi.spyOn(plugin, "addExternalFiles").mockResolvedValue(undefined);
            await failed!.retry!();
            expect(addSpy).toHaveBeenCalledWith(["/home/user/doc.pdf"]);
        });

        it("addExternalFiles stores a retry that re-uploads in external mode", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            const { node } = await import("../src/node");
            (node.readFileSync as ReturnType<typeof vi.fn>).mockReturnValueOnce(Buffer.from("x"));
            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "boom" } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withError());
            await plugin.addExternalFiles(["/home/user/doc.pdf"]);
            const failed = plugin.taskQueue.completed.find((t) => t.status === "failed");
            expect(failed?.retry).toBeDefined();
            const addSpy = vi.spyOn(plugin, "addExternalFiles").mockResolvedValue(undefined);
            await failed!.retry!();
            expect(addSpy).toHaveBeenCalledWith(["/home/user/doc.pdf"]);
        });

        it("addToLilbee stores a retry that re-adds the same file", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            const file = Object.assign(new TFile(), { path: "notes/a.md", name: "a.md" });
            async function* withError() {
                yield { event: SSE_EVENT.ERROR, data: { message: "boom" } };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(withError());
            await (plugin as any).addToLilbee(file);
            const failed = plugin.taskQueue.completed.find((t) => t.status === "failed");
            expect(failed?.retry).toBeDefined();
            const addSpy = vi.spyOn(plugin as any, "addToLilbee").mockResolvedValue(undefined);
            await failed!.retry!();
            expect(addSpy).toHaveBeenCalledWith(file);
        });

        it("runAdd aborts the stream and reports an idle error when the server stalls", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            async function* hangs(): AsyncGenerator<never> {
                await new Promise<void>(() => {});
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(hangs());
            const run = (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));
            await vi.advanceTimersByTimeAsync(120_000);
            await run;
            vi.useRealTimers();
            expect(Notice.instances.some((n) => n.message === MESSAGES.ERROR_STREAM_IDLE)).toBe(true);
        });

        it("triggerSync ignores DONE payloads that don't parse and completes the task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            async function* withUnparseableDone() {
                yield { event: SSE_EVENT.DONE, data: { not_a_sync_result: true } };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(withUnparseableDone());
            await plugin.triggerSync();
            expect(plugin.taskQueue.completed.some((t) => t.status === "done")).toBe(true);
            expect(Notice.instances.length).toBe(0);
        });

        it("triggerSync warns about an index built by another embedder instead of reporting a summary", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* mismatchedDone() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["a.md"],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        index_mismatch: { message: "This index was built with 'nomic'; lilbee uses 'minilm'." },
                    },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(mismatchedDone());
            await plugin.triggerSync();
            const messages = Notice.instances.map((n) => n.message);
            expect(messages.some((m) => m.includes("This index was built with 'nomic'"))).toBe(true);
            expect(messages.some((m) => m.includes("1 added"))).toBe(false);
        });

        it.each([
            ["a message", "Could not save the held-out list: lock busy", true],
            ["null", null, false],
            ["empty", "", false],
            ["absent", undefined, false],
        ])("triggerSync shows the sync summary's skip_records_error when it is %s", async (_label, value, shown) => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* done() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: ["a.md"],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        skip_records_error: value,
                    },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(done());
            await plugin.triggerSync();
            const messages = Notice.instances.map((n) => n.message);
            expect(messages.includes("Could not save the held-out list: lock busy")).toBe(shown);
            expect(messages.some((m) => m.includes("1 added"))).toBe(true);
        });

        it("triggerSync shows skip_records_error beside the index-mismatch notice", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            Notice.clear();
            async function* done() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        added: [],
                        updated: [],
                        removed: [],
                        failed: [],
                        unchanged: 0,
                        index_mismatch: { message: "mismatch" },
                        skip_records_error: "lock busy",
                    },
                };
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(done());
            await plugin.triggerSync();
            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain("mismatch");
            expect(messages).toContain("lock busy");
        });

        it("addToLilbee shows skip_records_error of the nested sync summary", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            plugin.activeModel = "llama3";
            Notice.clear();
            async function* done() {
                yield {
                    event: SSE_EVENT.DONE,
                    data: {
                        copied: ["test.md"],
                        errors: [],
                        sync: {
                            added: ["test.md"],
                            updated: [],
                            removed: [],
                            failed: [],
                            unchanged: 0,
                            skip_records_error: "lock busy",
                        },
                    },
                };
            }
            plugin.api.uploadFiles = vi.fn().mockReturnValue(done());
            await (plugin as any).addToLilbee(Object.assign(new TFile(), { path: "test.md", name: "test.md" }));
            const messages = Notice.instances.map((n) => n.message);
            expect(messages).toContain("lock busy");
            expect(messages.some((m) => m.includes("1 added"))).toBe(true);
        });

        it("triggerSync aborts the stream and reports an idle error when the server stalls", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin();
            await plugin.onload();
            async function* hangs(): AsyncGenerator<never> {
                await new Promise<void>(() => {});
            }
            plugin.api.syncStream = vi.fn().mockReturnValue(hangs());
            const run = plugin.triggerSync();
            await vi.advanceTimersByTimeAsync(120_000);
            await run;
            vi.useRealTimers();
            expect(Notice.instances.some((n) => n.message === MESSAGES.ERROR_STREAM_IDLE)).toBe(true);
        });

        it("runCrawl aborts the stream and fails the task when the server stalls", async () => {
            vi.useFakeTimers();
            const plugin = await createPlugin();
            await plugin.onload();
            async function* hangs(): AsyncGenerator<never> {
                await new Promise<void>(() => {});
            }
            plugin.api.crawl = vi.fn().mockReturnValue(hangs());
            const run = plugin.runCrawl("https://example.com", 0, 50);
            await vi.advanceTimersByTimeAsync(120_000);
            await run;
            vi.useRealTimers();
            expect(plugin.taskQueue.completed.some((t) => t.status === "failed")).toBe(true);
        });

        it("runCrawl surfaces a sized setup with no room left in the queue without a sub-task", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const realEnqueue = plugin.taskQueue.enqueue.bind(plugin.taskQueue);
            vi.spyOn(plugin.taskQueue, "enqueue").mockImplementation((name, type, retry) => {
                if (name === "Chromium setup") return null;
                return realEnqueue(name, type, retry);
            });
            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield { event: SSE_EVENT.SETUP_DONE, data: { component: "chromium", success: true, error: null } };
                    yield { event: SSE_EVENT.CRAWL_DONE, data: { pages_crawled: 0 } };
                })(),
            );
            vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            await plugin.runCrawl("https://example.com", 0, 50);
            expect(plugin.taskQueue.completed.filter((t) => t.type === "setup").length).toBe(0);
            expect(plugin.taskQueue.completed.some((t) => t.type === "crawl" && t.status === "done")).toBe(true);
        });

        it("runCrawl fails the crawl row on setup failure when the setup sub-task was never queued", async () => {
            const plugin = await createPlugin();
            await plugin.onload();
            const realEnqueue = plugin.taskQueue.enqueue.bind(plugin.taskQueue);
            vi.spyOn(plugin.taskQueue, "enqueue").mockImplementation((name, type, retry) => {
                if (name === "Chromium setup") return null;
                return realEnqueue(name, type, retry);
            });
            plugin.api.crawl = vi.fn().mockReturnValue(
                (async function* () {
                    yield {
                        event: SSE_EVENT.SETUP_START,
                        data: { component: "chromium", size_estimate_bytes: 180_000_000 },
                    };
                    yield {
                        event: SSE_EVENT.SETUP_DONE,
                        data: { component: "chromium", success: false, error: "no disk" },
                    };
                })(),
            );
            const syncSpy = vi.spyOn(plugin, "triggerSync").mockResolvedValue(undefined);
            await plugin.runCrawl("https://example.com", 0, 50);
            expect(plugin.taskQueue.completed.filter((t) => t.type === "setup").length).toBe(0);
            const crawl = plugin.taskQueue.completed.find((t) => t.type === "crawl");
            expect(crawl?.status).toBe("failed");
            expect(syncSpy).not.toHaveBeenCalled();
        });
    });
});

describe("FileProgressTracker", () => {
    it("returns 0 before any file starts", () => {
        const t = new FileProgressTracker();
        expect(t.percent()).toBe(0);
    });

    it("advances on FILE_START proportionally to files remaining", () => {
        const t = new FileProgressTracker();
        t.startFile(1, 4);
        expect(t.percent()).toBe(0);
        t.startFile(2, 4);
        expect(t.percent()).toBe(25);
        t.startFile(4, 4);
        expect(t.percent()).toBe(75);
    });

    it("blends extract fraction into the current file's share", () => {
        const t = new FileProgressTracker();
        t.startFile(1, 2);
        t.setExtractFraction(1, 2);
        // intra = 0.5 * 0.5 = 0.25 ; filesDone = 0 ; pct = 0.25 / 2 * 100 = 12.5 → 13
        expect(t.percent()).toBe(13);
    });

    it("blends embed fraction as the second half of a file's work", () => {
        const t = new FileProgressTracker();
        t.startFile(1, 2);
        t.setEmbedFraction(1, 1);
        // intra = 0 * 0.5 + 1 * 0.5 = 0.5 ; filesDone = 0 ; pct = 0.5 / 2 * 100 = 25
        expect(t.percent()).toBe(25);
    });

    it("resets intra-file fractions when a new file starts", () => {
        const t = new FileProgressTracker();
        t.startFile(1, 2);
        t.setEmbedFraction(1, 1);
        expect(t.percent()).toBe(25);
        t.startFile(2, 2);
        expect(t.percent()).toBe(50);
    });

    it("is clamped to 100", () => {
        const t = new FileProgressTracker();
        t.startFile(2, 2);
        t.setEmbedFraction(10, 1);
        expect(t.percent()).toBeLessThanOrEqual(100);
    });

    it("ignores zero/negative totals to avoid NaN", () => {
        const t = new FileProgressTracker();
        t.startFile(1, 0);
        t.setExtractFraction(1, 0);
        t.setEmbedFraction(1, 0);
        expect(t.percent()).toBe(0);
    });
});

describe("agent integration", () => {
    const okResult = (value: unknown) => ({ isErr: () => false, isOk: () => true, value });
    const errResult = (error: Error) => ({ isErr: () => true, isOk: () => false, error });

    const opencodeConfig = {
        provider: { lilbee: { options: { apiKey: "tok", baseURL: "http://127.0.0.1:7433/v1" } } },
        mcp: { lilbee: { url: "http://127.0.0.1:7433/mcp" } },
        model: "lilbee/Qwen3-8B",
    };

    /** A loaded plugin with an in-memory vault, ready to run the boot hook. */
    async function agentPlugin(agentIntegration?: Record<string, unknown>) {
        const plugin = await createPlugin({
            serverMode: "external",
            ...(agentIntegration ? { agentIntegration } : {}),
        });
        await plugin.loadSettings();
        const files: Record<string, string> = {};
        plugin.app.vault.adapter.exists = vi.fn((p: string) => Promise.resolve(p in files));
        plugin.app.vault.adapter.read = vi.fn((p: string) => Promise.resolve(files[p]));
        plugin.app.vault.adapter.write = vi.fn((p: string, d: string) => {
            files[p] = d;
            return Promise.resolve();
        });
        plugin.persistAll = vi.fn().mockResolvedValue(undefined);
        return { plugin, files };
    }

    beforeEach(() => {
        mockAgentPickerResult = { kind: "dismiss" };
        mockAgentPickerOpen.mockClear();
        Notice.clear();
    });

    describe("settings migration", () => {
        it("defaults the whole block when nothing was stored", async () => {
            const plugin = await createPlugin({ serverMode: "external" });
            await plugin.loadSettings();

            expect(plugin.settings.agentIntegration).toEqual({
                agent: "none",
                keepConfigFresh: true,
                pickerShown: false,
            });
        });

        it("fills in keys added after the user's block was written", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                agentIntegration: { agent: "opencode" },
            });
            await plugin.loadSettings();

            expect(plugin.settings.agentIntegration.agent).toBe("opencode");
            expect(plugin.settings.agentIntegration.keepConfigFresh).toBe(true);
            expect(plugin.settings.agentIntegration.pickerShown).toBe(false);
        });

        it("keeps a stored value that differs from the default", async () => {
            const plugin = await createPlugin({
                serverMode: "external",
                agentIntegration: { agent: "claude", keepConfigFresh: false, pickerShown: true },
            });
            await plugin.loadSettings();

            expect(plugin.settings.agentIntegration).toEqual({
                agent: "claude",
                keepConfigFresh: false,
                pickerShown: true,
            });
        });
    });

    describe("boot refresh", () => {
        it("rewrites the paired agent's config without a notice", async () => {
            const { plugin, files } = await agentPlugin({ agent: "opencode", pickerShown: true });
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );

            await (plugin as any).runAgentBoot();

            expect(JSON.parse(files["opencode.json"]).model).toBe("lilbee/Qwen3-8B");
            expect(Notice.instances).toHaveLength(0);
            expect(plugin.lastAgentWrite?.path).toBe("opencode.json");
        });

        it("does not touch the config when the user turned off keeping it fresh", async () => {
            const { plugin } = await agentPlugin({
                agent: "opencode",
                keepConfigFresh: false,
                pickerShown: true,
            });
            plugin.api.getAgentConfig = vi.fn();

            await (plugin as any).runAgentBoot();

            expect(plugin.api.getAgentConfig).not.toHaveBeenCalled();
        });

        it("does not offer the picker once an agent is paired", async () => {
            const { plugin } = await agentPlugin({ agent: "claude", keepConfigFresh: false, pickerShown: true });
            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
        });

        it("reports a failed write once, as a notice", async () => {
            const { plugin } = await agentPlugin({ agent: "opencode", pickerShown: true });
            plugin.api.getAgentConfig = vi.fn().mockResolvedValue(errResult(new Error("connection refused")));

            await (plugin as any).runAgentBoot();

            expect(Notice.instances).toHaveLength(1);
            expect(Notice.instances[0].message).toContain("connection refused");
            expect(plugin.lastAgentWrite).toBeNull();
        });

        it("absorbs an unexpected failure instead of rejecting", async () => {
            const { plugin } = await agentPlugin({ agent: "opencode", pickerShown: true });
            plugin.api.getAgentConfig = vi.fn().mockRejectedValue(new Error("boom"));

            await expect((plugin as any).runAgentBoot()).resolves.toBeUndefined();
            expect(plugin.journal.entries.some((e: any) => e.message.includes("boom"))).toBe(true);
        });
    });

    describe("first-use picker gating", () => {
        it("offers the picker when an agent CLI is found and nothing is paired", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));

            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).toHaveBeenCalledTimes(1);
        });

        it("stays quiet when no agent CLI is installed", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(
                    okResult({ clients: [{ client: "opencode", cli_detected: false, cli_path: null }] }),
                );

            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
        });

        it("does not ask again once the picker has been answered", async () => {
            const { plugin } = await agentPlugin({ pickerShown: true });
            plugin.api.getAgentConfigIndex = vi.fn();

            await (plugin as any).runAgentBoot();

            expect(plugin.api.getAgentConfigIndex).not.toHaveBeenCalled();
            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
        });

        it("stays out of the way while the setup wizard is open", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));
            plugin.setupWizardOpen = true;

            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
            expect(plugin.settings.agentIntegration.pickerShown).toBe(false);
        });

        it("offers the deferred picker once the setup wizard has closed", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));
            plugin.setupWizardOpen = true;
            await (plugin as any).runAgentBoot();
            plugin.setupWizardOpen = false;

            await plugin.resumeDeferredAgentPicker();

            expect(mockAgentPickerOpen).toHaveBeenCalledTimes(1);
        });

        it("has nothing to resume when the wizard never displaced the picker", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi.fn();

            await plugin.resumeDeferredAgentPicker();

            expect(plugin.api.getAgentConfigIndex).not.toHaveBeenCalled();
        });

        it("stays quiet when the server cannot be asked", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi.fn().mockResolvedValue(errResult(new Error("offline")));

            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
        });

        it("does not open the picker after the plugin unloads", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi.fn().mockImplementation(() => {
                plugin.onunload();
                return Promise.resolve(
                    okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }),
                );
            });

            await (plugin as any).runAgentBoot();

            expect(mockAgentPickerOpen).not.toHaveBeenCalled();
        });

        it("remembers the choice and wires the agent", async () => {
            const { plugin, files } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );
            mockAgentPickerResult = { kind: "connect", client: "opencode", remember: true };

            await (plugin as any).runAgentBoot();

            expect(plugin.settings.agentIntegration.agent).toBe("opencode");
            expect(plugin.settings.agentIntegration.pickerShown).toBe(true);
            expect(files["opencode.json"]).toBeDefined();
        });

        it("connecting answers the question even when the choice is not remembered", async () => {
            const { plugin, files } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );
            mockAgentPickerResult = { kind: "connect", client: "opencode", remember: false };

            await (plugin as any).runAgentBoot();

            // The agent is not persisted, but the question has been answered:
            // without this the picker returned on every managed start.
            expect(plugin.settings.agentIntegration.agent).toBe("none");
            expect(plugin.settings.agentIntegration.pickerShown).toBe(true);
            expect(files["opencode.json"]).toBeDefined();
        });

        it("stops asking when the user says not now", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfigIndex = vi
                .fn()
                .mockResolvedValue(okResult({ clients: [{ client: "opencode", cli_detected: true, cli_path: "/x" }] }));
            mockAgentPickerResult = { kind: "dismiss" };

            await (plugin as any).runAgentBoot();

            expect(plugin.settings.agentIntegration.pickerShown).toBe(true);
            expect(plugin.settings.agentIntegration.agent).toBe("none");
        });
    });

    describe("connect notices", () => {
        it("confirms the agent is connected", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );

            await plugin.applyAgentWiring("opencode");

            expect(Notice.instances[0].message).toContain("connected to lilbee");
        });

        it("points at the settings block for an agent with no vault file", async () => {
            const { plugin } = await agentPlugin();
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(okResult({ client: "hermes", format: "yaml", surfaces: [], content: "models:\n" }));

            await plugin.applyAgentWiring("hermes");

            expect(Notice.instances[0].message).toContain("ready to copy");
        });

        it("offers a reload when it changed a loaded Claudian", async () => {
            const { plugin, files } = await agentPlugin();
            plugin.app.plugins = {
                manifests: { realclaudian: { id: "realclaudian" } },
                enabledPlugins: new Set(["realclaudian"]),
                disablePlugin: vi.fn().mockResolvedValue(undefined),
                enablePlugin: vi.fn().mockResolvedValue(undefined),
            };
            files[".obsidian/plugins/realclaudian/data.json"] = JSON.stringify({ providerConfigs: {} });
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );

            await plugin.applyAgentWiring("opencode");

            const reload = Notice.instances.find((n) => n.message.includes("Reload Claudian"));
            expect(reload).toBeDefined();
            reload!.messageEl.children[0].trigger("click");
            await flush();
            expect(plugin.app.plugins.disablePlugin).toHaveBeenCalledWith("realclaudian");
            expect(plugin.app.plugins.enablePlugin).toHaveBeenCalledWith("realclaudian");
        });

        it("stays quiet about Claudian when it is not loaded", async () => {
            const { plugin, files } = await agentPlugin();
            plugin.app.plugins = {
                manifests: { realclaudian: { id: "realclaudian" } },
                enabledPlugins: new Set<string>(),
            };
            files[".obsidian/plugins/realclaudian/data.json"] = JSON.stringify({ providerConfigs: {} });
            plugin.api.getAgentConfig = vi
                .fn()
                .mockResolvedValue(
                    okResult({ client: "opencode", format: "json", surfaces: [], config: opencodeConfig }),
                );

            await plugin.applyAgentWiring("opencode");

            expect(Notice.instances.some((n) => n.message.includes("Reload it"))).toBe(false);
        });
    });
});

describe("wiki enablement", () => {
    it("reads the stored setting, so there is no second flag to drift", async () => {
        const plugin = await createPlugin({ serverMode: "external", wikiEnabled: false });
        await plugin.loadSettings();

        expect(plugin.wikiEnabled).toBe(false);
        plugin.settings.wikiEnabled = true;
        expect(plugin.wikiEnabled).toBe(true);
        plugin.settings.wikiEnabled = false;
        expect(plugin.wikiEnabled).toBe(false);
    });
});

describe("profile commands", () => {
    const PROFILE_COMMANDS = [
        "profile-choose",
        "profile-save-as",
        "profile-update",
        "profile-discard",
        "profile-manage",
        "profile-import",
        "profile-export",
        "profile-duplicate",
        "profile-rename",
        "profile-delete",
    ];

    async function commands() {
        const plugin = await createPlugin();
        await plugin.onload();
        const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls;
        const byId = (id: string) => calls.find((c) => c[0]?.id === id)![0];
        return { plugin, byId };
    }

    beforeEach(() => {
        for (const flow of Object.values(profileFlows)) flow.mockReset();
    });

    it("registers one palette entry per profile action, each offered only while the server is ready", async () => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);
        for (const id of PROFILE_COMMANDS) expect(byId(id).checkCallback(true), id).toBe(false);
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        for (const id of PROFILE_COMMANDS) expect(byId(id).checkCallback(true), id).toBe(true);
        expect(Object.values(profileFlows).every((flow) => flow.mock.calls.length === 0)).toBe(true);
    });

    it.each([
        ["profile-choose", "apply", "chooseProfile"],
        ["profile-export", "export", "exportProfile"],
        ["profile-duplicate", "duplicate", "duplicateProfile"],
        ["profile-rename", "rename", "renameProfile"],
        ["profile-delete", "delete", "deleteProfile"],
    ] as const)("%s picks a profile the %s action takes, then runs it", async (id, action, flow) => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        byId(id).checkCallback(false);
        expect(profileFlows.pickProfileFor).toHaveBeenCalledWith(plugin, action, expect.any(Function));
        const run = profileFlows.pickProfileFor.mock.calls[0][2] as (entry: { name: string }) => void;
        run({ name: "Court filings" });
        expect(profileFlows[flow]).toHaveBeenCalledWith(plugin, "Court filings");
    });

    it.each([
        ["profile-save-as", "saveProfileAs"],
        ["profile-update", "updateProfile"],
        ["profile-discard", "discardProfileChanges"],
    ] as const)("%s runs on the active profile, and not at all when there is none", async (id, flow) => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        profileFlows.activeProfileName.mockResolvedValueOnce("Default").mockResolvedValueOnce(null);
        byId(id).checkCallback(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(profileFlows[flow]).toHaveBeenCalledWith(plugin, "Default");
        byId(id).checkCallback(false);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(profileFlows[flow]).toHaveBeenCalledTimes(1);
    });

    it("manage opens the library and import runs the import", async () => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        byId("profile-manage").checkCallback(false);
        byId("profile-import").checkCallback(false);
        expect(profileFlows.libraryOpen).toHaveBeenCalled();
        expect(profileFlows.importProfile).toHaveBeenCalledWith(plugin);
    });
});

describe("analyze commands and tip", () => {
    async function commands() {
        const plugin = await createPlugin();
        await plugin.onload();
        const calls = (plugin.addCommand as ReturnType<typeof vi.fn>).mock.calls;
        const byId = (id: string) => calls.find((c) => c[0]?.id === id)![0];
        return { plugin, byId };
    }

    beforeEach(() => {
        for (const flow of Object.values(analyzeFlows)) flow.mockReset();
    });

    it("registers the analyze and dismiss-tip commands, offered only while the server is ready", async () => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(false);
        expect(byId("analyze-vault").checkCallback(true)).toBe(false);
        expect(byId("analyze-dismiss-tip").checkCallback(true)).toBe(false);
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        expect(byId("analyze-vault").checkCallback(true)).toBe(true);
        expect(byId("analyze-dismiss-tip").checkCallback(true)).toBe(true);
        expect(analyzeFlows.runAnalyze).not.toHaveBeenCalled();
        expect(analyzeFlows.dismissAnalyzeTip).not.toHaveBeenCalled();
    });

    it("analyze-vault runs the analyze modal on the plugin", async () => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        byId("analyze-vault").checkCallback(false);
        expect(analyzeFlows.runAnalyze).toHaveBeenCalledWith(plugin);
    });

    it("analyze-dismiss-tip hides the tip", async () => {
        const { plugin, byId } = await commands();
        vi.spyOn(plugin as any, "isLilbeeReady").mockReturnValue(true);
        byId("analyze-dismiss-tip").checkCallback(false);
        expect(analyzeFlows.dismissAnalyzeTip).toHaveBeenCalledWith(plugin);
    });

    it("shows the tip before a user-triggered sync starts", async () => {
        const plugin = await createPlugin();
        await plugin.onload();
        async function* noEvents() {}
        plugin.api.syncStream = vi.fn().mockReturnValue(noEvents());

        await plugin.triggerSync();

        expect(analyzeFlows.maybeShowAnalyzeTip).toHaveBeenCalledWith(plugin);
    });

    it("shows no tip before an automatic sync", async () => {
        const plugin = await createPlugin();
        await plugin.onload();
        async function* noEvents() {}
        plugin.api.syncStream = vi.fn().mockReturnValue(noEvents());

        await plugin.triggerSync(undefined, SYNC_TRIGGER.AUTOMATIC);

        expect(analyzeFlows.maybeShowAnalyzeTip).not.toHaveBeenCalled();
    });

    it("shows the tip before an add starts", async () => {
        const plugin = await createPlugin({ serverMode: "managed" });
        await plugin.onload();
        plugin.activeModel = "llama3";
        async function* noEvents() {}
        plugin.api.addFiles = vi.fn().mockReturnValue(noEvents());

        await plugin.addExternalFiles(["/home/user/a.md"]);

        expect(analyzeFlows.maybeShowAnalyzeTip).toHaveBeenCalledWith(plugin);
    });
});

describe("the upgrade pill follows the library, not only the health probe", () => {
    const BASE_URL = "http://127.0.0.1:7433";
    const TABLE = (v: object = {}) => ({ phase: "table", tables_done: 2, tables_total: 5, elapsed_s: 4, ...v });
    const originalFetch = (globalThis as any).window?.fetch;

    function res(status: number, body: unknown): Response {
        const text = JSON.stringify(body);
        return {
            ok: status >= 200 && status < 300,
            status,
            headers: { get: (n: string) => (n === "Retry-After" ? "10" : null) },
            text: () => Promise.resolve(text),
            json: () => Promise.resolve(body),
            body: null,
        } as unknown as Response;
    }

    /** The server as the pinned lilbee serves it: one upgrade state, three kinds of route. */
    function serverWith(state: { upgrade: unknown; upgradeBodyOnLibrary: boolean }) {
        return vi.fn(async (url: string) => {
            const path = new URL(url).pathname;
            if (path === "/api/health") {
                return res(200, { status: "ok", version: "0.6.90b449", upgrade: state.upgrade });
            }
            if (path.startsWith("/api/engines")) return res(200, {});
            if (state.upgradeBodyOnLibrary) {
                return res(503, {
                    status_code: 503,
                    detail: "lilbee is upgrading the library.",
                    upgrade: state.upgrade,
                });
            }
            return res(200, []);
        });
    }

    function serve(f: unknown) {
        (globalThis as any).window = (globalThis as any).window ?? globalThis;
        (globalThis as any).window.fetch = f;
    }

    async function wired(chat?: "loading") {
        const plugin = await createPlugin({ serverMode: "external" });
        await plugin.onload();
        (plugin as any).serverEverReady = true;
        const { LilbeeClient: Real } = await vi.importActual<typeof import("../src/api")>("../src/api");
        const client = new Real(BASE_URL, "t");
        client.setOutcomeCallback((o, upgrade) => (plugin as any).handleRequestOutcome(o, upgrade));
        (plugin as any).api = client;
        if (chat === "loading") (plugin as any).chatStatus = CHAT_STATUS.LOADING;
        return { plugin, client };
    }

    const pill = (p: unknown): string => (p as any).statusBarEl.textContent;

    beforeEach(() => {
        Plugin.clearIntervals();
    });

    afterEach(() => {
        (globalThis as any).window.fetch = originalFetch;
    });

    it("C1 health reports an upgrade: the pill shows progress", async () => {
        const { plugin } = await wired();
        serve(serverWith({ upgrade: TABLE(), upgradeBodyOnLibrary: false }));
        await (plugin as any).probeServerHealth();
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(2, 5));
    });

    it("C2 the probe's own 200 during the upgrade leaves the pill", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: TABLE(), upgradeBodyOnLibrary: false }));
        await (plugin as any).probeServerHealth();
        await client.health();
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(2, 5));
    });

    it("R1 a library route 200 after the upgrade ended clears the pill with no probe", async () => {
        const { plugin, client } = await wired();
        const state = { upgrade: TABLE() as unknown, upgradeBodyOnLibrary: false };
        serve(serverWith(state));
        await (plugin as any).probeServerHealth();
        state.upgrade = null;
        await client.search("x");
        expect(pill(plugin)).toContain("ready");
        expect((plugin as any).libraryUpgrade).toBeNull();
    });

    it("R1b a library route 200 clears the pill while a chat in flight makes the probe skip", async () => {
        const { plugin, client } = await wired();
        const state = { upgrade: TABLE() as unknown, upgradeBodyOnLibrary: false };
        serve(serverWith(state));
        await (plugin as any).probeServerHealth();
        state.upgrade = null;
        (plugin as any).chatInFlight = 1;
        await (plugin as any).probeServerHealth();
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(2, 5));
        await client.search("x");
        expect(pill(plugin)).toContain("ready");
    });

    it("R2 a 200 from a route that never opens the library leaves the pill", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: TABLE(), upgradeBodyOnLibrary: false }));
        await (plugin as any).probeServerHealth();
        await client.fetchWithRetry(`${BASE_URL}/api/engines/roles`);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(2, 5));
    });

    it("R3 a 500 after an upgrade paints error and keeps the state until a probe ends the upgrade", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: TABLE(), upgradeBodyOnLibrary: false }));
        await (plugin as any).probeServerHealth();
        serve(vi.fn(async () => res(500, { detail: "boom" })));
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain("error");
        expect((plugin as any).libraryUpgrade).not.toBeNull();
        serve(serverWith({ upgrade: null, upgradeBodyOnLibrary: false }));
        await (plugin as any).probeServerHealth();
        expect(pill(plugin)).toContain("ready");
    });

    it("R4 the probe ends the upgrade", async () => {
        const { plugin } = await wired();
        const state = { upgrade: TABLE() as unknown, upgradeBodyOnLibrary: false };
        serve(serverWith(state));
        await (plugin as any).probeServerHealth();
        state.upgrade = null;
        await (plugin as any).probeServerHealth();
        expect(pill(plugin)).toContain("ready");
    });

    it("R5 chat warming owns the pill: a library 200 does not repaint ready", async () => {
        const { plugin, client } = await wired("loading");
        serve(serverWith({ upgrade: null, upgradeBodyOnLibrary: false }));
        (plugin as any).libraryUpgrade = TABLE();
        (plugin as any).updateStatusBar(MESSAGES.STATUS_WARMING, "primary");
        await client.search("x");
        expect(pill(plugin)).toContain("warming");
        expect((plugin as any).libraryUpgrade).toBeNull();
    });

    it("R6 queued work owns the pill: a library 200 does not repaint ready", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: null, upgradeBodyOnLibrary: false }));
        (plugin as any).libraryUpgrade = TABLE();
        (plugin as any).updateStatusBar("lilbee: syncing 3/9", "primary");
        Object.defineProperty((plugin as any).taskQueue, "activeAll", { get: () => [{}], configurable: true });
        await client.search("x");
        expect(pill(plugin)).toContain("syncing");
    });

    it("P1 a 503 body with progress shows N of M with no probe", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: TABLE({ tables_done: 3, tables_total: 7 }), upgradeBodyOnLibrary: true }));
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(3, 7));
    });

    it("P2 a later 503 body moves the progress forward", async () => {
        const { plugin, client } = await wired();
        const state = { upgrade: TABLE({ tables_done: 1, tables_total: 7 }) as unknown, upgradeBodyOnLibrary: true };
        serve(serverWith(state));
        await client.search("x").catch(() => undefined);
        state.upgrade = TABLE({ tables_done: 4, tables_total: 7 });
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING_PROGRESS(4, 7));
    });

    it("P3 a 503 body, then a library 200: the pill clears with no probe", async () => {
        const { plugin, client } = await wired();
        const state = { upgrade: TABLE() as unknown, upgradeBodyOnLibrary: true };
        serve(serverWith(state));
        await client.search("x").catch(() => undefined);
        expect((plugin as any).libraryUpgrade).not.toBeNull();
        state.upgradeBodyOnLibrary = false;
        state.upgrade = null;
        await client.search("x");
        expect(pill(plugin)).toContain("ready");
    });

    it("P4 a 503 body with upgrade null reads as opening the library", async () => {
        const { plugin, client } = await wired();
        serve(serverWith({ upgrade: null, upgradeBodyOnLibrary: true }));
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_OPENING_LIBRARY);
        expect((plugin as any).libraryUpgrade).toBeNull();
    });

    it("P5 a 503 body in phase waiting shows the plain text, never 0 of 0", async () => {
        const { plugin, client } = await wired();
        const waiting = { phase: "waiting", tables_done: 0, tables_total: 0, elapsed_s: 1 };
        serve(serverWith({ upgrade: waiting, upgradeBodyOnLibrary: true }));
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING);
        expect(pill(plugin)).not.toContain("0 of 0");
        expect((plugin as any).libraryUpgrade).toEqual(waiting);
    });

    it("P6 a 503 body in phase failed paints no progress and sets no state", async () => {
        const { plugin, client } = await wired();
        const failed = { phase: "failed", tables_done: 2, tables_total: 5, elapsed_s: 9 };
        serve(serverWith({ upgrade: failed, upgradeBodyOnLibrary: true }));
        await client.search("x").catch(() => undefined);
        expect(pill(plugin)).toContain(MESSAGES.STATUS_UPGRADING);
        expect(pill(plugin)).not.toContain("2 of 5");
        expect((plugin as any).libraryUpgrade).toBeNull();
    });
});
