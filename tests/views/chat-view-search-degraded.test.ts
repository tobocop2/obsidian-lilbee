// The chat view shows the server's search_degraded stream event as one banner above that turn's answer.
// The oracle is the server's wire shape written as literals: {"warnings": [{"code", "message", "remedy"}]}.
import { vi, describe, it, expect, beforeEach } from "vitest";

if (typeof globalThis.requestAnimationFrame === "undefined") {
    (globalThis as any).requestAnimationFrame = (cb: FrameRequestCallback): number => {
        void Promise.resolve().then(() => cb(0));
        return 0;
    };
}
if (typeof globalThis.document === "undefined") {
    (globalThis as any).document = { addEventListener: () => {}, removeEventListener: () => {} };
}
if (typeof (globalThis as any).activeDocument === "undefined") {
    (globalThis as any).activeDocument = (globalThis as any).document;
}

import { Notice, WorkspaceLeaf, Menu } from "../__mocks__/obsidian";
import type { MockElement } from "../__mocks__/obsidian";
import { ChatView, extractDegradedWarnings } from "../../src/views/chat-view";
import { ok } from "../../src/result";
import type LilbeePlugin from "../../src/main";
import { SSE_EVENT, TASK_TYPE } from "../../src/types";
import type { SSEEvent } from "../../src/types";
import { TaskQueue } from "../../src/task-queue";

