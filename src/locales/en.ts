import {
    AGENT_CLIENT,
    AMD_PROBE_STATUS,
    type AmdProbe,
    CUDA_MIN_CEILING,
    ENGINE_BACKEND,
    type EngineBackend,
    type GpuDetection,
    MODEL_TASK,
    NVIDIA_PROBE_STATUS,
    type RocmRefusal,
    SERVER_VARIANT,
    type ServerVariant,
    type WorkerRole,
    LOG_FILE,
    PROFILE_EFFECT,
    type ProfileEffect,
    PROFILE_FOLDER,
    type ProfileFolder,
    PROFILE_STATUS,
    type ProfileStatus,
} from "../types";

/** The toggle a user flips to move lilbee content in or out of the vault. */
const STORE_CONTENT_IN_VAULT_LABEL = "Store lilbee content in vault";

/** How each server build is named in Settings and notices. */
const SERVER_BUILD_LABEL: Record<ServerVariant, string> = {
    [SERVER_VARIANT.DEFAULT]: "default",
    [SERVER_VARIANT.CU121]: "CUDA 12.1",
    [SERVER_VARIANT.CU124]: "CUDA 12.4",
    [SERVER_VARIANT.CU125]: "CUDA 12.5",
    [SERVER_VARIANT.ROCM]: "ROCm",
    [SERVER_VARIANT.COMPAT]: "compat",
    [SERVER_VARIANT.COMPAT_CU124]: "compat + CUDA 12.4",
    [SERVER_VARIANT.COMPAT_ROCM]: "compat + ROCm",
};

// Natural-language noun for each worker role, so tooltips read "embedding
// worker" rather than the internal "embed".
const ROLE_NOUN: Record<WorkerRole, string> = {
    chat: "chat",
    embed: "embedding",
    vision: "vision",
    rerank: "reranking",
};
const roleNoun = (role: WorkerRole): string => ROLE_NOUN[role];
/** A CUDA ceiling as the driver prints it: 1204 -> "12.4". */
const cudaVersionLabel = (ceiling: number): string => `${Math.floor(ceiling / 100)}.${ceiling % 100}`;
const indefinite = (word: string): string => (/^[aeiou]/i.test(word) ? "an" : "a");

const RETRY_SKIPPED_COMMAND = "Retry skipped documents";

const ROCM_REFUSAL_TEXT: Record<RocmRefusal, string> = {
    "no-asset": "This release has no ROCm build, so the default build runs.",
    "no-manifest": "The ROCm build's kernel list could not be read, so the default build runs.",
    "missing-kernels": "The ROCm build ships no kernels for these targets, so the default build runs.",
};

/** The AMD half of the detection sentence. */
function amdDetectionText(amd: AmdProbe): string {
    switch (amd.status) {
        case AMD_PROBE_STATUS.SKIPPED:
            return "lilbee ships a ROCm build for Linux only.";
        case AMD_PROBE_STATUS.MISSING:
            return "No AMD compute device.";
        case AMD_PROBE_STATUS.SANDBOXED:
            return "An amdgpu driver is loaded, but this Obsidian cannot reach /dev/kfd, so the GPU is unknown. Flatpak and Snap sandboxes hide it.";
        case AMD_PROBE_STATUS.UNREADABLE:
            return "The amdgpu driver is present, but its topology could not be read.";
        case AMD_PROBE_STATUS.DETECTED:
            return `AMD targets: ${amd.gfxTargets.join(", ")}.`;
        case AMD_PROBE_STATUS.UNSUPPORTED:
            return `AMD targets: ${amd.gfxTargets.join(", ")}. ${ROCM_REFUSAL_TEXT[amd.reason]}`;
    }
}

