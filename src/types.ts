import type { DownloadProgress, EnsureResult, LauncherErrorCode, Variant } from "lilbee";

export interface Excerpt {
    content: string;
    page_start: number | null;
    page_end: number | null;
    line_start: number | null;
    line_end: number | null;
    relevance: number;
}

export interface DocumentResult {
    source: string;
    content_type: string;
    excerpts: Excerpt[];
    best_relevance: number;
}

/** How ready the server's chat engine is. A bare `chat_ready` bool cannot tell a
 *  fleet that is loading apart from one that never started or that failed. */
export type ChatStatus = "ready" | "loading" | "not_started" | "error";

export const CHAT_STATUS = {
    READY: "ready",
    LOADING: "loading",
    NOT_STARTED: "not_started",
    ERROR: "error",
} as const satisfies Record<string, ChatStatus>;

/** The stage a chat-model cold load is in, from `GET /api/warm/stream`. */
export type WarmPhase = "starting" | "reading_weights" | "loading_engine" | "ready" | "error";

export const WARM_PHASE = {
    STARTING: "starting",
    READING_WEIGHTS: "reading_weights",
    LOADING_ENGINE: "loading_engine",
    READY: "ready",
    ERROR: "error",
} as const satisfies Record<string, WarmPhase>;

/** One `warm` event. Bytes are zero outside `reading_weights`, the only phase
 *  with a byte signal. */
export interface WarmProgress {
    phase: WarmPhase;
    model_ref: string | null;
    bytes_done: number;
    bytes_total: number;
    detail: string | null;
    error: string | null;
    elapsed_s: number;
}

/** A degradation the server reports: answers still come back, but worse. */
export interface HealthWarning {
    code: string;
    message: string;
    remedy?: string | null;
}

/** `GET /api/health`. Every chat field is absent on older servers. */
export type UpgradePhase = "waiting" | "table" | "done" | "failed";

export const UPGRADE_PHASE = {
    WAITING: "waiting",
    TABLE: "table",
    DONE: "done",
    FAILED: "failed",
} as const satisfies Record<string, UpgradePhase>;

/** The one-time library upgrade a server reports in `/api/health` while it runs. */
export interface LibraryUpgrade {
    phase: UpgradePhase;
    tables_done: number;
    tables_total: number;
}

export interface HealthResponse {
    status: string;
    version: string;
    /** True once the chat engine is loaded and can serve a first token. */
    chat_ready?: boolean;
    chat_status?: ChatStatus;
    /** Why the engine failed to come up; set when `chat_status` is `error`. */
    chat_error?: string | null;
    /** Per-slot context window the chat engine serves; null when not up. */
    chat_ctx?: number | null;
    /** Batching slots the engine serves, which is its real request concurrency. */
    chat_slots?: number | null;
    /** Prompt tokens processed for a prefill in flight; null when idle. */
    chat_prefill_processed?: number | null;
    chat_prefill_total?: number | null;
    /** Degradations the server is reporting; absent on older servers. */
    warnings?: HealthWarning[];
    /** The library upgrade while it runs; null or absent otherwise. */
    upgrade?: LibraryUpgrade | null;
}

/** Whether a citation states a fact from the source or an inference drawn from it. */
export type ClaimType = "fact" | "inference";

export const CLAIM_TYPE = {
    FACT: "fact",
    INFERENCE: "inference",
} as const satisfies Record<string, ClaimType>;

/** How a `fetchResult` request concluded, reported to the status bar. */
export type RequestOutcome =
    "ok" | "library_ok" | "auth_error" | "server_error" | "unreachable" | "starting" | "upgrading";

export const REQUEST_OUTCOME = {
    OK: "ok",
    LIBRARY_OK: "library_ok",
    AUTH_ERROR: "auth_error",
    SERVER_ERROR: "server_error",
    UNREACHABLE: "unreachable",
    STARTING: "starting",
    UPGRADING: "upgrading",
} as const satisfies Record<string, RequestOutcome>;

/** Path prefixes the server answers without opening the library, so a 200 from one proves nothing about it. */
export const NO_LIBRARY_PATHS = [
    "/api/health",
    "/api/warm/stream",
    "/api/shutdown",
    "/mcp",
    "/api/agent-config",
    "/api/analyze/state",
    "/api/config",
    "/api/engines",
    "/api/gpus",
    "/api/models",
    "/api/placement",
    "/api/presets",
    "/api/profiles",
    "/api/sessions",
    "/api/wiki",
    "/setup/crawler/status",
    "/v1/models",
] as const;

/** Prefix of the `source` of a recalled memory (`memory:<id>`). */
export const MEMORY_SOURCE_PREFIX = "memory:";

export interface Source {
    source: string;
    content_type: string;
    distance: number;
    chunk: string;
    page_start: number | null;
    page_end: number | null;
    line_start: number | null;
    line_end: number | null;
    chunk_type?: "raw" | "wiki";
    claim_type?: ClaimType;
    /**
     * Relative path within the vault when the server is managed and
     * `documents_dir` is inside the user's vault. `null` for external servers
     * where the file is not accessible as a vault-relative path.
     */
    vault_path?: string | null;
    /** Set only on a recalled memory (`source` is `memory:<id>`); absent on older servers. */
    memory_id?: string | null;
    /** The plain one-line name of the source (`host · title` for a crawled page); shown as text, never as markdown. */
    label?: string | null;
    /** The `[n]` the answer cites this source by; absent on a chunk the answer's context did not hold. */
    citation_number?: number | null;
}

/**
 * Returned by `GET /api/source?source=...`. When `raw=1` the server streams
 * bytes with the original `Content-Type`; this shape is used for the JSON
 * response only.
 */
export interface SourceContent {
    markdown: string;
    content_type: string;
    crawled_at?: string;
    title?: string;
}

export interface ModelInfo {
    name: string;
    size_gb: number;
    min_ram_gb: number;
    description: string;
    installed: boolean;
    source?: string;
}

export interface ModelCatalog {
    active: string;
    catalog: ModelInfo[];
    installed: string[];
}

export interface ModelsResponse {
    chat: ModelCatalog;
    embedding?: ModelCatalog;
    vision?: ModelCatalog;
    reranker?: ModelCatalog;
}

export interface ConfigResponse {
    reranker_model: string | null;
    rerank_candidates: number;
    vision_model: string | null;
    rag_system_prompt?: string;
    general_system_prompt?: string;
    chat_mode?: ChatMode;
    embedding_model?: string;
    wiki?: boolean;
    worker_pool_eager_start?: boolean;
    vision_load_budget_s?: number;
    chunk_size?: number;
    chunk_overlap?: number;
    max_chunks_per_file?: number;
    max_tokens?: number;
    show_reasoning?: boolean;
    chat_compaction?: boolean;
    max_reasoning_chars?: number;
    model_keep_alive?: string;
    gpu_memory_fraction?: number;
    // Fleet / GPU placement knobs (lilbee feat/local-model-api). Replica counts
    // of 0 mean "auto" (one per GPU). `placement` is the manual spec JSON when
    // set; it is read-only here — change it through the placement endpoints, not
    // a generic config PATCH.
    embed_replicas?: number;
    vision_replicas?: number;
    flash_attention?: boolean | null;
    kv_cache_type?: KvCacheType;
    n_gpu_layers?: number | null;
    gpu_devices?: string | null;
    placement?: string | null;
    candidate_multiplier?: number;
    max_distance?: number;
    min_relevance_score?: number;
    max_context_sources?: number;
    diversity_max_per_source?: number;
    mmr_lambda?: number;
    crawl_render_mode?: CrawlRenderMode;
    [key: string]: unknown;
}

export type CrawlRenderMode = "http" | "browser";

/** The login one crawl sends to its start host; an empty field is unset. */
export interface CrawlLogin {
    authorization: string;
    username: string;
    password: string;
    cookie: string;
}

export const CRAWL_RENDER_MODE = {
    HTTP: "http",
    BROWSER: "browser",
} as const satisfies Record<string, CrawlRenderMode>;

/** KV-cache element type for the chat fleet. Mirrors the server's KvCacheType. */
export type KvCacheType = "f16" | "f32" | "q8_0" | "q4_0";

export const KV_CACHE_TYPE = {
    F16: "f16",
    F32: "f32",
    Q8_0: "q8_0",
    Q4_0: "q4_0",
} as const satisfies Record<string, KvCacheType>;

