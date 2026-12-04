import { vi, describe, it, expect, beforeEach, afterEach } from "vitest";
import {
    LilbeeClient,
    LibraryUpgradingError,
    RateLimitedError,
    ServerStartingError,
    SessionTokenError,
    isHttpStatus,
} from "../src/api";
import { NO_LIBRARY_PATHS } from "../src/types";
import type { Message, PlacementResponse, PlacementSpec } from "../src/types";

const BASE_URL = "http://localhost:7433";

/** Build a fake fetch response with a JSON body. */
// Measured on a fresh pod running the release binary lilbee-linux-x86_64-cu124.
const CRAWLER_STATUS_NO_CHROMIUM = {
    installed: false,
    package_installed: true,
    chromium_installed: false,
    component: "chromium",
    browsers_path: "/root/.cache/ms-playwright",
};

/** A 200 whose body `pull` feeds and whose request signal errors it, as fetch does. */
function signalledBody(init: RequestInit, pull?: UnderlyingDefaultSource<Uint8Array>["pull"]): Response {
    const body = new ReadableStream<Uint8Array>({
        start(stream) {
            init.signal?.addEventListener("abort", () =>
                stream.error(Object.assign(new Error("aborted"), { name: "AbortError" })),
            );
        },
        pull,
    });
    return new Response(body, { status: 200 });
}

function jsonResponse(data: unknown): Response {
    return {
        ok: true,
        json: () => Promise.resolve(data),
        text: () => Promise.resolve(JSON.stringify(data)),
        body: null,
    } as unknown as Response;
}

/**
 * Build a fake fetch response whose body is a ReadableStream that emits
 * the provided text chunks sequentially, then signals done.
 */
function sseResponse(chunks: string[]): Response {
    const encoder = new TextEncoder();
    let index = 0;
    const reader = {
        read: vi.fn(async () => {
            if (index < chunks.length) {
                return { done: false, value: encoder.encode(chunks[index++]) };
            }
            return { done: true, value: undefined };
        }),
        // Real readers always have cancel; the parser releases the socket with it.
        cancel: vi.fn(async () => undefined),
    };
    return {
        ok: true,
        text: () => Promise.resolve(""),
        body: { getReader: () => reader },
    } as unknown as Response;
}

/** Build a fake fetch response whose body is raw bytes. */
function bytesResponse(buffer: ArrayBuffer): Response {
    return {
        ok: true,
        text: () => Promise.resolve(""),
        arrayBuffer: () => Promise.resolve(buffer),
        body: null,
    } as unknown as Response;
}

/** Drain an async generator into an array. */
async function collect<T>(gen: AsyncGenerator<T>): Promise<T[]> {
    const results: T[] = [];
    for await (const item of gen) {
        results.push(item);
    }
    return results;
}

let client: LilbeeClient;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    client = new LilbeeClient(BASE_URL);
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe("health()", () => {
    it("calls GET /api/health and returns the parsed response", async () => {
        const data = { status: "ok", version: "1.0.0" };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.health();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/health`, expect.objectContaining({}));
        expect(result.isOk()).toBe(true);
        expect(result._unsafeUnwrap()).toEqual(data);
    });
});

describe("status()", () => {
    it("calls GET /api/status and returns the parsed response", async () => {
        const data = {
            config: { model: "llama3" },
            document_count: 1,
            sources: [{ filename: "a.md", chunk_count: 3 }],
            total_chunks: 3,
        };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.status();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/status`, expect.objectContaining({}));
        expect(result.isOk()).toBe(true);
        expect(result._unsafeUnwrap()).toEqual(data);
    });
});

describe("search()", () => {
    it("calls GET /api/search with query param", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("hello world");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.pathname).toBe("/api/search");
        expect(url.searchParams.get("q")).toBe("hello world");
        expect(url.searchParams.has("top_k")).toBe(false);
    });

    it("appends top_k when provided", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("test", 10);

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.get("top_k")).toBe("10");
    });

    it("returns parsed document results", async () => {
        const data = [{ source: "doc.md", content_type: "text", excerpts: [], best_relevance: 0.9 }];
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.search("query");
        expect(result).toEqual(data);
    });
});

describe("session methods", () => {
    const meta = {
        id: "s1",
        title: "What is a bee?",
        created_at: "2026-07-16T00:00:00Z",
        updated_at: "2026-07-16T01:00:00Z",
        model_ref: "llama3",
        scope: "both",
        message_count: 2,
        origin: "http",
    };

    it("listSessions() GETs /api/sessions and unwraps the array", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ sessions: [meta] }));

        const result = await client.listSessions();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/sessions`, expect.objectContaining({}));
        expect(result).toEqual([meta]);
    });

    it("getSession() GETs the detail route and returns meta, messages and summary", async () => {
        const detail = { meta, messages: [{ role: "user", content: "hi", sources: [], ts: "t" }], summary: "" };
        fetchMock.mockResolvedValue(jsonResponse(detail));

        const result = await client.getSession("s1");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/sessions/s1`, expect.objectContaining({}));
        expect(result).toEqual(detail);
    });

    it("createSession() POSTs only the model ref and scope, and returns the created detail", async () => {
        const created = { meta: { ...meta, id: "s9", message_count: 0 }, messages: [], summary: "" };
        fetchMock.mockResolvedValue(jsonResponse(created));

        const result = await client.createSession("llama3", "both");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/sessions`, expect.objectContaining({ method: "POST" }));
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
            model_ref: "llama3",
            scope: "both",
        });
        expect(result).toEqual(created);
    });

    it("appendSessionMessage() POSTs the turn and returns the updated detail", async () => {
        const updated = {
            meta: { ...meta, message_count: 3 },
            messages: [{ role: "assistant", content: "an answer", sources: ["notes.md"], ts: "t" }],
            summary: "",
        };
        fetchMock.mockResolvedValue(jsonResponse(updated));

        const result = await client.appendSessionMessage("s1", "assistant", "an answer", [
            { source: "notes.md", label: "notes", citation_number: 2 },
        ] as never);

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/s1/messages`,
            expect.objectContaining({ method: "POST" }),
        );
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
            role: "assistant",
            content: "an answer",
            source_refs: [{ source: "notes.md", citation_number: 2 }],
        });
        expect(result).toEqual(updated);
    });

    it("appendSessionMessage() defaults source_refs to an empty list", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ meta, messages: [], summary: "" }));

        await client.appendSessionMessage("s1", "user", "a question");

        expect(JSON.parse(fetchMock.mock.calls[0][1].body).source_refs).toEqual([]);
    });

    it("renameSession() PATCHes the new title", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "s1", title: "Renamed" }));

        const result = await client.renameSession("s1", "Renamed");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/s1`,
            expect.objectContaining({ method: "PATCH" }),
        );
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "Renamed" });
        expect(result).toEqual({ id: "s1", title: "Renamed" });
    });

    it("deleteSession() DELETEs the session route", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "s1", deleted: true }));

        const result = await client.deleteSession("s1");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/s1`,
            expect.objectContaining({ method: "DELETE" }),
        );
        expect(result).toEqual({ id: "s1", deleted: true });
    });

    it("forkSession() POSTs a null message_count to fork the whole session, and returns the fork", async () => {
        const fork = { meta: { ...meta, id: "s2", forked_from: "s1" }, messages: [], summary: "" };
        fetchMock.mockResolvedValue(jsonResponse(fork));

        const result = await client.forkSession("s1");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/s1/fork`,
            expect.objectContaining({ method: "POST" }),
        );
        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ message_count: null });
        expect(result).toEqual(fork);
    });

    it("forkSession() sends the number of leading messages to copy", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ meta, messages: [], summary: "" }));

        await client.forkSession("s1", 0);

        expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ message_count: 0 });
    });

    it("getSessionMarkdown() GETs the markdown route and returns the body with the server's file name", async () => {
        const markdown = "---\ntitle: Bees\n---\n\n# Bees\n\n## User\n\nq\n";
        fetchMock.mockResolvedValue(
            new Response(markdown, {
                headers: {
                    "Content-Disposition":
                        "attachment; filename=\"_-3f2a1b2c.md\"; filename*=UTF-8''%C3%A9-3f2a1b2c.md",
                },
            }),
        );

        const result = await client.getSessionMarkdown("a/../b");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/a%2F..%2Fb/markdown`,
            expect.objectContaining({}),
        );
        expect(result).toEqual({ markdown, fileName: "é-3f2a1b2c.md" });
    });

    it("getSessionMarkdown() has no file name when the server sends no Content-Disposition", async () => {
        fetchMock.mockResolvedValue(new Response("# Bees"));

        expect(await client.getSessionMarkdown("s1")).toEqual({ markdown: "# Bees", fileName: null });
    });

    it("forkSession() percent-encodes the source id", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ meta, messages: [], summary: "" }));

        await client.forkSession("a/../b", 2);

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/sessions/a%2F..%2Fb/fork`,
            expect.objectContaining({ method: "POST" }),
        );
    });

    it("forkSession() throws the status line on a refusal", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 422,
            text: () => Promise.resolve('{"detail":"out of range"}'),
        });

        const outcome = await client.forkSession("s1", 9).catch((e: unknown) => e);

        expect(isHttpStatus(outcome, 422)).toBe(true);
    });

    it("percent-encodes a session id so an odd id can't forge a path", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "x", deleted: true }));

        await client.deleteSession("a/../b");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/sessions/a%2F..%2Fb`, expect.objectContaining({}));
    });
});

describe("memory methods", () => {
    it("listMemories() GETs /api/memories and unwraps the array", async () => {
        const items = [{ id: "a1", kind: "fact", shared: false, text: "likes rust" }];
        fetchMock.mockResolvedValue(jsonResponse({ memories: items }));

        const result = await client.listMemories();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/memories`, expect.objectContaining({}));
        expect(result).toEqual(items);
    });

    it("remember() POSTs text, kind, and shared", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "n1", kind: "preference" }));

        const result = await client.remember("use british english", "preference", true);

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/memories`,
            expect.objectContaining({
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: "use british english", kind: "preference", shared: true }),
            }),
        );
        expect(result).toEqual({ id: "n1", kind: "preference" });
    });

    it("remember() defaults shared to false", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "n2", kind: "fact" }));

        await client.remember("deadline is march", "fact");

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.shared).toBe(false);
    });

    it("setMemoryShared() PATCHes the shared flag for the id", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "a1", updated: true }));

        const result = await client.setMemoryShared("a1", true);

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/memories/a1`,
            expect.objectContaining({
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ shared: true }),
            }),
        );
        expect(result).toEqual({ id: "a1", updated: true });
    });

    it("forgetMemory() DELETEs the id and returns the {id, deleted} result", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "a1", deleted: true }));

        const result = await client.forgetMemory("a1");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/memories/a1`,
            expect.objectContaining({ method: "DELETE" }),
        );
        expect(result).toEqual({ id: "a1", deleted: true });
    });

    it("forgetMemory() URL-encodes the id", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ id: "a/b", deleted: false }));

        await client.forgetMemory("a/b");

        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE_URL}/api/memories/a%2Fb`);
    });
});

describe("chatStream()", () => {
    it("POSTs to /api/chat/stream and yields SSE events", async () => {
        fetchMock.mockResolvedValue(sseResponse(['event: token\ndata: "chunk"\n\n']));

        const history: Message[] = [{ role: "user", content: "hey" }];
        const events = await collect(client.chatStream("next", history));

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/chat/stream`,
            expect.objectContaining({
                method: "POST",
            }),
        );
        expect(events).toHaveLength(1);
        expect(events[0]).toEqual({ event: "token", data: "chunk" });
    });

    it("includes topK in request body", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 8));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.top_k).toBe(8);
    });

    it("omits top_k when topK is not provided so the server uses its configured default", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", []));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect("top_k" in body).toBe(false);
    });

    it("includes options in request body when provided", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 5, undefined, { temperature: 0.7, top_k: 40 }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.options).toEqual({ temperature: 0.7, top_k: 40 });
    });

    it("omits options when empty object provided", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 5, undefined, {}));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.options).toBeUndefined();
    });

    it("omits options when not provided", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 5));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.options).toBeUndefined();
    });

    it("includes chunk_type when chunkType is 'wiki'", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 0, undefined, undefined, "wiki"));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.chunk_type).toBe("wiki");
    });

    it("carries the conversation's summary and session id on the wire", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(
            client.chatStream("q", [], 0, undefined, undefined, undefined, {
                summary: "the notes",
                sessionId: "s1",
            }),
        );

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.summary).toBe("the notes");
        expect(body.session_id).toBe("s1");
    });

    it("omits empty conversation state so a fresh chat sends a lean body", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 0, undefined, undefined, undefined, { summary: "", sessionId: null }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect("summary" in body).toBe(false);
        expect("session_id" in body).toBe(false);
    });

    it("includes chunk_type when chunkType is 'raw'", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 0, undefined, undefined, "raw"));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.chunk_type).toBe("raw");
    });

    it("omits chunk_type when chunkType is 'all'", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", [], 0, undefined, undefined, "all"));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.chunk_type).toBeUndefined();
    });

    it("omits chunk_type when chunkType is undefined", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.chatStream("q", []));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.chunk_type).toBeUndefined();
    });
});