export const MESSAGES = {
    CONFIRM_REINDEX: (name: string): string => `"${name}" is already indexed. Re-add it?`,
    LABEL_VAULT_ROOT: "Vault root",
    CONFIRM_SYNC_REBUILD:
        "Rebuilding the index drops every stored document and re-embeds your whole vault from scratch. This can take a while. Continue?",
    GATEKEEPER_TITLE: "macOS blocked the lilbee server",
    GATEKEEPER_INTRO:
        "The lilbee server is an open-source binary that isn't code-signed, so macOS Gatekeeper quarantined it. The plugin tried to clear the quarantine flag automatically but couldn't. You can allow it in a few steps:",
    GATEKEEPER_STEP_1: "Open System Settings → Privacy & Security.",
    GATEKEEPER_STEP_2:
        'Scroll to the Security section. You\'ll see a message that "lilbee" was blocked. Click "Allow Anyway".',
    GATEKEEPER_STEP_3:
        "Reopen this vault (or run the lilbee command again). On the next launch, click Open when macOS asks.",
    GATEKEEPER_RETRY: "This is a one-time step. Once allowed, the server starts normally from then on.",
    GATEKEEPER_SOURCE: "lilbee is open source. You can review the server's code or build it yourself:",
    LINK_LILBEE_REPO: "github.com/tobocop2/lilbee",
    BUTTON_GOT_IT: "Got it",
    BUTTON_SKIP_SETUP: "Skip setup",
    BUTTON_GET_STARTED: "Get started",
    BUTTON_BACK: "Back",
    BUTTON_NEXT: "Next",
    BUTTON_CONTINUE: "Continue",
    BUTTON_CANCEL: "Cancel",
    BUTTON_CLOSE: "Close",
    BUTTON_PULL: "Pull",
    BUTTON_PULL_MODEL: "Pull Model",
    BUTTON_PULL_ANYWAY: "Pull anyway",
    WARNING_MODEL_EXCEEDS_RAM: (needed: number, have: number) =>
        `This model needs ${needed} GB of RAM but your system has only ${have} GB. Loading it will likely fail.`,
    BUTTON_USE: "Use",
    BUTTON_REMOVE: "Delete",
    BUTTON_REFRESH: "Refresh",
    BUTTON_BROWSE_CATALOG: "Browse Catalog",
    BUTTON_BROWSE_FULL_CATALOG: "Browse full catalog",
    BUTTON_BROWSE_MORE: "Browse more…",
    BUTTON_DOWNLOAD_CONTINUE: "Download & continue",
    BUTTON_USE_CONTINUE: "Use & continue",
    BUTTON_DELETE_SELECTED: "Remove selected",
    BUTTON_CRAWL: "Crawl",
    BUTTON_START: "Start",
    BUTTON_STOP: "Stop",
    BUTTON_RESTART: "Restart",
    BUTTON_TEST: "Test",
    BUTTON_RESET_MANAGED: "Reset to managed",
    BUTTON_RUN_SETUP_WIZARD: "Run setup wizard",
    BUTTON_INSTALL_SERVER: "Install server",
    BUTTON_REINSTALL: "Reinstall",
    BUTTON_RETRY: "Retry",
    WIZARD_NO_MODELS_OFFERED: "The server offered no models for this step.",
    BUTTON_UNINSTALL_SERVER: "Uninstall server",
    BUTTON_UNINSTALL: "Uninstall",
    BUTTON_DOWNLOADING: "Downloading...",
    BUTTON_CANCEL_DOWNLOAD: "Cancel download",
    BUTTON_INSTALL_TAG: (tag: string) => `Install ${tag}`,
    BUTTON_UPDATE_TO: (tag: string) => `Update to ${tag}`,
    BUTTON_DOWNGRADE_TO: (tag: string) => `Downgrade to ${tag}`,
    BUTTON_CLEAR_CHAT: "Clear chat",
    BUTTON_CLEAR_TASKS: "Clear",
    BUTTON_SEND: "Send",
    BUTTON_OPEN_CHAT: "Open chat",

    LABEL_NOT_SET: "Not set",
    LABEL_NO_MODEL_SELECTED: "no model selected",
    LABEL_UNKNOWN: "unknown version",
    LABEL_ALL_TASKS: "All tasks",
    LABEL_ALL_SIZES: "All sizes",
    LABEL_FEATURED: "Featured",
    LABEL_DOWNLOADS: "Downloads",
    LABEL_NAME: "Name",
    LABEL_SIZE_ASC: "Size (asc)",
    LABEL_SIZE_DESC: "Size (desc)",
    LABEL_ACTIVE: "Active",
    LABEL_INSTALLED: "Installed (shared)",
    LABEL_NOT_INSTALLED: " (not installed)",
    LABEL_MODEL: "Model",
    LABEL_SIZE: "Size",
    LABEL_MIN_RAM: "Minimum RAM:",
    LABEL_DESCRIPTION: "Description",
    LABEL_CHAT_MODEL: "Chat Model",
    LABEL_REASONING: "Reasoning",
    LABEL_SOURCES: "Sources",
    LABEL_DEPTH: "Depth cap",
    LABEL_MAX_PAGES: "Max pages",
    LABEL_CRAWL_ADVANCED: "Advanced",
    LABEL_CRAWL_RECURSIVE: "Crawl whole site",
    LABEL_CRAWL_RECURSIVE_INFO: "About whole-site crawl",
    NOTICE_CRAWL_RECURSIVE:
        "Whole-site crawl follows every internal link it finds on the same origin. Large sites can fetch hundreds of pages and take a while. Use Advanced to cap depth or page count. Request delay, concurrency and retry behavior live in Settings → Crawling.",
    LABEL_CRAWL_USE_BROWSER: "Use browser (enables JavaScript, uses more memory)",
    LABEL_CRAWL_SUBDOMAINS: "Include subdomains",
    TOOLTIP_CRAWL_URL: "Web page to crawl. A scheme is added for you if you leave it off.",
    TOOLTIP_CRAWL_RECURSIVE: "Follow internal links on the same site instead of crawling just this page.",
    TOOLTIP_CRAWL_SUBDOMAINS:
        "Also follow links to subdomains of the starting site (for example docs.example.com from example.com).",
    TOOLTIP_CRAWL_USE_BROWSER:
        "Render pages in Chromium so content built with JavaScript is captured. Use it for sites that render client-side.",
    TOOLTIP_CRAWL_DEPTH: "How many links deep to follow from the starting page. Blank means no limit.",
    TOOLTIP_CRAWL_MAX_PAGES: "Stop after fetching this many pages. Blank means no limit.",
    HINT_CRAWL_BLANK_NO_LIMIT: "blank = no limit",
    LABEL_CRAWL_LOGIN: "Login (optional)",
    NOTE_CRAWL_LOGIN:
        "Sent to the starting site for this crawl only. lilbee does not store it, and links to other hosts do not get it.",
    LABEL_CRAWL_LOGIN_AUTHORIZATION: "Authorization header",
    LABEL_CRAWL_LOGIN_USERNAME: "Username",
    LABEL_CRAWL_LOGIN_PASSWORD: "Password",
    LABEL_CRAWL_LOGIN_COOKIE: "Cookie header",
    ERROR_CRAWL_LOGIN_CONTROL_CHARACTER: (field: string) => `The ${field} has a control character. Remove it.`,
    ERROR_CRAWL_LOGIN_NOT_ASCII: (field: string) =>
        `The ${field} has a character outside ASCII. An HTTP header cannot carry it.`,
    ERROR_CRAWL_LOGIN_PASSWORD_NEEDS_USERNAME: "The password needs a username.",
    ERROR_CRAWL_LOGIN_AUTHORIZATION_AND_USERNAME: "Give an authorization header or a username, not both.",
    ERROR_CRAWL_MAX_PAGES_POSITIVE: "Max pages must be a positive integer or blank",
    ERROR_CRAWL_DEPTH_INVALID: "Depth cap must be a non-negative integer or blank",
    LABEL_SERVER_MODE: "Server mode",
    LABEL_SERVER_STATUS: "Server status",
    LABEL_SERVER_CONTROLS: "Server controls",
    LABEL_SERVER_VERSION: "Server version",
    LABEL_INCLUDE_DEV_BUILDS: "Include dev builds",
    LABEL_SERVER_AUTO_UPDATE: "Automatically update the server",
    LABEL_SERVER_UPDATE_REMINDER: "Remind me about server updates",
    LABEL_UNINSTALL: "Uninstall",
    LABEL_UNINSTALL_SERVER: "Uninstall server",
    LABEL_INSTALL_SERVER: "Install server",
    LABEL_SERVER_URL: "Server URL",
    LABEL_SETUP_WIZARD: "Setup wizard",
    LABEL_SWITCH_MANAGED: "Switch to managed server",
    LABEL_MODELS: "Models",
    LABEL_REFRESH_MODELS: "Refresh models",
    LABEL_CHAT_SECTION: "Chat",
    LABEL_SEARCH_RETRIEVAL: "Search & Retrieval",
    LABEL_RESULTS_COUNT: "Results count",
    LABEL_MAX_DISTANCE: "Search strictness",
    LABEL_ADAPTIVE_THRESHOLD: "Adaptive threshold",
    LABEL_GENERATION: "Advanced settings",
    LABEL_RAG_SYSTEM_PROMPT: "RAG system prompt (when answering with documents)",
    LABEL_GENERAL_SYSTEM_PROMPT: "Chat system prompt (when answering without documents)",
    LABEL_CHAT_MODE: "Chat mode",
    LABEL_CHAT_MODE_SEARCH: "Search",
    LABEL_CHAT_MODE_CHAT: "Chat",
    TAB_LOCAL: "Native",
    TAB_FRONTIER: "Providers",
    TAB_DISCOVER: "Discover",
    TAB_CHAT_MODELS: "Chat",
    TAB_EMBED_MODELS: "Embed",
    TAB_VISION_MODELS: "Vision",
    TAB_RERANK_MODELS: "Rerank",
    TAB_LIBRARY: "Library",
    RAIL_FOR_YOU: "For you",
    RAIL_YOUR_COLLECTION: "Your collection",
    RAIL_FRESH: "Fresh",
    RAIL_NO_ITEMS: "Nothing here yet.",
    RAIL_FOR_YOU_HELP: "Featured models picked for your active chat task.",
    RAIL_YOUR_COLLECTION_HELP: "Models you've already pulled, across every task.",
    RAIL_FRESH_HELP: "The most-downloaded models you can download right now.",
    PILL_KEY_READY: "Ready",
    PILL_KEY_NEEDS_KEY: "Needs key",
    MODEL_PICKER_TITLE_CHAT: "Pick chat model",
    MODEL_PICKER_TITLE_EMBED: "Pick embedding model",
    MODEL_PICKER_SEARCH_PLACEHOLDER: "Search models…",
    MODEL_PICKER_LOCAL_HEADING: "Native",
    MODEL_PICKER_EMPTY: "No models match.",
    COMMAND_MODEL_PICKER_CHAT: "Pick chat model",
    COMMAND_MODEL_PICKER_EMBED: "Pick embedding model",
    DESC_CHAT_MODE: "Search uses your documents and returns citations. Chat is a general assistant with no retrieval.",
    TOOLTIP_CHAT_MODE_NEEDS_EMBEDDING: "Configure an embedding model to enable Search.",
    TOOLTIP_MODE_SEARCH: "Search your vault: finds relevant passages and answers with citations.",
    TOOLTIP_MODE_CHAT: "Chat with the model directly: no vault retrieval.",
    TOOLTIP_ROLE_CHAT: "Chat model: writes the answers.",
    TOOLTIP_ROLE_EMBED: "Embedding model: indexes your notes so search can find them.",
    TOOLTIP_ROLE_VISION: "Vision model: the OCR engine for scanned pages. Optional; Tesseract runs OCR without it.",
    TOOLTIP_ROLE_RERANK: "Reranker: reorders search hits for sharper relevance. Optional.",
    LABEL_GEN_TEMPERATURE: "Creativity",
    LABEL_GEN_TOP_P: "Top P",
    LABEL_GEN_TOP_K: "Top K (sampling)",
    LABEL_GEN_REPEAT_PENALTY: "Repetition penalty",
    LABEL_GEN_SEED: "Seed",
    LABEL_GEN_MAX_TOKENS: "Max tokens",
    LABEL_SHOW_REASONING: "Show thinking",
    LABEL_CHAT_COMPACTION: "Condense long conversations",
    LABEL_GEN_MAX_REASONING_CHARS: "Max reasoning characters",
    LABEL_GEN_MODEL_KEEP_ALIVE: "Model keep-alive (s)",
    LABEL_GEN_GPU_MEMORY_FRACTION: "GPU memory fraction",
    LABEL_WORKER_POOL: "Worker pool",
    LABEL_WORKER_POOL_HELP:
        "Tuning knobs for the background worker processes that run embedding, vision and rerank models.",
    LABEL_WORKER_POOL_EAGER_START: "Eager start workers",
    LABEL_INGEST: "Ingest",
    LABEL_INGEST_HELP: "How documents are split, OCR'd and prepared before they enter the index.",
    LABEL_CHUNK_SIZE: "Chunk size (tokens)",
    LABEL_CHUNK_OVERLAP: "Chunk overlap (tokens)",
    LABEL_MAX_CHUNKS_PER_FILE: "Max chunks per file",
    LABEL_VISION_LOAD_BUDGET: "Vision OCR pool budget (s)",
    LABEL_RETRIEVAL_ADVANCED: "Retrieval (advanced)",
    LABEL_RETRIEVAL_ADVANCED_HELP:
        "Lower-level retrieval knobs that shape candidate pools and answer-source diversity.",
    LABEL_CANDIDATE_MULTIPLIER: "Candidate multiplier",
    LABEL_MIN_RELEVANCE_SCORE: "Minimum relevance score",
    LABEL_MAX_CONTEXT_SOURCES: "Max context sources",
    LABEL_DIVERSITY_MAX_PER_SOURCE: "Max chunks per source",
    LABEL_MMR_LAMBDA: "MMR lambda",
    LABEL_CRAWLING: "Crawling",
    LABEL_CRAWL_MAX_DEPTH: "Crawl depth",
    LABEL_CRAWL_MAX_PAGES: "Page limit",
    LABEL_CRAWL_TIMEOUT: "Page timeout",
    LABEL_CRAWL_MEAN_DELAY: "Request delay (seconds)",
    LABEL_CRAWL_MAX_DELAY_RANGE: "Delay jitter (seconds)",
    LABEL_CRAWL_CONCURRENT_REQUESTS: "Concurrent requests",
    LABEL_CRAWL_RETRY_ON_RATE_LIMIT: "Retry on rate-limit",
    LABEL_CRAWL_RETRY_BASE_DELAY_MIN: "Retry base delay min (seconds)",
    LABEL_CRAWL_RETRY_BASE_DELAY_MAX: "Retry base delay max (seconds)",
    LABEL_CRAWL_RETRY_MAX_BACKOFF: "Retry max backoff (seconds)",
    LABEL_CRAWL_RETRY_MAX_ATTEMPTS: "Retry attempts",
    LABEL_CRAWL_RESPECT_ROBOTS_TXT: "Respect robots.txt",
    LABEL_CRAWL_USER_AGENT: "User agent",
    LABEL_CRAWL_BROWSER_EXTRA_WAIT_MS: "Browser extra wait (ms)",
    LABEL_CRAWL_RENDER_MODE: "Render mode",
    DESC_CRAWL_RENDER_MODE:
        "How pages are fetched. Lightweight is a fast HTTP fetch with no JavaScript. Browser runs Chromium so JavaScript-rendered pages work, at the cost of more memory and slower crawls.",
    LABEL_CRAWL_RENDER_MODE_HTTP: "Lightweight (HTTP, no JavaScript)",
    LABEL_CRAWL_RENDER_MODE_BROWSER: "Browser (Chromium, JavaScript)",
    LABEL_CRAWL_BROWSER_SETUP: "Browser rendering",
    DESC_CRAWL_BROWSER_SETUP:
        "Browser render mode needs Chromium, which the server downloads once. The download is about 180 MB.",
    BUTTON_INSTALL_CHROMIUM: "Install Chromium",
    LABEL_CRAWL_EXCLUDE_PATTERNS: "URL exclude patterns",
    DESC_CRAWL_EXCLUDE_PATTERNS:
        "Regex patterns that skip URLs at link-discovery during recursive crawls. One per line. Blank = no filtering.",
    LABEL_RESET_TO_DEFAULT: "Reset to default",
    PILL_SOURCE_USER: "set by you",
    LABEL_MORE_SETTINGS_COUNT: (count: number) => `More settings (${count})`,
    LABEL_MORE_SETTINGS_COUNT_IN: (count: number, group: string) => `More settings (${count}): ${group}`,
    LABEL_RESET_ALL_SETTINGS: "Reset server-backed settings to defaults",
    DESC_RESET_ALL_SETTINGS:
        "Remove your value for every server-backed setting below, so each one falls back to its default. API keys and local plugin preferences are preserved.",
    CONFIRM_RESET_ALL_SETTINGS:
        "Remove your value for every server-backed setting? Each one falls back to its default. API keys and local plugin preferences are preserved.",
    BUTTON_RESET_ALL: "Reset all",
    LABEL_ADVANCED: "Advanced",
    LABEL_STORE_CONTENT_IN_VAULT: STORE_CONTENT_IN_VAULT_LABEL,
    DESC_STORE_CONTENT_IN_VAULT:
        "Materialize crawled pages and imported files inside your vault so you can browse them in Obsidian. Disabled for external servers: their files live on the server machine, not your computer.",
    NOTICE_STORAGE_REORGANIZING: "Reorganizing lilbee storage into your vault…",
    NOTICE_STORAGE_REORGANIZED: "Lilbee storage is now inside your vault.",
    ERROR_STORAGE_CHECK_FAILED: "Could not read the lilbee server config to check storage location.",
    NOTICE_STORAGE_REORGANIZE_FAILED: (reason: string | null, logPath: string | null, willRetry: boolean): string =>
        [
            "Could not move lilbee storage.",
            reason,
            logPath === null
                ? `Check ${LOG_FILE.SERVER} in the lilbee data directory.`
                : `Check the server log at ${logPath}.`,
            willRetry
                ? null
                : `lilbee will not try again until you toggle "${STORE_CONTENT_IN_VAULT_LABEL}" in settings.`,
        ]
            .filter((part): part is string => part !== null)
            .join(" "),
    NOTICE_TAKE_OVER_SUCCESS: (vaultName: string): string => `lilbee switched from "${vaultName}" to this vault.`,
    NOTICE_TAKE_OVER_DECLINED: (vaultName: string): string =>
        `lilbee stays with "${vaultName}". This vault will run without managed lilbee until you take over or close the other vault.`,
    NOTICE_TAKE_OVER_TIMEOUT:
        "The other lilbee process did not shut down in time. Try again, or close the other Obsidian window first.",
    CONFIRM_TAKE_OVER: (vaultName: string): string =>
        `lilbee is currently serving "${vaultName}". Switch it to this vault? The other vault will lose its lilbee connection until you reopen it.`,
    STATUS_LOCKED_BY_OTHER: (vaultName: string): string => `lilbee: serving "${vaultName}"`,
    LABEL_UNKNOWN_VAULT: "another vault",
    COMMAND_TAKE_OVER: "Take over the managed lilbee server",
    TOOLTIP_MODEL_INSTALLED_SHARED:
        "Installed in the shared lilbee models directory: every vault on this computer can use it without re-downloading.",
    LABEL_SHARED_ROOT: "Shared lilbee directory",
    DESC_SHARED_ROOT: (resolved: string): string =>
        `Holds the lilbee binary, model cache, and one subfolder per vault. Leave blank to use the platform default (currently ${resolved}). Restart the plugin or Obsidian for changes to take effect.`,
    LABEL_ADOPT_DATA_DIR: "Use existing lilbee data directory",
    DESC_ADOPT_DATA_DIR:
        "Point this vault at a lilbee data directory you already have on disk (e.g. one moved from the old per-vault location, or one created by `lilbee serve`). The plugin restarts the managed server against the new path.",
    PLACEHOLDER_ADOPT_DATA_DIR: "/path/to/lilbee/data-dir",
    BUTTON_ADOPT_DATA_DIR: "Use this folder",
    NOTICE_ADOPT_DATA_DIR_BLANK: "Enter a path first.",
    NOTICE_ADOPT_DATA_DIR_DONE: (path: string): string => `lilbee now uses ${path} for this vault.`,
    LABEL_STORAGE_REPORT: "Disk usage",
    DESC_STORAGE_REPORT:
        "How much disk space the shared binary, model cache, and this vault's data are using right now.",
    LABEL_STORAGE_BIN: "Binary",
    LABEL_STORAGE_MODELS: "Models cache",
    LABEL_STORAGE_VAULT: "This vault",
    LABEL_STORAGE_TOTAL: "Total",
    LABEL_EMBEDDING_MODEL: "Embedding model",
    LABEL_RERANKER_TITLE: "Reranker model",
    LABEL_RERANKER_DISABLED: "(disabled)",
    LABEL_RERANKER_HOSTED_GROUP: "Hosted",
    LABEL_RERANKER_CANDIDATES: "Rerank candidates",
    DESC_RERANKER_MODEL: "Reorders search results for better relevance. Disabled by default.",
    DESC_RERANKER_CANDIDATES: "How many candidate results to rerank (1-100). Higher = slower but more accurate.",
    NOTICE_FAILED_RERANKER: "lilbee: failed to update reranker model",
    NOTICE_RERANKER_UPDATED: "lilbee: reranker model updated",
    NOTICE_RERANKER_LOAD_FAILED: "lilbee: failed to load reranker options",
    LABEL_VISION_TITLE: "Vision model",
    LABEL_VISION_DISABLED: "(Tesseract only)",
    LABEL_VISION_HOSTED_GROUP: "Hosted",
    DESC_VISION_MODEL:
        'Reads scanned pages in place of Tesseract. With no vision model, Tesseract reads them. OCR mode "off" skips both. This model is separate from the chat model.',
    NOTICE_VISION_UPDATED: "lilbee: vision model updated",
    NOTICE_FAILED_VISION: "lilbee: failed to update vision model",
    NOTICE_VISION_LOAD_FAILED: "lilbee: failed to load vision options",
    PLACEHOLDER_RERANK_CANDIDATES: "20",
    LABEL_OPENAI_API_KEY: "OpenAI API key",
    DESC_OPENAI_API_KEY: "For GPT models",
    LABEL_ANTHROPIC_API_KEY: "Anthropic API key",
    DESC_ANTHROPIC_API_KEY: "For Claude models",
    LABEL_GEMINI_API_KEY: "Gemini API key",
    DESC_GEMINI_API_KEY: "For Gemini models",
    LABEL_LLM_API_KEY: "Remote endpoint API key",
    DESC_LLM_API_KEY: "For the remote OpenAI-compatible endpoint and local servers such as LM Studio",
    LABEL_DEEPSEEK_API_KEY: "DeepSeek API key",
    DESC_DEEPSEEK_API_KEY: "For DeepSeek models",
    LABEL_MISTRAL_API_KEY: "Mistral API key",
    DESC_MISTRAL_API_KEY: "For Mistral models",
    LABEL_OPENROUTER_API_KEY: "OpenRouter API key",
    DESC_OPENROUTER_API_KEY: "For models served through OpenRouter",
    LABEL_HF_TOKEN: "HuggingFace token",
    LABEL_OLLAMA_BASE_URL: "Ollama URL",
    LABEL_LM_STUDIO_BASE_URL: "LM Studio URL",
    LABEL_DELETE_MODEL: "Delete model",
    LABEL_GENERATION_HELP: "Fine-tune AI responses. Defaults work well for most users.",
    LABEL_ADVANCED_HELP:
        "These settings affect how your documents are processed. Only change if you know what you're doing.",
    LABEL_CLOSE_GLYPH: "\u00D7",
    LABEL_TASK_CENTER: "Task Center",
    LABEL_CLOSE_VIEW: (view: string): string => `Close ${view}`,
    LABEL_TASK_CAP_PILL: "{active}/{cap} running",
    LABEL_TASK_COUNTERS: "{active} running · {queued} queued · {done} done",
    LABEL_ACTIVE_TASKS: "ACTIVE",
    LABEL_QUEUED_TASKS: "QUEUED",
    LABEL_COMPLETED_TASKS: "COMPLETED",
    LABEL_NO_ACTIVE_TASKS: "No active tasks",
    LABEL_NO_QUEUED_TASKS: "No queued tasks",
    LABEL_NO_COMPLETED_TASKS: "No completed tasks",
    LABEL_CANCEL_TASK: "Cancel task",
    LABEL_RETRY_TASK: "Retry",
    LABEL_TASK_STATE_QUEUED: "queued",
    LABEL_TASK_STATE_DONE: "done",
    LABEL_TASK_STATE_FAILED: "failed",
    LABEL_TASK_STATE_CANCELLED: "cancelled",
    LABEL_TASK_STATE_WAITING: "waiting on server",
    STATUS_WAITING_ON_SERVER: "Already ingesting on the server: waiting for it to finish",
    STATUS_TASKS_RUNNING_PLURAL: "{count} tasks running · {name} {pct}%",
    STATUS_TASK_RUNNING_SINGLE: "{name} {pct}%",
    // A job whose length cannot be known reads as stuck when it is labelled 0%,
    // so those drop the number rather than reporting a false one.
    STATUS_TASK_RUNNING_SINGLE_INDETERMINATE: "{name}",
    STATUS_TASKS_RUNNING_PLURAL_INDETERMINATE: "{count} tasks running · {name}",
    STATUS_TASKS_QUEUED_ONLY: "{count} queued",
    STATUS_TASK_DONE_FLASH: "Done · {name}",
    STATUS_TASKS_DONE_FLASH: "{count} tasks done · {name}",
    STATUS_TASK_FAILED_FLASH: "{count} task failed · {name}",
    STATUS_TASKS_FAILED_FLASH: "{count} tasks failed · {name}",
    LABEL_ADD_FILE: "Add file",
    LABEL_SAVE_VAULT: "Save to vault",
    LABEL_EXPORT_CHAT: "Export chat…",
    LABEL_MARKDOWN_FILTER: "Markdown",
    LABEL_OPEN_GPU_ACTIVITY: "GPU activity beside chat",
    LABEL_STOPPED: "(stopped)",
    LABEL_STOPPED_MD: "*(stopped)*",
    LABEL_CONNECTING: "(connecting...)",
    LABEL_OFFLINE: "(offline)",
    LABEL_CHAT_VIEW: "lilbee Chat",
    LABEL_TASKS_VIEW: "lilbee Tasks",
    LABEL_RIBBON_OPEN_CHAT: "Open lilbee chat",
    LABEL_RIBBON_UPDATE_AVAILABLE: (version: string) =>
        `lilbee server ${version} is available. Open the update settings.`,
    LABEL_STATUSBAR_OPEN_SETTINGS: "Open lilbee settings",
    ERROR_STREAM_IDLE: "server stopped sending events: check that lilbee is running",
    LABEL_OUR_PICKS: "Our picks",
    LABEL_SECTION_INSTALLED: "Installed",
    LABEL_SECTION_CHAT: "Chat",
    LABEL_SECTION_EMBEDDING: "Embedding",
    LABEL_SECTION_VISION: "Vision",
    LABEL_SECTION_RERANK: "Rerank",
    LABEL_PICK: "pick",
    LABEL_FIT_FITS: "fits",
    LABEL_FIT_TIGHT: "tight",
    LABEL_FIT_WONT_RUN: "won't run",
    LABEL_COMPAT_UNSUPPORTED: "Unsupported",
    TOOLTIP_COMPAT_UNSUPPORTED: (architecture: string) =>
        architecture
            ? `Your lilbee server doesn't support this model's architecture (${architecture}).`
            : "Your lilbee server doesn't support this model's architecture.",
    TOOLTIP_PULL_UNSUPPORTED: "This model isn't supported by your lilbee server.",
    LABEL_SWITCH_TO_LIST: "Switch to list view",
    LABEL_SWITCH_TO_GRID: "Switch to grid view",
    LABEL_VIEW_TOGGLE_CTA: "Switch to list view for the full catalog",
    LABEL_NO_MODELS_FOUND: "No models match your filters.",
    LABEL_NO_MODELS_LOADED_YET: "No matching models in the part of the catalog loaded so far.",
    BUTTON_LOAD_MORE: "Load more",
    LABEL_DETAIL_VARIANTS: "Size variants",
    LABEL_DETAIL_DESCRIPTION: "Description",
    LABEL_DETAIL_DOWNLOADS: "Downloads",
    LABEL_DETAIL_INSTALL_STATUS: "Status",
    BUTTON_DRAWER_TOGGLE: "Toggle details",
    LABEL_DRAWER_NO_SELECTION: "Focus a model to see its details.",
    MODEL_INFO_TITLE: "Model info",
    LABEL_MODEL_INFO_BTN: "Show details",
    MODEL_INFO_TASK: "Task",
    MODEL_INFO_PARAMS: "Parameters",
    MODEL_INFO_CONTEXT: "Context window",
    MODEL_INFO_QUANT: "Quantization",
    MODEL_INFO_RAM: "Recommended RAM",
    MODEL_INFO_DOWNLOADS: "Downloads",
    MODEL_INFO_HF_LINK_LABEL: "View on Hugging Face",
    COMMAND_MODEL_INFO_CHAT: "Show info for active chat model",
    COMMAND_MODEL_INFO_EMBED: "Show info for active embedding model",
    NOTICE_NO_ACTIVE_MODEL: (task: string): string => `No active ${task} model is set.`,
    NOTICE_MODEL_INFO_UNAVAILABLE: (model: string): string => `The server has no details for ${model}.`,
    LABEL_TASK: "Task",
    LABEL_DOWNLOADS_COUNT: (count: string) => `${count} downloads`,
    LABEL_SIZE_SMALL: "Small",
    LABEL_SIZE_MEDIUM: "Medium",
    LABEL_SIZE_LARGE: "Large",

    DESC_SERVER_MODE: "How the lilbee server is managed",
    DESC_MANAGED_BUILTIN: "Managed (built-in)",
    DESC_EXTERNAL_MANUAL: "External (manual)",
    DESC_SETUP_WIZARD: "Walk through initial setup again",
    DESC_SERVER_STATUS_CURRENT: "Current state of the managed lilbee server",
    DESC_SERVER_CONTROLS_START_STOP: "Start, stop, or restart the managed server",
    DESC_SERVER_VERSION_UNKNOWN: "Unknown",
    DESC_SERVER_VERSION_INSTALLED: (tag: string) => `${tag} installed. This is the latest release.`,
    DESC_SERVER_VERSION_OUTDATED: (tag: string) => `${tag} installed. Newer releases are available.`,
    DESC_SERVER_VERSION_PLAIN: (tag: string) => `${tag} installed.`,
    DESC_SERVER_VERSION_UPDATE: (installed: string, tag: string) => `${installed} installed. ${tag} is available.`,
    DESC_SERVER_VERSION_DOWNGRADE: (installed: string) =>
        `${installed} installed. Downgrading replaces it with an older build and turns off automatic server updates.`,
    DESC_SERVER_VERSION_LOADING: "Reading the release list from GitHub...",
    /** How a server build is named wherever the user sees one. macOS ships Metal in the
     *  default build and Linux and Windows ship Vulkan, so the default is named for neither. */
    LABEL_SERVER_BUILD: (variant: ServerVariant): string => SERVER_BUILD_LABEL[variant],
    DESC_SERVER_BUILD: (build: string) => ` Running the ${build} build.`,
    /** Why the GPU probe chose the build it did. */
    DESC_GPU_DETECTION: (detection: GpuDetection): string => {
        const { nvidia } = detection;
        if (nvidia.status === NVIDIA_PROBE_STATUS.SKIPPED) return "lilbee ships one macOS build, so nothing is probed.";
        const amd = amdDetectionText(detection.amd);
        if (nvidia.status === NVIDIA_PROBE_STATUS.MISSING) return `nvidia-smi did not run: ${nvidia.error}. ${amd}`;
        if (nvidia.status === NVIDIA_PROBE_STATUS.SANDBOXED)
            return `An NVIDIA driver is present, but this Obsidian cannot reach nvidia-smi, so its CUDA version is unknown. Flatpak and Snap sandboxes hide it. ${amd}`;
        if (nvidia.status === NVIDIA_PROBE_STATUS.UNREADABLE)
            return `nvidia-smi ran but reported no CUDA version. ${amd}`;
        const floor =
            nvidia.cudaCeiling < CUDA_MIN_CEILING
                ? ` lilbee ships CUDA builds for ${cudaVersionLabel(CUDA_MIN_CEILING)} and newer, so the default build runs.`
                : "";
        return `The NVIDIA driver reports CUDA ${cudaVersionLabel(nvidia.cudaCeiling)}.${floor} ${amd}`;
    },
    DESC_GPU_DETECTION_NONE: "(none recorded)",
    /** The engine backend in the diagnostics export. `unknown` is the server's own
     *  answer and reads as neither CPU nor a blank; null is the plugin's own state. */
    DESC_ENGINE_BACKEND: (backend: EngineBackend | null): string => {
        if (backend === null) return "(no server has reported one)";
        if (backend === ENGINE_BACKEND.UNKNOWN) return "unknown (the engine did not report a backend)";
        return backend;
    },
    DESC_SERVER_VERSION_OFFLINE: (tag: string, reason: string) =>
        `${tag} installed. The release list could not be read from GitHub: ${reason}`,
    DESC_DEV_BUILD_AVAILABLE: (tag: string) =>
        `A newer dev build (${tag}) is out. Turn on "Include dev builds" to try it.`,
    DESC_SERVER_AUTO_UPDATE:
        "Install the latest server release when the plugin updates. Turned off automatically when you install an older version, so an explicit downgrade sticks.",
    DESC_SERVER_UPDATE_REMINDER:
        "When automatic updates are off, show a reminder on launch while a newer server release is available. The ribbon shows an update icon either way.",
    DESC_INCLUDE_DEV_BUILDS:
        "Offer in-development builds in the version list and track them for updates. They ship the newest features " +
        "but get less testing than a stable release.",
    BUG_FEEDBACK_PREFIX: "Found a bug? Report it on ",
    BUG_FEEDBACK_GITHUB: "GitHub issues",
    BUG_FEEDBACK_IRC: "#lilbee on Libera Chat",
    BUG_FEEDBACK_SUFFIX: ". Reports help improve lilbee, and reporters get credited in the release notes.",

    TOOLTIP_SERVER_VERSION_SUPPORT:
        "This plugin is built and tested against the latest server release. Older releases still install and run, " +
        "but they are not supported, and features the plugin expects may be missing. Use a non-default release at your own risk.",
    TOOLTIP_UNINSTALL_SECTION:
        "Obsidian does not manage the lilbee server executable or its models, this plugin does. " +
        "Removing the plugin from Obsidian's Community plugins pane leaves both on disk. Uninstall here first.",
    CALLOUT_UNINSTALL_FIRST:
        "Removing the plugin does not remove the server. The executable, this vault's index and saved chats, and " +
        "the shared model cache live outside your vault. Obsidian never touches them. Uninstall here before you " +
        "remove the plugin and nothing is left behind.",
    DESC_UNINSTALL_SERVER: (size: string) =>
        `Deletes the executable, this vault's index and saved chats, and the models every vault on this computer ` +
        `shares. Frees ${size}. Your notes are not touched.`,
    DESC_INSTALL_SERVER: (size: string) =>
        `Downloads the lilbee server, about ${size}. Models are pulled on demand afterwards.`,
    DESC_SERVER_DOWNLOADING: "The lilbee server is downloading. Progress is in the status bar.",
    DESC_SERVER_NOT_INSTALLED:
        "The server is not installed. Chat, search, and sync are unavailable until you install it.",

    CONFIRM_UNINSTALL_TITLE: "Uninstall the lilbee server?",
    CONFIRM_UNINSTALL_BODY:
        "This removes what lilbee downloaded or built. It deletes this vault's saved chats and the models that " +
        "every vault on this computer shares. You cannot undo it, but you can install the server again at any time.",
    LABEL_UNINSTALL_BINARY: "Server executable",
    LABEL_UNINSTALL_MODELS: "Models shared by every vault on this computer",
    LABEL_UNINSTALL_INDEX: "This vault's index, saved chats, and logs",
    LABEL_UNINSTALL_CACHE: "Unpacked server files",
    LABEL_UNINSTALL_KEEP: "Your notes and attachments",
    LABEL_UNINSTALL_KEEP_VALUE: "untouched",
    LABEL_UNINSTALL_DELETE_TAG: "Delete",
    LABEL_UNINSTALL_KEEP_TAG: "Keep",

    NOTICE_UNINSTALLED: (size: string) => `lilbee server uninstalled. ${size} freed.`,
    NOTICE_INSTALLED: (tag: string) => `lilbee server ${tag} installed.`,
    NOTICE_DOWNLOAD_CANCELED: "lilbee server download cancelled.",
    ERROR_UNINSTALL_FAILED: "Could not uninstall the lilbee server",
    ERROR_UNINSTALL_SERVER_IN_USE: (vaultName: string) =>
        `The lilbee server is running for ${vaultName}. Close that vault, then uninstall.`,
    ERROR_INSTALL_FAILED: "Could not install the lilbee server",
    ERROR_DOWNLOAD_NO_SPACE: (needed: string, free: string) =>
        `Not enough disk space for the lilbee server: need about ${needed} free, but only ${free} is available. Free up some space and try again.`,
    ERROR_DOWNLOAD_STALLED: "The lilbee server download stalled. Check your connection and try again.",
    ERROR_DOWNLOAD_UNVERIFIED:
        "The downloaded lilbee server could not be verified against its checksum and was discarded. Please try again.",
    ERROR_GITHUB_STATUS: (status: number) => `GitHub API responded ${status}`,
    ERROR_RELEASE_LIST: (reason: string) => `Could not read the lilbee release list from GitHub: ${reason}`,
    DESC_SERVER_URL_HELP: "Address of the lilbee HTTP server",
    LABEL_MANUAL_TOKEN: "Session token",
    DESC_MANUAL_TOKEN:
        "Paste the server's session token (required for remote servers). When the lilbee server runs on this machine the plugin discovers the token automatically: leave this blank.",
    DESC_SWITCH_MANAGED: "Stop using an external server and start the built-in one",
    DESC_MODELS_HELP: "Browse the catalog for available models. Requires the lilbee server.",
    DESC_REFRESH_MODELS: "Fetch available models from the server",
    DESC_RESULTS_COUNT: "How many matching passages to return when you search or ask a question",
    DESC_MAX_DISTANCE:
        "How closely results must match your query. Lower = only very close matches, higher = broader results",
    DESC_ADAPTIVE_THRESHOLD: "Automatically broaden the search if too few results are found",
    DESC_RAG_SYSTEM_PROMPT:
        "System prompt sent to the chat model when the answer is grounded in retrieved documents (Search mode with at least one match). Use the reset button to restore the default.",
    DESC_GENERAL_SYSTEM_PROMPT:
        "System prompt sent to the chat model in Chat mode and when Search returns zero results. Use the reset button to restore the default.",
    DESC_GEN_TEMPERATURE: "Higher = more creative and varied responses, lower = more focused and predictable",
    DESC_GEN_TOP_P: "Controls response diversity. Most users should leave this at the default.",
    DESC_GEN_TOP_K: "Limits which words the AI considers. Most users should leave this at the default.",
    DESC_GEN_REPEAT_PENALTY: "How strongly to avoid repeating the same phrases",
    DESC_GEN_SEED: "Set a number for reproducible responses. Leave blank for varied answers.",
    DESC_GEN_MAX_TOKENS: "Hard cap on generated tokens per response (blank = no cap)",
    DESC_SHOW_REASONING:
        "Show a reasoning model's thinking in the chat, in a collapsible block above each answer. Off strips it.",
    DESC_CHAT_COMPACTION:
        "When a conversation outgrows the model's context, fold the oldest messages into a summary instead of dropping them.",
    DESC_GEN_MAX_REASONING_CHARS:
        "Maximum reasoning characters before lilbee forces the model to answer (per-model overrides apply on top)",
    DESC_GEN_MODEL_KEEP_ALIVE: "Seconds the loaded model stays warm between calls (0 = unload immediately)",
    DESC_GEN_GPU_MEMORY_FRACTION: "Fraction of GPU memory the model is allowed to claim (0.1-1.0)",
    DESC_WORKER_POOL_EAGER_START:
        "Spawn every worker process when the lilbee server starts instead of on first use. Trades 1–3 seconds of cold-start per role for first-call latency.",
    DESC_VISION_LOAD_BUDGET:
        "Outer wall-clock budget for the vision-OCR pool drain in seconds, for the pages that need OCR. Includes load grace plus per-page time",
    DESC_CANDIDATE_MULTIPLIER: "Candidate-pool multiplier over top_k before reranking",
    DESC_MIN_RELEVANCE_SCORE: "Minimum RRF relevance score for hybrid search results (0.0 = no filter)",
    DESC_MAX_CONTEXT_SOURCES: "Maximum unique sources contributing chunks to a single answer",
    DESC_DIVERSITY_MAX_PER_SOURCE: "Maximum chunks accepted from any one source (caps source dominance)",
    DESC_MMR_LAMBDA: "MMR lambda balancing relevance vs diversity (0 = max diversity, 1 = max relevance)",
    DESC_CRAWL_MAX_DEPTH: "Optional ceiling on crawl depth. Leave blank for no cap.",
    DESC_CRAWL_MAX_PAGES: "Optional ceiling on pages per crawl. Leave blank for no cap.",
    DESC_CRAWL_TIMEOUT: "How long to wait for each page to load before giving up",
    DESC_CRAWL_MEAN_DELAY: "Average delay between requests within a crawl, in seconds.",
    DESC_CRAWL_MAX_DELAY_RANGE: "Random jitter added to the mean delay, in seconds.",
    DESC_CRAWL_CONCURRENT_REQUESTS: "Maximum concurrent in-flight URLs within a single crawl.",
    DESC_CRAWL_RETRY_ON_RATE_LIMIT: "Retry with backoff when servers return 429 or 503.",
    DESC_CRAWL_RETRY_BASE_DELAY_MIN: "Minimum base backoff delay on rate-limit responses, in seconds.",
    DESC_CRAWL_RETRY_BASE_DELAY_MAX: "Maximum base backoff delay on rate-limit responses, in seconds.",
    DESC_CRAWL_RETRY_MAX_BACKOFF: "Upper bound on any single backoff wait, in seconds.",
    DESC_CRAWL_RETRY_MAX_ATTEMPTS: "Retry count per URL before giving up.",
    DESC_CRAWL_RESPECT_ROBOTS_TXT: "Skip pages that the site robots.txt file disallows.",
    DESC_CRAWL_USER_AGENT: "Name the crawler sends to sites. Leave blank for the default.",
    DESC_CRAWL_BROWSER_EXTRA_WAIT_MS:
        "Browser mode: extra milliseconds to wait after a page loads, so late scripts can finish.",
    DESC_CHUNK_SIZE: "Document chunk size in tokens (changes invalidate the index)",
    DESC_CHUNK_OVERLAP: "Tokens of overlap between adjacent chunks (preserves context across boundaries)",
    DESC_MAX_CHUNKS_PER_FILE:
        "Most chunks one file can add to the index. A file over the limit is skipped and reported. 0 means no limit. Raise it for a long document at a small chunk size.",
    DESC_EMBEDDING_MODEL: "The AI model used to understand your documents. Changing requires re-indexing.",
    DESC_HF_TOKEN: "Needed for some models. Get one free at huggingface.co/settings/tokens",
    DESC_OLLAMA_BASE_URL:
        "Where your Ollama server is listening. Leave blank for the default (http://localhost:11434).",
    DESC_LM_STUDIO_BASE_URL:
        "Where your LM Studio server is listening. Leave blank for the default (http://localhost:1234/v1).",
    DESC_REINDEX_WARNING: "Changing {field} will require re-indexing all documents. Continue?",
    DESC_EMBEDDING_REINDEX_WARNING: "Changing the embedding model will require re-indexing all documents. Continue?",

    PLACEHOLDER_DEFAULT: "Default",
    PLACEHOLDER_NOT_SET: "Not set",
    PLACEHOLDER_SEARCH_MODELS: "Search models...",
    PLACEHOLDER_SEARCH_DOCUMENTS: "Search documents...",
    PLACEHOLDER_TYPE_SEARCH: "Type to search...",
    PLACEHOLDER_ASK_SOMETHING: "Ask something...",
    PLACEHOLDER_FILTER_SETTINGS: "Filter settings...",
    PLACEHOLDER_HTTP_LOCALHOST: "http://127.0.0.1:7433",
    PLACEHOLDER_SK: "sk-...",
    PLACEHOLDER_HF_TOKEN: "hf_...",
    PLACEHOLDER_PICK_VAULT_FILE: "Pick a vault file to add to lilbee...",
    PLACEHOLDER_URL: "https://example.com",
    PLACEHOLDER_30: "30",

    LABEL_ENTER_QUERY: "Enter a query to begin.",
    LABEL_NO_RESULTS: "No results found.",
    ERROR_SEARCH_CONNECT: "Error: could not connect to lilbee server.",

    TITLE_SEARCH: "Search knowledge base",
    TITLE_MODEL_CATALOG: "Model Catalog",
    TITLE_DOCUMENTS: "Documents",
    LABEL_DOCUMENT_CHUNKS: (count: number): string => `${count} chunks`,
    TITLE_SESSIONS: "Sessions",

    LABEL_OPEN_SESSIONS: "Saved conversations",
    LABEL_SESSION_SUMMARY: "Summary of earlier messages",
    LABEL_NEW_SESSION: "New chat",
    LABEL_RENAME_SESSION: "Rename",
    LABEL_DELETE_SESSION: "Delete",
    LABEL_FORK_SESSION: "Fork",
    LABEL_FORK_FROM_ANSWER: "Fork from this answer",
    LABEL_ANSWER_ACTIONS_HINT: "Answer. Right-click, or press the menu key or Shift+F10, for actions.",
    PLACEHOLDER_FILTER_SESSIONS: "Filter conversations...",
    PLACEHOLDER_RENAME_SESSION: "New name (enter saves, esc cancels)",
    SESSIONS_COUNT: (count: number): string => `${count} saved`,
    SESSIONS_EMPTY: "No saved conversations yet.",
    SESSIONS_NO_MATCH: "No conversations match that filter.",
    SESSIONS_ROW_META: (count: number, model: string): string => `${count} msgs · ${model}`,
    SESSIONS_UNTITLED: "Untitled chat",
    CHAT_WARMING: "Loading the chat model…",
    TOOLTIP_COMPACTION:
        "Condensing keeps the model aware of everything you have discussed, instead of letting the oldest messages fall out of what it can see. Your transcript keeps them either way. Turn it off with \u201cCondense long conversations\u201d in Settings.",
    CHAT_COMPACTING: "Condensing earlier messages…",
    CHAT_COMPACTING_PROGRESS: (batch: number, total: number): string =>
        `Condensing earlier messages… (${batch} of ${total})`,
    CHAT_COMPACTED: (count: number): string => `${count} messages condensed into a summary`,
    CHAT_COMPACTED_PARTIAL: (condensed: number, stranded: number): string =>
        `${condensed} condensed, ${stranded} dropped without notes`,
    CHAT_STRANDED: (count: number): string => `${count} earlier messages dropped without notes`,
    SESSIONS_DISABLED: "Saved conversations are turned off on this server.",
    LABEL_ENABLE_SESSIONS: "Turn on",
    NOTICE_SESSION_RESUMED: (title: string): string => `Resumed · ${title}`,
    NOTICE_SESSION_FORKED: (title: string): string => `Forked · ${title}`,
    NOTICE_SESSION_NEW: "Started a new chat",
    NOTICE_SESSION_DELETED: (title: string): string => `Deleted · ${title}`,
    NOTICE_CONFIRM_DELETE_SESSION: (title: string): string => `Delete "${title}"? This cannot be undone.`,
    NOTICE_SESSION_MODEL_UNAVAILABLE: (model: string, current: string): string =>
        `This conversation used ${model}, which isn't installed. Keeping ${current}.`,
    ERROR_SESSIONS_LOAD_FAILED: (reason: string): string => `Could not load conversations: ${reason}`,
    ERROR_SESSION_RESUME_FAILED: (reason: string): string => `Could not resume conversation: ${reason}`,
    ERROR_SESSION_RENAME_FAILED: (reason: string): string => `Could not rename conversation: ${reason}`,
    ERROR_SESSION_DELETE_FAILED: (reason: string): string => `Could not delete conversation: ${reason}`,
    ERROR_SESSIONS_ENABLE_FAILED: (reason: string): string => `Could not turn on saved conversations: ${reason}`,
    ERROR_SESSION_FORK_FAILED: (reason: string): string => `Could not fork conversation: ${reason}`,
    ERROR_SESSION_FORK_NOT_FOUND:
        "Could not fork conversation: the server does not have it, has saved conversations off, or is too old to fork.",
    ERROR_SESSION_FORK_BUSY:
        "Could not fork conversation: wait for the current answer to finish or the conversation to open.",
    ERROR_SESSION_RESUME_BUSY: "Could not resume conversation: another conversation is still opening.",
    ERROR_SEND_WHILE_OPENING: "Wait for the conversation to open, then send your question.",
    ERROR_SESSION_FORK_OWNED: "Could not fork conversation: an agent owns it.",
    ERROR_SESSION_FORK_POINT_MOVED: "Could not fork here: the saved conversation has no such message at this point.",
    ERROR_SESSION_EXPORT_FAILED: (reason: string): string => `Could not save conversation: ${reason}`,
    NOTICE_SESSION_EXPORT_INCOMPLETE:
        "The server's copy of this chat is incomplete because a message failed to save. The note uses the chat as shown here.",
    ERROR_SESSION_EXPORT_NOT_FOUND:
        "Could not save conversation: the server does not have it, has saved conversations off, or is too old to export.",
    TITLE_CRAWL_WEB_PAGE: "Crawl web page",
    TITLE_DOWNLOAD_MODEL: "Download model?",
    TITLE_WELCOME: "Welcome to lilbee",
    TITLE_SERVER_MODE: "How do you want to run lilbee?",
    TITLE_PICK_MODEL: "Pick a chat model",
    TITLE_INDEX_VAULT: "Index your vault",
    TITLE_ALL_SET: "You're all set!",
    TITLE_MANAGED_RECOMMENDED: "Managed (recommended)",
    TITLE_EXTERNAL: "External",

    STATUS_DOWNLOADING: "lilbee: downloading...",
    STATUS_DOWNLOAD_STARTING: "Downloading...",
    STATUS_FETCHING_RELEASE: "Fetching latest release info...",
    STATUS_DOWNLOADING_PERCENT: (percent: number) => `lilbee: downloading ${percent}%`,
    STATUS_DOWNLOAD_PROGRESS: (percent: number, received: string, total: string) =>
        `Downloading... ${percent}% (${received} of ${total})`,
    STATUS_DOWNLOAD_RECEIVED: (received: string) => `Downloading... ${received}`,
    STATUS_UPDATE_SIZE: (tag: string, size: string) => `Updating to ${tag} · ${size} download`,
    STATUS_STARTING: "lilbee: starting...",
    STATUS_WARMING: "lilbee: warming up...",
    STATUS_CHAT_FAILED: "lilbee: chat model failed",
    STATUS_WARM_STARTING: "lilbee: preparing the model",
    STATUS_WARM_READING: (percent: number): string => `lilbee: reading weights ${percent}%`,
    STATUS_WARM_READING_UNSIZED: "lilbee: reading weights",
    STATUS_WARM_LOADING_ENGINE: "lilbee: loading the engine",
    STATUS_READY: "lilbee: ready",
    STATUS_READY_EXTERNAL: "lilbee: ready [external]",
    STATUS_CONNECTING: "lilbee: connecting...",
    STATUS_ERROR: "lilbee: error",
    STATUS_AUTH_ERROR: "lilbee: auth error",
    STATUS_UPGRADING: "lilbee: upgrading your library...",
    STATUS_UPGRADING_PROGRESS: (done: number, total: number) =>
        `lilbee: upgrading your library (${done} of ${total} tables)`,
    STATUS_OPENING_LIBRARY: "lilbee: opening the library...",
    NOTICE_LIBRARY_UPGRADING: "lilbee is upgrading your library. Try again in a few seconds.",
    NOTICE_SERVER_UNREACHABLE: "lilbee: server unreachable",
    STATUS_STOPPED: "lilbee: stopped",
    STATUS_NOT_INSTALLED: "lilbee: server not installed",
    STATUS_ADDING: "lilbee: adding {label}...",
    STATUS_NOTHING_NEW: "lilbee: nothing new to add",
    STATUS_ADD_CANCELLED: "lilbee: add cancelled",
    STATUS_SYNCED: "lilbee: synced: {summary}",
    STATUS_SYNC_CANCELLED: "lilbee: sync cancelled",
    STATUS_SYNC_FAILED: "lilbee: sync failed",
    STATUS_SYNC_PILL: (n: number) => `⟳ ${n}`,
    TOOLTIP_PENDING_SYNC_HINT: "Click to sync new documents",
    STATUS_STARTING_SERVER: "Starting server...",
    WIZARD_SETUP_HEAD: "Setting up lilbee",
    WIZARD_SETUP_RUNNING: "lilbee server is running",
    WIZARD_SETUP_DOWNLOAD_PENDING: "Download lilbee server",
    WIZARD_SETUP_DOWNLOAD_ACTIVE: "Downloading lilbee server",
    WIZARD_SETUP_DOWNLOAD_DONE: "Downloaded lilbee server",
    WIZARD_SETUP_START_PENDING: "Start the server",
    WIZARD_SETUP_START_ACTIVE: "Starting the server",
    WIZARD_SETUP_START_DONE: "Started the server",
    WIZARD_SETUP_READY_PENDING: "Server ready",
    WIZARD_SETUP_READY_DONE: "Server ready · listening on 127.0.0.1",
    WIZARD_SETUP_DOWNLOAD_HINT: "Downloading… up to ~1 min on first run.",
    WIZARD_SETUP_START_HINT: "Booting · waiting for the server to respond…",
    WIZARD_SETUP_GATE: "You can't continue until the server is ready.",
    WIZARD_SETUP_SOURCE: "Server source:",
    WIZARD_EXTERNAL_TOKEN_HINT:
        "Paste the session token from your lilbee server (found with `lilbee token`). Required for the plugin to authenticate against a remote server.",
    PLACEHOLDER_MANUAL_TOKEN: "lilbee-…",
    STATUS_CHECKING_CONNECTION: "Checking connection...",
    STATUS_DOWNLOADING_MODEL: "Downloading {model}...",
    STATUS_DOWNLOADING_MODEL_PCT: "Downloading {model}... {pct}%",
    STATUS_PROCESSING_FILES: "Processing {current}/{total} files",
    STATUS_TASK_FILE: "file {current}/{total}",
    STATUS_TASK_SYNCING_FILE: "syncing {current}/{total}",
    STATUS_TASK_EXTRACTING: "extracting {file} p{page}/{total}",
    STATUS_TASK_EMBEDDING: "embedding chunk {chunk}/{total}",
    STATUS_TASK_BATCH: (current: number, total: number, file: string, status: string) =>
        `${status} ${current}/${total} ${file}`,
    STATUS_TASK_CRAWLER_PREPARING: "Preparing crawler…",
    TASK_CRAWLER_BROWSER_SETUP: "Chromium setup",
    NOTICE_CRAWL_BROWSER_MISSING: "Browser render mode needs Chromium. Install it first, then pick browser mode.",
    NOTICE_CRAWLER_BROWSER_READY: "Chromium is ready. Browser render mode is now available.",
    STATUS_TASK_SETUP_PROGRESS: "chromium: {downloaded}/{total} MB",
    STATUS_TASK_SETUP_PROGRESS_INDETERMINATE: "chromium: {downloaded} MB",
    STATUS_INDEXING: "Indexing: {file}",
    STATUS_DONE: "Done!",
    STATUS_REMOVING: "Removing...",
    STATUS_SETTING: "Setting...",
    ERROR_UNKNOWN: "unknown error",
    ERROR_CANNOT_CONNECT: "cannot connect to server",

    ERROR_COULD_NOT_CONNECT: "lilbee: cannot connect to server",
    ERROR_SERVER_CRASHED: "lilbee: server crashed after multiple restarts",
    ERROR_SERVER_SHUTDOWN_FAILED: "lilbee: failed to stop the managed server",
    ERROR_FAILED_UPDATE: "lilbee: update failed",
    NOTICE_SERVER_AUTO_UPDATING: (version: string) => `lilbee: updating server to ${version}...`,
    NOTICE_SERVER_AUTO_UPDATED: (version: string) => `lilbee server updated to ${version}`,
    NOTICE_SERVER_SWITCHING_BUILD: (build: string) => `lilbee: switching to the ${build} build for your GPU...`,
    NOTICE_SERVER_SWITCHED_BUILD: (build: string) => `lilbee server now runs the ${build} build`,
    NOTICE_SERVER_AUTO_UPDATE_FAILED: "lilbee: automatic server update failed. You can retry from settings.",
    NOTICE_SERVER_UPDATE_BUSY: (version: string) =>
        `lilbee: the server is already updating to ${version}. Try again when that finishes.`,
    UPDATE_MODAL_TITLE: "A newer lilbee server is available",
    UPDATE_MODAL_BODY: (version: string, build: string | null) =>
        build
            ? `${version} is available, and the ${build} build matches this machine better than the installed one. Automatic updates are off, so the server stays on its current version until you update it.`
            : `${version} is available. Automatic updates are off, so the server stays on its current version until you update it.`,
    UPDATE_MODAL_HOW_TO_DISABLE:
        'To stop this reminder, turn off "Remind me about server updates" in the lilbee settings. To install updates without asking, turn on "Automatically update the server".',
    BUTTON_OPEN_UPDATE_SETTINGS: "Open update settings",
    BUTTON_NOT_NOW: "Not now",
    BUTTON_STOP_REMINDING: "Stop reminding me",
    /** The installed build does not match the devices the running server reports. */
    NOTICE_CUDA_BUILD_AVAILABLE: (build: string): string =>
        `lilbee runs the ${build} build, but the server reports an NVIDIA device. The plugin does not know this ` +
        `driver's CUDA version, so it installed the build that runs anywhere. Make nvidia-smi reachable from ` +
        `Obsidian, then reinstall the server to get the CUDA build.`,
    NOTICE_EXTERNAL_SERVER_OUTDATED: (current: string, latest: string): string =>
        `Your lilbee server (${current}) is behind the latest release (${latest}). Update it to get the newest features and fixes.`,
    ERROR_LOAD_CATALOG: "lilbee: failed to load catalog",
    ERROR_LOAD_DOCUMENTS: "lilbee: failed to load documents",
    ERROR_DELETE_DOCUMENTS: "lilbee: failed to delete documents",
    ERROR_DELETE_DOCUMENTS_REASON: (reason: string) => `lilbee: could not delete documents: ${reason}`,
    ERROR_SWITCH_MODEL: "lilbee: failed to switch model",
    ERROR_PULL_MODEL: "lilbee: failed to pull {model}",
    ERROR_REMOVE_MODEL: "Failed to remove {model}",
    ERROR_SET_MODEL: "Failed to set {model}",
    ERROR_DELETE_MODEL: "Failed to delete {model}",
    ERROR_SAVE_CHAT: "Failed to save chat",
    ERROR_FILE_PICKER: "lilbee: could not open file picker",
    ERROR_LOAD_MODELS: "Could not load models from server.",
    ERROR_START_SERVER: "Failed to start server. Check the settings tab for details.",
    ERROR_COULD_NOT_CONNECT_EXT: "Could not connect. Check the URL and make sure the server is running.",
    ERROR_DOWNLOAD_FAILED: "Download failed. Please try again or pick a different model.",
    ERROR_INDEXING_FAILED: "Indexing failed. You can retry from the settings tab.",
    ERROR_CRAWL_FAILED: "lilbee: crawl failed: {msg}",
    ERROR_CRAWL_ERROR: "lilbee: crawl error: {msg}",
    ERROR_CRAWLER_SETUP_FAILED:
        "Crawler setup failed: {error}. Run 'make crawl-setup' in the lilbee repo or 'lilbee setup crawler' to retry.",
    ERROR_CRAWLER_SETUP_FAILED_SHORT: "Chromium setup failed: see setup task",
    ERROR_CRAWLER_SETUP_INCOMPLETE: "The server stopped the Chromium download before it finished.",
    ERROR_SERVER_UNREACHABLE: "Could not connect to lilbee server. Is it running?",
    ERROR_STREAM: (msg: string) => `lilbee: ${msg}`,
    ERROR_CHAT_FAILED: (reason: string) => `Chat failed: ${reason}`,
    ERROR_STREAM_INTERRUPTED_MANAGED:
        "Chat failed: the server closed the stream unexpectedly. Check the server logs in the logs folder of lilbee's data directory (inside Obsidian's app data folder), then try again.",
    ERROR_STREAM_INTERRUPTED_EXTERNAL:
        "Chat failed: the server closed the stream unexpectedly. Check the output of your lilbee serve process, then try again.",
    NOTICE_MODEL_UNAVAILABLE_SETUP: "Your model isn't available. Opening setup so you can pick a working one.",
    ERROR_RATE_LIMITED: (retryAfterSeconds: number | null) =>
        retryAfterSeconds !== null
            ? `lilbee is busy with another request. Try again in ${retryAfterSeconds} seconds.`
            : `lilbee is busy with another request. Try again in a moment.`,
    ERROR_ADD_FAILED_DETAIL: (msg: string) => `lilbee: add failed: ${msg}`,
    NOTICE_ALREADY_INGESTING: (source: string) =>
        `lilbee: server is already ingesting ${source}, waiting for it to finish`,
    NOTICE_ADD_BUSY: (names: string) => `lilbee: not in this add, the server is already ingesting: ${names}`,

    NOTICE_NO_CHAT_MODEL: "lilbee: no chat model set: select one in settings",
    NOTICE_FLEET_WARMING: "lilbee: the model is still loading, try again in a moment",
    NOTICE_FLEET_ERROR: (reason: string | null): string =>
        reason ? `lilbee: ${reason}` : "lilbee: the chat model failed to load. Pick another model in settings.",
    NOTICE_MODEL_ACTIVATED: (model: string) => `Now using ${model}`,
    NOTICE_PULL_CANCELLED: "lilbee: pull cancelled",
    NOTICE_NO_TOKEN_MANAGED: "lilbee: managed server didn't produce a session token: try restarting the plugin",
    NOTICE_NO_TOKEN_EXTERNAL:
        "lilbee: no session token: run 'lilbee token' and paste it in Settings → Session token, or set LILBEE_DATA",
    NOTICE_SESSION_TOKEN_INVALID: "lilbee: session token invalid: paste a new one in Settings → Session token",
    NOTICE_SESSION_TOKEN_INVALID_MANAGED:
        "lilbee: managed server rejected its own token: restart the server from Settings → Switch to managed server, or open Status for logs",
    NOTICE_QUEUE_FULL: "lilbee: too many tasks queued: wait for some to finish",
    NOTICE_SYNC_IN_PROGRESS:
        "lilbee: a sync is already running or queued. Wait for it to finish, or cancel it in the Task Center.",
    LABEL_DATASET_FILTER: "lilbee dataset",
    LABEL_DATASET_IMPORT_TASK: "Importing dataset",
    STATUS_DATASET_IMPORTING: "Re-embedding pages…",
    STATUS_DATASET_EMBEDDING: (file: string) => `Re-embedding ${file}…`,
    NOTICE_DATASET_EXPORTED: (path: string) => `lilbee: exported dataset to ${path}`,
    ERROR_DATASET_EXPORT: (msg: string) => `lilbee: export failed: ${msg}`,
    ERROR_DATASET_READ: (msg: string) => `lilbee: could not read dataset: ${msg}`,
    ERROR_DATASET_TOO_LARGE:
        "lilbee: dataset exceeds the 10 MB upload limit: use `lilbee import` from the CLI for larger files",
    NOTICE_DATASET_IMPORTED: (sources: number, pages: number, chunks: number, folder: string) =>
        `lilbee: imported ${sources} source(s) into "${folder}/" (${pages} page(s), ${chunks} chunk(s))`,
    ERROR_DATASET_IMPORT: (msg: string) => `lilbee: import failed: ${msg}`,
    NOTICE_MODEL_ACTIVATED_FULL: (model: string) => `lilbee: ${model} pulled and activated`,
    NOTICE_SET_MODEL: (type: string, model: string) => `${type} set to ${model}`,
    NOTICE_FAILED_SET_MODEL: (type: string) => `Failed to set ${type} model`,
    NOTICE_UPDATED: (field: string) => `lilbee: ${field} updated`,
    NOTICE_FAILED_UPDATE: (field: string) => `lilbee: failed to update ${field}`,
    NOTICE_FAILED_UPDATE_REASON: (field: string, reason: string) => `lilbee: failed to update ${field}: ${reason}`,
    REASON_NOT_A_NUMBER: "enter a number",
    REASON_NOT_WHOLE_NUMBER: "enter a whole number",
    REASON_AT_LEAST: (min: number) => `enter ${min} or more`,
    REASON_NOT_A_JSON_OBJECT: "enter a JSON object",
    LABEL_MORE_SETTINGS: (group: string) => `More settings: ${group}`,
    DESC_MORE_SETTING_TYPE: (type: string) => `Type: ${type}.`,
    DESC_MORE_SETTING_VALUES: (values: string) => `Values: ${values}.`,
    DESC_MORE_SETTING_REINDEX: "Changing it needs a re-index.",
    REASON_AT_MOST: (max: number) => `enter ${max} or less`,
    REASON_BETWEEN: (min: number, max: number) => `enter a number from ${min} to ${max}`,
    NOTICE_FIELD_UPDATED: (field: string) => `lilbee: ${field} updated`,
    NOTICE_FIELD_RESET: (field: string) => `lilbee: ${field} reset to default`,
    NOTICE_FAILED_RESET: (field: string) => `lilbee: failed to reset ${field}`,
    NOTICE_SETTINGS_RESET: "lilbee: settings reset to defaults",
    NOTICE_FAILED_RESET_ALL: "lilbee: failed to reset settings",
    NOTICE_REINDEX_REQUIRED: "lilbee: re-indexing required: starting sync...",
    NOTICE_API_KEY_SAVED: "lilbee: API key saved",
    NOTICE_HF_TOKEN_SAVED: "lilbee: HuggingFace token saved",
    NOTICE_FAILED_HF_TOKEN: "lilbee: failed to save HuggingFace token",
    NOTICE_FAILED_SAVE_KEY: "lilbee: failed to save API key",
    NOTICE_LOCAL_SERVER_URL_UPDATED: "lilbee: local server URL updated",
    NOTICE_FAILED_LOCAL_SERVER_URL: "lilbee: failed to update local server URL",
    NOTICE_EMBEDDING_UPDATED: "lilbee: embedding model updated",
    NOTICE_FAILED_EMBEDDING: "lilbee: failed to update embedding model",
    NOTICE_UPDATED_TO: (version: string) => `lilbee: updated to ${version}`,
    NOTICE_DELETED: (count: number) => `lilbee: removed ${count} ${count === 1 ? "document" : "documents"}`,
    NOTICE_DELETE_NOT_FOUND: (count: number) =>
        `lilbee: ${count} ${count === 1 ? "document is" : "documents are"} no longer on the server`,
    NOTICE_SAVED: (path: string) => `Saved to ${path}`,
    NOTICE_CHAT_EXPORTED: (path: string) => `Exported chat to ${path}`,
    ERROR_CHAT_EXPORT_FAILED: (reason: string) => `Could not export chat: ${reason}`,
    NOTICE_REMOVED: (model: string) => `Deleted ${model}`,
    SYNC_PART_FOLDERS_TAKEN_IN: (count: number) => `${count} ${count === 1 ? "folder" : "folders"} taken in`,
    NOTICE_UPLOAD_LEFT_OUT: (count: number) =>
        `lilbee: left out ${count} ${count === 1 ? "file" : "files"} lilbee does not read (audio and video)`,
    NOTICE_ADD_NAME_TAKEN: (names: string) => `lilbee: not added, another source already uses the name: ${names}`,
    NOTICE_ADD_OVERLAPPING: (names: string) => `lilbee: not added, it overlaps a source lilbee already has: ${names}`,
    NOTICE_ADD_REFUSED: (names: string) => `lilbee: could not add: ${names}`,
    NOTICE_SYNC_SUMMARY: (summary: string) => `lilbee: ${summary}`,
    NOTICE_CRAWL_DONE: (pages: number, failed = 0) =>
        `lilbee: crawl done: ${pages} pages${failed > 0 ? `, ${failed} failed` : ""}`,
    NOTICE_ENTER_URL: "lilbee: please enter a URL",
    NOTICE_DOWNLOAD_CANCELLED: "lilbee: download cancelled",
    NOTICE_INDEXING_CANCELLED: "lilbee: indexing cancelled",
    NOTICE_SETUP_INCOMPLETE:
        'lilbee has no server yet. Run "Run setup wizard" from the command palette to finish setup.',
    NOTICE_NOTHING_SAVE: "Nothing to save",
    NOTICE_NO_MODELS_INSTALLED: "No models installed.",
    NOTICE_NO_MODELS_DESCRIPTION: "Download a model to start chatting with your notes",
    NOTICE_CONFIRM_CANCEL:
        "This operation is already in progress on the server. Canceling will hide it from the task center, but it may still complete. Continue?",
    NOTICE_CONFIRM_REMOVE: (model: string) => `Remove ${model}? This deletes the model file from disk.`,
    NOTICE_CONFIRM_DELETE_DOCS: (count: number) =>
        `Remove ${count} document(s) from the index? The files on disk stay where they are.`,

    COMMAND_SEARCH: "Search knowledge base",
    COMMAND_CHAT: "Open chat",
    COMMAND_MEMORIES: "Open memories",
    COMMAND_PLACEMENT: "Open GPU placement",
    COMMAND_PLACEMENT_BESIDE_CHAT: "Show GPU activity beside chat",
    COMMAND_FORK_CHAT: "Fork current chat",
    COMMAND_EXPORT_CHAT: "Export current chat to a file",
    COMMAND_REMEMBER: "Remember…",
    COMMAND_ADD_FILE: "Add current file",
    COMMAND_ADD_FOLDER: "Add current folder",
    COMMAND_SYNC: "Sync vault",
    COMMAND_SYNC_RETRY_SKIPPED: RETRY_SKIPPED_COMMAND,
    COMMAND_SYNC_REBUILD: "Rebuild index",
    WARNING_REMEDY_REBUILD: "Rebuild the index to restore full search and embeddings.",
    BUTTON_REBUILD_INDEX: "Rebuild index",
    COMMAND_EXPORT_DATASET: "Export dataset",
    COMMAND_IMPORT_DATASET: "Import dataset",
    COMMAND_CATALOG: "Browse model catalog",
    COMMAND_CRAWL: "Crawl web page",
    COMMAND_DOCUMENTS: "Browse documents",
    COMMAND_SETUP: "Run setup wizard",
    COMMAND_TASKS: "Show task center",
    COMMAND_STATUS: "Show status",

    // Status modal
    TITLE_STATUS: "lilbee Status",
    LABEL_STATUS_DOCUMENTS: "Documents",
    LABEL_STATUS_CHUNKS: "Chunks",
    LABEL_STATUS_DOCUMENTS_EMPTY: "The index has no documents.",
    LABEL_STATUS_DOCUMENTS_SHOWING: (shown: number, total: number): string => `Showing ${shown} of ${total}.`,
    LABEL_STATUS_DOCUMENTS_COMPLETE: (total: number): string => `Showing all ${total}.`,
    LABEL_STATUS_HELD_OUT: "Held out of the index",
    LABEL_STATUS_HELD_OUT_MORE: (count: number): string => `${count} more held out.`,
    LABEL_STATUS_HELD_OUT_RETRY: `Run "${RETRY_SKIPPED_COMMAND}" to index them again.`,
    LABEL_STATUS_DOCUMENTS_FAILED: "Could not load the document list. Scroll to try again.",
    NOTICE_DOCUMENT_NOT_IN_VAULT: (name: string): string => `${name} is not in this vault.`,
    NOTICE_DOCUMENT_IN_ARCHIVE: (name: string, archive: string): string =>
        `${name} is inside ${archive}. Showing the archive in the file explorer.`,
    LABEL_STATUS_CHAT_MODEL: "Chat model",
    LABEL_STATUS_OCR: "OCR",
    LABEL_OCR_MODE_AUTO: "Auto",
    LABEL_OCR_MODE_ALL: "All pages",
    LABEL_OCR_MODE_OFF: "Off",
    LABEL_STATUS_ARCHITECTURE: "Architecture",
    LABEL_STATUS_CONTEXT_LENGTH: "Context length",
    LABEL_STATUS_EMBEDDING_LENGTH: "Embedding length",
    LABEL_STATUS_SERVED_CONTEXT: "Serving context",
    LABEL_STATUS_WARNINGS: "Degraded",
    LABEL_STATUS_WIKI: "Wiki",
    LABEL_STATUS_WIKI_PAGES: "Pages",
    LABEL_STATUS_WIKI_DRAFTS: "Drafts",
    LABEL_STATUS_WIKI_LINT: "Lint",
    LABEL_STATUS_NONE: "none",
    VALUE_STATUS_WIKI_LINT: (errors: number, warnings: number): string => `${errors} errors, ${warnings} warnings`,
    LABEL_STATUS_ENABLED: "enabled",
    LABEL_STATUS_DISABLED: "disabled",
    COMMAND_ADD_TO_LILBEE: "Add to lilbee",

    // Wiki view
    LABEL_WIKI_VIEW: "lilbee Wiki",
    LABEL_WIKI: "Wiki",
    LABEL_WIKI_SUMMARIES: "Summaries",
    LABEL_WIKI_CONCEPTS: "Concepts",
    LABEL_WIKI_ENTITIES: "Entities",
    LABEL_WIKI_UNWRITTEN: (count: number) => `Not written yet (${count})`,
    LABEL_WIKI_NOT_WRITTEN: "not written yet",
    LABEL_WIKI_WRITING: "writing...",
    CONFIRM_WIKI_GENERATE: (name: string) =>
        `Write a wiki page for "${name}"? This runs the chat model once and can take a few minutes on a large model.`,
    TASK_WIKI_GENERATE: (name: string) => `Write ${name}`,
    NOTICE_WIKI_GENERATED: (name: string) => `lilbee: wrote "${name}"`,
    LABEL_WIKI_NO_PAGES: "No wiki pages yet",
    LABEL_WIKI_SOURCES_COUNT: (n: number) => `${n} sources`,

    // Citation modal
    TITLE_CITATIONS: "Citation provenance",
    LABEL_CITATION_FACT: "fact",
    LABEL_CITATION_INFERENCE: "inference",
    LABEL_CITATION_CURRENT: "current",
    LABEL_CITATION_STALE: "stale",

    // Drafts
    TITLE_DRAFTS: (n: number) => `Wiki drafts (${n})`,
    LABEL_DRAFT_REFRESH: "Refresh",
    LABEL_DRAFT_ACCEPT: "Accept",
    LABEL_DRAFT_REJECT: "Reject",
    LABEL_DRAFT_NO_SELECTION: "Select a draft to see its diff.",
    LABEL_DRAFT_NO_DIFF: "No diff (draft has no published counterpart).",
    LABEL_DRAFT_KIND_DRIFT: "DRIFT",
    LABEL_DRAFT_KIND_PARSE: "PARSE",
    LABEL_DRAFT_KIND_COLLISION: "COLLISION",
    LABEL_DRAFT_KIND_LOW_FAITH: "LOW FAITH",
    LABEL_DRAFT_KIND_BAD_TITLE: "BAD TITLE",
    LABEL_DRAFT_PUBLISHED: "pub",
    LABEL_DRAFT_NEW: "new",
    LABEL_DRAFT_FAITH_NA: "faith unavailable",
    LABEL_DRAFT_FAITH: (score: number) => `faith ${score.toFixed(2)}`,
    LABEL_DRAFT_DRIFT: (pct: number) => `${pct}% drift`,
    LABEL_NO_DRAFTS: "No pending wiki drafts.",
    COMMAND_REVIEW_DRAFTS: "Review wiki drafts",
    NOTICE_CONFIRM_DRAFT_ACCEPT: (slug: string) =>
        `Accept draft "${slug}"? This overwrites the published page and re-indexes its chunks.`,
    NOTICE_CONFIRM_DRAFT_REJECT: (slug: string) => `Reject draft "${slug}"? The draft file will be deleted.`,
    NOTICE_DRAFT_ACCEPTED: (slug: string, chunks: number) => `Accepted ${slug} (${chunks} chunks indexed).`,
    NOTICE_DRAFT_REJECTED: (slug: string) => `Rejected ${slug}.`,
    NOTICE_DRAFT_ACTION_FAILED: "Draft action failed. Check the server log.",
    ERROR_LOAD_PAGE: "Failed to load page.",
    ERROR_LOAD_CITATIONS: "Failed to load citations.",
    ERROR_LOAD_DRAFTS: "Failed to load drafts.",
    ERROR_LOAD_DIFF: "Failed to load diff.",
    LABEL_NO_CITATIONS: "No citations found.",

    // Source preview modal (external server / non-vault sources)
    TITLE_SOURCE_PREVIEW: "Source preview",
    LABEL_PREVIEW_CLOSE: "Close",
    LABEL_PREVIEW_SAVE_TO_VAULT: "Save to vault",
    LABEL_PREVIEW_OPEN_IN_VAULT: "Open in vault",
    TOOLTIP_PREVIEW_SAVE_SOON: "Coming soon: available once the server supports vault storage.",
    ERROR_PREVIEW_INVALID_SOURCE: "Cannot preview: source reference is empty.",
    ERROR_PREVIEW_LOAD: (reason: string) => `Failed to load source: ${reason}`,
    ERROR_PREVIEW_UNSUPPORTED: (mime: string) =>
        `Cannot preview content of type "${mime}". Open the original file in your vault to view it.`,

    // Lint
    TITLE_LINT_RESULTS: "Wiki lint results",
    LABEL_LINT_ISSUES: (n: number, pages: number) => `${n} issues across ${pages} pages`,
    LABEL_LINT_STATUS_VALID: "valid",
    LABEL_LINT_STATUS_STALE: "stale hash",
    LABEL_LINT_STATUS_DELETED: "source deleted",
    LABEL_LINT_STATUS_MISSING: "excerpt missing",
    LABEL_LINT_STATUS_MODEL: "model changed",

    // Wiki settings
    // Retrieval quality (server PR #557)
    LABEL_TITLE_SEARCH: "Match on titles",
    DESC_TITLE_SEARCH:
        "Also search document titles, not just their text. Helps when you remember what a file is called but not what it says.",
    LABEL_TITLE_SEARCH_WEIGHT: "Title weight",
    DESC_TITLE_SEARCH_WEIGHT: "How much a title match counts next to a body match. Higher favours the title.",
    LABEL_ADAPTIVE_FUSION: "Adaptive fusion",
    DESC_ADAPTIVE_FUSION:
        "Let the server decide per query how much to trust keyword matching against meaning matching.",
    LABEL_ADAPTIVE_FUSION_MARGIN: "Fusion margin",
    DESC_ADAPTIVE_FUSION_MARGIN: "How clear a lead one method needs before the server leans on it.",
    LABEL_LEXICAL_FUSION_WEIGHT: "Keyword weight",
    DESC_LEXICAL_FUSION_WEIGHT: "How much keyword matching counts when results are combined.",
    LABEL_NEIGHBOR_EXPANSION: "Include neighbouring text",
    DESC_NEIGHBOR_EXPANSION:
        "Pull in this many passages either side of a match, so an answer is not cut off mid-thought. 0 keeps just the match.",
    LABEL_FILTER_STRUCTURAL_CHUNKS: "Skip boilerplate",
    DESC_FILTER_STRUCTURAL_CHUNKS: "Drop tables of contents, headers and footers from results.",
    LABEL_RERANK_MIN_SCORE: "Reranker cutoff",
    DESC_RERANK_MIN_SCORE:
        "Discard reranked results below this score. Leave empty to keep everything the reranker returns.",
    LABEL_FTS_LANGUAGE: "Keyword search language",
    DESC_FTS_LANGUAGE: "Language used for stemming in keyword search, so 'running' matches 'run'.",
    DESC_FTS_LANGUAGE_FREE_TEXT:
        "Language used for stemming in keyword search, so 'running' matches 'run'. This server does not publish the languages it accepts, so type one and press Enter. If the server refuses it, the message names the languages it takes.",
    LABEL_CONTEXTUAL_ENRICHMENT: "Add context when indexing",
    DESC_CONTEXTUAL_ENRICHMENT:
        "Give each passage a short note about where it sits in the document. Makes retrieval better and indexing slower.",
    LABEL_EMBED_TITLES: "Index titles with text",
    DESC_EMBED_TITLES: "Fold the document title into each passage as it is indexed.",
    LABEL_TOKEN_SIZING: "Size passages by tokens",
    DESC_TOKEN_SIZING:
        "Split documents on token counts rather than characters, so passages fit the model more predictably.",
    // Extraction quality (xberg 1.0)
    LABEL_LAYOUT_DETECTION: "Detect page layout",
    DESC_LAYOUT_DETECTION:
        "Work out columns, headings and reading order before extracting. Much better on PDFs with complex layouts, and noticeably slower to ingest, which is why it is off by default.",
    LABEL_TABLE_EXTRACTION: "Extract tables",
    DESC_TABLE_EXTRACTION: "Pull tables out as tables instead of flattening them into a run of text.",
    LABEL_TABLE_MODEL: "Table model",
    DESC_TABLE_MODEL:
        "Which model reads tables. Auto suits most documents; the wired and wireless variants suit tables with and without ruling lines.",
    LABEL_OCR_MODE: "OCR mode",
    DESC_OCR_MODE:
        "Which pages lilbee reads with OCR when it adds a file. Auto reads only the pages that have no usable text. All pages reads every page of every file, which is much slower. Off reads none, so scanned pages add no text.",
    LABEL_OCR_LANGUAGE: "OCR languages",
    DESC_OCR_LANGUAGE:
        "Languages to expect when reading scanned pages, one per line. Three-letter codes, for example eng or deu.",
    // Wiki
    LABEL_WIKI_AUTO_UPDATE: "Update the wiki after ingesting",
    DESC_WIKI_AUTO_UPDATE:
        "Refresh wiki pages whenever documents are added. This is GPU work, so leave it off if you would rather run it yourself.",
    LABEL_WIKI_STUB_MAX_CHUNK_REFS: "Passages per page",
    DESC_WIKI_STUB_MAX_CHUNK_REFS: "How many source passages a generated page may draw on.",
    LABEL_WIKI_ENTITY_PAGE_PROMPT: "Entity page prompt",
    DESC_WIKI_ENTITY_PAGE_PROMPT:
        "The instructions used to write a page about a person, place or thing. Leave empty for the built-in prompt.",
    // Engine, placement and ingest
    LABEL_INGEST_PROCESSES: "Ingest workers",
    DESC_INGEST_PROCESSES: "How many documents are processed at once. 0 lets the server pick based on your machine.",
    LABEL_SYSTEM_MEMORY_RESERVE_GB: "Memory to leave free",
    DESC_SYSTEM_MEMORY_RESERVE_GB:
        "Gigabytes of system memory to keep for everything else, so loading a model does not starve your machine.",
    LABEL_USABLE_VRAM_FRACTION: "Usable VRAM",
    DESC_USABLE_VRAM_FRACTION:
        "Fraction of each card's memory the planner may fill. Lower it if other software shares the GPU.",
    LABEL_FAST_MODEL_DOWNLOADS: "Fast model downloads",
    DESC_FAST_MODEL_DOWNLOADS:
        "Download models over several connections at once. Much faster on a good link, heavier on a weak one.",
    LABEL_WIKI_SECTION: "Wiki (beta)",
    LABEL_WIKI_ENABLE_TOGGLE: "Enable wiki",
    DESC_WIKI_ENABLE_TOGGLE: "Generate AI-written summaries of your documents. This feature is in beta.",
    LABEL_WIKI_STATUS: "Wiki status",
    DESC_WIKI_STATUS_COUNTS: (pages: number, drafts: number) => `Enabled: ${pages} pages, ${drafts} drafts`,
    LABEL_WIKI_PRUNE_RAW: "Remove source duplicates",
    LABEL_WIKI_FAITHFULNESS: "Summary accuracy",
    LABEL_WIKI_SEARCH_MODE: "Default search mode",
    LABEL_WIKI_RUN_LINT: "Check wiki health",
    LABEL_WIKI_RUN_PRUNE: "Clean up wiki",
    DESC_WIKI_PRUNE_RAW: "After wiki summaries are created, remove the original text chunks that were summarized",
    DESC_WIKI_FAITHFULNESS: "How accurate wiki summaries must be. Higher = stricter quality, lower = more content",
    DESC_WIKI_RUN_LINT: "Scan wiki pages for broken references, missing sources, or outdated content",
    DESC_WIKI_RUN_PRUNE: "Remove wiki pages that are outdated or no longer have valid sources",
    DESC_WIKI_SEARCH_MODE: "Which chunks to search by default",
    LABEL_WIKI_SYNC_TO_VAULT: "Sync wiki to vault",
    DESC_WIKI_SYNC_TO_VAULT:
        "Write wiki pages as files in your vault so they appear in graph view, search, and backlinks",
    LABEL_WIKI_VAULT_FOLDER: "Wiki vault folder",
    DESC_WIKI_VAULT_FOLDER: "Folder in your vault where wiki pages are written",
    NOTICE_WIKI_SYNC: (written: number, removed: number) => `lilbee: wiki sync: ${written} written, ${removed} removed`,

    // Search mode
    LABEL_SEARCH_ALL: "All",
    LABEL_SEARCH_WIKI: "Wiki",
    LABEL_SEARCH_RAW: "Raw",

    // Wiki tasks/notices
    NOTICE_WIKI_LINT_DONE: (issues: number) => `lilbee: lint complete: ${issues} issues found`,
    NOTICE_WIKI_UPDATE_DONE: (count: number) => `lilbee: wiki updated, ${count} pages`,
    NOTICE_WIKI_PRUNE_DONE: (archived: number) => `lilbee: pruned ${archived} pages`,
    NOTICE_WIKI_PRUNE_CONFIRM: "This will archive wiki pages with broken citations. Continue?",

    // Wiki commands
    COMMAND_WIKI: "Browse wiki",
    COMMAND_WIKI_LINT: "Run wiki lint",
    COMMAND_WIKI_UPDATE: "Update wiki",
    TASK_WIKI_UPDATE: "Update wiki",
    TASK_WIKI_PAGE: (label: string, current: number, total: number) =>
        total > 0 ? `${label} (${current} of ${total})` : label,
    TASK_WIKI_PHASE: (phase: string) => {
        const phases: Record<string, string> = {
            extract: "Finding entities",
            generate: "Writing pages",
            index: "Building the index",
        };
        return phases[phase] ?? phase;
    },

    WIZARD_INTRO_DESC: "lilbee turns your Obsidian vault into a searchable knowledge base powered by AI.",
    WIZARD_INTRO_STEPS: "This wizard will help you:",
    WIZARD_STEP_CHOOSE_SERVER: "Choose where lilbee runs (this machine, or an existing server)",
    WIZARD_STEP_CHOOSE_MODEL: "Choose an AI model that fits the host's RAM",
    WIZARD_STEP_INDEX: "Index your vault so you can search and chat",
    WIZARD_LOCAL_ONLY_MANAGED: "Managed mode runs on this machine: your notes never leave your laptop.",
    WIZARD_LOCAL_ONLY_EXTERNAL:
        "External mode talks to your existing lilbee server. Your notes stay on whichever host runs it.",
    WIZARD_MODEL_HELP:
        "This is the AI that answers your questions about your notes. Bigger models are smarter but need more RAM and disk space.",
    WIZARD_SYSTEM_RAM: "Your system: {ram} GB RAM",
    WIZARD_SYNC_HELP:
        "lilbee needs to read your notes once to make them searchable. This happens locally on your machine.",
    WIZARD_STEP_BADGE: "Step {num} · {label}",
    WIZARD_PROGRESS_BACKGROUND: "Downloads continue in the background.",
    WIZARD_WIKI_TRADEOFFS_LABEL: "See the tradeoffs",
    WIZARD_SUMMARY_HEADING: "Setup complete",
    WIZARD_SUMMARY_MODEL: "Chat model: {model}",
    WIZARD_SUMMARY_FILES: "{count} files indexed",
    WIZARD_SUMMARY_PROCESSED: "{count} files processed",
    WIZARD_TIPS: "What to try next",
    WIZARD_TIP_CHAT: "Open the chat panel to ask questions about your notes",
    WIZARD_TIP_SEARCH: "Use the search command to find specific content",
    WIZARD_TIP_DRAG: "Drag files into the chat to add context",
    WIZARD_CHANGE_SETTINGS: "You can change models and settings anytime in the lilbee settings tab.",
    WIZARD_MANAGED_DESC: "lilbee starts and stops automatically with Obsidian. No terminal needed.",
    WIZARD_EXTERNAL_DESC: "You run the lilbee server yourself. For advanced users or shared setups.",
    WIZARD_STATUS_STARTING: "Starting...",
    WIZARD_SELECT_MODEL: "Please select a model first.",

    // Wiki wizard step
    WIZARD_WIKI_TITLE: "Wiki (optional)",
    WIZARD_WIKI_DESC:
        "Wiki pages are AI-written summaries of your documents, like Wikipedia articles derived from what you already have. Generation runs on demand from the command palette or Settings; enabling it here just unlocks those controls.",
    WIZARD_WIKI_CAVEATS_HEADING: "Before you turn this on",
    WIZARD_WIKI_CAVEATS_INTRO: "Two things worth knowing:",
    WIZARD_WIKI_CAVEAT_QUALITY:
        "Everything lands as a draft first. Every page is gated by a title/body coherence check and a cosine-similarity score against the source chunks, then ships as a reviewable draft. Accept, edit, or reject it from the drafts panel before it becomes a published page.",
    WIZARD_WIKI_CAVEAT_COST:
        "Building the wiki is the heaviest thing lilbee does. It runs your chat model over the whole corpus and holds the GPU for the duration, so chat is unavailable while it works. Pages sharing a primary source are batched into one call, so a 200-page vault over roughly 30 sources costs about 30 calls rather than 200. Run it during a break, not in the middle of research.",
    TOOLTIP_WIZARD_WIKI_ENABLE:
        "Turning this on only unlocks the commands. Nothing is generated until you run a build, and a build is GPU heavy: it runs your chat model across every source and blocks chat while it does. Pages arrive as drafts for you to review.",
    WIZARD_WIKI_PROS_HEADING: "What it adds",
    WIZARD_WIKI_PRO_SUMMARIES: "Summarized, structured overviews of your documents",
    WIZARD_WIKI_PRO_CROSSREFS: "Related concepts become discoverable through cross-references",
    WIZARD_WIKI_PRO_ANSWERS: "Chat and search can reference wiki pages for more coherent answers",
    WIZARD_WIKI_CONS_HEADING: "Worth knowing",
    WIZARD_WIKI_CON_TOKENS: "Each page run uses LLM compute / API tokens",
    WIZARD_WIKI_CON_ACCURACY: "Small models can hallucinate: always verify against source",
    WIZARD_WIKI_CON_SEARCH: "Search may prioritise wiki chunks over raw ones if you include both",
    WIZARD_WIKI_CON_COMPLEXITY: "Adds a second index shape to maintain alongside raw embeddings",
    WIZARD_WIKI_ENABLE: "Enable wiki (on-demand generation)",
    WIZARD_WIKI_DISABLE: "Skip for now (recommended)",
    WIZARD_WIKI_ENABLE_DESC: "Unlocks the wiki commands and settings. Nothing generates until you ask for it.",
    WIZARD_WIKI_DISABLE_DESC:
        "Use raw document search only. You can enable the wiki later from Settings → Wiki, or re-open this wizard from Settings → Setup wizard.",
    TITLE_PICK_EMBEDDING: "Pick an embedding model",
    WIZARD_EMBEDDING_HELP:
        "The embedding model converts your documents into searchable vectors. The default works well for most users.",
    WIZARD_EMBEDDING_RECOMMENDED: "Recommended",

    WIZARD_FILE_PICKER_VAULT: "From vault",
    WIZARD_FILE_PICKER_DISK: "Files from disk",
    WIZARD_FOLDER_PICKER_DISK: "Folder from disk",
    WIZARD_CRAWL_WEB: "Crawl web page",

    // Managed-mode consent modal
    MANAGED_CONSENT_TITLE: "How should lilbee run?",
    MANAGED_CONSENT_SUBTITLE: "lilbee indexes your vault from a local server. Pick who runs it.",
    MANAGED_CONSENT_PILL_RECOMMENDED: "Recommended",
    MANAGED_CONSENT_CARD_MANAGED_TITLE: "Managed",
    MANAGED_CONSENT_CARD_MANAGED_DESC:
        "This plugin downloads the server and handles start, stop, and updates. Nothing else to install.",
    MANAGED_CONSENT_CARD_EXTERNAL_TITLE: "External",
    MANAGED_CONSENT_CARD_EXTERNAL_DESC: "You run lilbee serve yourself. The plugin connects to it.",
    MANAGED_CONSENT_CARD_EXTERNAL_HINT: "For advanced / custom setups",
    MANAGED_CONSENT_CONFIGURE_LINK: "Set your server URL in Settings",
    MANAGED_CONSENT_PROV_LABEL: "Source · verified",
    MANAGED_CONSENT_PROV_PENDING: "Fetching release info…",
    MANAGED_CONSENT_PROV_FAILED: "(release info unavailable)",
    MANAGED_CONSENT_PROV_RELEASE_NOTES: "View release notes ↗",
    MANAGED_CONSENT_PROV_ONE_TIME: "one-time",
    MANAGED_CONSENT_INSTALL_LABEL: "Installs to",
    MANAGED_CONSENT_BTN_CANCEL: "Cancel",
    MANAGED_CONSENT_BTN_DOWNLOAD: "↓ Download & manage server",
    NOTICE_SERVER_DOWNLOAD_CANCELED: "Server download canceled.",
    NOTICE_SWITCHED_TO_EXTERNAL: "Switched to external mode. Set your server URL in Settings to connect.",

    // Chat-view model rail
    RAIL_LABEL_CHAT: "Chat",
    RAIL_LABEL_EMBED: "Embed",
    RAIL_LABEL_VISION: "Vision",
    RAIL_LABEL_RERANK: "Rerank",
    RAIL_BROWSE_CATALOG: "Browse catalog…",

    // GPU placement / fleet
    LABEL_PLACEMENT_VIEW: "lilbee GPU placement",
    PLACEMENT_TITLE: "GPU placement",
    PLACEMENT_SECTION_HARDWARE: "Hardware",
    PLACEMENT_SECTION_ROLES: "Roles",
    PLACEMENT_HOST_APPLE: "Apple Silicon",
    PLACEMENT_HOST_APPLE_SUB: "unified memory · Metal",
    PLACEMENT_HOST_CPU: "CPU",
    PLACEMENT_HOST_CPU_SUB: "no GPU detected",
    PLACEMENT_STATE_AUTO: "auto",
    PLACEMENT_STATE_MANUAL: "manual",
    PLACEMENT_STATE_EDITED: "edited",
    PLACEMENT_STATE_APPLYING: "applying…",
    PLACEMENT_STATE_SPEC_IGNORED: "auto, manual ignored",
    PLACEMENT_STATE_WAITING_ENGINE: "waiting for engine",
    PLACEMENT_STATE_WAITING_MODEL: "waiting for model",
    PLACEMENT_SPEC_IGNORED:
        "A saved manual placement does not fit this hardware, so auto placement is running instead. " +
        "The saved placement stays and applies again once the hardware fits it. " +
        "Clear it or save a new one if you do not want it back.",
    PLACEMENT_AUTO_MANAGED: "Auto-managed. The planner balances roles across your hardware.",
    PLACEMENT_EDIT: "Edit manually",
    PLACEMENT_PREVIEW: "Preview",
    PLACEMENT_APPLY: "Apply",
    PLACEMENT_RESET: "Reset to auto",
    PLACEMENT_FITS: "Fits all roles",
    PLACEMENT_WONT_FIT: (roles: string): string => `Won't fit: ${roles}. Move it to another GPU or free up memory.`,
    PLACEMENT_NOT_SET: "not set",
    PLACEMENT_TIP_CHIP: (role: WorkerRole, gpu: string): string => `Run ${roleNoun(role)} on ${gpu}`,
    PLACEMENT_TIP_REPLICA_ADD: (role: WorkerRole): string =>
        `Add ${indefinite(roleNoun(role))} ${roleNoun(role)} worker`,
    PLACEMENT_TIP_REPLICA_REMOVE: (role: WorkerRole): string =>
        `Remove ${indefinite(roleNoun(role))} ${roleNoun(role)} worker`,
    PLACEMENT_HINT_EDIT_MANUALLY: 'Click "Edit manually" first to change GPU placement.',
    PLACEMENT_HINT_REPLICAS_SETTINGS:
        "This device runs everything together. Set worker counts in Settings → lilbee → Hardware / fleet.",
    PLACEMENT_MEM_FREE: (free: string, total: string): string => `${free} / ${total} free`,
    PLACEMENT_MEM_UNIFIED: (total: string): string => `${total} unified`,
    PLACEMENT_ROLE_VRAM: (size: string): string => `~${size}`,
    PLACEMENT_TIP_ROLE_VRAM: (role: WorkerRole): string => `Estimated memory the ${roleNoun(role)} model needs`,
    PLACEMENT_UTIL: (pct: number): string => `${pct}%`,
    PLACEMENT_UTIL_NA: "N/A",
    PLACEMENT_METER_UTIL: "util",
    PLACEMENT_METER_VRAM: "vram",
    PLACEMENT_TEMP: (celsius: number): string => `${celsius}°C`,
    PLACEMENT_TEMP_NA: "N/A",
    PLACEMENT_METER_TEMP: "temp",
    PLACEMENT_HINT_SPLIT: "split",
    PLACEMENT_HINT_MIRROR: "mirror",
    PLACEMENT_HINT_SINGLE: "one card",
    PLACEMENT_REBUILDING: "Rebuilding fleet…",
    PLACEMENT_APPLIED: "Placement applied.",
    PLACEMENT_RESET_DONE: "Back to automatic placement.",
    PLACEMENT_APPLY_NOT_ENABLED: "Applying placement isn't enabled on this lilbee server.",
    PLACEMENT_APPLY_FAILED: (msg: string): string => `Couldn't apply placement: ${msg}`,
    PLACEMENT_LOAD_FAILED: (msg: string): string => `Couldn't load placement: ${msg}`,
    PLACEMENT_UPDATE_SERVER_PROMPT:
        "GPU placement and monitoring need lilbee server 0.6.90 or newer. Continue to Settings to update the server.",
    PLACEMENT_NEEDS_NEWER_SERVER:
        "GPU placement and monitoring aren't available on this lilbee server. Update the server to 0.6.90 or newer, then reopen this view.",
    PLACEMENT_WAITING_SERVER: "Waiting for the lilbee server to start. This view loads automatically once it's up.",
    PLACEMENT_GPU_NOTICE: (notice: string): string => `GPU monitoring: ${notice}`,
    PLACEMENT_GPU_NOTICE_TOOLTIP:
        "The lilbee server can't read GPU utilization on this host. The hint below tells you which tool to install or permission to grant.",

    // Hardware / fleet settings
    LABEL_FLEET: "Hardware / fleet",
    LABEL_FLEET_HELP:
        "How the model fleet uses your GPUs. These apply to local (managed) and self-hosted servers; they have no effect when lilbee points at a hosted provider.",
    LABEL_FLASH_ATTENTION: "Flash attention",
    DESC_FLASH_ATTENTION:
        "Faster attention kernels that cut chat context memory on supported GPUs. Reset to let lilbee decide per model.",
    LABEL_KV_CACHE_TYPE: "KV cache type",
    DESC_KV_CACHE_TYPE:
        "Smaller types use less memory for the chat context. q8_0 roughly halves it versus f16 with no noticeable quality loss; q4_0 quarters it.",
    LABEL_N_GPU_LAYERS: "GPU layers (chat)",
    DESC_N_GPU_LAYERS:
        "How many chat-model layers to offload to the GPU. Leave empty to offload all; lower it to fit a large model in limited VRAM.",
    LABEL_EMBED_REPLICAS: "Embedding replicas",
    DESC_EMBED_REPLICAS: "How many embedding workers to run while indexing. 0 lets lilbee pick (one per GPU).",
    LABEL_VISION_REPLICAS: "Vision replicas",
    DESC_VISION_REPLICAS: "How many workers OCR pages while indexing. 0 lets lilbee pick (one per GPU).",
    LABEL_GPU_DEVICES: "Visible GPUs",
    DESC_GPU_DEVICES:
        "Restrict lilbee to specific GPUs by index, comma separated (for example 0,1). Leave empty to use all.",
    PLACEHOLDER_GPU_DEVICES: "all",

    // Memory
    LABEL_MEMORIES_VIEW: "lilbee Memories",
    LABEL_MEMORY_SOURCE: "Memory",
    LABEL_MEMORIES_TITLE: "Memories",
    MEMORIES_SEARCH_PLACEHOLDER: "Filter memories…",
    MEMORIES_FLAG_YES: "yes",
    MEMORIES_FLAG_NO: "no",
    MEMORIES_EMPTY: "No memories stored. Use the Remember command to add one.",
    MEMORIES_DISABLED: "Memory is off. Enable it in Settings → lilbee → Memory.",
    MEMORIES_LOAD_FAILED: (detail: string): string => `Failed to load memories: ${detail}`,
    MEMORIES_DELETE_CONFIRM: "Delete this memory? This cannot be undone.",
    MEMORIES_DELETED: "Deleted memory",
    MEMORIES_DELETE_FAILED: (detail: string): string => `Delete failed: ${detail}`,
    MEMORIES_SHARED_ON: "Shared with agents",
    MEMORIES_SHARED_OFF: "No longer shared with agents",
    MEMORIES_FLAG_FAILED: (detail: string): string => `Update failed: ${detail}`,
    MEMORIES_DELETE_TOOLTIP: "Delete memory",
    MEMORIES_SHARE_TOOLTIP: "Toggle sharing with agents",
    BUTTON_ADD_MEMORY: "Add memory",

    LABEL_REMEMBER_TITLE: "Remember",
    LABEL_REMEMBER_TEXT_LABEL: "Memory",
    LABEL_REMEMBER_TEXT_PLACEHOLDER: "What should lilbee remember?",
    LABEL_REMEMBER_KIND_LABEL: "Kind",
    LABEL_REMEMBER_KIND_FACT: "Fact",
    LABEL_REMEMBER_KIND_PREFERENCE: "Preference",
    LABEL_REMEMBER_SHARED_LABEL: "Share with agents",
    BUTTON_REMEMBER: "Remember",
    REMEMBER_EMPTY: "Enter something to remember.",
    REMEMBER_SUCCESS: (kind: string): string => `Remembered (${kind}).`,
    REMEMBER_FAILED: (detail: string): string => `Could not save the memory: ${detail}`,
    MEMORY_EXTRACTED_NOTICE: (count: number): string =>
        `Noted ${count} ${count === 1 ? "memory" : "memories"} to review in Memories.`,

    LABEL_MEMORY_SECTION: "Memory",
    LABEL_MEMORY_ENABLED: "Enable memory",
    DESC_MEMORY_ENABLED: "Let lilbee recall saved facts and preferences during chat. Requires an embedding model.",
    LABEL_MEMORY_AUTO_EXTRACT: "Auto-extract memories from chat",
    DESC_MEMORY_AUTO_EXTRACT: "After each answer, lilbee proposes memories to save. Review them in the Memories view.",
    NOTICE_MEMORY_CONFIG_FAILED: "lilbee: could not update memory settings",

    // Diagnostics export
    DIAG_REVIEW_WARNING:
        "Review this bundle before sharing. Secrets are redacted, but log lines can include file paths and note titles.",
    DIAG_REMOTE_SERVER_NOTE:
        "External server data dir is not locally readable; server logs must be fetched from the machine running lilbee serve.",
    BUTTON_EXPORT_DIAGNOSTICS: "Export diagnostics",
    LABEL_EXPORT_DIAGNOSTICS: "Diagnostics",
    DESC_EXPORT_DIAGNOSTICS:
        "Bundle logs, settings (secrets removed), and recent errors into a zip you can attach to a bug report.",
    NOTICE_DIAGNOSTICS_EXPORTED: (path: string): string =>
        `Diagnostics saved to ${path}. The summary is on your clipboard. Review the contents before sharing.`,
    NOTICE_DIAGNOSTICS_SUMMARY_ONLY: (path: string): string =>
        `Zip creation failed; wrote summary.md to ${path} instead. Review the contents before sharing.`,
    NOTICE_DIAGNOSTICS_FAILED: (detail: string): string => `Diagnostics export failed: ${detail}`,

    // Agent integration
    LABEL_AGENT_SECTION: "Agent integration",
    DESC_AGENT_SECTION: "Connect a coding agent to lilbee, so it thinks with your models and can search your vault.",
    LABEL_AGENT_SUPPORTED: "Supported agents",
    BUTTON_AGENT_RESCAN: "Rescan",
    LABEL_AGENT_CHOICE: "Coding agent",
    LABEL_AGENT_PICKER: "Agent",
    DESC_AGENT_CHOICE: "The agent lilbee connects to your models. Installed agents appear here.",
    AGENT_OPTION_NONE: "None",
    LABEL_AGENT_KEEP_FRESH: "Keep the agent connected",
    DESC_AGENT_KEEP_FRESH: "Reconnect the agent to your models automatically after a restart.",
    LABEL_AGENT_MODEL: "Agent model",
    BUTTON_AGENT_CHANGE_MODEL: "Change model",
    AGENT_CONTEXT_BADGE: (tokens: number): string => `${Math.round(tokens / 1000)}k context`,
    AGENT_CONTEXT_UNKNOWN: "Context window unknown until the model loads.",
    AGENT_CONTEXT_WARNING: "Coding agents need strong tool calling and a large context window.",
    LABEL_AGENT_CLAUDIAN: "Claudian panel",
    DESC_AGENT_CLAUDIAN_CONFIGURED: "Claudian's coding agent now runs on your models.",
    PILL_AGENT_CLAUDIAN_CONFIGURED: "Connected",
    BUTTON_OPEN_CLAUDIAN: "Open Claudian",
    DESC_AGENT_CLAUDIAN_MISSING:
        "Claudian brings a coding agent into Obsidian. Install it from the community plugin store to chat with the agent without leaving your vault.",
    DESC_AGENT_CLAUDIAN_SKIPPED: "Finish connecting the agent in Claudian's settings.",
    AGENT_STATUS_CONNECTED: "Connected to your models",
    AGENT_STATUS_PENDING: "Connects when the server starts.",
    AGENT_DETECT_UNAVAILABLE: "lilbee could not check for agents. Make sure the server is running, then rescan.",
    AGENT_STATUS_GLOBAL: "Hermes uses one global config. Copy the block below into it.",
    LABEL_AGENT_COPY_CONFIG: "Config to copy",
    BUTTON_AGENT_COPY: "Copy",
    NOTICE_AGENT_COPIED: "Config copied.",
    NOTICE_AGENT_CONNECTED: (agent: string): string => `${agent} is connected to lilbee.`,
    NOTICE_AGENT_CONNECTED_GLOBAL: (agent: string): string =>
        `${agent} config is ready to copy from lilbee's settings.`,
    NOTICE_AGENT_CONFIG_FAILED: (detail: string): string => `lilbee could not connect the agent: ${detail}`,
    NOTICE_CLAUDIAN_UPDATED: "Reload Claudian to finish connecting.",
    BUTTON_RELOAD_CLAUDIAN: "Reload Claudian",
    ERROR_AGENT_CONFIG_UNREADABLE: (path: string): string =>
        `${path} is not valid JSON, so lilbee left it alone. Fix or delete it and try again.`,
    ERROR_AGENT_CONFIG_EMPTY: (client: string): string => `The server returned no ${client} config to write.`,

    // Agent picker modal
    AGENT_PICKER_TITLE: "Connect a coding agent",
    AGENT_PICKER_SUBTITLE: "lilbee found an agent on this machine. Want it to work with this vault?",
    AGENT_PICKER_OPENCODE_DESC: "Full pairing: your lilbee models are the agent's brain, vault search included.",
    AGENT_PICKER_BADGE_CLAUDIAN: "works with Claudian",
    AGENT_PICKER_CLAUDE_DESC: "Gets lilbee's vault search and wiki tools. Models stay with Anthropic.",
    AGENT_PICKER_HERMES_DESC: "Runs on your lilbee models with vault search, from its own global config.",
    AGENT_PICKER_NOT_DETECTED: "Not installed",
    AGENT_PICKER_REMEMBER: "Remember my choice",
    BUTTON_AGENT_NOT_NOW: "Not now",
    BUTTON_AGENT_CONNECT: (agent: string): string => `Connect ${agent}`,
    BUTTON_AGENT_CONNECT_NONE: "Connect",
    LABEL_PROFILE_SECTION: "Profile",
    DESC_PROFILE_SECTION:
        "Settings for ingest, OCR, chunking and search. Models, hardware and API keys stay as they are.",
    DESC_PROFILE_PICK: "Choosing a profile shows what it changes before anything changes.",
    PROFILE_TESTED_ON: (text: string): string => `Tested on: ${text}`,
    PROFILE_CHANGES_TITLE: "Your changes",
    PROFILE_CHANGES_HELP: (name: string): string => `These values of yours override ${name}.`,
    PROFILE_CHANGES_NONE: (name: string): string => `No values of yours override ${name}.`,
    PROFILE_COL_SETTING: "Setting",
    PROFILE_COL_YOURS: "Your value",
    PROFILE_COL_PROFILE: "Profile value",
    PROFILE_COL_NOW: "Now",
    PROFILE_COL_AFTER: "After",
    PROFILE_COL_COST: "Cost",
    PROFILE_VALUE_ON: "on",
    PROFILE_VALUE_OFF: "off",
    PROFILE_VALUE_NONE: "none",
    BUTTON_PROFILE_UPDATE: (name: string): string => `Update ${name}`,
    BUTTON_PROFILE_SAVE_AS: "Save as new profile",
    BUTTON_PROFILE_DISCARD: "Discard my changes",
    BUTTON_PROFILE_REAPPLY: (name: string): string => `Re-apply ${name}`,
    BUTTON_PROFILE_MANAGE: "Manage profiles",
    BUTTON_PROFILE_APPLY: "Apply",
    BUTTON_PROFILE_APPLY_REINDEX: "Apply and reindex",
    BUTTON_PROFILE_SAVE: "Save",
    BUTTON_PROFILE_DUPLICATE: "Duplicate",
    BUTTON_PROFILE_RENAME: "Rename",
    BUTTON_PROFILE_DELETE: "Delete",
    BUTTON_PROFILE_EXPORT: "Export",
    BUTTON_PROFILE_IMPORT: "Import profile",
    PROFILE_APPLY_TITLE: (name: string): string => `Switch to ${name}?`,
    PROFILE_APPLY_CHANGES: "Changes",
    PROFILE_APPLY_KEEPS: "Keeps your values",
    PROFILE_APPLY_UNTOUCHED: (count: number): string =>
        `${count} other settings, such as models, hardware and API keys, stay as they are.`,
    PROFILE_APPLY_NOTHING: "Nothing changes; lilbee records the profile's name.",
    PROFILE_APPLY_REINDEX: (count: number): string =>
        count === 1 ? "One change rebuilds the index." : `${count} changes rebuild the index.`,
    PROFILE_SAVE_TITLE: "Save as a new profile",
    PROFILE_SAVE_EXPLAIN: (name: string): string =>
        `The new profile holds ${name}'s values and your changes. This vault switches to it, and your changes stop showing as yours.`,
    PROFILE_DUPLICATE_TITLE: (name: string): string => `Duplicate ${name}`,
    PROFILE_RENAME_TITLE: (name: string): string => `Rename ${name}`,
    PROFILE_IMPORT_TITLE: (file: string): string => `Import ${file}`,
    PLACEHOLDER_PROFILE_NAME: "Profile name",
    LABEL_PROFILE_SAVE_TO: "Save to",
    PROFILE_LIBRARY_TITLE: "Profiles",
    PROFILE_ACTIVE_MARK: "in use",
    PROFILE_SHADOWED: (folder: string): string => `Hidden by the profile of the same name in ${folder}`,
    PROFILE_BROKEN: (reason: string): string => `Broken: ${reason}`,
    LABEL_PROFILE_FILTER: "lilbee profile",
    CONFIRM_DELETE_PROFILE: (name: string): string =>
        `Delete ${name}? Projects that use it keep the copy recorded when they applied it.`,
    CONFIRM_PROFILE_DISCARD_REINDEX: (name: string): string =>
        `The index was built with values you discarded. Rebuild it so search uses ${name}'s values?`,
    PLACEHOLDER_PICK_PROFILE: "Pick a profile",
    NOTICE_PROFILES_UNSUPPORTED: "This lilbee server has no profiles. Update lilbee to use them.",
    NOTICE_PROFILE_APPLIED: (name: string): string => `Switched to ${name}.`,
    NOTICE_PROFILE_SAVED: (name: string, path: string): string => `Saved ${name} to ${path}.`,
    NOTICE_PROFILE_UPDATED: (name: string): string => `Updated ${name}.`,
    NOTICE_PROFILE_DISCARDED: (name: string): string => `Your values are gone; ${name}'s values show through.`,
    NOTICE_PROFILE_NOTHING_TO_DISCARD: "You have no values of profile settings to discard.",
    NOTICE_PROFILE_NOTHING_TO_UPDATE: (name: string): string => `You have no changes to save into ${name}.`,
    ERROR_PROFILE_NAME_REQUIRED: "Enter a name for the profile.",
    NOTICE_PROMPT_MIGRATED: "Moved your saved system prompt to the lilbee server.",
    NOTICE_PROFILE_DUPLICATED: (name: string): string => `Made ${name}.`,
    NOTICE_PROFILE_RENAMED: (name: string): string => `Renamed to ${name}.`,
    NOTICE_PROFILE_DELETED: (name: string): string => `Deleted ${name}.`,
    NOTICE_PROFILE_EXPORTED: (path: string): string => `Exported the profile to ${path}.`,
    NOTICE_PROFILE_IMPORTED: (name: string): string => `Imported ${name}.`,
    ERROR_PROFILE_LOAD: (reason: string): string => `Could not read the profiles: ${reason}`,
    ERROR_PROFILE_ACTION: (reason: string): string => `The profile change failed: ${reason}`,
    ERROR_PROFILE_READ: (reason: string): string => `Could not read the profile file: ${reason}`,
    ERROR_PROFILE_WRITE: (reason: string): string => `Could not write the profile file: ${reason}`,
    ERROR_PROFILE_TOO_LARGE: (kilobytes: number): string =>
        `The file is over ${kilobytes} KB, too large for a profile file.`,
    ERROR_PROFILE_INVALID: (problems: string): string => `This is not a profile lilbee can use: ${problems}`,
    COMMAND_PROFILE_CHOOSE: "Choose profile",
    COMMAND_PROFILE_SAVE_AS: "Save settings as a new profile",
    COMMAND_PROFILE_UPDATE: "Update the active profile with my changes",
    COMMAND_PROFILE_DISCARD: "Discard my profile changes",
    COMMAND_PROFILE_MANAGE: "Manage profiles",
    COMMAND_PROFILE_IMPORT: "Import profile",
    COMMAND_PROFILE_EXPORT: "Export profile",
    COMMAND_PROFILE_DUPLICATE: "Duplicate profile",
    COMMAND_PROFILE_RENAME: "Rename profile",
    COMMAND_PROFILE_DELETE: "Delete profile",
    COMMAND_ANALYZE: "Analyze your vault",
    COMMAND_ANALYZE_DISMISS_TIP: "Stop suggesting vault analysis",
    TITLE_ANALYZE_RUNNING: "Analyzing your vault",
    TITLE_ANALYZE_REPORT: "Vault analysis",
    TITLE_ANALYZE_APPLYING: "Applying the recommendation",
    TITLE_ANALYZE_SAVING: "Saving the recommendation",
    STATUS_ANALYZE_STARTING: "Starting...",
    STATUS_ANALYZE_PROGRESS: (current: number, total: number, file: string): string =>
        `Reading file ${current} of ${total}: ${file}`,
    LABEL_ANALYZE_READING: (read: number, total: number, counted: number): string =>
        counted > 0
            ? `Read ${read} of ${total} documents; counted ${counted} code, image and archive files.`
            : `Read ${read} of ${total} documents.`,
    LABEL_ANALYZE_SAMPLED: (cap: number): string => `The documents are sampled evenly; the cap is ${cap}.`,
    LABEL_ANALYZE_FAILURES_TITLE: "Files analyze could not read",
    LABEL_ANALYZE_STATS_TITLE: "What analyze found",
    LABEL_ANALYZE_CODE_SHARE: (percent: number): string => `Code files: ${percent}%`,
    LABEL_ANALYZE_PDF_SUMMARY: (files: number, scannedPercent: number, tables: number): string =>
        `PDFs: ${files}, ${scannedPercent}% scanned, ${tables} tables`,
    LABEL_ANALYZE_LANGUAGES_TITLE: "Languages",
    LABEL_ANALYZE_LANG_COL_LANGUAGE: "Language",
    LABEL_ANALYZE_LANG_COL_SHARE: "Share",
    LABEL_ANALYZE_LANG_COL_STEMMER: "Search stemmer",
    LABEL_ANALYZE_LANG_COL_OCR: "OCR",
    LABEL_ANALYZE_STEMMER_NONE: "none",
    LABEL_ANALYZE_OCR_YES: "supported",
    LABEL_ANALYZE_OCR_NO: "not supported",
    LABEL_ANALYZE_RECOMMENDATION_TITLE: (builtin: string): string => `Recommended: ${builtin}`,
    LABEL_ANALYZE_KEPT: "Keeps your values",
    LABEL_ANALYZE_REASONS_TITLE: "Why",
    LABEL_ANALYZE_NOTES_TITLE: "Notes",
    LABEL_ANALYZE_NOTHING_TO_CHANGE: "This vault's settings already match the recommendation.",
    BUTTON_ANALYZE_SAVE_ONLY: "Save only",
    NOTICE_ANALYZE_APPLIED: (name: string): string => `Switched to ${name}.`,
    NOTICE_ANALYZE_SAVED: (name: string, path: string): string => `Saved ${name} to ${path}.`,
    NOTICE_ANALYZE_TIP: 'Not analyzed yet. Run "Analyze your vault" to tune lilbee for your notes.',
    NOTICE_ANALYZE_TIP_DISMISSED: "You won't see the vault analysis tip again.",
    NOTICE_ANALYZE_UNSUPPORTED: "This lilbee server doesn't support analyze yet. Update lilbee to use it.",
    ERROR_ANALYZE_ACTION: (reason: string): string => `The vault analysis failed: ${reason}`,
    TITLE_WIZARD_ANALYZE: "Analyze your vault",
    WIZARD_ANALYZE_HELP:
        "Analyze reads your documents and recommends settings for them: OCR language, search language, and how ingest handles scans, tables and code. Nothing changes until you apply or save the result.",
    BUTTON_RUN_ANALYZE: "Run analysis",
    BUTTON_SKIP_ANALYZE: "Skip for now",
} as const;