export const CONFIG_KEY = {
    TOP_K: "top_k",
    RAG_SYSTEM_PROMPT: "rag_system_prompt",
    GENERAL_SYSTEM_PROMPT: "general_system_prompt",
    CHAT_MODE: "chat_mode",
    SHOW_REASONING: "show_reasoning",
    CHAT_COMPACTION: "chat_compaction",
    CRAWL_RENDER_MODE: "crawl_render_mode",
} as const;

export type ChatMode = "search" | "chat";

export const CHAT_MODE = {
    SEARCH: "search",
    CHAT: "chat",
} as const satisfies Record<string, ChatMode>;

export type CatalogSource = "native" | "frontier" | "ollama" | "lm_studio";

export const CATALOG_SOURCE = {
    NATIVE: "native",
    FRONTIER: "frontier",
    OLLAMA: "ollama",
    LM_STUDIO: "lm_studio",
} as const satisfies Record<string, CatalogSource>;

/** Sources rendered in the shared "hosted" area: selectable, no download.
 * Frontier (cloud API key) plus the local servers (Ollama, LM Studio). */
export const HOSTED_SOURCES: ReadonlySet<CatalogSource> = new Set<CatalogSource>([
    CATALOG_SOURCE.FRONTIER,
    CATALOG_SOURCE.OLLAMA,
    CATALOG_SOURCE.LM_STUDIO,
]);

export type KeyStatus = "ready" | "missing_key";

export const KEY_STATUS = {
    READY: "ready",
    MISSING_KEY: "missing_key",
} as const satisfies Record<string, KeyStatus>;

export type Capability = "api_keys" | "crawling" | "crawling_browser" | "wiki";

export const CAPABILITY = {
    API_KEYS: "api_keys",
    // CRAWLING is the crawler package; CRAWLING_BROWSER also needs Playwright Chromium.
    CRAWLING: "crawling",
    CRAWLING_BROWSER: "crawling_browser",
    WIKI: "wiki",
} as const satisfies Record<string, Capability>;

export type CatalogTab = "discover" | "chat" | "embed" | "vision" | "rerank" | "library";

export const CATALOG_TAB = {
    DISCOVER: "discover",
    CHAT: "chat",
    EMBED: "embed",
    VISION: "vision",
    RERANK: "rerank",
    LIBRARY: "library",
} as const satisfies Record<string, CatalogTab>;

export type HardwareFit = "fits" | "tight" | "wont_run";

export const HARDWARE_FIT = {
    FITS: "fits",
    TIGHT: "tight",
    WONT_RUN: "wont_run",
} as const satisfies Record<string, HardwareFit>;

/**
 * Whether the connected lilbee server can run a catalog model, derived from its
 * architecture. `supported` is the common case (no badge); `unsupported` means
 * the server's runtime can't load it (gate the download); `unknown` means the
 * server couldn't classify the architecture (surface it, but don't block).
 */
export type ModelCompat = "supported" | "unsupported" | "unknown";

export const MODEL_COMPAT = {
    SUPPORTED: "supported",
    UNSUPPORTED: "unsupported",
    UNKNOWN: "unknown",
} as const satisfies Record<string, ModelCompat>;

export type DiscoverRail = "for_you" | "your_collection" | "fresh";

/** Vault folder that holds the managed documents when content is stored in the vault. */
export const MANAGED_DOCS_PREFIX = "lilbee/";

export const DISCOVER_RAIL = {
    FOR_YOU: "for_you",
    YOUR_COLLECTION: "your_collection",
    FRESH: "fresh",
} as const satisfies Record<string, DiscoverRail>;

/** `PUT /api/models/<role>`. The server resolves the ref it was given and says
 *  whether the change invalidates the index. */
export interface SetModelResponse {
    model: string;
    reindex_required: boolean;
    /** Notices about the change; the server leaves it empty or out when it has none. */
    warnings?: string[];
}

export interface StatusResponse {
    config: Record<string, string>;
    document_count: number;
    /** Held-out files, capped by the server; `skipped_total` is the real count. */
    skipped?: SkippedSource[];
    skipped_total?: number;
    /** What happens to scanned pages: the engine that reads them, or that they are skipped. */
    ocr_note?: string;
    /** The newest sources only; `document_count` is the real count and `/api/documents` pages the rest. */
    sources: { filename: string; chunk_count: number }[];
    total_chunks: number;
}

/** `GET /api/wiki/status`. The wiki counters live here; `/api/status` has none. */
export interface WikiStatusResponse {
    wiki_enabled: boolean;
    summaries: number;
    drafts: number;
    pages: number;
    lint_errors: number;
    lint_warnings: number;
}

/** A file a skip marker holds out of the index, with the reason the server recorded. */
export interface SkippedSource {
    filename: string;
    reason: string;
}

/** The index holds vectors from an embedding model other than the configured one. */
export interface IndexMismatch {
    /** Server text naming the persisted and the configured model. */
    message: string;
}

export interface SyncDone {
    added: string[];
    updated: string[];
    removed: string[];
    unchanged: number;
    failed: string[];
    skipped: string[];
    held_out: SkippedSource[];
    /** Absent on servers that do not report it; only a rebuild clears it. */
    index_mismatch?: IndexMismatch | null;
    /** Set when this run could not save its list of held-out files; absent or null otherwise. */
    skip_records_error?: string | null;
}

/** An add stream's terminal summary: the sync it ran, plus the add-only outcomes. */
export interface AddDone extends SyncDone {
    /** Sources the knowledge base already tracks; not registered again, and no user action needed. */
    tracked: string[];
    /** Labels another source already holds; nothing was registered for them. */
    name_taken: string[];
    /** Paths inside a registered source or around the documents directory; none was registered. */
    overlapping: string[];
    /** Refused paths, as `name: reason` or a bare path that does not exist. */
    errors: string[];
    /** Registered folders a new parent folder took in. */
    absorbed: string[];
    /** Sources another ingest holds; this add did not attempt them. */
    already_ingesting: string[];
}

/** Audio and video extensions dropped before an upload; no server reads them. Lowercase, with the dot. */
export const UPLOAD_REFUSED_EXTENSIONS: readonly string[] = [
    ".m1v",
    ".m2v",
    ".m4a",
    ".m4v",
    ".mp3",
    ".mp4",
    ".mp4v",
    ".mpe",
    ".mpeg",
    ".mpg",
    ".mpg4",
    ".mpga",
    ".wav",
    ".webm",
];

/** Recovery options for a sync. Both default off (a plain incremental sync). */
export interface SyncOptions {
    /** Drop the whole index and re-embed every document from scratch. */
    forceRebuild?: boolean;
    /** Clear skip markers so files skipped on a previous sync are retried. */
    retrySkipped?: boolean;
}

/** Who asked for a sync. Only a user-initiated one reports that a sync is already pending. */
export type SyncTrigger = "user" | "automatic";

export const SYNC_TRIGGER = {
    USER: "user",
    AUTOMATIC: "automatic",
} as const satisfies Record<string, SyncTrigger>;

export interface GenerationOptions {
    temperature?: number;
    top_p?: number;
    top_k?: number;
    repeat_penalty?: number;
    num_ctx?: number;
    seed?: number;
}

/** Object-shaped `data` may carry an optional `banner` string the chat view renders above the answer bubble. */
export interface SSEEvent {
    event: string;
    data: unknown;
}

/** `data` of the final `done` event of a model pull; `warning` is set when the model installed but is incomplete. */
export interface PullDoneData {
    warning?: string;
}

export interface Message {
    role: "user" | "assistant" | "system";
    content: string;
}

/** Author of a persisted chat turn. Narrower than `Message.role`: the store has no system turns. */
export type SessionRole = "user" | "assistant";

export const SESSION_ROLE = {
    USER: "user",
    ASSISTANT: "assistant",
} as const satisfies Record<string, SessionRole>;

/** A session's metadata, without its transcript. Body of each `GET /api/sessions` row. */
export interface SessionMeta {
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
    model_ref: string;
    scope: string;
    message_count: number;
    /** Owning surface (`tui`/`http`/`cli`); the list route only returns these human origins. */
    origin: string;
}

/** One entry of a turn's Sources list as the plugin saves it. */
export interface SessionSourceRefInput {
    source: string;
    /** The `[n]` the answer cites the source by; null when unknown. */
    citation_number: number | null;
}

/** One entry of a saved turn's Sources list, with the label the server computes when it reads the turn. */
export interface SessionSourceRef extends SessionSourceRefInput {
    /** The plain one-line name of the source; shown as text, never as markdown. */
    label: string;
}

/** One persisted turn. `content` holds no Sources list: `source_refs` carries it. */
export interface SessionMessageItem {
    role: SessionRole;
    content: string;
    sources: string[];
    ts: string;
    source_refs?: SessionSourceRef[];
}