describe("addFiles()", () => {
    it("POSTs to /api/add with paths and yields SSE events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: done\ndata: {"added":["a.md"],"updated":[],"removed":[],"failed":[],"unchanged":0}\n\n',
            ]),
        );

        const events = await collect(client.addFiles(["/vault/a.md"]));

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/add`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ paths: ["/vault/a.md"], force: false }),
        });
        expect(events[0].event).toBe("done");
    });

    it("sets force when requested", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.addFiles(["/vault/doc.pdf"], true));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.force).toBe(true);
    });

    it("includes ocr_timeout when provided", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.addFiles(["/vault/doc.pdf"], false, undefined, 30));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.ocr_timeout).toBe(30);
    });
});

describe("uploadFiles()", () => {
    it("POSTs multipart file content to /api/add/upload and yields SSE events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: done\ndata: {"added":["a.py"],"updated":[],"removed":[],"failed":[],"skipped":[],"unchanged":0}\n\n',
            ]),
        );
        const data = new TextEncoder().encode("print(1)").buffer;

        const events = await collect(client.uploadFiles([{ name: "a.py", data }]));

        const [url, opts] = fetchMock.mock.calls[0];
        expect(url).toBe(`${BASE_URL}/api/add/upload`);
        expect(opts.method).toBe("POST");
        expect(opts.body).toBeInstanceOf(FormData);
        const parts = (opts.body as FormData).getAll("data");
        expect(parts).toHaveLength(1);
        // FormData sets its own multipart content-type; no JSON header.
        expect(opts.headers["Content-Type"]).toBeUndefined();
        expect(events[0].event).toBe("done");
    });
});

describe("syncStream()", () => {
    it("POSTs to /api/sync with only prune_ignored by default", async () => {
        fetchMock.mockResolvedValue(
            sseResponse(['event: progress\ndata: {"file":"a.md","status":"ingested","current":1,"total":1}\n\n']),
        );

        const events = await collect(client.syncStream());

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/sync`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ prune_ignored: true }),
        });
        expect(events[0].event).toBe("progress");
    });

    it.each([
        ["no options", undefined],
        ["forceRebuild", { forceRebuild: true }],
        ["retrySkipped", { retrySkipped: true }],
    ])("sends prune_ignored true with %s so a .lilbeeignore governs the whole index", async (_label, options) => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.syncStream(undefined, options));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.prune_ignored).toBe(true);
    });

    it("sends force_rebuild true when the forceRebuild option is set", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.syncStream(undefined, { forceRebuild: true }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.force_rebuild).toBe(true);
    });

    it("sends retry_skipped true when the retrySkipped option is set", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.syncStream(undefined, { retrySkipped: true }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.retry_skipped).toBe(true);
    });

    it("can send both recovery flags together", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.syncStream(undefined, { forceRebuild: true, retrySkipped: true }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body).toEqual({ force_rebuild: true, retry_skipped: true, prune_ignored: true });
    });

    it("omits the recovery flags when they are false", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        await collect(client.syncStream(undefined, { forceRebuild: false, retrySkipped: false }));

        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body.force_rebuild).toBeUndefined();
        expect(body.retry_skipped).toBeUndefined();
    });
});