/** Product names for the agent clients; the wire values are lowercase ids. */
export const AGENT_LABELS = {
    [AGENT_CLIENT.CLAUDE]: "Claude Code",
    [AGENT_CLIENT.HERMES]: "hermes",
    [AGENT_CLIENT.OPENCODE]: "OpenCode",
} as const;

/** Where to get each agent, shown when none is installed. */
export const AGENT_LINKS: readonly { label: string; url: string }[] = [
    { label: "opencode.ai", url: "https://opencode.ai" },
    { label: "hermes-agent.ai", url: "https://hermes-agent.ai" },
    { label: "claude.com/code", url: "https://claude.com/code" },
];

export const FILTERS = {
    TASK: {
        ALL: "",
        CHAT: "chat",
        EMBEDDING: "embedding",
        VISION: "vision",
        RERANK: "rerank",
    } as const,
    SIZE: {
        ALL: "",
        SMALL: "small",
        MEDIUM: "medium",
        LARGE: "large",
    } as const,
    SORT: {
        FEATURED: "featured",
        DOWNLOADS: "downloads",
        NAME: "name",
        SIZE_ASC: "size_asc",
        SIZE_DESC: "size_desc",
    } as const,
} as const;

export const TASK_LABELS = {
    [MODEL_TASK.CHAT]: "Chat",
    [MODEL_TASK.VISION]: "Vision",
    [MODEL_TASK.EMBEDDING]: "Embedding",
    [MODEL_TASK.RERANK]: "Rerank",
} as const;