/** Body of `GET /api/sessions/{id}`, and of create/append. `summary` is `""` until compaction has folded turns away. */
export interface SessionDetail {
    meta: SessionMeta;
    messages: SessionMessageItem[];
    summary: string;
}

/** A session's markdown export and the file name the server gives it; null when the server names none. */
export interface SessionExport {
    markdown: string;
    fileName: string | null;
}

export interface SessionListResponse {
    sessions: SessionMeta[];
}

/** Data of a `compacting` SSE event: batch progress while the server condenses. */
export interface CompactingEventData {
    batch?: number;
    batches?: number;
}

/** One search step that ran in a weaker mode; `remedy` is null when the server has no advice. */
export interface SearchDegradedWarning {
    code: string;
    message: string;
    remedy: string | null;
}

/** Data of a `search_degraded` SSE event: the warnings for one chat turn, in server order. */
export interface SearchDegradedEventData {
    warnings: SearchDegradedWarning[];
}

/** Data of a `compaction` SSE event: what a chat turn folded away before answering. */
export interface CompactionEventData {
    summary: string;
    condensed: number;
    /** Turns dropped with no notes; shown plainly rather than hidden. */
    stranded: number;
}

/** Conversation state a chat stream carries so the server can window and compact it. */
export interface ConversationState {
    summary: string;
    sessionId: string | null;
}

export interface SessionRenameResponse {
    id: string;
    title: string;
}

export interface SessionDeleteResponse {
    id: string;
    deleted: boolean;
}

export type ServerState = "stopped" | "downloading" | "starting" | "ready" | "error";

export const SERVER_STATE = {
    STOPPED: "stopped",
    DOWNLOADING: "downloading",
    STARTING: "starting",
    READY: "ready",
    ERROR: "error",
} as const satisfies Record<string, ServerState>;

/**
 * Progress phases emitted by the managed-server start flow to any observer that
 * passes an `onProgress` handler — currently the setup wizard, which shows
 * binary-download and server-startup state inline while the user waits on the
 * Server step. Lives here (not in main.ts) so leaf views can import the
 * constant without pulling in the plugin entry point and risking a circular
 * value import.
 */
export type ManagedServerProgressPhase = "downloading" | "starting" | "ready" | "error";

export const MANAGED_PHASE = {
    DOWNLOADING: "downloading",
    STARTING: "starting",
    READY: "ready",
    ERROR: "error",
} as const satisfies Record<string, ManagedServerProgressPhase>;

export interface ManagedServerProgress {
    phase: ManagedServerProgressPhase;
    message: string;
    /** 0-100 while the server binary downloads; absent when the size is unknown. */
    percent?: number;
}

export type ManagedServerProgressHandler = (event: ManagedServerProgress) => void;

export type ServerMode = "managed" | "external";

export const SERVER_MODE = {
    MANAGED: "managed",
    EXTERNAL: "external",
} as const satisfies Record<string, ServerMode>;

/** How the API client opens the message it throws for a non-ok response. */
export const SERVER_STATUS_PREFIX = "Server responded";

/** HTTP statuses callers branch on with `isHttpStatus`. */
export const HTTP_STATUS = {
    NOT_FOUND: 404,
    CONFLICT: 409,
} as const;

/** Three-way result of the managed-mode consent modal. */
export type ManagedConsentResultKind = "download" | "external" | "cancel";

export type ManagedConsentResult = { kind: "download" } | { kind: "external" } | { kind: "cancel" };

export const MANAGED_CONSENT_RESULT = {
    DOWNLOAD: "download",
    EXTERNAL: "external",
    CANCEL: "cancel",
} as const satisfies Record<string, ManagedConsentResultKind>;

/** Outcome of the consent-then-start gate the plugin runs before a managed binary download. */
export type SetupOutcomeKind = "started" | "switched-to-external" | "canceled";

export type SetupOutcome =
    { kind: "started"; mode: ServerMode } | { kind: "switched-to-external" } | { kind: "canceled" };

export const SETUP_OUTCOME = {
    STARTED: "started",
    SWITCHED_TO_EXTERNAL: "switched-to-external",
    CANCELED: "canceled",
} as const satisfies Record<string, SetupOutcomeKind>;

export type SearchChunkType = "all" | "wiki" | "raw";

export const SEARCH_CHUNK_TYPE = {
    ALL: "all",
    WIKI: "wiki",
    RAW: "raw",
} as const satisfies Record<string, SearchChunkType>;

export type MemoryKind = "fact" | "preference";

export const MEMORY_KIND = {
    FACT: "fact",
    PREFERENCE: "preference",
} as const satisfies Record<string, MemoryKind>;

export interface MemoryItem {
    id: string;
    kind: MemoryKind;
    shared: boolean;
    text: string;
}

export interface MemoryListResponse {
    memories: MemoryItem[];
}

export interface RememberResponse {
    id: string;
    kind: MemoryKind;
}

export interface MemoryFlagsResponse {
    id: string;
    updated: boolean;
}

export interface MemoryRemoveResponse {
    id: string;
    /** False when the id was unknown (the server no longer raises on a miss). */
    deleted: boolean;
}

export interface MemoryExtractedItem {
    id: string;
    kind: MemoryKind;
    text: string;
}

/** Payload of the `memory_extracted` SSE event the server emits after an auto-extract chat turn. */
export interface MemoryExtractedData {
    count: number;
    items: MemoryExtractedItem[];
}

/** Server config keys for the memory subsystem (read/written via /api/config). */
export const MEMORY_CONFIG_KEY = {
    ENABLED: "memory_enabled",
    AUTO_EXTRACT: "memory_auto_extract",
} as const;

// ---------------------------------------------------------------------------
// Agent integration (`GET /api/agent-config`)

/** An AI coding client lilbee can write a config for. */
export type AgentClient = "claude" | "hermes" | "opencode";

export const AGENT_CLIENT = {
    CLAUDE: "claude",
    HERMES: "hermes",
    OPENCODE: "opencode",
} as const satisfies Record<string, AgentClient>;

/** Declaration order of the server's index response; drives the settings badge list. */
export const AGENT_CLIENTS: readonly AgentClient[] = [AGENT_CLIENT.CLAUDE, AGENT_CLIENT.HERMES, AGENT_CLIENT.OPENCODE];

/** The client the user paired with, or "none" while nothing is wired. */
export type AgentSelection = AgentClient | "none";

export const AGENT_SELECTION = {
    NONE: "none",
    CLAUDE: "claude",
    HERMES: "hermes",
    OPENCODE: "opencode",
} as const satisfies Record<string, AgentSelection>;

/** Which lilbee surface a client's config wires it up to. */
export type AgentSurface = "model_provider" | "mcp";

/** The serialization a client's own config file is written in. */
export type AgentConfigFormat = "json" | "yaml";

export interface AgentClientDetection {
    client: AgentClient;
    cli_detected: boolean;
    cli_path: string | null;
}

export interface AgentConfigIndexResponse {
    clients: AgentClientDetection[];
}

/**
 * `GET /api/agent-config/{client}`. `config` carries the block for a JSON
 * client and `content` the rendered text for a YAML one. `stdio_config` is the
 * alternative block for a client that can also run lilbee as a subprocess.
 */
export interface AgentConfigResponse {
    client: AgentClient;
    format: AgentConfigFormat;
    surfaces: AgentSurface[];
    config?: Record<string, unknown> | null;
    content?: string | null;
    stdio_config?: Record<string, unknown> | null;
}

/** Which agent lilbee keeps wired, and whether it rewrites the config each boot. */
export interface AgentIntegrationSettings {
    agent: AgentSelection;
    /** Rewrite the agent's config on every server boot, so its token and port stay current. */
    keepConfigFresh: boolean;
    /** Set once the first-use picker has been answered or dismissed. */
    pickerShown: boolean;
}

export const DEFAULT_AGENT_INTEGRATION: AgentIntegrationSettings = {
    agent: "none",
    keepConfigFresh: true,
    pickerShown: false,
};

/** Below this the agent runs out of room mid-task, so the settings row warns. */
export const AGENT_MIN_CONTEXT_TOKENS = 20_000;

/** Where the plugin wants the managed server to keep content. */
export interface StorageMoveTarget {
    documentsDir: string;
    vaultBase: string | null;
}