vi.mock("../../src/views/confirm-pull-modal", () => ({
    ConfirmPullModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn(), result: Promise.resolve(true), close: vi.fn() };
    }),
}));
vi.mock("../../src/views/crawl-modal", () => ({
    CrawlModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn(), result: Promise.resolve(true), close: vi.fn() };
    }),
}));
vi.mock("../../src/views/catalog-modal", () => ({
    CatalogModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));
vi.mock("../../src/views/confirm-modal", () => ({
    ConfirmModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn(), result: Promise.resolve(true), close: vi.fn() };
    }),
}));
vi.mock("../../src/views/sessions-modal", () => ({
    SessionsModal: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));
vi.mock("../../src/views/setup-wizard", () => ({
    SetupWizard: vi.fn().mockImplementation(function () {
        return { open: vi.fn() };
    }),
}));

const SESSION = {
    meta: {
        id: "s1",
        title: "Untitled chat",
        created_at: "2026-07-16T00:00:00Z",
        updated_at: "2026-07-16T00:00:00Z",
        model_ref: "llama3",
        scope: "both",
        message_count: 0,
        origin: "http",
    },
    messages: [],
    summary: "",
};

function makePlugin(): LilbeePlugin {
    const taskQueue = new TaskQueue();
    return {
        healthWarnings: [],
        api: {
            chatStream: vi.fn(),
            installedModels: vi.fn().mockResolvedValue({ models: [{ name: "llama3", source: "native" }] }),
            catalog: vi.fn().mockResolvedValue(ok({ total: 0, limit: 50, offset: 0, models: [], has_more: false })),
            config: vi.fn().mockResolvedValue({ chat_model: "llama3", embedding_model: "nomic-embed-text" }),
            listSessions: vi.fn().mockResolvedValue([]),
            getSession: vi.fn(),
            createSession: vi.fn().mockResolvedValue(SESSION),
            appendSessionMessage: vi.fn().mockResolvedValue(SESSION),
            renameSession: vi.fn().mockResolvedValue({ id: "s1", title: "t" }),
            deleteSession: vi.fn().mockResolvedValue({ id: "s1", deleted: true }),
            forkSession: vi.fn(),
            getSessionMarkdown: vi.fn(),
        },
        settings: { wikiEnabled: true, searchChunkType: "all" as const },
        activeModel: "llama3",
        fetchActiveModel: vi.fn(),
        refreshSettingsTab: vi.fn(),
        saveSettings: vi.fn().mockResolvedValue(undefined),
        cancelSync: vi.fn(),
        triggerSync: vi.fn().mockResolvedValue(undefined),
        notifyChatStart: vi.fn(),
        notifyChatEnd: vi.fn(),
        assertFleetReady: vi.fn().mockReturnValue(true),
        serverSupportsSessions: vi.fn().mockReturnValue(true),
        serverSupportsSessionFork: vi.fn().mockReturnValue(true),
        serverSupportsSessionExport: vi.fn().mockReturnValue(false),
        chooseChatExportPath: vi.fn().mockResolvedValue(null),
        refreshMemoryViews: vi.fn(),
        taskQueue,
        enqueuePull: vi.fn((name: string) => taskQueue.enqueue(name, TASK_TYPE.PULL)),
        app: {
            vault: {
                getAbstractFileByPath: vi.fn().mockReturnValue(null),
                createFolder: vi.fn().mockResolvedValue(undefined),
                create: vi.fn().mockResolvedValue(undefined),
            },
        },
    } as unknown as LilbeePlugin;
}

function makeStream(events: SSEEvent[]): { mockFn: ReturnType<typeof vi.fn>; done: Promise<void> } {
    let resolveStream!: () => void;
    const done = new Promise<void>((r) => {
        resolveStream = r;
    });
    const mockFn = vi.fn().mockReturnValue(
        (async function* () {
            try {
                for (const e of events) yield e;
            } finally {
                resolveStream();
            }
        })(),
    );
    return { mockFn, done };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function openChat(plugin: LilbeePlugin) {
    const view = new ChatView(new WorkspaceLeaf(), plugin);
    await view.onOpen();
    const container = view.containerEl.children[1] as unknown as MockElement;
    return { view, container, messagesEl: container.find("lilbee-chat-messages")! };
}

async function ask(plugin: LilbeePlugin, container: MockElement, text: string, events: SSEEvent[]) {
    const { mockFn, done } = makeStream(events);
    plugin.api.chatStream = mockFn;
    container.find("lilbee-chat-textarea")!.value = text;
    container.find("lilbee-chat-send")!.trigger("click");
    await done;
    await tick();
    await tick();
}

const HYDE = {
    code: "hyde_blend_failed",
    message: "HyDE search failed: results do not include its hypothetical-answer matches.",
    remedy: "Search again, or turn off the hyde setting.",
};
const RERANK = {
    code: "rerank_failed",
    message: "Reranking failed: results keep their first-pass order.",
    remedy: "Check the reranker model with lilbee status.",
};

const degraded = (warnings: unknown): SSEEvent =>
    ({ event: SSE_EVENT.SEARCH_DEGRADED, data: { warnings } }) as SSEEvent;
const token = (t: string): SSEEvent => ({ event: SSE_EVENT.TOKEN, data: { token: t } });
const done = (data: object = {}): SSEEvent => ({ event: SSE_EVENT.DONE, data });

/** Banner elements inside the transcript. */
const banners = (messagesEl: MockElement): MockElement[] => messagesEl.findAll("lilbee-chat-banner");

beforeEach(() => {
    Notice.clear();
    Menu.clear();
});

describe("search_degraded banner", () => {
    it("R1 one warning: a banner carries the message and the remedy, above the assistant bubble", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [degraded([HYDE]), token("answer"), done()]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain(HYDE.message);
        expect(found[0].textContent).toContain(HYDE.remedy);
        const kids = messagesEl.children as unknown as MockElement[];
        const bannerAt = kids.findIndex((c) => c.classList.contains("lilbee-chat-banner"));
        const bubbleAt = kids.findIndex((c) => c.classList.contains("assistant"));
        expect(bannerAt).toBeGreaterThanOrEqual(0);
        expect(bannerAt).toBeLessThan(bubbleAt);
        expect(messagesEl.find("lilbee-chat-content")!.textContent).toBe("answer");
    });

    it("R2 two warnings: one banner for the answer, both lines, server order", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [degraded([HYDE, RERANK]), token("answer"), done()]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        const text = found[0].textContent;
        expect(text).toContain(HYDE.message);
        expect(text).toContain(RERANK.message);
        expect(text.indexOf(HYDE.message)).toBeLessThan(text.indexOf(RERANK.message));
    });

    it("R3 refused turn: the banner stays beside the error bubble", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [
            degraded([HYDE]),
            { event: SSE_EVENT.ERROR, data: { message: "No relevant documents found." } },
        ]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain(HYDE.message);
        expect(messagesEl.find("lilbee-chat-message-error")).not.toBeNull();
    });

    it("R4 a health refresh leaves the banner, and the banner is not in the persistent warnings area", async () => {
        const plugin = makePlugin();
        const { view, container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [degraded([HYDE]), token("answer"), done()]);
        view.refreshHealthWarnings();

        expect(banners(messagesEl)).toHaveLength(1);
        expect(container.find("lilbee-chat-warnings")!.textContent).not.toContain(HYDE.message);
    });

    it("R5 control, no toast: the warning opens no Notice", async () => {
        const plugin = makePlugin();
        const { container } = await openChat(plugin);
        const before = Notice.instances.length;
        await ask(plugin, container, "q", [degraded([HYDE]), token("answer"), done()]);

        expect(Notice.instances.length).toBe(before);
    });

    it("R6 per answer: a later turn without the event adds no banner and the first one stays", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q1", [degraded([HYDE]), token("a1"), done()]);
        await ask(plugin, container, "q2", [token("a2"), done()]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain(HYDE.message);
    });

    it("R9 the done-frame banner and the degraded banner both show", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [
            degraded([HYDE]),
            token("answer"),
            done({ banner: "Search needs an embedding model." }),
        ]);

        const texts = banners(messagesEl).map((b) => b.textContent);
        expect(texts).toHaveLength(2);
        expect(texts.some((t) => t.includes(HYDE.message))).toBe(true);
        expect(texts.some((t) => t.includes("Search needs an embedding model."))).toBe(true);
    });

    it("R10 a warning with no remedy shows its message and no 'null' or 'undefined'", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [
            degraded([{ code: "rerank_failed", message: RERANK.message, remedy: null }]),
            token("answer"),
            done(),
        ]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain(RERANK.message);
        expect(found[0].textContent).not.toMatch(/null|undefined/);
    });

    it("R11 a code the plugin does not know still shows its message", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [
            degraded([{ code: "future_step_failed", message: "A future step failed.", remedy: null }]),
            token("answer"),
            done(),
        ]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain("A future step failed.");
    });

    it("C1 control: a normal answer shows no banner and no warning row", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [token("answer"), done()]);

        expect(banners(messagesEl)).toHaveLength(0);
        expect(container.find("lilbee-chat-warning")).toBeNull();
        expect(messagesEl.find("lilbee-chat-content")!.textContent).toBe("answer");
    });

    it("C4 instrument control: the done-frame banner alone is found by the banner finder", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [token("answer"), done({ banner: "Search needs an embedding model." })]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain("Search needs an embedding model.");
    });

    it("C2 control: a payload with no usable warnings shows no banner and the answer still renders", async () => {
        const payloads: unknown[] = [
            [],
            undefined,
            null,
            "oops",
            { code: "x" },
            [{ code: "x" }],
            [null],
            [{ code: "x", message: "   " }],
        ];
        for (const warnings of payloads) {
            const plugin = makePlugin();
            const { container, messagesEl } = await openChat(plugin);
            await ask(plugin, container, "q", [degraded(warnings), token("answer"), done()]);

            expect(banners(messagesEl), JSON.stringify(warnings)).toHaveLength(0);
            expect(messagesEl.find("lilbee-chat-content")!.textContent, JSON.stringify(warnings)).toBe("answer");
        }
    });

    it("C3 control: a data-less event frame does not break the answer", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [
            { event: SSE_EVENT.SEARCH_DEGRADED, data: null } as unknown as SSEEvent,
            token("answer"),
            done(),
        ]);

        expect(banners(messagesEl)).toHaveLength(0);
        expect(messagesEl.find("lilbee-chat-content")!.textContent).toBe("answer");
    });

    it("W1 the literal wire name search_degraded shows the banner", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        const frame = { event: "search_degraded", data: { warnings: [HYDE] } } as SSEEvent;
        await ask(plugin, container, "q", [frame, token("answer"), done()]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        expect(found[0].textContent).toContain(HYDE.message);
    });

    it("R12 the same code twice in one frame shows one line", async () => {
        const plugin = makePlugin();
        const { container, messagesEl } = await openChat(plugin);
        await ask(plugin, container, "q", [degraded([HYDE, RERANK, HYDE]), token("answer"), done()]);

        const found = banners(messagesEl);
        expect(found).toHaveLength(1);
        const text = found[0].textContent;
        expect(text.split(HYDE.message)).toHaveLength(2);
        expect(text).toContain(RERANK.message);
    });
});