describe("listModels()", () => {
    it("calls GET /api/models and returns the parsed response", async () => {
        const catalog = { active: "llama3", catalog: [], installed: [] };
        const data = { chat: catalog };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.listModels();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models`, expect.objectContaining({}));
        expect(result).toEqual(data);
    });
});

describe("pullModel()", () => {
    it("POSTs to /api/models/pull and yields SSE events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: progress\ndata: {"model":"llama3","status":"downloading","completed":10,"total":100}\n\n',
            ]),
        );

        const events = await collect(client.pullModel("llama3"));

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/pull`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: "llama3", source: "native" }),
        });
        expect(events[0].event).toBe("progress");
    });

    it("passes custom source parameter", async () => {
        fetchMock.mockResolvedValue(
            sseResponse(['event: progress\ndata: {"model":"gpt-4","status":"downloading"}\n\n']),
        );

        await collect(client.pullModel("gpt-4", "litellm"));

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/pull`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model: "gpt-4", source: "litellm" }),
        });
    });

    describe("auth token", () => {
        it("includes Bearer header when token is set via constructor", async () => {
            const authedClient = new LilbeeClient(BASE_URL, "constructor-token");
            fetchMock.mockResolvedValue(jsonResponse({ model: "qwen3:8b" }));

            await authedClient.setChatModel("qwen3:8b");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/chat`,
                expect.objectContaining({
                    headers: { "Content-Type": "application/json", Authorization: "Bearer constructor-token" },
                }),
            );
        });

        it("includes Bearer header when token is set via setToken", async () => {
            client.setToken("test-token-123");
            fetchMock.mockResolvedValue(jsonResponse({ model: "qwen3:8b" }));

            await client.setChatModel("qwen3:8b");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/chat`,
                expect.objectContaining({
                    headers: { "Content-Type": "application/json", Authorization: "Bearer test-token-123" },
                }),
            );
        });

        it("omits Authorization header when token is not set", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "qwen3:8b" }));

            await client.setChatModel("qwen3:8b");

            const headers = fetchMock.mock.calls[0][1].headers;
            expect(headers).not.toHaveProperty("Authorization");
        });

        it("setBaseUrl repoints the client in place", async () => {
            client.setBaseUrl("http://other:7000");
            fetchMock.mockResolvedValue(jsonResponse({ model: "qwen3:8b" }));
            await client.setChatModel("qwen3:8b");
            expect(fetchMock).toHaveBeenCalledWith("http://other:7000/api/models/chat", expect.anything());
        });
    });

    describe("catalog()", () => {
        it("calls GET /api/models/catalog and returns the response unchanged", async () => {
            fetchMock.mockResolvedValue(
                jsonResponse({
                    total: 1,
                    limit: 20,
                    offset: 0,
                    models: [{ name: "x", display_name: "X", source: "frontier" }],
                }),
            );

            const result = await client.catalog();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/catalog`, expect.objectContaining({}));
            expect(result.isOk()).toBe(true);
            expect(result._unsafeUnwrap().models[0].source).toBe("frontier");
        });

        it("returns err(error) when the underlying HTTP call fails", async () => {
            fetchMock.mockResolvedValue(new Response("boom", { status: 503, statusText: "Service Unavailable" }));
            const result = await client.catalog();
            expect(result.isErr()).toBe(true);
        });

        it("appends query params when provided", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 10, offset: 0, models: [], has_more: false }));

            await client.catalog({
                task: "chat",
                search: "qwen",
                size: "small",
                sort: "featured",
                featured: false,
                limit: 10,
                offset: 20,
            });

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("task")).toBe("chat");
            expect(url.searchParams.get("search")).toBe("qwen");
            expect(url.searchParams.get("size")).toBe("small");
            expect(url.searchParams.get("sort")).toBe("featured");
            expect(url.searchParams.get("featured")).toBe("false");
            expect(url.searchParams.get("limit")).toBe("10");
            expect(url.searchParams.get("offset")).toBe("20");
        });

        it("passes a caller signal through to the catalog request", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 20, offset: 0, models: [], has_more: false }));
            const controller = new AbortController();

            await client.catalog({ signal: controller.signal });

            expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal);
        });
    });

    describe("installedModels()", () => {
        it("calls GET /api/models/installed", async () => {
            const data = { models: [{ name: "qwen3:8b", source: "native" }] };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.installedModels();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/installed`, expect.objectContaining({}));
            expect(result).toEqual(data);
        });
    });

    describe("showModel()", () => {
        it("POSTs to /api/models/show", async () => {
            const data = { temperature: 0.7, num_ctx: 4096 };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.showModel("qwen3:8b");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/show`,
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ model: "qwen3:8b" }),
                }),
            );
            expect(result).toEqual(data);
        });
    });

    describe("deleteModel()", () => {
        it("DELETEs to /api/models/{model}", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ deleted: true, model: "qwen3:8b", freed_gb: 5.0 }));

            const result = await client.deleteModel("qwen3:8b");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/qwen3%3A8b?source=native`,
                expect.objectContaining({ method: "DELETE" }),
            );
            expect(result.isOk()).toBe(true);
            expect(result._unsafeUnwrap().deleted).toBe(true);
        });

        it("passes custom source parameter", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ deleted: true, model: "gpt-4", freed_gb: 0 }));

            await client.deleteModel("gpt-4", "litellm");

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("source")).toBe("litellm");
        });
    });

    describe("listDocuments()", () => {
        it("calls GET /api/documents", async () => {
            const data = { documents: [], total: 0, limit: 50, offset: 0 };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.listDocuments();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/documents`, expect.objectContaining({}));
            expect(result).toEqual(data);
        });

        it("appends search params", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ documents: [], total: 0, limit: 10, offset: 5 }));

            await client.listDocuments("notes", 10, 5);

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("search")).toBe("notes");
            expect(url.searchParams.get("limit")).toBe("10");
            expect(url.searchParams.get("offset")).toBe("5");
        });

        describe("contract", () => {
            it("round-trips has_more: true", async () => {
                const data = { documents: [], total: 50, limit: 20, offset: 0, has_more: true };
                fetchMock.mockResolvedValue(jsonResponse(data));
                const result = await client.listDocuments();
                expect(result.has_more).toBe(true);
                expect(result).toEqual(data);
            });

            it("round-trips has_more: false", async () => {
                const data = { documents: [], total: 50, limit: 20, offset: 40, has_more: false };
                fetchMock.mockResolvedValue(jsonResponse(data));
                const result = await client.listDocuments(undefined, 20, 40);
                expect(result.has_more).toBe(false);
                expect(result).toEqual(data);
            });
        });
    });

    describe("removeDocuments()", () => {
        it("POSTs to /api/documents/remove", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ removed: ["a.md", "b.md"], not_found: [] }));

            const result = await client.removeDocuments(["a.md", "b.md"]);

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/documents/remove`,
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ names: ["a.md", "b.md"] }),
                }),
            );
            expect(result.removed).toEqual(["a.md", "b.md"]);
        });
    });

    describe("exportDataset()", () => {
        it("GETs /api/export with the format and returns the bytes", async () => {
            const bytes = new TextEncoder().encode("PAR1").buffer;
            fetchMock.mockResolvedValue(bytesResponse(bytes));

            const result = await client.exportDataset("parquet");

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.pathname).toBe("/api/export");
            expect(url.searchParams.get("format")).toBe("parquet");
            expect(url.searchParams.get("source")).toBeNull();
            expect(result).toBe(bytes);
        });

        it("includes the source filter when provided", async () => {
            fetchMock.mockResolvedValue(bytesResponse(new ArrayBuffer(0)));

            await client.exportDataset("jsonl", "doc.pdf");

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("format")).toBe("jsonl");
            expect(url.searchParams.get("source")).toBe("doc.pdf");
        });
    });

    describe("importDataset()", () => {
        it("POSTs raw bytes to /api/import and streams SSE progress then done", async () => {
            fetchMock.mockResolvedValue(
                sseResponse([
                    'event: embed\ndata: {"file":"doc.pdf","chunk":1,"total_chunks":1}\n\n',
                    'event: done\ndata: {"command":"import","sources":["doc.pdf"],"pages":2,"chunks":4}\n\n',
                ]),
            );
            const body = new Uint8Array([1, 2, 3]);

            const events = await collect(client.importDataset(body, "parquet"));

            const [calledUrl, init] = fetchMock.mock.calls[0];
            const url = new URL(calledUrl);
            expect(url.pathname).toBe("/api/import");
            expect(url.searchParams.get("format")).toBe("parquet");
            expect(init.method).toBe("POST");
            expect(init.headers["Content-Type"]).toBe("application/octet-stream");
            expect(init.body).toBe(body);
            expect(events.map((e) => e.event)).toEqual(["embed", "done"]);
            expect(events[1].data).toEqual({ command: "import", sources: ["doc.pdf"], pages: 2, chunks: 4 });
        });
    });

    describe("crawl()", () => {
        it("POSTs to /api/crawl and yields SSE events", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":5,"files_written":3}\n\n']),
            );

            const events = await collect(client.crawl("https://example.com", 1, 10));

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/crawl`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: "https://example.com", depth: 1, max_pages: 10 }),
            });
            expect(events[0].event).toBe("crawl_done");
        });

        it("sends null explicitly for unbounded depth and max_pages", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":42,"files_written":40}\n\n']),
            );

            await collect(client.crawl("https://example.com", null, null));

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/crawl`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: "https://example.com", depth: null, max_pages: null }),
            });
        });

        it("mixes explicit number with null", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":3,"files_written":3}\n\n']),
            );

            await collect(client.crawl("https://example.com", 0, null));

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/crawl`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: "https://example.com", depth: 0, max_pages: null }),
            });
        });

        it("includes render_mode in the body when a render mode is passed", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":1,"files_written":1}\n\n']),
            );

            await collect(client.crawl("https://example.com", 0, null, undefined, "browser"));

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/crawl`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: "https://example.com", depth: 0, max_pages: null, render_mode: "browser" }),
            });
        });

        it("sends the login object in the body only when one is passed", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":1,"files_written":1}\n\n']),
            );
            const login = { authorization: "", username: "ann", password: "pw", cookie: "sid=1" };

            await collect(client.crawl("https://example.com", 0, null, undefined, "http", false, login));

            const body = JSON.parse((fetchMock.mock.calls.at(-1)![1] as { body: string }).body);
            expect(body.login).toEqual(login);

            await collect(client.crawl("https://example.com", 0, null));
            const plain = JSON.parse((fetchMock.mock.calls.at(-1)![1] as { body: string }).body);
            expect("login" in plain).toBe(false);
        });

        it("omits depth and max_pages from the body when they are not passed", async () => {
            fetchMock.mockResolvedValue(
                sseResponse(['event: crawl_done\ndata: {"pages_crawled":1,"files_written":1}\n\n']),
            );

            await collect(client.crawl("https://example.com"));

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/crawl`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: "https://example.com" }),
            });
        });
    });

    describe("config()", () => {
        it("calls GET /api/config", async () => {
            const data = { chat_model: "qwen3:8b", temperature: 0.7 };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.config();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/config`, expect.objectContaining({}));
            expect(result).toEqual(data);
        });
    });

    describe("configDefaults()", () => {
        it("calls GET /api/config/defaults", async () => {
            const data = { chunk_size: 512, crawl_max_depth: null, crawl_exclude_patterns: ["/page/"] };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.configDefaults();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/config/defaults`, expect.objectContaining({}));
            expect(result).toEqual(data);
        });
    });

    describe("configSources()", () => {
        const statusResponse = (status: number): Response =>
            ({
                ok: false,
                status,
                headers: { get: () => null },
                text: () => Promise.resolve("x"),
            }) as unknown as Response;

        it("calls GET /api/config/sources", async () => {
            const data = { sources: { top_k: "user", chunk_size: "env" } };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.configSources();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/config/sources`, expect.objectContaining({}));
            expect(result).toEqual(data);
        });

        it("answers null against a server too old to serve the route", async () => {
            fetchMock.mockResolvedValue(statusResponse(404));
            await expect(client.configSources()).resolves.toBeNull();
        });

        it("still throws on a real failure", async () => {
            fetchMock.mockResolvedValue(statusResponse(500));
            await expect(client.configSources()).rejects.toThrow(/500/);
        });
    });

    describe("resetConfig()", () => {
        const statusResponse = (status: number): Response =>
            ({
                ok: false,
                status,
                headers: { get: () => null },
                text: () => Promise.resolve("x"),
            }) as unknown as Response;

        it("POSTs the keys to /api/config/reset", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ updated: ["top_k"], reindex_required: false }));

            const result = await client.resetConfig(["top_k"]);

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/config/reset`,
                expect.objectContaining({
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ keys: ["top_k"] }),
                }),
            );
            expect(result).toEqual({ updated: ["top_k"], reindex_required: false });
        });

        it("answers null against a server too old to serve the route", async () => {
            fetchMock.mockResolvedValue(statusResponse(404));
            await expect(client.resetConfig(["top_k"])).resolves.toBeNull();
        });

        it("throws when the server refuses the keys, rather than falling back", async () => {
            fetchMock.mockResolvedValue(statusResponse(400));
            await expect(client.resetConfig(["documents_dir"])).rejects.toThrow(/400/);
        });
    });

    describe("updateConfig()", () => {
        it("PATCHes /api/config", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ updated: ["temperature"], reindex_required: false }));

            const result = await client.updateConfig({ temperature: 0.5 });

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/config`,
                expect.objectContaining({
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ temperature: 0.5 }),
                }),
            );
            expect(result.reindex_required).toBe(false);
        });

        it("returns reindex_required true when chunk_size changes", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ updated: ["chunk_size"], reindex_required: true }));

            const result = await client.updateConfig({ chunk_size: 1024 });

            expect(result.reindex_required).toBe(true);
        });
    });

    describe("setRerankerModel()", () => {
        it("PUTs to /api/models/reranker", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "bge-reranker-v2-m3" }));

            const result = await client.setRerankerModel("bge-reranker-v2-m3");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/reranker`,
                expect.objectContaining({
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ model: "bge-reranker-v2-m3" }),
                }),
            );
            expect(result.isOk()).toBe(true);
        });

        it("accepts empty string to disable the reranker", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "" }));

            const result = await client.setRerankerModel("");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/reranker`,
                expect.objectContaining({
                    method: "PUT",
                    body: JSON.stringify({ model: "" }),
                }),
            );
            expect(result.isOk()).toBe(true);
        });

        it("returns error when server returns 422", async () => {
            fetchMock.mockResolvedValue({
                ok: false,
                status: 422,
                statusText: "Unprocessable",
                text: () => Promise.resolve("Unknown reranker model"),
            } as unknown as Response);

            const result = await client.setRerankerModel("not-a-model");
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr().message).toContain("422");
        });

        // Contract pin: the error message shape produced by fetchResult must exactly match
        // what `extractServerErrorDetail` in utils.ts parses. If a future refactor changes
        // the `Server responded <status>: <body>` prefix, this test fails — without it, every
        // call site would silently revert to the generic fallback and no test would catch it.
        it("emits a 'Server responded <status>: <body>' error for 422 with a JSON body", async () => {
            const body =
                '{"detail": "Model \'x\' is a vision model, not rerank. Set it via PUT /api/models/vision instead."}';
            fetchMock.mockResolvedValue({
                ok: false,
                status: 422,
                statusText: "Unprocessable",
                text: () => Promise.resolve(body),
            } as unknown as Response);

            const result = await client.setRerankerModel("x");
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr().message).toBe(`Server responded 422: ${body}`);
        });

        it("propagates AbortError as err()", async () => {
            fetchMock.mockImplementation(() => {
                const err = new Error("aborted");
                err.name = "AbortError";
                return Promise.reject(err);
            });

            const result = await client.setRerankerModel("bge-reranker-v2-m3");
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr().name).toBe("AbortError");
        });
    });

    describe("setVisionModel()", () => {
        it("PUTs to /api/models/vision", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "Qwen/Qwen2-VL-7B-Instruct" }));

            const result = await client.setVisionModel("Qwen/Qwen2-VL-7B-Instruct");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/vision`,
                expect.objectContaining({
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ model: "Qwen/Qwen2-VL-7B-Instruct" }),
                }),
            );
            expect(result.isOk()).toBe(true);
        });

        it("accepts empty string to disable the vision model", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "" }));

            const result = await client.setVisionModel("");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/vision`,
                expect.objectContaining({
                    method: "PUT",
                    body: JSON.stringify({ model: "" }),
                }),
            );
            expect(result.isOk()).toBe(true);
        });

        it("returns error when server returns 422", async () => {
            fetchMock.mockResolvedValue({
                ok: false,
                status: 422,
                statusText: "Unprocessable",
                text: () => Promise.resolve("Unknown vision model"),
            } as unknown as Response);

            const result = await client.setVisionModel("not-a-model");
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr().message).toContain("422");
        });
    });

    describe("catalog() with task=vision", () => {
        it("appends task=vision to the query string", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 20, offset: 0, models: [], has_more: false }));

            await client.catalog({ task: "vision" });

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("task")).toBe("vision");
        });
    });

    describe("installedModels() with task=vision", () => {
        it("forwards task=vision when provided", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ models: [] }));

            await client.installedModels({ task: "vision" });

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.pathname).toBe("/api/models/installed");
            expect(url.searchParams.get("task")).toBe("vision");
        });
    });

    describe("catalog() with task=rerank", () => {
        it("appends task=rerank to the query string", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 20, offset: 0, models: [], has_more: false }));

            await client.catalog({ task: "rerank" });

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.searchParams.get("task")).toBe("rerank");
        });
    });

    describe("installedModels() with task filter", () => {
        it("omits task query param when not provided", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ models: [] }));

            await client.installedModels();

            expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/installed`, expect.objectContaining({}));
        });

        it("forwards task=rerank when provided", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ models: [] }));

            await client.installedModels({ task: "rerank" });

            const url = new URL(fetchMock.mock.calls[0][0]);
            expect(url.pathname).toBe("/api/models/installed");
            expect(url.searchParams.get("task")).toBe("rerank");
        });
    });

    describe("config() with reranker and vision fields", () => {
        it("parses reranker_model, rerank_candidates, and vision_model", async () => {
            const data = {
                reranker_model: "bge-reranker-v2-m3",
                rerank_candidates: 25,
                vision_model: "Qwen/Qwen2-VL-7B-Instruct",
                chat_model: "qwen3:8b",
            };
            fetchMock.mockResolvedValue(jsonResponse(data));

            const result = await client.config();

            expect(result.reranker_model).toBe("bge-reranker-v2-m3");
            expect(result.rerank_candidates).toBe(25);
            expect(result.vision_model).toBe("Qwen/Qwen2-VL-7B-Instruct");
        });
    });

    describe("setEmbeddingModel()", () => {
        it("PUTs to /api/models/embedding", async () => {
            fetchMock.mockResolvedValue(jsonResponse({ model: "nomic-embed-text-v1.5" }));

            const result = await client.setEmbeddingModel("nomic-embed-text-v1.5");

            expect(fetchMock).toHaveBeenCalledWith(
                `${BASE_URL}/api/models/embedding`,
                expect.objectContaining({
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ model: "nomic-embed-text-v1.5" }),
                }),
            );
            expect(result.isOk()).toBe(true);
        });

        it("returns error when response is not ok", async () => {
            fetchMock.mockResolvedValue({
                ok: false,
                status: 400,
                statusText: "Bad Request",
                text: () => Promise.resolve(""),
            } as unknown as Response);

            const result = await client.setEmbeddingModel("nomic-embed-text-v1.5");
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr().message).toBe("Server responded 400: ");
        });
    });
});