export interface LilbeeSettings {
    serverUrl: string;
    serverMode: ServerMode;
    /** A server has answered, so the plugin may start itself on the next launch. */
    setupCompleted: boolean;
    /** The wizard reached an end, by finishing or by an explicit skip. While false, the next launch reopens it. */
    wizardCompleted: boolean;
    wikiEnabled: boolean;
    searchChunkType: SearchChunkType;
    wikiSyncToVault: boolean;
    wikiVaultFolder: string;
    manualToken: string;
    /**
     * Store lilbee's managed content (crawls, imported files) inside the vault
     * instead of the server's data directory. Only honoured in managed mode —
     * external servers keep their own documents_dir.
     */
    storeContentInVault: boolean;
    /** The storage layout the server refused; no move is sent while it still matches. */
    rejectedStorageMove: StorageMoveTarget | null;
    lastCatalogTab: CatalogTab;
    /**
     * Filesystem root that holds the shared lilbee binary, models cache, and
     * per-vault data directories. Empty string means "use platform default"
     * (resolved via getDefaultLilbeeDataRoot). Set explicitly to point the
     * plugin at a different location (e.g. an external SSD).
     */
    sharedRoot: string;
    /** Set once the plugin has applied its one-time `show_reasoning` on-by-default. */
    reasoningDefaulted: boolean;
    /**
     * Offer in-development (`.dev`) server builds in the version picker and make
     * them the auto-install/update target. Off by default: the plugin tracks the
     * latest stable release unless the user opts in.
     */
    includeDevBuilds: boolean;
    /** Which coding agent lilbee keeps wired to this vault. */
    agentIntegration: AgentIntegrationSettings;
}

export const DEFAULT_SETTINGS: LilbeeSettings = {
    serverUrl: "http://127.0.0.1:7433",
    serverMode: "managed",
    setupCompleted: false,
    wizardCompleted: false,
    wikiEnabled: false,
    searchChunkType: SEARCH_CHUNK_TYPE.ALL,
    // On, but only reached once the wiki itself is enabled (which is opt-in).
    // A wiki you cannot open in the vault is most of the point missing: these
    // pages carry [[wikilinks]], so as vault notes they get Obsidian's graph,
    // backlinks and click-through for free.
    wikiSyncToVault: true,
    wikiVaultFolder: "lilbee-wiki",
    manualToken: "",
    storeContentInVault: true,
    rejectedStorageMove: null,
    lastCatalogTab: "discover",
    sharedRoot: "",
    reasoningDefaulted: false,
    includeDevBuilds: false,
    agentIntegration: { ...DEFAULT_AGENT_INTEGRATION },
};

/**
 * Cross-vault state that lives in `<shared-root>/config.json`. These fields
 * used to be per-vault but the binary and the HuggingFace cache they describe
 * are shared, so they must agree across all vaults using this shared root.
 */
export interface SharedConfig {
    lilbeeVersion: string;
    /** Which server build is installed. Empty when unknown (e.g. installed before variant tracking). */
    lilbeeVariant: ServerVariant | "";
    /** The GPU probe that chose `lilbeeVariant`. Null when the install predates detection tracking. */
    lilbeeDetection: GpuDetection | null;
    hfToken: string;
    /** Plugin version that last ran the automatic server-update check. */
    lastUpdateCheckPluginVersion: string;
    /** Install the latest server release when the plugin updates. Turned off automatically by an explicit non-latest install. */
    serverAutoUpdate: boolean;
    /** The user removed the managed server; never download it again until they ask. */
    serverUninstalled: boolean;
    /** Show a reminder on launch while a newer server release exists and automatic updates are off. */
    serverUpdateReminder: boolean;
    /** The CUDA build was already offered for the build now installed. */
    cudaBuildOffered: boolean;
}

export const DEFAULT_SHARED_CONFIG: SharedConfig = {
    lilbeeVersion: "",
    lilbeeVariant: "",
    lilbeeDetection: null,
    hfToken: "",
    lastUpdateCheckPluginVersion: "",
    serverAutoUpdate: true,
    serverUninstalled: false,
    serverUpdateReminder: true,
    cudaBuildOffered: false,
};

/** What a managed-mode uninstall deletes. Documents in the vault are never a target. */
export type UninstallTargetKind = "binary" | "models" | "index" | "cache";

export const UNINSTALL_TARGET = {
    BINARY: "binary",
    MODELS: "models",
    INDEX: "index",
    CACHE: "cache",
} as const satisfies Record<string, UninstallTargetKind>;

export interface UninstallTarget {
    kind: UninstallTargetKind;
    path: string;
    bytes: number;
}

export interface UninstallPlan {
    targets: UninstallTarget[];
    totalBytes: number;
}

/** How the selected server version relates to the installed one. */
export type VersionAction = "install" | "reinstall" | "update" | "downgrade";

export const VERSION_ACTION = {
    INSTALL: "install",
    REINSTALL: "reinstall",
    UPDATE: "update",
    DOWNGRADE: "downgrade",
} as const satisfies Record<string, VersionAction>;

/** One row in `<shared-root>/registry.json` — one per Obsidian vault. */
export interface VaultRegistryEntry {
    id: string;
    displayName: string;
    dataDir: string;
    obsidianVaultPath: string;
    addedAt: number;
    lastActiveAt: number;
}

/** Names of files/dirs the plugin writes inside the shared root. */
export const SHARED_PATH = {
    BIN: "bin",
    MODELS: "models",
    VAULTS: "vaults",
    CONFIG: "config.json",
    REGISTRY: "registry.json",
} as const;

/** Subdirectory of a vault data dir where all log files land. */
export const LOGS_DIR = "logs";

/** Log file names the diagnostics bundle knows about. */
export const LOG_FILE = {
    SERVER: "server.log",
    FAULT: "server-fault.log",
    SPAWN_CRASH: "spawn-crash.log",
    SERVER_STDIO: "server-stdio.log",
    PLUGIN: "plugin.log",
} as const;

/** One captured plugin-side error or lifecycle event. */
export interface JournalEntry {
    timestamp: string;
    label: string;
    message: string;
    stack: string | null;
}

/** One file gathered (or missed) by the diagnostics collector. */
export interface CollectedFile {
    /** Path inside the zip, e.g. "logs/worker-chat.log". */
    name: string;
    /** File bytes after tail-capping and redaction; null when the file was missed. */
    data: Uint8Array | null;
    /** Manifest note, e.g. "not found" or "truncated to last 1 MiB". Null when collected whole. */
    note: string | null;
}

/** Everything the collector gathered, ready to zip. */
export interface DiagnosticsBundle {
    files: CollectedFile[];
    summaryMarkdown: string;
}

/** Inputs the collector reads from the live plugin. */
export interface DiagnosticsContext {
    dataDir: string | null;
    sharedRoot: string | null;
    settings: LilbeeSettings;
    journalEntries: readonly JournalEntry[];
    pluginVersion: string;
    serverVersion: string;
    /** Which server build is installed. Empty when nothing has recorded one. */
    serverVariant: ServerVariant | "";
    /** The GPU probe that chose the installed build, or null when none was recorded. */
    gpuDetection: GpuDetection | null;
    /** The backend the server's fleet is running on, or null when no server has reported one. */
    engineBackend: EngineBackend | null;
    serverState: ServerState;
    serverUrl: string;
    /** The binary the managed server launches, or null in external mode. */
    serverBinaryPath: string | null;
    lastOutput: string;
}

/** SSE event type constants — shared across chat, sync, and model pull streams. */
export const SSE_EVENT = {
    TOKEN: "token",
    REASONING: "reasoning",
    SOURCES: "sources",
    DONE: "done",
    ERROR: "error",
    COMPACTING: "compacting",
    COMPACTION: "compaction",
    WARMING: "warming",
    WARM: "warm",
    SEARCH_DEGRADED: "search_degraded",
    PROGRESS: "progress",
    MESSAGE: "message",
    FILE_START: "file_start",
    EXTRACT: "extract",
    EMBED: "embed",
    FILE_DONE: "file_done",
    PULL: "pull",
    CRAWL_START: "crawl_start",
    CRAWL_PAGE: "crawl_page",
    CRAWL_PAGE_FAILED: "crawl_page_failed",
    CRAWL_DONE: "crawl_done",
    CRAWL_ERROR: "crawl_error",
    WIKI_PHASE: "wiki_phase",
    WIKI_PAGE: "wiki_page",
    SETUP_START: "setup_start",
    SETUP_PROGRESS: "setup_progress",
    SETUP_DONE: "setup_done",
    ALREADY_INGESTING: "already_ingesting",
    BATCH_PROGRESS: "batch_progress",
    MEMORY_EXTRACTED: "memory_extracted",
    GPU_STATS: "gpu_stats",
    ANALYZE: "analyze",
} as const;