describe("extractDegradedWarnings", () => {
    it("keeps server order, drops entries without a message and repeated codes", () => {
        const found = extractDegradedWarnings({
            warnings: [HYDE, { code: "x", message: "" }, null, { code: "y" }, RERANK, { ...HYDE, message: "again" }],
        });
        expect(found.map((w) => w.code)).toEqual([HYDE.code, RERANK.code]);
        expect(found[0].message).toBe(HYDE.message);
    });

    it("turns a missing, empty or non-string remedy into null", () => {
        const found = extractDegradedWarnings({
            warnings: [
                { code: "a", message: "A" },
                { code: "b", message: "B", remedy: "" },
                { code: "c", message: "C", remedy: 7 },
                { code: "d", message: "D", remedy: "Fix D" },
            ],
        });
        expect(found.map((w) => w.remedy)).toEqual([null, null, null, "Fix D"]);
    });

    it("keeps entries with an empty or missing code apart and trims message and remedy", () => {
        const found = extractDegradedWarnings({
            warnings: [
                { message: "M" },
                { code: "", message: "M" },
                { code: "k", message: "  N  ", remedy: "  Fix N  " },
                { code: "j", message: "   " },
                { code: "i", message: "O", remedy: "   " },
            ],
        });
        expect(found).toEqual([
            { code: "", message: "M", remedy: null },
            { code: "", message: "M", remedy: null },
            { code: "k", message: "N", remedy: "Fix N" },
            { code: "i", message: "O", remedy: null },
        ]);
    });

    it("returns nothing for a payload that is not an object with a warnings array", () => {
        const payloads: unknown[] = [null, undefined, "x", 3, {}, { warnings: "x" }];
        expect(payloads.length).toBe(6);
        for (const payload of payloads) expect(extractDegradedWarnings(payload)).toEqual([]);
    });
});
