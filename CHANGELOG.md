# Changelog

## Unreleased

### Breaking changes

- **Shared lilbee install replaces per-vault installs.** The plugin no longer keeps a separate lilbee binary, models cache, or data directory per Obsidian vault. Everything moves to a shared root (`~/Library/Application Support/Lilbee/` on macOS, `~/.local/share/lilbee/` on Linux, `%LOCALAPPDATA%\Lilbee\` on Windows). The binary lives in `<shared-root>/bin/`, downloaded models live in `<shared-root>/models/`, and each Obsidian vault has its own `vaults/<id>/` subfolder for its index, wiki, and config. The shared root path is configurable in Settings → Connection.

  **No automatic migration.** Existing installs will spawn lilbee against the new shared root on first load and behave as a fresh install for indexing purposes. To recover disk space and (optionally) carry over your existing index, do this once per vault:

  1. **Close Obsidian.**
  2. **Move your existing data over (optional, preserves the index):**

     macOS:
     ```bash
     mkdir -p ~/Library/Application\ Support/Lilbee/vaults
     mv "<vault>/.obsidian/plugins/lilbee/server-data" \
        ~/Library/Application\ Support/Lilbee/vaults/legacy
     ```

     Linux:
     ```bash
     mkdir -p ~/.local/share/lilbee/vaults
     mv "<vault>/.obsidian/plugins/lilbee/server-data" \
        ~/.local/share/lilbee/vaults/legacy
     ```

     Windows PowerShell:
     ```powershell
     New-Item -ItemType Directory -Force "$env:LOCALAPPDATA\Lilbee\vaults" | Out-Null
     Move-Item "<vault>\.obsidian\plugins\lilbee\server-data" `
       "$env:LOCALAPPDATA\Lilbee\vaults\legacy"
     ```

     After moving, open the vault in Obsidian and paste the destination path into Settings → Connection → "Use existing lilbee data directory" → "Use this folder".

  3. **Or just delete the leftovers** (loses the existing index — rebuild on next sync):

     macOS / Linux:
     ```bash
     rm -rf "<vault>/.obsidian/plugins/lilbee/server-data" \
            "<vault>/.obsidian/plugins/lilbee/bin"
     ```

     Windows PowerShell:
     ```powershell
     Remove-Item -Recurse -Force "<vault>\.obsidian\plugins\lilbee\server-data"
     Remove-Item -Recurse -Force "<vault>\.obsidian\plugins\lilbee\bin"
     ```

  After cleanup the plugin starts with one binary download and one model download that every vault on the machine shares.

- **The open Obsidian vault drives the managed lilbee.** Lilbee is single-vault, and it always serves whichever vault you have open. Opening a second vault shows the active owner in the status bar; the `lilbee: Take over the managed lilbee server` command switches the running process to the new vault after a confirmation dialog. The previous vault's index is preserved on disk and restored when you reopen it. There is no way to point lilbee at a vault other than the one open in front of you.

- **`lilbeeVersion` and `hfToken` moved out of per-vault settings.** Both now live in `<shared-root>/config.json` because the binary and HuggingFace cache they describe are shared. Any per-vault values in `data.json` are ignored; re-enter the HuggingFace token in Settings → Advanced if you had one.

- Renamed the local plugin setting `systemPrompt` to `ragSystemPrompt` to match the lilbee server's `system_prompt` → `rag_system_prompt` rename. Any prompt set under the old key resets to the default.
- The `LILBEE_SYSTEM_PROMPT` env var passed to managed servers is now `LILBEE_RAG_SYSTEM_PROMPT`. A second env var `LILBEE_GENERAL_SYSTEM_PROMPT` is set when the new sibling field is configured.
- Auto-sync mode is gone. The status bar shows a clickable "lilbee: N to sync" hint when the vault has files the server hasn't indexed; click to sync. The `syncMode` and `syncDebounceMs` plugin settings are no longer used.
- The "Server port" setting and the underlying `serverPort` field are gone. The managed server always binds an OS-picked free port and the plugin reads the chosen port from `data/server.port`. Any persisted value is ignored.

### Fixed

- The status bar leaves "upgrading your library" as soon as the library answers a request, even when a chat or a task keeps the health check from running. A request that the server turns away during the upgrade now shows the table progress from its reply, or "opening the library" while the library only opens.
- While lilbee upgrades an older library in place, the status bar says "upgrading your library" with the table progress, and requests that the server turns away show a plain notice instead of a connection error.
- Managed mode no longer piles up leftover server processes. A session that ended without a clean shutdown (a crash, a force quit, or a version upgrade) used to leave the old server running; the next launch would start a second one, the two would fight over the same data folder, and the new server would be killed in a loop ("server crashed after multiple restarts"). The plugin now clears any orphaned server for the vault before starting, tracks the server process directly, and shuts it down together with its background workers.
- Managed mode no longer wedges into a "didn't produce a session token" loop when another process is already listening on 7433. The plugin lets the server pick any free port on every start.
- The chat header dropdown always shows the active model name now, instead of falling back to "── Other... ──" when the featured catalog hadn't loaded yet.
- Sending a chat (or any lilbee action) in the brief gap between enabling the plugin and the server becoming reachable now waits for the server and goes through, instead of failing with "Server is still starting up".
- The crawler's first-run browser warmup shows a "preparing crawler" stage on the crawl row instead of a misleading 0 MB download sub-task. The sync pill clears once an ingest finishes.
- The plugin no longer forces its views open on startup. Obsidian reopens whatever panes you left from your last session, so a closed Task Center stays closed. Finishing the setup wizard still opens the chat sidebar once. Chat now docks in the right sidebar instead of taking a main-editor tab, the Task Center drops its ribbon icon (open it from the command palette; job progress still shows in the status bar) so lilbee uses a single ribbon icon, and the now-unused "auto-open" setting is gone.

### Added

- An **Arrange views** command tiles the plugin's views (chat and the Task Center, plus any open wiki or memories panes) into even splits. Bind a hotkey in Settings → Hotkeys.
- A separate "When answering without documents" prompt (`general_system_prompt`) sits next to the cited-answer prompt in Settings → Generation. The cited-answer prompt is now labelled "When answering with documents".
- A Search / Chat mode toggle in the chat header switches the server's `cfg.chat_mode`. Disabled (with a tooltip) when no embedding model is configured. Hidden when the connected server predates the field.
- Banners returned by the chat stream render verbatim above the answer bubble — copy like "Search needs an embedding model" comes from the server, not the plugin.
- The Browse Catalog modal has Local | Frontier sub-tabs. The Frontier tab is hidden until at least one provider API key is set in Settings; once a key is saved, the tab appears with cloud models grouped by provider, each with a Ready / Needs-key pill. Clicking a Needs-key row deep-links to that provider's API-key input.
- A new model picker modal opens via `lilbee: Pick chat model` and `lilbee: Pick embedding model` (assignable hotkeys via Obsidian → Hotkeys). Search input + virtualized list grouped by provider; Frontier rows are hidden until at least one key is configured.
- Settings sections for API Keys, Crawling, and Wiki are hidden entirely when their feature isn't installed server-side. Capability probes hit `/api/models/external`, `/setup/crawler/status`, and `/api/config.wiki` and cache per session.
- The chat input is dimmed and locked while a message is in flight; the Stop button on the same row cancels it. When the server replies HTTP 429 (another client is already streaming), the chat surface shows "lilbee is busy with another request — try again in N seconds" instead of a generic error, and never auto-retries.
- Per-file ingest progress: the Task Center surfaces a `BATCH_PROGRESS` line (`indexed K/N file.pdf`, or `skipped` / `failed` per file status) as the server completes each file in a sync or add. Sync result Notices now include a "N skipped" segment whenever the server reports skipped documents.
- Settings → Advanced gains four new groups: Worker Pool (`worker_pool_call_timeout_s`, `worker_pool_eager_start`, `worker_pool_max_idle_s`), Ingest extras (`chunk_size`, `chunk_overlap`, `tesseract_timeout`, `vision_load_budget_s`), Generation extras (`max_tokens`, `model_keep_alive`, `gpu_memory_fraction`), and Retrieval extras (`candidate_multiplier`, `min_relevance_score`, `max_context_sources`, `diversity_max_per_source`, `mmr_lambda`). Each row is hidden until the connected server includes the matching field in `/api/config`.
- Browse Catalog is now a 6-tab layout: Discover (For You / Your Collection / Fresh rails), Chat, Embed, Vision, Rerank, Library. Press `1`-`6` to jump tabs. Active tab persists across opens via the new `lastCatalogTab` plugin setting. Inside each task tab the Local | Frontier sub-toggle still works as before.
- Each catalog row shows a hardware-fit chip (`fits` / `tight` / `won't run`) when the server reports `fit` on the row. The plugin no longer probes the client's RAM, so the chip stays accurate when the server runs on a different machine.
- A right-side detail drawer in Browse Catalog mirrors the focused row's metadata (fit chip, size variants, description, downloads, install status). The drawer collapses below 800px viewport width and via the header toggle button.
- A Model Info modal opens on the `i` key in Browse Catalog or via the new `lilbee: Show info for active chat model` and `lilbee: Show info for active embedding model` commands. The modal renders the full row metadata plus a clickable Hugging Face link.
- The Vision and Reranker model dropdowns in Settings prepend an explicit "(disabled — no model)" option that clears the field on the server.
- Setup-completed installs open the cockpit on launch: chat docks in the right sidebar and the Task Center splits the main editor horizontally beneath whatever you're reading — both stay visible instead of collapsing into a single tab. A new chat ribbon icon sits next to the task icon. The task-ribbon "tasks running" pulse is louder — a bigger dot with a scaling glow ring while tasks are in flight (static dot under reduced-motion). An "Auto-open chat + Task Center" toggle in Settings → Advanced turns it off.
- Settings → Generation gains a "Max reasoning characters" input (`max_reasoning_chars`) — caps how much a reasoning model can think before it's forced to answer. The row stays hidden on servers that don't report the key. The chat renderer keeps reasoning and the answer tokens that follow a mid-stream cap in the same assistant bubble.
- Two commands surface the server's sync-recovery paths: `lilbee: Retry skipped documents` re-runs a sync that re-attempts files which produced no content last time (timed-out OCR, no extractable text), and `lilbee: Rebuild index` — behind a confirm — drops the whole index and re-embeds every document from scratch. Both run through the Task Center like a regular sync.
- The first-run wizard's managed-server step now shows three phases — Downloading, Starting, Ready — each with a dot that lights up as it happens, an indeterminate bar with a "first run can take up to a minute" note, and a green "lilbee server is running" check when the server answers. The step is properly gated: if the download or startup fails, the wizard surfaces the error and stays put with a retry instead of advancing to the model picker without a running server.
- Browse Catalog shows model compatibility with the connected server. Unsupported models (architectures the server can't run) are dimmed, carry an "Unsupported" badge, and their Download button is disabled with a tooltip naming the architecture; models the server can't classify get an "Unverified" badge but stay downloadable. Applies to both grid and list views.