/** Stage of a wiki build or synthesis run. */
export type WikiPhase = "extract" | "generate" | "index";

/**
 * `wiki_phase` event: the run entered a new stage. `total` is the number of
 * units the phase will process (sources for a build, clusters for synthesis),
 * and 0 where the phase has no unit count.
 */
export interface WikiPhasePayload {
    phase: WikiPhase;
    total: number;
}

/** `wiki_page` event: one source (build) or cluster (synthesis) was written. */
export interface WikiPagePayload {
    label: string;
    pages: number;
    current: number;
    total: number;
}

export interface CrawlerStatusResponse {
    installed: boolean;
    package_installed: boolean;
}

export type CrawlerStatusField = keyof CrawlerStatusResponse;

/** The status fields for `CAPABILITY.CRAWLING` and `CAPABILITY.CRAWLING_BROWSER`, in that order. */
export const CRAWLER_STATUS_FIELD = {
    PACKAGE: "package_installed",
    WITH_BROWSER: "installed",
} as const satisfies Record<string, CrawlerStatusField>;

export interface SetupStartPayload {
    component: string;
    size_estimate_bytes: number | null;
}

export interface SetupProgressPayload {
    component: string;
    downloaded_bytes: number;
    total_bytes: number | null;
    detail: string;
}

export interface SetupDonePayload {
    component: string;
    success: boolean;
    error: string | null;
}

export interface BatchProgressPayload {
    file: string;
    status: string;
    current: number;
    total: number;
}

export const JSON_HEADERS = { "Content-Type": "application/json" } as const;
export const OCTET_STREAM_HEADERS = { "Content-Type": "application/octet-stream" } as const;

/**
 * Authorization header carrying a lilbee session token. The server
 * authenticates every route, `/api/health` included, so a request sent without
 * this comes back 401 — which a probe reads as "dead" rather than "unauthorized".
 */
export function bearerHeaders(token: string): Record<string, string> {
    return { Authorization: `Bearer ${token}` };
}

/** MIME content types referenced across click dispatch + preview rendering. */
export const CONTENT_TYPE = {
    PDF: "application/pdf",
    PDF_SHORT: "pdf",
    MARKDOWN: "text/markdown",
    HTML: "text/html",
} as const;

export function isPdfContentType(value: string | null | undefined): boolean {
    return value === CONTENT_TYPE.PDF || value === CONTENT_TYPE.PDF_SHORT;
}

export interface SizeVariant {
    size_label: string;
    params: string;
    size_gb: number;
    ref: string;
}

export interface CatalogEntry {
    hf_repo: string;
    gguf_filename: string;
    display_name: string;
    size_gb: number;
    min_ram_gb: number;
    description: string;
    quality_tier: string;
    installed: boolean;
    source: CatalogSource;
    task: ModelTask;
    featured: boolean;
    downloads: number;
    param_count: string;
    fit?: HardwareFit | null;
    compat?: ModelCompat | null;
    architecture?: string | null;
    size_variants?: SizeVariant[] | null;
    /** Hosted rows (frontier + local servers) carry their serving provider. */
    provider?: string;
    /** Set on frontier rows; `null` for local servers (no API key), absent on older servers. */
    key_status?: KeyStatus | null;
}

export interface CatalogResponse {
    total: number;
    limit: number;
    offset: number;
    models: CatalogEntry[];
    has_more: boolean;
}

export interface InstalledModel {
    name: string;
    source: string;
}

export interface InstalledResponse {
    models: InstalledModel[];
}

export interface DocumentEntry {
    filename: string;
    chunk_count: number;
    ingested_at: string;
}

export interface DocumentsResponse {
    documents: DocumentEntry[];
    total: number;
    limit: number;
    offset: number;
    has_more: boolean;
}

export type DatasetFormat = "parquet" | "jsonl";

export const DATASET_FORMAT = {
    PARQUET: "parquet",
    JSONL: "jsonl",
} as const satisfies Record<string, DatasetFormat>;

export interface DatasetImportResponse {
    sources: string[];
    pages: number;
    chunks: number;
}

export interface ConfigUpdateResponse {
    updated: string[];
    reindex_required: boolean;
}

/** One public setting as the server describes it. `choices` is null for an open value. */
export interface ConfigFieldSchema {
    key: string;
    type: string;
    nullable: boolean;
    writable: boolean;
    reindex_required: boolean;
    group: string;
    help: string;
    choices: string[] | null;
    /** Absent on a server that predates the flag. */
    advanced?: boolean;
}

export interface ConfigSchemaResponse {
    fields: ConfigFieldSchema[];
}

/** The layer that supplies a setting's value, from `GET /api/config/sources`. */
export type SettingSource = "env" | "user" | "profile" | "built_in" | "auto";

export const SETTING_SOURCE = {
    ENV: "env",
    USER: "user",
    PROFILE: "profile",
    BUILT_IN: "built_in",
    AUTO: "auto",
} as const satisfies Record<string, SettingSource>;

export interface ConfigSourcesResponse {
    sources: Record<string, SettingSource>;
}

/** Prefix of the environment variable that sets a server setting. */
export const SERVER_ENV_PREFIX = "LILBEE_";

/** Writable settings `POST /api/config/reset` refuses: no default folder, and a provider switch. */
export const UNRESETTABLE_CONFIG_KEYS: ReadonlySet<string> = new Set(["documents_dir", "llm_provider"]);

/** The profile folder a profile file lives in, highest precedence first. */
export type ProfileFolder = "project" | "global" | "builtin";

export const PROFILE_FOLDER = {
    PROJECT: "project",
    GLOBAL: "global",
    BUILTIN: "builtin",
} as const satisfies Record<string, ProfileFolder>;

/** The folders a profile can be written to, the default first. */
export const PROFILE_SAVE_TARGETS: readonly ProfileFolder[] = [PROFILE_FOLDER.GLOBAL, PROFILE_FOLDER.PROJECT];

/** The folders whose profiles the user can rename and delete. */
export const PROFILE_OWNED_FOLDERS: ReadonlySet<ProfileFolder> = new Set(PROFILE_SAVE_TARGETS);

/** How the applied profile's file compares with the copy recorded on apply. */
export type ProfileStatus = "current" | "changed" | "missing" | "broken";

export const PROFILE_STATUS = {
    CURRENT: "current",
    CHANGED: "changed",
    MISSING: "missing",
    BROKEN: "broken",
} as const satisfies Record<string, ProfileStatus>;

/** When a changed profile value takes effect. */
export type ProfileEffect = "reindex" | "new_files_only" | "now";

export const PROFILE_EFFECT = {
    REINDEX: "reindex",
    NEW_FILES_ONLY: "new_files_only",
    NOW: "now",
} as const satisfies Record<string, ProfileEffect>;

/** How the Apply modal closed. */
export type ApplyChoice = "apply" | "apply_reindex" | "cancel";

export const APPLY_CHOICE = {
    APPLY: "apply",
    APPLY_REINDEX: "apply_reindex",
    CANCEL: "cancel",
} as const satisfies Record<string, ApplyChoice>;

/** The server's cap on a profile file, which the plugin checks before reading one. */
export const PROFILE_MAX_BYTES = 256 * 1024;

export interface ProfileAuthor {
    name: string;
    github: string | null;
}

/** One profile file from `GET /api/profiles`; `error` names why a broken file cannot be used. */
export interface ProfileEntry {
    name: string;
    folder: ProfileFolder;
    path: string;
    valid: boolean;
    error: string | null;
    shadowed_by: ProfileFolder | null;
    description: string | null;
    authors: ProfileAuthor[];
    credit: string | null;
    tested_on: string | null;
    evidence: string | null;
    min_lilbee: string | null;
    values: Record<string, unknown>;
}

export interface ProfileListResponse {
    profiles: ProfileEntry[];
}

/** A profile setting you set, and the value and source it falls back to without you. */
export interface ProfileChangeRow {
    key: string;
    yours: unknown;
    profile_value: unknown;
    profile_source: SettingSource;
    effect: ProfileEffect;
}

export interface ActiveProfileResponse {
    name: string;
    status: ProfileStatus;
    error: string | null;
    values: Record<string, unknown>;
    /** Absent on a server that predates it; the Profile group falls back to the diff's kept list. */
    changes?: ProfileChangeRow[];
    profile: ProfileEntry | null;
}

/** One setting a profile apply changes, and when the change takes effect. */
export interface ProfileDiffRow {
    key: string;
    current: unknown;
    current_source: SettingSource;
    new: unknown;
    effect: ProfileEffect;
}