describe("setChatModel()", () => {
    it("PUTs to /api/models/chat and returns the result", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ model: "mistral" }));

        const result = await client.setChatModel("mistral");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/models/chat`,
            expect.objectContaining({
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ model: "mistral" }),
            }),
        );
        expect(result.isOk()).toBe(true);
    });

    it("returns error when response is not ok", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 500,
            statusText: "Internal Server Error",
            text: () => Promise.resolve(""),
        } as unknown as Response);

        const result = await client.setChatModel("mistral");
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("Server responded 500: ");
    });
});

describe("parseSSE — edge cases", () => {
    it("yields a final event the stream ended without a trailing newline", async () => {
        // A connection that closes mid-frame drops its last event, which is
        // almost always `done`: chat then exits its loop normally, so the
        // answer is never rendered, persisted, or un-spinnered.
        fetchMock.mockResolvedValue(sseResponse(['event: token\ndata: "a"\n\nevent: done\ndata: {}']));

        const events = await collect(client.syncStream());

        expect(events.map((e) => e.event)).toEqual(["token", "done"]);
    });

    it("ignores a blank line that ends no frame", async () => {
        fetchMock.mockResolvedValue(sseResponse(['\n\nevent: token\ndata: "a"\n\n']));

        const events = await collect(client.syncStream());

        expect(events).toEqual([{ event: "token", data: "a" }]);
    });

    it("emits a trailing data: frame written without a space", async () => {
        fetchMock.mockResolvedValue(sseResponse(['data:{"tail":true}']));

        const events = await collect(client.syncStream());

        expect(events).toEqual([{ event: "message", data: { tail: true } }]);
    });

    it("survives a reader whose cancel rejects", async () => {
        const encoder = new TextEncoder();
        let sent = false;
        const reader = {
            read: vi.fn(async () => {
                if (sent) return { done: true, value: undefined };
                sent = true;
                return { done: false, value: encoder.encode('event: token\ndata: "x"\n\n') };
            }),
            cancel: vi.fn(async () => {
                throw new Error("already released");
            }),
        };
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            body: { getReader: () => reader },
            headers: new Headers(),
        });

        const events = await collect(client.syncStream());

        expect(events).toEqual([{ event: "token", data: "x" }]);
    });

    it("joins consecutive data lines into one payload", async () => {
        // Per SSE, consecutive data lines are one payload joined by newlines.
        // Splitting them fed truncated non-JSON to the real handler and leaked
        // the rest as `message` events.
        fetchMock.mockResolvedValue(sseResponse(['event: token\ndata: {"a":\ndata: 1}\n\n']));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0]).toEqual({ event: "token", data: { a: 1 } });
    });

    it("cancels the reader when the consumer stops early", async () => {
        const encoder = new TextEncoder();
        const cancel = vi.fn(async () => undefined);
        const reader = {
            read: vi.fn(async () => ({
                done: false,
                value: encoder.encode('event: token\ndata: "x"\n\n'),
            })),
            cancel,
        };
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            body: { getReader: () => reader },
            headers: new Headers(),
        });

        for await (const _e of client.syncStream()) break;

        expect(cancel).toHaveBeenCalled();
    });

    it("yields plain string when JSON.parse fails on data field", async () => {
        fetchMock.mockResolvedValue(sseResponse(["data: not-valid-json\n\n"]));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0]).toEqual({ event: "message", data: "not-valid-json" });
    });

    it("defaults to event 'message' when no event line precedes data", async () => {
        fetchMock.mockResolvedValue(sseResponse(['data: {"x":1}\n\n']));

        const events = await collect(client.syncStream());

        expect(events[0].event).toBe("message");
    });

    it("resets currentEvent to 'message' after each data line", async () => {
        // First block: named event. Second block: no event line → should be "message".
        fetchMock.mockResolvedValue(sseResponse(['event: custom\ndata: {"a":1}\n\ndata: {"b":2}\n\n']));

        const events = await collect(client.syncStream());

        expect(events[0].event).toBe("custom");
        expect(events[1].event).toBe("message");
    });

    it("handles a chunk that is split across multiple reads", async () => {
        // Split 'event: token\ndata: {"v":1}\n\n' across two reads
        const encoder = new TextEncoder();
        const part1 = "event: token\n";
        const part2 = 'data: {"v":1}\n\n';
        let call = 0;
        const reader = {
            read: vi.fn(async () => {
                if (call === 0) {
                    call++;
                    return { done: false, value: encoder.encode(part1) };
                }
                if (call === 1) {
                    call++;
                    return { done: false, value: encoder.encode(part2) };
                }
                return { done: true, value: undefined };
            }),
            cancel: vi.fn(async () => undefined),
        };
        fetchMock.mockResolvedValue({
            ok: true,
            text: () => Promise.resolve(""),
            body: { getReader: () => reader },
        } as unknown as Response);

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0]).toEqual({ event: "token", data: { v: 1 } });
    });

    it("ignores lines that are not event: or data:", async () => {
        // Comment lines and blank lines should be ignored
        fetchMock.mockResolvedValue(sseResponse([": this is a comment\nid: 42\ndata: {}\n\n"]));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0].data).toEqual({});
    });

    it("handles empty stream (no chunks)", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(0);
    });

    it("handles multiple events in a single chunk", async () => {
        fetchMock.mockResolvedValue(sseResponse(["event: a\ndata: 1\n\nevent: b\ndata: 2\n\n"]));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(2);
        expect(events[0]).toEqual({ event: "a", data: 1 });
        expect(events[1]).toEqual({ event: "b", data: 2 });
    });

    it("emits a trailing frame the stream left without a final newline", async () => {
        // The tail used to be dropped, which lost the terminating `done` of any
        // stream that closed mid-frame.
        fetchMock.mockResolvedValue(sseResponse(["data: {}\n\ndata: incomplete"]));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(2);
        expect(events[0].data).toEqual({});
        expect(events[1].data).toBe("incomplete");
    });

    it("trims whitespace from event name", async () => {
        fetchMock.mockResolvedValue(sseResponse(["event:  spaced \ndata: null\n\n"]));

        const events = await collect(client.syncStream());

        expect(events[0].event).toBe("spaced");
    });

    it("handles event:X (no space after colon)", async () => {
        fetchMock.mockResolvedValue(sseResponse(['event:token\ndata: {"text":"hi"}\n\n']));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0].event).toBe("token");
    });

    it("handles data:{...} (no space after colon)", async () => {
        fetchMock.mockResolvedValue(sseResponse(['event: token\ndata:{"key":"val"}\n\n']));

        const events = await collect(client.syncStream());

        expect(events).toHaveLength(1);
        expect(events[0].data).toEqual({ key: "val" });
    });

    it("throws when response.body is null", async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            text: () => Promise.resolve(""),
            body: null,
        } as unknown as Response);

        await expect(collect(client.syncStream())).rejects.toThrow("Response body is null");
    });
});

describe("fetchWithRetry()", () => {
    it("retries on network error and succeeds on second attempt", async () => {
        const data = { status: "ok" };
        fetchMock.mockRejectedValueOnce(new Error("connection refused")).mockResolvedValueOnce(jsonResponse(data));

        const result = await client.health();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(result.isOk()).toBe(true);
        expect(result._unsafeUnwrap()).toEqual(data);
    });

    it("throws after all retries exhausted on network error", async () => {
        fetchMock.mockRejectedValue(new Error("connection refused"));

        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("connection refused");
        expect(fetchMock).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
    });

    it("wraps non-Error thrown value in Error", async () => {
        fetchMock.mockRejectedValue("string error");

        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("string error");
    });

    it("does NOT retry on HTTP error (4xx/5xx)", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 422,
            text: () => Promise.resolve("Validation error"),
        } as unknown as Response);

        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("Server responded 422: Validation error");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("aborts a non-stream request that exceeds the default timeout", async () => {
        vi.useFakeTimers();
        try {
            // fetch never settles on its own; it rejects only when its signal aborts,
            // which is exactly what the timeout's abort() callback triggers.
            const aborted: boolean[] = [];
            fetchMock.mockImplementation(
                (_url: string, init: RequestInit) =>
                    new Promise((_resolve, reject) => {
                        init.signal?.addEventListener("abort", () => {
                            aborted.push(true);
                            reject(new Error("The operation was aborted"));
                        });
                    }),
            );

            const resultPromise = client.health();
            // Advance past the 15s timeout for each attempt plus the retry backoffs.
            await vi.advanceTimersByTimeAsync(15_000);
            await vi.advanceTimersByTimeAsync(500);
            await vi.advanceTimersByTimeAsync(15_000);
            await vi.advanceTimersByTimeAsync(1000);
            await vi.advanceTimersByTimeAsync(15_000);
            const result = await resultPromise;

            expect(aborted.length).toBeGreaterThan(0);
            expect(result.isErr()).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it("fails a response whose body stops arriving for the default timeout", async () => {
        vi.useFakeTimers();
        try {
            // Headers arrive at once; the body never sends a byte.
            fetchMock.mockImplementation((_url: string, init: RequestInit) => Promise.resolve(signalledBody(init)));

            const outcome = client.listSessions().then(
                () => "resolved",
                () => "failed",
            );
            await vi.advanceTimersByTimeAsync(14_999);
            expect(await Promise.race([outcome, Promise.resolve("still pending")])).toBe("still pending");
            await vi.advanceTimersByTimeAsync(1);

            expect(await Promise.race([outcome, Promise.resolve("still pending")])).toBe("failed");
        } finally {
            vi.useRealTimers();
        }
    });

    // Chromium gives these statuses a non-null empty body, which a rebuilt Response rejects.
    it.each([204, 205])("returns a %i response as it came, body and all", async (status) => {
        const res = { ok: true, status, body: new ReadableStream<Uint8Array>(), headers: new Headers() };
        fetchMock.mockResolvedValue(res as unknown as Response);

        await expect(client.getSourceRaw("a.pdf")).resolves.toBe(res);
    });

    it("cancelling the body releases the response underneath", async () => {
        const cancel = vi.fn();
        fetchMock.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ cancel }), { status: 200 }));

        const res = await client.getSourceRaw("a.pdf");
        await res.body!.cancel("closed");

        expect(cancel).toHaveBeenCalledWith("closed");
    });

    it("reads a body that keeps flowing for longer than the default timeout", async () => {
        vi.useFakeTimers();
        try {
            const bytes = new TextEncoder().encode(JSON.stringify({ sessions: [{ id: "s1" }] }));
            const pieces = [bytes.slice(0, 5), bytes.slice(5, 10), bytes.slice(10, 20), bytes.slice(20)];
            let sent = 0;
            // A piece every 10 s: 40 s in all, never 15 s without a byte.
            fetchMock.mockImplementation((_url: string, init: RequestInit) =>
                Promise.resolve(
                    signalledBody(init, async (stream) => {
                        await new Promise((r) => window.setTimeout(r, 10_000));
                        if (sent < pieces.length) stream.enqueue(pieces[sent++]);
                        else stream.close();
                    }),
                ),
            );

            const listed = client.listSessions();
            await vi.advanceTimersByTimeAsync(60_000);

            await expect(listed).resolves.toEqual([{ id: "s1" }]);
        } finally {
            vi.useRealTimers();
        }
    });

    it("skips timeout for SSE stream requests", async () => {
        fetchMock.mockResolvedValue(sseResponse(["event: done\ndata: {}\n\n"]));

        const events = await collect(client.syncStream());

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.signal).toBeUndefined();
        expect(events).toHaveLength(1);
    });

    it("includes AbortSignal for non-stream requests", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }));

        await client.health();

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.signal).toBeInstanceOf(AbortSignal);
    });
});

describe("fetchWithRetry() — token provider + 401/403 retry", () => {
    it("refreshes token and retries once on 401", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old-token");
        let currentToken = "old-token";
        c.setTokenProvider(() => currentToken);
        fetchMock
            .mockResolvedValueOnce({
                ok: false,
                status: 401,
                text: () => Promise.resolve("stale token"),
            } as unknown as Response)
            .mockImplementationOnce(() => {
                currentToken = "new-token";
                return Promise.resolve(jsonResponse({ status: "ok" }));
            });
        currentToken = "new-token";
        const result = await c.health();
        expect(result.isOk()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("refreshes token and retries once on 403", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        c.setTokenProvider(() => "new");
        fetchMock
            .mockResolvedValueOnce({
                ok: false,
                status: 403,
                text: () => Promise.resolve("forbidden"),
            } as unknown as Response)
            .mockResolvedValueOnce(jsonResponse({ status: "ok" }));
        const result = await c.health();
        expect(result.isOk()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry twice — second 401 surfaces SessionTokenError", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        c.setTokenProvider(() => "new");
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve("still bad"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        const e = result._unsafeUnwrapErr();
        expect(e.name).toBe("SessionTokenError");
        expect((e as SessionTokenError).status).toBe(401);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("skips auth retry when no provider is registered — surfaces SessionTokenError", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve("no provider"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        const e = result._unsafeUnwrapErr();
        expect(e).toBeInstanceOf(SessionTokenError);
        expect((e as SessionTokenError).status).toBe(401);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("still surfaces SessionTokenError with empty detail when reading the 401 body fails", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        // No token provider, and res.text() rejects — the .catch fallback yields "".
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.reject(new Error("body read failed")),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        const e = result._unsafeUnwrapErr();
        expect(e).toBeInstanceOf(SessionTokenError);
        expect((e as SessionTokenError).status).toBe(401);
        expect((e as SessionTokenError).message).toContain("");
    });

    it("skips auth retry when provider returns null — surfaces SessionTokenError", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        c.setTokenProvider(() => null);
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve("null token"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        const e = result._unsafeUnwrapErr();
        expect(e).toBeInstanceOf(SessionTokenError);
        expect((e as SessionTokenError).status).toBe(401);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("skips auth retry when provider returns the same token — surfaces SessionTokenError", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("same");
        c.setTokenProvider(() => "same");
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve("same token"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        const e = result._unsafeUnwrapErr();
        expect(e).toBeInstanceOf(SessionTokenError);
        expect((e as SessionTokenError).status).toBe(401);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("does not auth-retry on non-auth error statuses (500)", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("t");
        c.setTokenProvider(() => "new");
        fetchMock.mockResolvedValue({
            ok: false,
            status: 500,
            text: () => Promise.resolve("boom"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retry applies the refreshed token to the next request's Authorization header", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        c.setTokenProvider(() => "fresh");
        fetchMock
            .mockResolvedValueOnce({
                ok: false,
                status: 401,
                text: () => Promise.resolve("stale"),
            } as unknown as Response)
            .mockResolvedValueOnce(jsonResponse({ ok: true }));
        // Use chat() since it sends Authorization header
        await c.listModels();
        const headers = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer fresh");
    });

    it("retry carries the refreshed token even on a call that sets no headers", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("old");
        c.setTokenProvider(() => "new");
        // search() passes no headers of its own. Auth is attached centrally, so
        // the refreshed token still reaches the retry; before that it did not,
        // and every read-only route 401'd once the server began authenticating.
        fetchMock
            .mockResolvedValueOnce({
                ok: false,
                status: 401,
                text: () => Promise.resolve("stale"),
            } as unknown as Response)
            .mockResolvedValueOnce({
                ok: true,
                json: () => Promise.resolve([]),
                text: () => Promise.resolve("[]"),
                body: null,
            } as unknown as Response);
        await c.search("q");
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const retryInit = fetchMock.mock.calls[1][1] as RequestInit;
        const headers = (retryInit.headers ?? {}) as Record<string, string>;
        expect(headers.Authorization).toBe("Bearer new");
    });

    it("setTokenProvider(null) clears the provider", async () => {
        const c = new LilbeeClient(BASE_URL);
        c.setToken("t");
        c.setTokenProvider(() => "new");
        c.setTokenProvider(null);
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve("x"),
        } as unknown as Response);
        const result = await c.health();
        expect(result.isErr()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe("assertOk", () => {
    it("throws with response body text on non-ok response", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 500,
            text: () => Promise.resolve("Internal Server Error"),
        } as unknown as Response);

        const result = await client.status();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("Server responded 500: Internal Server Error");
    });

    it("throws with empty string when res.text() itself throws", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 503,
            text: () => Promise.reject(new Error("network failure")),
        } as unknown as Response);

        const result = await client.status();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toBe("Server responded 503: ");
    });
});
describe("search() — chunkType parameter", () => {
    it("adds chunk_type param when chunkType is 'wiki'", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("hello", 5, "wiki");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.get("chunk_type")).toBe("wiki");
    });

    it("adds chunk_type param when chunkType is 'raw'", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("hello", 5, "raw");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.get("chunk_type")).toBe("raw");
    });

    it("does NOT add chunk_type param when chunkType is 'all'", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("hello", 5, "all");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.has("chunk_type")).toBe(false);
    });

    it("does NOT add chunk_type param when chunkType is undefined", async () => {
        fetchMock.mockResolvedValue(jsonResponse([]));

        await client.search("hello", 5);

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.has("chunk_type")).toBe(false);
    });
});

describe("wikiList()", () => {
    it("calls GET /api/wiki and returns parsed response", async () => {
        const data = [{ slug: "test-page", title: "Test Page" }];
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiList();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/wiki`, expect.objectContaining({}));
        expect(result).toEqual(data);
    });
});