export const CATALOG_FILTERS = {
    TASK: [
        [FILTERS.TASK.ALL, MESSAGES.LABEL_ALL_TASKS],
        [FILTERS.TASK.CHAT, TASK_LABELS[MODEL_TASK.CHAT]],
        [FILTERS.TASK.EMBEDDING, TASK_LABELS[MODEL_TASK.EMBEDDING]],
        [FILTERS.TASK.VISION, TASK_LABELS[MODEL_TASK.VISION]],
        [FILTERS.TASK.RERANK, TASK_LABELS[MODEL_TASK.RERANK]],
    ] as const,
    SIZE: [
        [FILTERS.SIZE.ALL, MESSAGES.LABEL_ALL_SIZES],
        [FILTERS.SIZE.SMALL, MESSAGES.LABEL_SIZE_SMALL],
        [FILTERS.SIZE.MEDIUM, MESSAGES.LABEL_SIZE_MEDIUM],
        [FILTERS.SIZE.LARGE, MESSAGES.LABEL_SIZE_LARGE],
    ] as const,
    SORT: [
        [FILTERS.SORT.FEATURED, MESSAGES.LABEL_FEATURED],
        [FILTERS.SORT.DOWNLOADS, MESSAGES.LABEL_DOWNLOADS],
        [FILTERS.SORT.NAME, MESSAGES.LABEL_NAME],
        [FILTERS.SORT.SIZE_ASC, MESSAGES.LABEL_SIZE_ASC],
        [FILTERS.SORT.SIZE_DESC, MESSAGES.LABEL_SIZE_DESC],
    ] as const,
} as const;