/** What applying a profile changes; `kept` names the user's values it leaves in place. */
export interface ProfileDiffResponse {
    name: string;
    changes: ProfileDiffRow[];
    kept: string[];
    untouched_count: number;
}

export interface ProfileApplyResponse {
    name: string;
    changes: ProfileDiffRow[];
    reindex_required: boolean;
    new_files_only: string[];
}

/** A profile file an operation wrote or removed. */
export interface ProfileLocationResponse {
    name: string;
    folder: ProfileFolder;
    path: string;
}

/** A saved profile and the user's settings it took over. */
export interface ProfileSaveResponse extends ProfileLocationResponse {
    absorbed: string[];
}

export interface ProfileDiscardResponse {
    dropped: string[];
    /** Absent on a server that predates it; treated as no reindex needed. */
    reindex_required?: boolean;
}

export interface ProfileValidationResponse {
    name: string;
    valid: boolean;
    problems: string[];
}

/** A profile as a clean file; `filename` is the download's name, null when the server gives none. */
export interface ExportedProfile {
    filename: string | null;
    content: string;
}

/** Progress payload of an `analyze` SSE event: one extraction batch. */
export interface AnalyzeProgress {
    done: number;
    total: number;
    file: string;
}

/** What analyze takes on `POST /api/analyze`; a target needs `apply` or `save`. */
export interface AnalyzeOptions {
    apply?: boolean;
    save?: string | null;
    target?: ProfileFolder | null;
}

/** A sampled file analyze could not read. */
export interface AnalyzeFailure {
    file: string;
    error: string;
}

/** PDF pages, scans and tables; `scanned_share` also counts image files at the sample rate. */
export interface AnalyzePdf {
    files: number;
    pages: number;
    scanned_pages: number;
    scanned_share: number;
    files_with_tables: number;
    tables: number;
    median_pages: number | null;
}

/** A detected language (ISO 639-3), its share of text files, its stemmer, and OCR support. */
export interface AnalyzeLanguage {
    code: string;
    share: number;
    fts_language: string | null;
    ocr_supported: boolean;
}

/** Why the recommendation sets a setting; the key `profile` explains the built-in pick. */
export interface AnalyzeReason {
    key: string;
    text: string;
}

/** The picked built-in, the derived profile, and what applying it changes. */
export interface AnalyzeRecommendation {
    builtin: string;
    name: string | null;
    values: Record<string, unknown>;
    changes: ProfileDiffRow[];
    kept: string[];
    reasons: AnalyzeReason[];
    notes: string[];
}

/** The profile analyze saved or switched to, its file, and whether the project now uses it. */
export interface AnalyzeSaved extends ProfileLocationResponse {
    applied: boolean;
}

/** One analyze run: what it read and what it recommends; the shape every surface returns. */
export interface AnalyzeResponse {
    files_total: number;
    documents_total: number;
    files_read: number;
    files_counted: number;
    cap: number;
    failed: AnalyzeFailure[];
    file_types: Record<string, number>;
    code_share: number;
    pdf: AnalyzePdf;
    median_chars: number | null;
    languages: AnalyzeLanguage[];
    recommendation: AnalyzeRecommendation;
    saved: AnalyzeSaved | null;
}

/** Whether the project was analyzed, hid the analyze tip, and would see the tip now. */
export interface AnalyzeStateResponse {
    analyzed: boolean;
    tip_dismissed: boolean;
    tip_shows: boolean;
}

export interface EmbeddingModelResponse {
    model: string;
}

/** Which pages the server reads with OCR: the values of its `ocr` setting. */
export type OcrMode = "auto" | "all" | "off";
export const OCR_MODE = {
    AUTO: "auto",
    ALL: "all",
    OFF: "off",
} as const satisfies Record<string, OcrMode>;

/** Table extraction backends the server accepts for `table_model`. */
export const TABLE_MODEL = {
    DISABLED: "disabled",
    TATR: "tatr",
    SLANET_AUTO: "slanet_auto",
    SLANET_PLUS: "slanet_plus",
    SLANET_WIRED: "slanet_wired",
    SLANET_WIRELESS: "slanet_wireless",
} as const;

export type TableModel = (typeof TABLE_MODEL)[keyof typeof TABLE_MODEL];

export const WIKI_PAGE_TYPE = {
    SUMMARY: "summary",
    SYNTHESIS: "synthesis",
    CONCEPT: "concept",
    ENTITY: "entity",
    DRAFT: "draft",
    ARCHIVE: "archive",
} as const;

export type WikiPageType = (typeof WIKI_PAGE_TYPE)[keyof typeof WIKI_PAGE_TYPE];

/** Wiki pages that count as "published" — sidebar lists them, vault sync writes them. */
export const PUBLISHED_WIKI_PAGE_TYPES: ReadonlySet<WikiPageType> = new Set([
    WIKI_PAGE_TYPE.SUMMARY,
    WIKI_PAGE_TYPE.SYNTHESIS,
    WIKI_PAGE_TYPE.CONCEPT,
    WIKI_PAGE_TYPE.ENTITY,
]);

/** Subset of published types grouped under "Concepts" in the sidebar. */
/** Concept-flavoured pages only. Entities are listed separately: fifty proper
 * nouns under a heading reading "Concepts" is not what the server means. */
export const CONCEPT_ONLY_WIKI_PAGE_TYPES: ReadonlySet<WikiPageType> = new Set([
    WIKI_PAGE_TYPE.SYNTHESIS,
    WIKI_PAGE_TYPE.CONCEPT,
]);

export const CONCEPT_WIKI_PAGE_TYPES: ReadonlySet<WikiPageType> = new Set([
    WIKI_PAGE_TYPE.SYNTHESIS,
    WIKI_PAGE_TYPE.CONCEPT,
    WIKI_PAGE_TYPE.ENTITY,
]);

/** Whether an indexed subject is an LLM-curated concept or a proper-noun entity. */
export type WikiStubKind = "concept" | "entity";

export const WIKI_STUB_KIND = {
    CONCEPT: "concept",
    ENTITY: "entity",
} as const satisfies Record<string, WikiStubKind>;

/**
 * A subject the corpus names that has no page yet, from `GET /api/wiki/stubs`.
 *
 * Naming every entity costs no LLM call, so the browse list can show every page
 * the wiki *could* have as soon as a sync finishes; a body is written only when
 * someone asks for that page. `slug` is what `POST /api/wiki/generate/{slug}`
 * takes.
 */
export interface WikiStub {
    slug: string;
    label: string;
    kind: WikiStubKind;
    type_hint: string;
    mentions: number;
    sources: string[];
}

/** Result of generating one indexed page. */
export interface WikiGenerateResult {
    slug: string;
    path: string;
}

export interface WikiPage {
    slug: string;
    title: string;
    page_type: WikiPageType;
    source_count: number;
    created_at: string | null;
}

export interface WikiPageDetail extends WikiPage {
    content: string;
}

export interface WikiCitation {
    citation_key: string;
    claim_type: ClaimType;
    source_filename: string;
    source_hash: string;
    page_start: number | null;
    page_end: number | null;
    line_start: number | null;
    line_end: number | null;
    excerpt: string;
    created_at: string;
}

export interface WikiCitationChain {
    wiki_page: string;
    citations: WikiCitation[];
}

export type DraftPendingKind = "drift" | "parse" | "collision" | "low_faithfulness" | "bad_title";
export const DRAFT_PENDING_KIND = {
    DRIFT: "drift",
    PARSE: "parse",
    COLLISION: "collision",
    LOW_FAITHFULNESS: "low_faithfulness",
    BAD_TITLE: "bad_title",
} as const satisfies Record<string, DraftPendingKind>;

export interface DraftInfoResponse {
    slug: string;
    path: string;
    drift_ratio: number | null;
    faithfulness_score: number | null;
    bad_title: boolean;
    published_path: string | null;
    published_exists: boolean;
    pending_kind: DraftPendingKind | null;
    mtime: number;
}

export interface DraftAcceptResponse {
    slug: string;
    moved_to: string;
    reindexed_chunks: number;
}

export interface DraftRejectResponse {
    slug: string;
}

export interface LintIssue {
    wiki_page: string;
    citation_key: string;
    status: "valid" | "stale_hash" | "source_deleted" | "excerpt_missing" | "model_changed";
    detail: string;
}

/** Result of a wiki lint run, whole-wiki or single-page. */
export interface LintResult {
    issues: LintIssue[];
    total: number;
    errors: number;
    warnings: number;
}