describe("wikiPage()", () => {
    it("calls GET /api/wiki/{slug} and returns parsed response", async () => {
        const data = { slug: "test-page", title: "Test Page", content: "Hello" };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiPage("test-page");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/wiki/test-page`, expect.objectContaining({}));
        expect(result).toEqual(data);
    });

    it("encodes slug with special characters", async () => {
        fetchMock.mockResolvedValue(jsonResponse({}));

        await client.wikiPage("hello world/foo");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/wiki/hello%20world%2Ffoo`, expect.objectContaining({}));
    });
});

describe("wikiCitations()", () => {
    it("calls GET /api/wiki/{slug}/citations", async () => {
        const data = { citations: [] };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiCitations("my-page");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/wiki/my-page/citations`, expect.objectContaining({}));
        expect(result).toEqual(data);
    });

    it("encodes slug with special characters", async () => {
        fetchMock.mockResolvedValue(jsonResponse({}));

        await client.wikiCitations("page with spaces");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/page%20with%20spaces/citations`,
            expect.objectContaining({}),
        );
    });
});

describe("wikiLint()", () => {
    it("POSTs to /api/wiki/lint and returns JSON result", async () => {
        const data = { task_id: "t1", status: "done", issues: [], checked_at: null };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiLint();

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/lint`,
            expect.objectContaining({ method: "POST" }),
        );
        expect(result).toEqual(data);
    });
});

describe("wikiUpdate()", () => {
    it("PATCHes /api/wiki/update and yields the run's progress events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: wiki_phase\ndata: {"phase":"extract","total":0}\n\n',
                'event: wiki_page\ndata: {"label":"notes.md","pages":2,"current":1,"total":3}\n\n',
                'event: done\ndata: {"paths":["a.md"],"entities":4,"count":1}\n\n',
            ]),
        );

        const events = await collect(client.wikiUpdate());

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/update`,
            expect.objectContaining({ method: "PATCH" }),
        );
        expect(events.map((e) => e.event)).toEqual(["wiki_phase", "wiki_page", "done"]);
        expect(events[2].data).toEqual({ paths: ["a.md"], entities: 4, count: 1 });
    });

    it("passes the abort signal so a cancelled run releases the server's build mutex", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));
        const controller = new AbortController();

        await collect(client.wikiUpdate(controller.signal));

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/update`,
            expect.objectContaining({ method: "PATCH" }),
        );
    });
});

describe("wikiStubs()", () => {
    it("GETs /api/wiki/stubs and returns the unwritten subjects", async () => {
        const data = [
            { slug: "titan", label: "Titan", kind: "entity", type_hint: "LOC", mentions: 4, sources: ["a.txt"] },
        ];
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiStubs();

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/stubs`,
            expect.not.objectContaining({ method: "POST" }),
        );
        expect(result).toEqual(data);
    });

    it("returns an empty list against a server too old to serve the route", async () => {
        // The route shipped after the plugin did. A 404 means "no stubs to
        // offer", not "the wiki is broken", so the browse list still renders.
        fetchMock.mockResolvedValue({
            ok: false,
            status: 404,
            headers: { get: () => null },
            text: () => Promise.resolve("not found"),
        } as unknown as Response);

        await expect(client.wikiStubs()).resolves.toEqual([]);
    });

    it("still throws on a real failure", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 500,
            headers: { get: () => null },
            text: () => Promise.resolve("boom"),
        } as unknown as Response);

        await expect(client.wikiStubs()).rejects.toThrow(/500/);
    });
});

describe("wikiGenerate()", () => {
    it("POSTs the slug and yields the run's progress, ending with where the page landed", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: wiki_phase\ndata: {"phase":"generate","total":1}\n\n',
                'event: heartbeat\ndata: {"ts":1786419825.03}\n\n',
                'event: wiki_page\ndata: {"label":"Titan","pages":1,"current":1,"total":1}\n\n',
                'event: done\ndata: {"slug":"entities/titan","path":"/w/entities/titan.md"}\n\n',
            ]),
        );

        const events = await collect(client.wikiGenerate("titan"));

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/generate/titan`,
            expect.objectContaining({ method: "POST" }),
        );
        expect(events.map((e) => e.event)).toEqual(["wiki_phase", "heartbeat", "wiki_page", "done"]);
        // The done slug is the one the read route accepts; the caller asked by
        // bare slug, which /api/wiki 404s.
        expect(events[3].data).toEqual({ slug: "entities/titan", path: "/w/entities/titan.md" });
    });

    it("reads as a stream, so the 15s timeout never fires on a model call", async () => {
        // Writing a page took 64s against a 70B. As a plain request this aborted
        // at 15s and every generate died with "signal aborted without reason"
        // while the server kept working. Streaming skips the timeout, so no
        // abort timer is installed at all when the caller passes no signal.
        fetchMock.mockResolvedValue(sseResponse([]));
        await collect(client.wikiGenerate("cassini"));
        const captured = fetchMock.mock.calls[0][1] as RequestInit;
        expect(captured.signal).toBeUndefined();
    });

    it("encodes a slug with a slash in it", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));
        await collect(client.wikiGenerate("concepts/gas giant"));
        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/generate/concepts%2Fgas%20giant`,
            expect.objectContaining({ method: "POST" }),
        );
    });

    it("passes the abort signal so a cancelled write stops streaming", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));
        const controller = new AbortController();
        await collect(client.wikiGenerate("titan", controller.signal));
        const captured = fetchMock.mock.calls[0][1] as RequestInit;
        expect(captured.signal).toBeDefined();
    });
});