/** Where each profile folder is, in the words of the library and the save dialogs. */
export const PROFILE_FOLDER_LABELS: Readonly<Record<ProfileFolder, string>> = {
    [PROFILE_FOLDER.PROJECT]: "This vault",
    [PROFILE_FOLDER.GLOBAL]: "All projects",
    [PROFILE_FOLDER.BUILTIN]: "Built-in",
};

/** The Profile group's line about the active profile's folder. */
export const PROFILE_FOLDER_NOTES: Readonly<Record<ProfileFolder, string>> = {
    [PROFILE_FOLDER.PROJECT]: "Saved in this vault.",
    [PROFILE_FOLDER.GLOBAL]: "Saved for all projects.",
    [PROFILE_FOLDER.BUILTIN]: "A built-in profile that ships with lilbee.",
};

/** What the active profile's file state means for this vault; empty when it is current. */
export const PROFILE_STATUS_NOTES: Readonly<Record<ProfileStatus, string>> = {
    [PROFILE_STATUS.CURRENT]: "",
    [PROFILE_STATUS.CHANGED]: "Its file changed since it was applied; apply it again to use the file.",
    [PROFILE_STATUS.MISSING]: "Its file is gone; the copy recorded on apply stays in use.",
    [PROFILE_STATUS.BROKEN]: "Its file is broken; the copy recorded on apply stays in use.",
};

/** The Cost cell of a profile change; a change that applies at once needs no label. */
export const PROFILE_EFFECT_LABELS: Readonly<Record<ProfileEffect, string>> = {
    [PROFILE_EFFECT.REINDEX]: "reindex",
    [PROFILE_EFFECT.NEW_FILES_ONLY]: "new files only",
    [PROFILE_EFFECT.NOW]: "",
};