/**
 * Summary of a wiki build/update, delivered as the `done` event of the
 * `PATCH /api/wiki/update` stream.
 */
export interface WikiBuildResult {
    paths: string[];
    entities: number;
    count: number;
}

/** A single action taken by a prune run. */
export interface WikiPruneRecord {
    wiki_source: string;
    action: string;
    reason: string;
}

/** Result of pruning stale and orphaned wiki pages. */
export interface WikiPruneResult {
    records: WikiPruneRecord[];
    archived: number;
    flagged: number;
    reconciled: number;
}

/** Obsidian's DataAdapter has these methods but the type declarations are incomplete. */
export interface VaultAdapter {
    getBasePath(): string;
}

export type TaskStatus = "queued" | "active" | "done" | "failed" | "cancelled" | "waiting";

export const TASK_STATUS = {
    QUEUED: "queued",
    ACTIVE: "active",
    DONE: "done",
    FAILED: "failed",
    CANCELLED: "cancelled",
    WAITING: "waiting",
} as const satisfies Record<string, TaskStatus>;

export type DotState = "primary" | "success" | "error" | "muted";

export const DOT_STATE = {
    PRIMARY: "primary",
    SUCCESS: "success",
    ERROR: "error",
    MUTED: "muted",
} as const satisfies Record<string, DotState>;

export type TaskType = "sync" | "add" | "pull" | "crawl" | "download" | "wiki" | "delete" | "setup" | "import";

export const TASK_TYPE = {
    SYNC: "sync",
    ADD: "add",
    PULL: "pull",
    CRAWL: "crawl",
    DOWNLOAD: "download",
    WIKI: "wiki",
    DELETE: "delete",
    SETUP: "setup",
    IMPORT: "import",
} as const satisfies Record<string, TaskType>;

export type ModelTask = "chat" | "vision" | "embedding" | "rerank";

export const MODEL_TASK = {
    CHAT: "chat",
    VISION: "vision",
    EMBEDDING: "embedding",
    RERANK: "rerank",
} as const satisfies Record<string, ModelTask>;

// ---------------------------------------------------------------------------
// GPU placement / fleet (lilbee feat/local-model-api)
// ---------------------------------------------------------------------------

/** A worker role in the model fleet. Mirrors the server's WorkerRole. */
export type WorkerRole = "chat" | "embed" | "rerank" | "vision";

export const WORKER_ROLE = {
    CHAT: "chat",
    EMBED: "embed",
    RERANK: "rerank",
    VISION: "vision",
} as const satisfies Record<string, WorkerRole>;

/** Roles whose replica count is user-tunable; the others are always single. */
export const REPLICA_ROLES: ReadonlySet<WorkerRole> = new Set<WorkerRole>([WORKER_ROLE.EMBED, WORKER_ROLE.VISION]);

/** Whether placement is auto (planner-chosen) or a manual pinned spec. */
export type PlacementMode = "auto" | "manual";

export const PLACEMENT_MODE = {
    AUTO: "auto",
    MANUAL: "manual",
} as const satisfies Record<string, PlacementMode>;

/** The compute backend the engine selected, as the server reports it. Lower case,
 *  and a different vocabulary from the upper-case per-device `GpuInfo.backend` that
 *  arrives in the same payload; neither substitutes for the other. `cpu` and
 *  `unknown` are separate answers: an empty device list is a host with no usable GPU
 *  only when the server says `cpu`. */
export type EngineBackend = "cuda" | "rocm" | "metal" | "sycl" | "vulkan" | "cpu" | "unknown";

export const ENGINE_BACKEND = {
    CUDA: "cuda",
    ROCM: "rocm",
    METAL: "metal",
    SYCL: "sycl",
    VULKAN: "vulkan",
    CPU: "cpu",
    UNKNOWN: "unknown",
} as const satisfies Record<string, EngineBackend>;

/** Lower-case substring an NVIDIA device carries in the name the server reports. */
export const NVIDIA_DEVICE_MARKER = "nvidia";

/** One detected GPU. Mirrors the server's GpuInfoResponse. */
export interface GpuInfo {
    index: number;
    backend: string;
    label: string;
    name: string;
    total_bytes: number;
    free_bytes: number;
}

/** A live per-GPU activity snapshot from the GET /api/gpus/stream SSE stream.
 * `utilization_pct` is compute load (0-100), or null for backends that can't
 * report it; `free_bytes` moves as models load and ingest runs.
 * `temperature_c` is null on backends that don't report it (e.g. NVIDIA's
 * four-column query), not just on backends that lack it entirely. */
export interface GpuStat {
    index: number;
    utilization_pct: number | null;
    free_bytes: number;
    total_bytes: number;
    /** Absent on servers before 0.6.90b437; null on backends that do not report it. */
    temperature_c?: number | null;
}

/** Server-issued hint when GPU monitoring is degraded (e.g. Intel hosts without intel_gpu_top). */
export type GpuNotice = string | null;

/** Payload of a `gpu_stats` SSE event. `notice` is omitted on healthy hosts. */
export interface GpuStatsPayload {
    gpus: GpuStat[];
    notice?: GpuNotice;
}

/** Where one role's model is placed in the resolved plan. Mirrors RolePlacementResponse. */
export interface RolePlacement {
    role: WorkerRole;
    model: string;
    devices: number[];
    tensor_split: number[] | null;
    replicas: number;
    /** Estimated memory footprint of the role's model; absent on older servers. */
    vram_bytes?: number | null;
}

/** Why a saved placement is not in force. Mirrors the server's PlacementRefusal. */
export type PlacementRefusalKind = "waiting_for_engine" | "waiting_for_model" | "unreadable" | "refused";

export const PLACEMENT_REFUSAL_KIND = {
    WAITING_FOR_ENGINE: "waiting_for_engine",
    WAITING_FOR_MODEL: "waiting_for_model",
    UNREADABLE: "unreadable",
    REFUSED: "refused",
} as const satisfies Record<string, PlacementRefusalKind>;

/** `GET /api/placement`, `POST /api/placement/preview`, and the apply response. */
export interface PlacementResponse {
    gpus: GpuInfo[];
    /** The backend the engine selected. Absent on servers before 0.6.90b443. */
    engine_backend?: EngineBackend;
    roles: RolePlacement[];
    /** Roles that cannot fit the current hardware under this plan. */
    unplaceable: string[];
    manual: boolean;
    spec_json: string | null;
    /** A saved manual spec this hardware no longer satisfies; it reapplies once it fits. */
    rejected_spec_json: string | null;
    /** The server's sentence for why the saved placement is not in force; absent on older servers. */
    refusal?: string | null;
    /** Why the saved placement is not in force; absent on older servers. */
    refusal_kind?: PlacementRefusalKind | null;
    /** Host-level fix instruction, present only when GPU monitoring is degraded. */
    notice?: GpuNotice;
}

/** One role entry in a manual placement spec. */
export interface PlacementRoleSpec {
    devices: number[];
    tensor_split?: number[];
    replicas?: number;
}

/** A manual placement spec: role to pinning. Sent to preview and apply. */
export type PlacementSpec = Partial<Record<WorkerRole, PlacementRoleSpec>>;

export const ERROR_NAME = {
    ABORT_ERROR: "AbortError",
    SESSION_TOKEN: "SessionTokenError",
    SERVER_STARTING: "ServerStartingError",
    RATE_LIMITED: "RateLimitedError",
    LIBRARY_UPGRADING: "LibraryUpgradingError",
} as const;

export const WIZARD_STEP = {
    WELCOME: 0,
    SERVER_MODE: 1,
    MODEL_PICKER: 2,
    EMBEDDING_PICKER: 3,
    ANALYZE: 4,
    SYNC: 5,
    WIKI: 6,
    DONE: 7,
} as const satisfies Record<string, number>;

export const DOWNLOAD_PANEL = {
    MAX_VISIBLE: 5,
    DISMISS_DELAY_MS: 1500,
} as const;

export const TASK_QUEUE = {
    MAX_CONCURRENT_BACKGROUND: 2,
    MAX_QUEUED_PER_TYPE: 5,
} as const;

export const BACKGROUND_TASK_TYPES: ReadonlySet<TaskType> = new Set<TaskType>([
    TASK_TYPE.SYNC,
    TASK_TYPE.ADD,
    TASK_TYPE.PULL,
    TASK_TYPE.CRAWL,
    TASK_TYPE.DOWNLOAD,
    TASK_TYPE.WIKI,
    TASK_TYPE.DELETE,
    TASK_TYPE.IMPORT,
]);