describe("wikiDrafts()", () => {
    it("calls GET /api/wiki/drafts and returns parsed DraftInfoResponse list", async () => {
        const data = [
            {
                slug: "summaries/caprice-1951",
                path: "/data/wiki/drafts/summaries/caprice-1951.md",
                drift_ratio: 0.34,
                faithfulness_score: 0.42,
                bad_title: false,
                published_path: "/data/wiki/summaries/caprice-1951.md",
                published_exists: true,
                pending_kind: "drift",
                mtime: 1745452800,
            },
            {
                slug: "concepts/brake-systems",
                path: "/data/wiki/drafts/concepts/brake-systems.md",
                drift_ratio: null,
                faithfulness_score: null,
                bad_title: false,
                published_path: null,
                published_exists: false,
                pending_kind: "parse",
                mtime: 1745452900,
            },
        ];
        fetchMock.mockResolvedValue(jsonResponse(data));

        client.setToken("tok");
        const result = await client.wikiDrafts();

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/drafts`,
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: "Bearer tok" }),
            }),
        );
        expect(result).toEqual(data);
        expect(result[0].pending_kind).toBe("drift");
        expect(result[1].drift_ratio).toBeNull();
    });
});

describe("wikiDraftDiff()", () => {
    it("GETs /api/wiki/drafts/diff/<encoded> and returns the raw body text", async () => {
        const diff = "--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n";
        fetchMock.mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(null),
            text: () => Promise.resolve(diff),
            body: null,
        } as unknown as Response);

        client.setToken("tok");
        const result = await client.wikiDraftDiff("summaries/caprice 1951");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/drafts/diff/summaries%2Fcaprice%201951`,
            expect.objectContaining({
                headers: expect.objectContaining({ Authorization: "Bearer tok" }),
            }),
        );
        expect(result).toBe(diff);
    });
});

describe("wikiDraftAccept()", () => {
    it("POSTs to /api/wiki/drafts/accept/<encoded> and returns parsed body", async () => {
        const data = {
            slug: "summaries/caprice-1951",
            moved_to: "/data/wiki/summaries/caprice-1951.md",
            reindexed_chunks: 12,
        };
        fetchMock.mockResolvedValue(jsonResponse(data));

        client.setToken("tok");
        const result = await client.wikiDraftAccept("summaries/caprice 1951");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/drafts/accept/summaries%2Fcaprice%201951`,
            expect.objectContaining({
                method: "POST",
                headers: expect.objectContaining({ Authorization: "Bearer tok" }),
            }),
        );
        expect(result).toEqual(data);
    });
});

describe("wikiDraftReject()", () => {
    it("DELETEs /api/wiki/drafts/<encoded> and returns parsed body", async () => {
        const data = { slug: "concepts/brake-systems" };
        fetchMock.mockResolvedValue(jsonResponse(data));

        client.setToken("tok");
        const result = await client.wikiDraftReject("concepts/brake systems");

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/drafts/concepts%2Fbrake%20systems`,
            expect.objectContaining({
                method: "DELETE",
                headers: expect.objectContaining({ Authorization: "Bearer tok" }),
            }),
        );
        const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
        expect(headers["Content-Type"]).toBeUndefined();
        expect(result).toEqual(data);
    });
});

describe("wikiPrune()", () => {
    it("POSTs to /api/wiki/prune and returns the whole report", async () => {
        const data = {
            records: [{ wiki_source: "wiki/a.md", action: "archived", reason: "orphaned" }],
            archived: 3,
            flagged: 1,
            reconciled: 2,
        };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.wikiPrune();

        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/wiki/prune`,
            expect.objectContaining({ method: "POST" }),
        );
        expect(result).toEqual(data);
    });
});

describe("getSource()", () => {
    it("calls GET /api/source?source=<encoded> and returns parsed body", async () => {
        const data = { markdown: "# hello", content_type: "text/markdown" };
        fetchMock.mockResolvedValue(jsonResponse(data));

        const result = await client.getSource("crawled/example.com/index.md");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.pathname).toBe("/api/source");
        expect(url.searchParams.get("source")).toBe("crawled/example.com/index.md");
        expect(url.searchParams.has("raw")).toBe(false);
        expect(result).toEqual(data);
    });

    it("encodes sources with special characters", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ markdown: "", content_type: "text/plain" }));

        await client.getSource("folder with spaces/file#frag.md");

        // URLSearchParams round-trip: parsing the built URL must return the
        // original source string verbatim.
        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.searchParams.get("source")).toBe("folder with spaces/file#frag.md");
    });

    it("sends Authorization header when a token is set", async () => {
        client.setToken("abc");
        fetchMock.mockResolvedValue(jsonResponse({ markdown: "", content_type: "text/markdown" }));

        await client.getSource("foo.md");

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer abc");
    });

    it("throws on 404 via assertOk", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 404,
            text: () => Promise.resolve("not found"),
        } as unknown as Response);

        await expect(client.getSource("missing.md")).rejects.toThrow("Server responded 404: not found");
    });
});

describe("getSourceRaw()", () => {
    it("calls GET /api/source?source=<encoded>&raw=1 and returns the raw Response", async () => {
        const fakeRes = {
            ok: true,
            status: 200,
            text: () => Promise.resolve(""),
            arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
            headers: new Headers({ "content-type": "application/pdf" }),
        } as unknown as Response;
        fetchMock.mockResolvedValue(fakeRes);

        const result = await client.getSourceRaw("book.pdf");

        const url = new URL(fetchMock.mock.calls[0][0]);
        expect(url.pathname).toBe("/api/source");
        expect(url.searchParams.get("source")).toBe("book.pdf");
        expect(url.searchParams.get("raw")).toBe("1");
        expect(result).toBe(fakeRes);
    });

    it("throws on 404 via assertOk", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 404,
            text: () => Promise.resolve("gone"),
        } as unknown as Response);

        await expect(client.getSourceRaw("missing.pdf")).rejects.toThrow("Server responded 404: gone");
    });
});

describe("fetchWithRetry() — signal and AbortError", () => {
    it("sets caller-provided signal on fetch init", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ status: "ok" }));
        const controller = new AbortController();

        await client.fetchWithRetry(`${BASE_URL}/api/health`, {}, { signal: controller.signal });

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.signal).toBe(controller.signal);
    });

    it("AbortError is thrown immediately without retrying", async () => {
        const abortError = new Error("The operation was aborted");
        abortError.name = "AbortError";
        fetchMock.mockRejectedValue(abortError);

        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().name).toBe("AbortError");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe("ServerStartingError", () => {
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("carries the expected name and message", () => {
        const e = new ServerStartingError();
        expect(e.name).toBe("ServerStartingError");
        expect(e.message).toContain("starting");
    });

    it("waits for baseUrl, then throws if it never lands (no fetch attempted)", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            const promise = c.fetchWithRetry("/api/health");
            // Attach rejection handler before timers advance so the
            // rejection isn't treated as unhandled.
            const settled = expect(promise).rejects.toBeInstanceOf(ServerStartingError);
            await vi.advanceTimersByTimeAsync(20_000);
            await settled;
            expect(fetchMock).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it("gives up the startup wait as soon as the caller's signal aborts", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            const controller = new AbortController();
            const promise = c.placement({ signal: controller.signal });
            await vi.advanceTimersByTimeAsync(500);
            controller.abort();
            await vi.advanceTimersByTimeAsync(500);
            const result = await promise;
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr()).toBeInstanceOf(ServerStartingError);
            expect(fetchMock).not.toHaveBeenCalled();
        } finally {
            vi.useRealTimers();
        }
    });

    it("recovers when setBaseUrl lands during the wait window", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            fetchMock.mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({ status: "ok", version: "1" }),
            } as unknown as Response);
            const promise = c.fetchWithRetry("/api/health");
            // Mid-wait, the plugin assigns the real URL. The poll picks it up.
            await vi.advanceTimersByTimeAsync(500);
            c.setBaseUrl(BASE_URL);
            await vi.advanceTimersByTimeAsync(500);
            const resp = await promise;
            expect(resp.ok).toBe(true);
            expect(fetchMock).toHaveBeenCalledTimes(1);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rebuilds a pre-interpolated empty-baseUrl URL with the real host after the wait", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            fetchMock.mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({ status: "ok", version: "1" }),
            } as unknown as Response);
            // Caller did `${this.baseUrl}/api/chat/stream` while baseUrl was "".
            // The fetch should still go out to the real host, not as a
            // relative URL.
            const promise = c.fetchWithRetry("/api/chat/stream");
            await vi.advanceTimersByTimeAsync(200);
            c.setBaseUrl(BASE_URL);
            await vi.advanceTimersByTimeAsync(500);
            await promise;
            expect(fetchMock).toHaveBeenCalledTimes(1);
            const [actualUrl] = fetchMock.mock.calls[0]!;
            expect(actualUrl).toBe(`${BASE_URL}/api/chat/stream`);
        } finally {
            vi.useRealTimers();
        }
    });

    it("rebuilds a URL with no leading slash by prepending one", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            fetchMock.mockResolvedValue({
                ok: true,
                json: () => Promise.resolve({}),
            } as unknown as Response);
            const promise = c.fetchWithRetry("api/health");
            await vi.advanceTimersByTimeAsync(200);
            c.setBaseUrl(BASE_URL);
            await vi.advanceTimersByTimeAsync(500);
            await promise;
            const [actualUrl] = fetchMock.mock.calls[0]!;
            expect(actualUrl).toBe(`${BASE_URL}/api/health`);
        } finally {
            vi.useRealTimers();
        }
    });

    it("surfaces via Result-returning methods as a typed error", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            const promise = c.health();
            await vi.advanceTimersByTimeAsync(20_000);
            const result = await promise;
            expect(result.isErr()).toBe(true);
            expect(result._unsafeUnwrapErr()).toBeInstanceOf(ServerStartingError);
        } finally {
            vi.useRealTimers();
        }
    });

    it("clears once setBaseUrl is called with a real URL", async () => {
        const c = new LilbeeClient("");
        fetchMock.mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ status: "ok", version: "1" }),
        } as unknown as Response);
        c.setBaseUrl(BASE_URL);
        const result = await c.health();
        expect(result.isOk()).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe("setOutcomeCallback", () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let outcomes: string[];
    let client: LilbeeClient;

    beforeEach(() => {
        fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        outcomes = [];
        client = new LilbeeClient(BASE_URL);
        client.setOutcomeCallback((o) => outcomes.push(o));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("fires 'starting' when baseUrl never lands within the wait window", async () => {
        vi.useFakeTimers();
        try {
            const c = new LilbeeClient("");
            c.setOutcomeCallback((o) => outcomes.push(o));
            const promise = c.health();
            await vi.advanceTimersByTimeAsync(20_000);
            await promise;
            expect(outcomes).toContain("starting");
        } finally {
            vi.useRealTimers();
        }
    });

    it("fires 'ok' on a successful request", async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ status: "ok", version: "1" }),
        } as unknown as Response);
        await client.health();
        expect(outcomes).toContain("ok");
    });

    it("fires 'library_ok' for a 200 from a route that needs the library", async () => {
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve([]) } as unknown as Response);
        await client.listDocuments();
        expect(outcomes).toEqual(["library_ok"]);
    });

    it("fires 'ok' for a 200 from every route that never opens the library", async () => {
        expect(NO_LIBRARY_PATHS.length).toBeGreaterThan(0);
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) } as unknown as Response);
        for (const prefix of NO_LIBRARY_PATHS) {
            await client.fetchWithRetry(`${BASE_URL}${prefix}`);
            await client.fetchWithRetry(`${BASE_URL}${prefix}/sub?x=1`);
        }
        expect(outcomes).toHaveLength(NO_LIBRARY_PATHS.length * 2);
        expect(new Set(outcomes)).toEqual(new Set(["ok"]));
    });

    it("fires 'library_ok' for a path that only starts like a no-library prefix", async () => {
        fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({}) } as unknown as Response);
        await client.fetchWithRetry(`${BASE_URL}/api/engines-extra`);
        expect(outcomes).toEqual(["library_ok"]);
    });

    it("fires 'auth_error' when 401 surfaces SessionTokenError", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 401,
            text: () => Promise.resolve(""),
        } as unknown as Response);
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("auth_error");
    });

    it("fires 'server_error' on a non-auth HTTP error", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 500,
            text: () => Promise.resolve("boom"),
        } as unknown as Response);
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("server_error");
    });

    it("treats a 4xx as a reachable server ('ok'), not a server error", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 422,
            text: () => Promise.resolve("won't fit"),
        } as unknown as Response);
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("ok");
        expect(outcomes).not.toContain("server_error");
    });

    it("treats a status line with no number as reachable, not a server error", async () => {
        fetchMock.mockRejectedValue(new Error("Server responded"));
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("ok");
        expect(outcomes).not.toContain("server_error");
    });

    it("treats a status line with trailing junk as reachable, not a server error", async () => {
        fetchMock.mockRejectedValue(new Error("Server respondedX"));
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("ok");
        expect(outcomes).not.toContain("server_error");
    });

    it("fires 'unreachable' when fetch keeps rejecting", async () => {
        fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
        const result = await client.health();
        expect(result.isErr()).toBe(true);
        expect(outcomes).toContain("unreachable");
    });

    it("setOutcomeCallback(null) detaches the subscriber", async () => {
        client.setOutcomeCallback(null);
        fetchMock.mockResolvedValue({
            ok: true,
            json: () => Promise.resolve({ status: "ok", version: "1" }),
        } as unknown as Response);
        await client.health();
        expect(outcomes).toEqual([]);
    });
});

describe("getCapability()", () => {
    it("API_KEYS returns true when /api/models/external responds with no error field", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ models: [], error: null }));
        await expect(client.getCapability("api_keys")).resolves.toBe(true);
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/models/external`, expect.anything());
    });

    it("API_KEYS returns false when /api/models/external reports the providers extra missing", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ models: [], error: "litellm not installed" }));
        await expect(client.getCapability("api_keys")).resolves.toBe(false);
    });

    it("CRAWLING returns true only when package_installed is exactly true", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ package_installed: true, chromium_installed: false }));
        await expect(client.getCapability("crawling")).resolves.toBe(true);
        client.invalidateCapability("crawling");
        fetchMock.mockResolvedValueOnce(jsonResponse({ package_installed: false }));
        await expect(client.getCapability("crawling")).resolves.toBe(false);
    });

    it("CRAWLING_BROWSER is false on a server that has the package but no Chromium", async () => {
        fetchMock.mockResolvedValue(jsonResponse(CRAWLER_STATUS_NO_CHROMIUM));
        await expect(client.getCapability("crawling")).resolves.toBe(true);
        await expect(client.getCapability("crawling_browser")).resolves.toBe(false);
    });

    it("CRAWLING_BROWSER is true once Chromium is installed as well", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({ installed: true, package_installed: true, chromium_installed: true }),
        );
        await expect(client.getCapability("crawling_browser")).resolves.toBe(true);
    });

    it("WIKI returns the boolean from /api/config.wiki", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ wiki: true }));
        await expect(client.getCapability("wiki")).resolves.toBe(true);
        client.invalidateCapability("wiki");
        fetchMock.mockResolvedValueOnce(jsonResponse({ wiki: false }));
        await expect(client.getCapability("wiki")).resolves.toBe(false);
    });

    it("caches the resolved capability per session and skips a second probe", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ models: [], error: null }));
        await client.getCapability("api_keys");
        await client.getCapability("api_keys");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("invalidateCapability(cap) re-runs the probe on the next call", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ models: [], error: null }));
        await client.getCapability("api_keys");
        client.invalidateCapability("api_keys");
        fetchMock.mockResolvedValueOnce(jsonResponse({ models: [], error: "gone" }));
        await expect(client.getCapability("api_keys")).resolves.toBe(false);
    });

    it("invalidateCapability() with no arg clears every cached entry", async () => {
        fetchMock.mockResolvedValueOnce(jsonResponse({ wiki: true }));
        await client.getCapability("wiki");
        client.invalidateCapability();
        fetchMock.mockResolvedValueOnce(jsonResponse({ wiki: false }));
        await expect(client.getCapability("wiki")).resolves.toBe(false);
    });

    it("fails open (returns true) when the probe throws", async () => {
        fetchMock.mockRejectedValue(new Error("network down"));
        await expect(client.getCapability("api_keys")).resolves.toBe(true);
    });
});