export const PLATFORM = {
    DARWIN: "darwin",
    LINUX: "linux",
    WIN32: "win32",
} as const;

/** Which lilbee server build is installed: the default (Vulkan/CPU) build, a vendor build, or a compat build for CPUs without AVX2. */
export type ServerVariant = Variant;
export const SERVER_VARIANT = {
    DEFAULT: "default",
    CU121: "cu121",
    CU124: "cu124",
    CU125: "cu125",
    ROCM: "rocm",
    COMPAT: "compat",
    COMPAT_CU124: "compat-cu124",
    COMPAT_ROCM: "compat-rocm",
} as const satisfies Record<string, ServerVariant>;

/** What the plugin asks of the server binary: which build to make available and how to report on it. */
export interface EnsureRequest {
    includeDev: boolean;
    /** An exact release tag to install; default: the installed binary, else the latest release. */
    release?: string;
    /** Download even when the release is already installed. */
    force?: boolean;
    onProgress?: (progress: DownloadProgress) => void;
    /** macOS: the quarantine attribute could not be cleared, so Gatekeeper will block the binary. */
    onQuarantineFailed?: () => void;
    signal?: AbortSignal;
}

/** Where an ensured server binary came from. */
export const ENSURE_SOURCE = {
    CACHE: "cache",
    DOWNLOAD: "download",
} as const satisfies Record<string, EnsureResult["source"]>;

/** Why the launcher failed a release query or a download. */
export const LAUNCHER_ERROR_CODE = {
    RATE_LIMITED: "rate-limited",
    HTTP: "http",
    NO_RELEASE: "no-release",
    NO_SPACE: "no-space",
    STALLED: "stalled",
    NO_DIGEST: "no-digest",
    DIGEST_MISMATCH: "digest-mismatch",
} as const satisfies Record<string, LauncherErrorCode>;

/** The release and build a flat pre-launcher install was moved under. */
export interface MigratedBinary {
    release: string;
    variant: ServerVariant;
}

/** GitHub "owner/repo" of the lilbee server. */
export const LILBEE_GITHUB_REPO = "tobocop2/lilbee";
/** Lowest CUDA driver ceiling (major*100 + minor) that any lilbee CUDA build supports. */
export const CUDA_MIN_CEILING = 1201;

/** How the `nvidia-smi` probe ended. */
export type NvidiaProbeStatus = "skipped" | "missing" | "sandboxed" | "unreadable" | "detected";
export const NVIDIA_PROBE_STATUS = {
    /** macOS: lilbee ships one build there, so nothing is probed. */
    SKIPPED: "skipped",
    /** `nvidia-smi` is absent or exited non-zero at every location tried. */
    MISSING: "missing",
    /** Linux: the kernel module is loaded but no `nvidia-smi` is reachable (Flatpak, Snap). */
    SANDBOXED: "sandboxed",
    /** `nvidia-smi` ran but its output names no CUDA version. */
    UNREADABLE: "unreadable",
    /** The driver named the newest CUDA version it supports. */
    DETECTED: "detected",
} as const satisfies Record<string, NvidiaProbeStatus>;

/** What the `nvidia-smi` probe found, and why it ended there. */
export type NvidiaProbe =
    | { status: "skipped" }
    | { status: "missing"; error: string }
    | { status: "sandboxed" }
    | { status: "unreadable" }
    /** The driver's maximum CUDA version as major*100+minor (12.4 -> 1204). */
    | { status: "detected"; cudaCeiling: number };

/** Why the plugin picked the server build it did. Recorded at every install and update check. */
export type AmdProbeStatus = "skipped" | "missing" | "sandboxed" | "unreadable" | "detected" | "unsupported";
export const AMD_PROBE_STATUS = {
    /** lilbee ships a ROCm build for Linux only, so other platforms probe nothing. */
    SKIPPED: "skipped",
    /** No amdgpu module and no compute device. */
    MISSING: "missing",
    /** The amdgpu module is loaded but `/dev/kfd` is not visible (Flatpak, Snap). */
    SANDBOXED: "sandboxed",
    /** `/dev/kfd` is present but its topology could not be read. */
    UNREADABLE: "unreadable",
    /** The driver named the gfx targets and the ROCm build serves them. */
    DETECTED: "detected",
    /** The driver named the gfx targets but the release's ROCm build cannot serve them. */
    UNSUPPORTED: "unsupported",
} as const satisfies Record<string, AmdProbeStatus>;

export type RocmRefusal = "no-asset" | "no-manifest" | "missing-kernels";
export const ROCM_REFUSAL = {
    NO_ASSET: "no-asset",
    NO_MANIFEST: "no-manifest",
    MISSING_KERNELS: "missing-kernels",
} as const satisfies Record<string, RocmRefusal>;

export type AmdProbe =
    | { status: "skipped" }
    | { status: "missing" }
    | { status: "sandboxed" }
    | { status: "unreadable" }
    | { status: "detected"; gfxTargets: string[] }
    | { status: "unsupported"; gfxTargets: string[]; reason: RocmRefusal };

export interface GpuDetection {
    nvidia: NvidiaProbe;
    amd: AmdProbe;
    /** When the probe ran, ISO 8601. */
    detectedAt: string;
}

/** Probe outcomes that leave the driver's CUDA version unknown. */
const CUDA_VERSION_UNREAD: ReadonlySet<NvidiaProbeStatus> = new Set([
    NVIDIA_PROBE_STATUS.MISSING,
    NVIDIA_PROBE_STATUS.SANDBOXED,
    NVIDIA_PROBE_STATUS.UNREADABLE,
]);

/** Whether the probe that chose the installed build read no CUDA version. A probe that
 *  read one chose the build with it, so the build it chose is the deliberate answer.
 *  A null detection predates detection tracking and knows nothing either. */
export function cudaVersionUnknown(detection: GpuDetection | null): boolean {
    return detection === null || CUDA_VERSION_UNREAD.has(detection.nvidia.status);
}

/** Source of the lilbee server binary; surfaced wherever the unsigned download is explained. */
export const LILBEE_REPO_URL = `https://github.com/${LILBEE_GITHUB_REPO}`;

/** Progress value for a job whose length cannot be known: the Task Centre draws
 * an indeterminate bar instead of a percentage. Use it when the work reports no
 * phases at all, rather than leaving a percentage bar sitting at zero. */
export const INDETERMINATE_PROGRESS = -1;

export interface TaskEntry {
    id: string;
    name: string;
    type: TaskType;
    status: TaskStatus;
    progress: number;
    detail: string;
    startedAt: number;
    completedAt: number | null;
    error: string | null;
    canCancel: boolean;
    bytesCurrent?: number;
    bytesTotal?: number;
    rateBps?: number;
    lastRateAt?: number;
    retry?: () => void | Promise<void>;
}

export type ModelSize = "small" | "medium" | "large";
export type ModelSort = "featured" | "downloads" | "name" | "size_asc" | "size_desc";

export type CatalogViewMode = "grid" | "list";

export const CATALOG_VIEW_MODE = {
    GRID: "grid",
    LIST: "list",
} as const satisfies Record<string, CatalogViewMode>;

export interface ModelShowResponse {
    architecture?: string;
    context_length?: string;
    embedding_length?: string;
    chat_template?: string;
    file_type?: string;
    parameters?: string;
    [key: string]: string | undefined;
}

export type ModelInfoSourceKind = "catalog" | "server";

export const MODEL_INFO_SOURCE = {
    CATALOG: "catalog",
    SERVER: "server",
} as const satisfies Record<string, ModelInfoSourceKind>;

/** Where the model info modal gets its facts: a catalog row, or the server's own answer. */
export type ModelInfoSource =
    | { kind: typeof MODEL_INFO_SOURCE.CATALOG; entry: CatalogEntry }
    | { kind: typeof MODEL_INFO_SOURCE.SERVER; ref: string; task: ModelTask; details: ModelShowResponse };

export interface ModelCardOptions {
    onClick?: (entry: CatalogEntry) => void;
    onPull?: (entry: CatalogEntry, btn: HTMLElement) => void;
    onUse?: (entry: CatalogEntry, btn: HTMLElement) => void;
    onRemove?: (entry: CatalogEntry, btn: HTMLElement) => void;
    onInfo?: (entry: CatalogEntry) => void;
    showActions?: boolean;
    /** The server's active model for this task. Only this claims the ACTIVE badge. */
    isActive?: boolean;
    /** Highlighted in a picker. Carries no claim about what the server is serving. */
    isSelected?: boolean;
}