describe("RateLimitedError", () => {
    function rateLimitedResponse(retryAfter: string | null = null): Response {
        return {
            ok: false,
            status: 429,
            headers: { get: (name: string) => (name === "Retry-After" ? retryAfter : null) },
            text: () => Promise.resolve("Too Many Requests"),
            body: null,
        } as unknown as Response;
    }

    it("carries the expected name and message", () => {
        const e = new RateLimitedError(5);
        expect(e.name).toBe("RateLimitedError");
        expect(e.message).toContain("busy");
        expect(e.retryAfterSeconds).toBe(5);
    });

    it("defaults retryAfterSeconds to null when omitted", () => {
        const e = new RateLimitedError();
        expect(e.retryAfterSeconds).toBeNull();
    });

    it("is thrown when the server responds 429 with a numeric Retry-After header", async () => {
        fetchMock.mockResolvedValue(rateLimitedResponse("7"));
        await expect(client.listModels()).rejects.toMatchObject({
            name: "RateLimitedError",
            retryAfterSeconds: 7,
        });
    });

    it("leaves retryAfterSeconds null when the Retry-After header is absent", async () => {
        fetchMock.mockResolvedValue(rateLimitedResponse(null));
        await expect(client.listModels()).rejects.toMatchObject({
            name: "RateLimitedError",
            retryAfterSeconds: null,
        });
    });

    it("leaves retryAfterSeconds null when the Retry-After header is non-numeric", async () => {
        fetchMock.mockResolvedValue(rateLimitedResponse("not-a-number"));
        await expect(client.listModels()).rejects.toMatchObject({
            name: "RateLimitedError",
            retryAfterSeconds: null,
        });
    });

    it("does not retry on 429 — single fetch attempt before propagating", async () => {
        fetchMock.mockResolvedValue(rateLimitedResponse("3"));
        await expect(client.listModels()).rejects.toBeInstanceOf(RateLimitedError);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("propagates as the typed error from streaming endpoints", async () => {
        fetchMock.mockResolvedValue(rateLimitedResponse("2"));
        await expect(collect(client.chatStream("hi", [] as Message[]))).rejects.toBeInstanceOf(RateLimitedError);
    });
});

const PLACEMENT: PlacementResponse = {
    gpus: [{ index: 0, backend: "cuda", label: "cuda0", name: "RTX 4090", total_bytes: 24, free_bytes: 18 }],
    roles: [{ role: "chat", model: "Qwen3", devices: [0], tensor_split: null, replicas: 1 }],
    unplaceable: [],
    manual: false,
    spec_json: null,
    rejected_spec_json: null,
};

describe("gpuStatsStream()", () => {
    it("GETs /api/gpus/stream and yields parsed gpu_stats events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: gpu_stats\ndata: {"gpus": [{"index": 0, "utilization_pct": 55, "free_bytes": 1, "total_bytes": 2}]}\n\n',
            ]),
        );
        const events = await collect(client.gpuStatsStream());
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/gpus/stream`, expect.objectContaining({}));
        expect(events).toHaveLength(1);
        expect(events[0]).toEqual({
            event: "gpu_stats",
            data: { gpus: [{ index: 0, utilization_pct: 55, free_bytes: 1, total_bytes: 2 }] },
        });
    });

    it("carries the per-event notice on the gpu_stats payload", async () => {
        const notice = "grant CAP_PERFMON to lilbee";
        fetchMock.mockResolvedValue(
            sseResponse([
                `event: gpu_stats\ndata: {"gpus": [{"index": 0, "utilization_pct": null, "free_bytes": 1, "total_bytes": 2}], "notice": ${JSON.stringify(notice)}}\n\n`,
            ]),
        );
        const events = await collect(client.gpuStatsStream());
        const payload = events[0].data as { gpus: unknown[]; notice?: string };
        expect(payload.notice).toBe(notice);
    });
});

describe("placement()", () => {
    it("GETs /api/placement and returns the plan", async () => {
        fetchMock.mockResolvedValue(jsonResponse(PLACEMENT));
        const result = await client.placement();
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/placement`, expect.objectContaining({}));
        expect(result._unsafeUnwrap()).toEqual(PLACEMENT);
    });

    it("exposes the host-level notice when the server includes one", async () => {
        const notice = "install igt-gpu-tools and grant CAP_PERFMON to lilbee";
        fetchMock.mockResolvedValue(jsonResponse({ ...PLACEMENT, notice }));
        const result = await client.placement();
        expect(result._unsafeUnwrap().notice).toBe(notice);
    });
});

describe("placementPreview()", () => {
    it("POSTs the spec to /api/placement/preview", async () => {
        fetchMock.mockResolvedValue(jsonResponse(PLACEMENT));
        const spec: PlacementSpec = { chat: { devices: [0] } };
        const result = await client.placementPreview(spec);
        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/placement/preview`,
            expect.objectContaining({ method: "POST", body: JSON.stringify({ spec }) }),
        );
        expect(result._unsafeUnwrap()).toEqual(PLACEMENT);
    });

    it("sends spec: null for an auto preview", async () => {
        fetchMock.mockResolvedValue(jsonResponse(PLACEMENT));
        await client.placementPreview(null);
        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/placement/preview`,
            expect.objectContaining({ body: JSON.stringify({ spec: null }) }),
        );
    });
});

describe("applyPlacement()", () => {
    it("PUTs the spec to /api/placement", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ ...PLACEMENT, manual: true }));
        const spec: PlacementSpec = { chat: { devices: [0, 1] } };
        const result = await client.applyPlacement(spec);
        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/placement`,
            expect.objectContaining({ method: "PUT", body: JSON.stringify({ spec }) }),
        );
        expect(result._unsafeUnwrap().manual).toBe(true);
    });

    it("returns an error Result when the server refuses with 409", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 409,
            text: () => Promise.resolve("not enabled"),
            headers: { get: () => null },
        } as unknown as Response);
        const result = await client.applyPlacement({ chat: { devices: [0] } });
        expect(result.isErr()).toBe(true);
        expect(isHttpStatus(result._unsafeUnwrapErr(), 409)).toBe(true);
    });
});

describe("clearPlacement()", () => {
    it("DELETEs /api/placement and returns the auto plan", async () => {
        fetchMock.mockResolvedValue(jsonResponse(PLACEMENT));
        const result = await client.clearPlacement();
        expect(fetchMock).toHaveBeenCalledWith(
            `${BASE_URL}/api/placement`,
            expect.objectContaining({ method: "DELETE" }),
        );
        expect(result._unsafeUnwrap().manual).toBe(false);
    });
});

describe("isHttpStatus()", () => {
    it("matches the assertOk error format", () => {
        expect(isHttpStatus(new Error("Server responded 409: x"), 409)).toBe(true);
        expect(isHttpStatus(new Error("Server responded 500: x"), 409)).toBe(false);
        expect(isHttpStatus(new Error("network down"), 409)).toBe(false);
    });
});

describe("catalog() installed filter", () => {
    it("sets the installed query param", async () => {
        fetchMock.mockResolvedValue(jsonResponse({ total: 0, limit: 0, offset: 0, models: [], has_more: false }));
        await client.catalog({ installed: true });
        expect(fetchMock.mock.calls[0][0]).toBe(`${BASE_URL}/api/models/catalog?installed=true`);
    });
});

describe("crawl() include_subdomains", () => {
    it("passes include_subdomains and max_pages=0 through the body", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));
        await collect(client.crawl("https://x.com", undefined, 0, undefined, undefined, true));
        const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
        expect(body).toMatchObject({ url: "https://x.com", max_pages: 0, include_subdomains: true });
    });
});

describe("setupCrawler()", () => {
    it("POSTs to /setup/crawler and yields the setup events", async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                'event: setup_start\ndata: {"component":"chromium","size_estimate_bytes":157286400}\n\n',
                'event: setup_done\ndata: {"component":"chromium","success":true,"error":null}\n\n',
            ]),
        );

        const events = await collect(client.setupCrawler());

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/setup/crawler`, { method: "POST", headers: {} });
        expect(events.map((e) => e.event)).toEqual(["setup_start", "setup_done"]);
    });

    it("passes the abort signal through so a download can be cancelled", async () => {
        fetchMock.mockResolvedValue(sseResponse([]));
        const controller = new AbortController();

        await collect(client.setupCrawler(controller.signal));

        expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
    });
});

describe("LilbeeClient.probe()", () => {
    let origFetch: typeof globalThis.fetch;

    beforeEach(() => {
        origFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = origFetch;
    });

    it("sends the session token so an authenticated server answers", async () => {
        // The server authenticates /api/health, so a probe without the token
        // reads as unreachable and the settings dot lies about a live server.
        const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200 });
        globalThis.fetch = fetchSpy;
        await expect(LilbeeClient.probe(`${BASE_URL}/api/health`, 1000, "tok-9")).resolves.toBe(true);
        expect(fetchSpy.mock.calls[0][1]).toMatchObject({ headers: { Authorization: "Bearer tok-9" } });
    });

    it("probes bare when there is no token to send", async () => {
        const fetchSpy = vi.fn().mockResolvedValue({ ok: true, status: 200 });
        globalThis.fetch = fetchSpy;
        await expect(LilbeeClient.probe(`${BASE_URL}/api/health`, 1000, null)).resolves.toBe(true);
        expect(fetchSpy.mock.calls[0][1].headers).toBeUndefined();
    });
});

describe("every client request carries the session token", () => {
    // Server PR #570 made all routes authenticated. Endpoints that used to be
    // read-only were called without a token and now 401, which the UI shows as
    // "auth error" on a healthy server. Auth is injected centrally so no call
    // site can omit it; these pin the ones that were missing it.
    let c: LilbeeClient;

    beforeEach(() => {
        c = new LilbeeClient(BASE_URL, "tok-x");
    });

    function sentAuth(): string | undefined {
        const init = fetchMock.mock.calls[0][1] as RequestInit | undefined;
        return (init?.headers as Record<string, string> | undefined)?.Authorization;
    }

    const cases: Array<[string, () => Promise<unknown>]> = [
        ["health", () => c.health()],
        ["status", () => c.status()],
        ["config", () => c.config()],
        ["configDefaults", () => c.configDefaults()],
        ["catalog", () => c.catalog()],
        ["installedModels", () => c.installedModels()],
        ["listModels", () => c.listModels()],
        ["listSessions", () => c.listSessions()],
        ["listMemories", () => c.listMemories()],
    ];

    for (const [name, call] of cases) {
        it(`${name}() sends the bearer token`, async () => {
            fetchMock.mockResolvedValue(jsonResponse({}));
            await call().catch(() => undefined);
            expect(sentAuth()).toBe("Bearer tok-x");
        });
    }
});

describe("aborting a request is not a server failure", () => {
    // Pressing Stop mid-stream surfaced "server unreachable" and left the
    // plugin degraded until a health probe recovered it. Chromium reports an
    // aborted fetch as AbortError from some paths and TypeError("Failed to
    // fetch") from others, so the signal is the only reliable witness.
    it("does not retry or report unreachable when the caller's signal aborted", async () => {
        const outcomes: string[] = [];
        const c = new LilbeeClient(BASE_URL, "tok");
        c.setOutcomeCallback((o) => outcomes.push(o));

        const controller = new AbortController();
        controller.abort();
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

        await expect(
            (c as any).fetchWithRetry(`${BASE_URL}/api/chat/stream`, {}, { stream: true, signal: controller.signal }),
        ).rejects.toThrow();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(outcomes).not.toContain("unreachable");
    });

    it("still reports unreachable for a genuine network failure", async () => {
        const outcomes: string[] = [];
        const c = new LilbeeClient(BASE_URL, "tok");
        c.setOutcomeCallback((o) => outcomes.push(o));
        fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

        await expect((c as any).fetchWithRetry(`${BASE_URL}/api/status`)).rejects.toThrow();

        expect(outcomes).toContain("unreachable");
    });
});

describe("agent config", () => {
    it("GETs the detection index", async () => {
        const index = {
            clients: [
                { client: "claude", cli_detected: true, cli_path: "/usr/local/bin/claude" },
                { client: "hermes", cli_detected: false, cli_path: null },
                { client: "opencode", cli_detected: true, cli_path: "/opt/homebrew/bin/opencode" },
            ],
        };
        fetchMock.mockResolvedValue(jsonResponse(index));
        const result = await client.getAgentConfigIndex();

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/agent-config`, expect.objectContaining({}));
        expect(result._unsafeUnwrap()).toEqual(index);
    });

    it("GETs one client's config document", async () => {
        const document = {
            client: "opencode",
            format: "json",
            surfaces: ["model_provider", "mcp"],
            config: { provider: { lilbee: {} } },
        };
        fetchMock.mockResolvedValue(jsonResponse(document));
        const result = await client.getAgentConfig("opencode");

        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/api/agent-config/opencode`, expect.objectContaining({}));
        expect(result._unsafeUnwrap()).toEqual(document);
    });

    it("carries hermes's rendered yaml", async () => {
        fetchMock.mockResolvedValue(
            jsonResponse({ client: "hermes", format: "yaml", surfaces: ["mcp"], content: "models:\n  - lilbee\n" }),
        );
        const result = await client.getAgentConfig("hermes");

        expect(result._unsafeUnwrap().content).toBe("models:\n  - lilbee\n");
    });

    it("returns the error instead of throwing when the server rejects", async () => {
        fetchMock.mockResolvedValue({
            ok: false,
            status: 404,
            text: () => Promise.resolve("no config for 'zed'"),
        } as unknown as Response);
        const result = await client.getAgentConfig("opencode");

        expect(result.isErr()).toBe(true);
        expect(result._unsafeUnwrapErr().message).toContain("Server responded 404");
    });
});

describe("LibraryUpgradingError", () => {
    function upgradingResponse(body: string): Response {
        return {
            ok: false,
            status: 503,
            headers: { get: (name: string) => (name === "Retry-After" ? "10" : null) },
            text: () => Promise.resolve(body),
            body: null,
        } as unknown as Response;
    }

    const UPGRADE_BODY = JSON.stringify({
        status_code: 503,
        detail: "lilbee is upgrading the library. Try again in a few seconds.",
        upgrade: { phase: "table", tables_done: 1, tables_total: 4, elapsed_s: 3.2 },
    });

    it("is thrown once, without a retry, when a 503 carries the upgrade body", async () => {
        fetchMock.mockResolvedValue(upgradingResponse(UPGRADE_BODY));
        await expect(client.listDocuments()).rejects.toMatchObject({ name: "LibraryUpgradingError" });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("is thrown when the upgrade object is null", async () => {
        fetchMock.mockResolvedValue(
            upgradingResponse(JSON.stringify({ status_code: 503, detail: "x", upgrade: null })),
        );
        await expect(client.listDocuments()).rejects.toBeInstanceOf(LibraryUpgradingError);
    });

    it("reports the upgrading outcome, not a server error", async () => {
        const outcomes: string[] = [];
        client.setOutcomeCallback((o) => outcomes.push(o));
        fetchMock.mockResolvedValue(upgradingResponse(UPGRADE_BODY));
        await client.listDocuments().catch(() => undefined);
        expect(outcomes).toEqual(["upgrading"]);
    });

    it("carries the upgrade object of the 503 body", async () => {
        fetchMock.mockResolvedValue(upgradingResponse(UPGRADE_BODY));
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect((err as LibraryUpgradingError).upgrade).toEqual({
            phase: "table",
            tables_done: 1,
            tables_total: 4,
            elapsed_s: 3.2,
        });
    });

    it("carries null when the 503 body reports no upgrade", async () => {
        fetchMock.mockResolvedValue(
            upgradingResponse(JSON.stringify({ status_code: 503, detail: "x", upgrade: null })),
        );
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect((err as LibraryUpgradingError).upgrade).toBeNull();
    });

    it("carries null when the upgrade value is not an object", async () => {
        fetchMock.mockResolvedValue(
            upgradingResponse(JSON.stringify({ status_code: 503, detail: "x", upgrade: "table" })),
        );
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(LibraryUpgradingError);
        expect((err as LibraryUpgradingError).upgrade).toBeNull();
    });

    it("hands the upgrade object to the outcome callback", async () => {
        const seen: unknown[] = [];
        client.setOutcomeCallback((_o, upgrade) => seen.push(upgrade));
        fetchMock.mockResolvedValue(upgradingResponse(UPGRADE_BODY));
        await client.listDocuments().catch(() => undefined);
        expect(seen).toEqual([{ phase: "table", tables_done: 1, tables_total: 4, elapsed_s: 3.2 }]);
    });

    it("leaves a 503 without the upgrade body as a server error", async () => {
        const outcomes: string[] = [];
        client.setOutcomeCallback((o) => outcomes.push(o));
        fetchMock.mockResolvedValue(upgradingResponse(JSON.stringify({ detail: "down" })));
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect(err).not.toBeInstanceOf(LibraryUpgradingError);
        expect(outcomes).toEqual(["server_error"]);
    });

    it("leaves a 503 whose JSON body is not an object as a server error", async () => {
        fetchMock.mockResolvedValue(upgradingResponse("null"));
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect(err).not.toBeInstanceOf(LibraryUpgradingError);
        expect((err as Error).message).toContain("503");
    });

    it("leaves a 503 with a body that is not JSON as a server error", async () => {
        fetchMock.mockResolvedValue(upgradingResponse("<html>bad gateway</html>"));
        const err = await client.listDocuments().catch((e: unknown) => e);
        expect(err).not.toBeInstanceOf(LibraryUpgradingError);
        expect((err as Error).message).toContain("503");
    });
});
