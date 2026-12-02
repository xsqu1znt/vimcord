import EventEmitter from "node:events";
import {
    ActionRowBuilder,
    BaseInteraction,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    Collection,
    ComponentType,
    Message
} from "discord.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dynaSend } from "./dynaSend.js";
import { promptMessage } from "./prompt.js";
import { applyUxConfig } from "./uxConfig.js";

vi.mock("./dynaSend.js", async importOriginal => {
    const actual = await importOriginal<typeof import("./dynaSend.js")>();
    return { ...actual, dynaSend: vi.fn() };
});

vi.mock("./interactionRouter.js", () => ({
    createRoutedMessageCollector: (
        message: { createMessageComponentCollector(options: unknown): unknown },
        options: unknown
    ) => message.createMessageComponentCollector(options)
}));

function createFakeMessage() {
    const collector = Object.assign(new EventEmitter(), {
        stop: vi.fn(),
        collected: new Collection(),
        users: new Collection()
    });
    const message: any = {
        editable: true,
        deletable: true,
        components: [],
        mentions: { repliedUser: { id: "u1" } },
        edit: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        createMessageComponentCollector: () => collector
    };
    return { message, collector };
}

afterEach(() => {
    applyUxConfig({ embedColor: null, prompt: { highlightSelectedButton: false } });
});

function createClick(customId: string, overrides: Record<string, unknown> = {}) {
    const click = {
        user: { id: "u1" },
        customId,
        replied: false,
        deferred: false,
        reply: vi.fn().mockResolvedValue(undefined),
        deferUpdate: vi.fn(async function (this: { deferred: boolean }) {
            this.deferred = true;
        }),
        update: vi.fn(async function (this: { replied: boolean }) {
            this.replied = true;
            return { resource: { message: null } };
        }),
        ...overrides
    };
    return click;
}

describe("promptMessage", () => {
    it("forces withResponse so a fresh interaction reply's collector actually starts", async () => {
        const { message, collector } = createFakeMessage();
        vi.mocked(dynaSend).mockResolvedValue(message);

        const resultPromise = promptMessage({} as any, { timeout: 1000 });
        await new Promise(resolve => setImmediate(resolve));

        expect(dynaSend).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ withResponse: true }));

        collector.emit("end", [], "time");
        const result = await resultPromise;
        expect(result.status).toBe("timeout");
        expect(result.interaction).toBeUndefined();
        expect(result.user).toBeUndefined();
    });

    it("resolves confirmed status in one interaction.update() call and exposes interaction and user", async () => {
        const { message, collector } = createFakeMessage();
        message.components = [
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder().setCustomId("prompt:confirm").setLabel("Confirm").setStyle(ButtonStyle.Success)
            )
        ];
        collector.stop.mockImplementation(reason => collector.emit("end", [], reason));
        vi.mocked(dynaSend).mockResolvedValue(message);

        const resultPromise = promptMessage({} as any, { timeout: 1000 });
        await new Promise(resolve => setImmediate(resolve));

        const click = createClick("prompt:confirm");
        collector.emit("collect", click);

        const result = await resultPromise;
        expect(result.status).toBe("confirmed");
        expect(result.interaction).toBe(click);
        expect(result.user).toBe(click.user);
        expect(click.update).toHaveBeenCalledOnce();
        expect(click.deferUpdate).not.toHaveBeenCalled();
        expect(message.edit).not.toHaveBeenCalled();
    });

    it("omits the default embed when content is supplied, and colors the default embed from ux.embedColor", async () => {
        applyUxConfig({ embedColor: "#123456" });
        const { message, collector } = createFakeMessage();
        vi.mocked(dynaSend).mockResolvedValue(message);

        const withContent = promptMessage({} as any, { content: "Delete this draft?", timeout: 1000 });
        await new Promise(resolve => setImmediate(resolve));
        expect(vi.mocked(dynaSend).mock.lastCall![1].embeds).toBeUndefined();
        collector.emit("end", [], "time");
        await withContent;

        const withDefault = promptMessage({} as any, { timeout: 1000 });
        await new Promise(resolve => setImmediate(resolve));
        const defaultEmbed = vi.mocked(dynaSend).mock.lastCall![1].embeds?.[0] as { toJSON(): { color?: number } };
        expect(defaultEmbed.toJSON().color).toBe(0x123456);
        collector.emit("end", [], "time");
        await withDefault;
    });
});

describe("prompt resolution payload", () => {
    it.each([
        ["prompt:confirm", "confirmed"],
        ["prompt:reject", "rejected"],
        ["voucher", "custom"],
        [null, "timeout"]
    ] as const)("combines %s with highlighted cleanup in one awaited edit", async (customId, status) => {
        applyUxConfig({ prompt: { highlightSelectedButton: true } });
        const { message, collector } = createFakeMessage();
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId("prompt:confirm").setLabel("Yes").setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId("prompt:reject").setLabel("No").setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId("voucher").setLabel("Voucher").setStyle(ButtonStyle.Secondary)
        );
        message.components = [row];
        const updated = { ...message, id: "updated" };
        let finishEdit!: () => void;
        const finishPromise = () =>
            new Promise(resolve => {
                finishEdit = () => resolve(updated);
            });
        message.edit.mockImplementation(finishPromise);
        collector.stop.mockImplementation(reason => collector.emit("end", [], reason));
        vi.mocked(dynaSend).mockResolvedValue(message);
        const deferUpdate = vi.fn(async function (this: { deferred: boolean }) {
            this.deferred = true;
        });
        const update = vi.fn(async function (this: { replied: boolean }, _options: unknown) {
            this.replied = true;
            return { resource: { message: await finishPromise() } };
        });
        const onResolve = vi.fn(async context => {
            expect(context).toMatchObject({ message, status });
            if (status === "custom") expect(context.customId).toBe("voucher");
            return { action: "disable" as const, embeds: [{ description: "Result" }] };
        });
        let settled = false;
        const pending = promptMessage({} as never, {
            timeout: 1000,
            extraButtons: [row.components[2]!],
            allowedMentions: { repliedUser: false },
            onResolve
        }).then(result => {
            settled = true;
            return result;
        });
        await new Promise(resolve => setImmediate(resolve));
        if (customId) {
            collector.emit("collect", createClick(customId, { deferUpdate, update }));
            // A second click already admitted before the stop must not overwrite the first decision.
            collector.emit("collect", createClick("prompt:reject", { deferUpdate }));
        } else collector.emit("end", [], "time");
        await new Promise(resolve => setImmediate(resolve));
        expect(onResolve).toHaveBeenCalledOnce();
        expect(settled).toBe(false);
        const payload = customId ? (update.mock.calls[0]![0] as any) : message.edit.mock.calls[0]![0];
        if (customId) {
            expect(update).toHaveBeenCalledOnce();
            expect(message.edit).not.toHaveBeenCalled();
        } else {
            expect(message.edit).toHaveBeenCalledOnce();
        }
        expect(payload).toMatchObject({ embeds: [{ description: "Result" }], allowedMentions: { repliedUser: false } });
        expect(payload.components[0].components.every((c: { disabled: boolean }) => c.disabled)).toBe(true);
        if (customId) {
            const selected = payload.components[0].components.find((c: { custom_id: string }) => c.custom_id === customId);
            expect(selected.style).toBe(
                status === "custom" ? ButtonStyle.Primary : status === "confirmed" ? ButtonStyle.Success : ButtonStyle.Danger
            );
        }
        finishEdit();
        expect((await pending).message).toBe(updated);
    });

    it("falls back to deferUpdate() and message.edit() when an async onResolve exceeds the safety deadline", async () => {
        vi.useFakeTimers();
        try {
            const { message, collector } = createFakeMessage();
            message.edit.mockResolvedValue(message);
            collector.stop.mockImplementation(reason => collector.emit("end", [], reason));
            vi.mocked(dynaSend).mockResolvedValue(message);
            let finishResolve!: () => void;
            const click = createClick("prompt:confirm");
            const pending = promptMessage({} as never, {
                timeout: 10_000,
                onResolve: () =>
                    new Promise(resolve => {
                        finishResolve = () => resolve({ action: "disable", content: "Slow result" });
                    })
            });
            await vi.advanceTimersByTimeAsync(0);
            collector.emit("collect", click);
            await vi.advanceTimersByTimeAsync(1_050);
            expect(click.deferUpdate).toHaveBeenCalledOnce();
            finishResolve();
            await pending;
            expect(click.update).not.toHaveBeenCalled();
            expect(message.edit).toHaveBeenCalledWith(expect.objectContaining({ content: "Slow result" }));
        } finally {
            vi.useRealTimers();
        }
    });

    it("propagates a failed final edit without rerunning the callback", async () => {
        const { message, collector } = createFakeMessage();
        const failure = new Error("Discord edit failed");
        message.edit.mockRejectedValue(failure);
        vi.mocked(dynaSend).mockResolvedValue(message);
        const onResolve = vi.fn(() => ({ action: "disable" as const, content: "Paid result" }));
        const pending = promptMessage({} as never, { timeout: 1000, onResolve });
        const rejected = expect(pending).rejects.toThrow(failure);
        await new Promise(resolve => setImmediate(resolve));
        collector.emit("end", [], "time");
        await rejected;
        expect(onResolve).toHaveBeenCalledOnce();
        expect(message.edit).toHaveBeenCalledOnce();
    });
});

it("resolves an ephemeral prompt through its sending interaction", async () => {
    const { message, collector } = createFakeMessage();
    Object.assign(message, { id: "ephemeral", editable: false, deletable: false });
    const deleteMessage = vi.fn().mockResolvedValue(undefined);
    const handler = Object.assign(Object.create(BaseInteraction.prototype), {
        user: { id: "invoker" },
        webhook: { deleteMessage }
    });
    vi.mocked(dynaSend).mockResolvedValue(message);
    const pending = promptMessage(handler, { timeout: 1000, onResolve: "delete" });
    await new Promise(resolve => setImmediate(resolve));
    collector.emit("end", [], "time");
    await pending;
    expect(deleteMessage).toHaveBeenCalledWith("ephemeral");
    expect(message.delete).not.toHaveBeenCalled();
});

it("always resolves on an extra button, with its customId", async () => {
    const { message, collector } = createFakeMessage();
    collector.stop.mockImplementation(reason => collector.emit("end", [], reason));
    vi.mocked(dynaSend).mockResolvedValue(message);
    const voucher = new ButtonBuilder().setCustomId("voucher").setLabel("Voucher").setStyle(ButtonStyle.Secondary);
    const pending = promptMessage({} as never, { timeout: 1000, extraButtons: [voucher] });
    await new Promise(resolve => setImmediate(resolve));
    collector.emit("collect", createClick("voucher"));
    await expect(pending).resolves.toMatchObject({ status: "custom", customId: "voucher" });
});

it("keeps a ButtonBuilder override's own fields, borrowing only the default style", async () => {
    const { message, collector } = createFakeMessage();
    vi.mocked(dynaSend).mockResolvedValue(message);
    const pending = promptMessage({} as never, {
        timeout: 1000,
        buttons: {
            confirm: new ButtonBuilder().setEmoji("👍"),
            reject: (button: ButtonBuilder) => button.setLabel("Nope")
        }
    });
    await new Promise(resolve => setImmediate(resolve));

    const row = vi.mocked(dynaSend).mock.lastCall![1].components![0] as ActionRowBuilder<ButtonBuilder>;
    const [confirm, reject] = row.components.map(c => c.toJSON());
    expect(confirm).toMatchObject({ custom_id: "prompt:confirm", style: ButtonStyle.Success, emoji: { name: "👍" } });
    expect(confirm).not.toHaveProperty("label");
    expect(reject).toMatchObject({ label: "Nope", style: ButtonStyle.Danger });
    collector.emit("end", [], "time");
    await pending;
});

describe("prompt defaults", () => {
    const row = {
        toJSON: () => ({ type: ComponentType.ActionRow, components: [{ type: ComponentType.Button, custom_id: "a" }] })
    };

    async function run(reason: string, options = {}) {
        const { message, collector } = createFakeMessage();
        message.components = [row];
        vi.mocked(dynaSend).mockResolvedValue(message);
        const pending = promptMessage({} as never, options);
        await new Promise(resolve => setImmediate(resolve));
        collector.emit("end", [], reason);
        await pending;
        return message;
    }

    it("disables on resolve rather than deleting, with no timing given", async () => {
        const message = await run("idle");
        expect(message.delete).not.toHaveBeenCalled();
        expect(message.edit.mock.calls[0]![0].components[0].components[0].disabled).toBe(true);
    });

    it("doesn't edit a prompt whose message was deleted", async () => {
        const message = await run("messageDelete");
        expect(message.edit).not.toHaveBeenCalled();
    });

    it.each([
        ["only the invoker", undefined, true, false],
        ["anyone with anyone", "anyone" as const, true, true],
        ["nobody with an empty list", [], false, false]
    ])("lets in %s", async (_name, participants, invoker, others) => {
        const { message } = createFakeMessage();
        let filter!: (i: unknown) => Promise<boolean>;
        message.createMessageComponentCollector = (options: { filter: typeof filter }) => {
            filter = options.filter;
            return Object.assign(new EventEmitter(), {
                stop: vi.fn(),
                collected: new Collection(),
                users: new Collection()
            });
        };
        vi.mocked(dynaSend).mockResolvedValue(message);
        void promptMessage({} as never, { participants });
        await new Promise(resolve => setImmediate(resolve));
        const click = (id: string) => ({
            user: { id },
            customId: "prompt:confirm",
            reply: vi.fn().mockResolvedValue(undefined)
        });
        expect(await filter(click("u1"))).toBe(invoker);
        expect(await filter(click("someone-else"))).toBe(others);
    });

    describe("sending to a bot's message", () => {
        function botMessage(channelType = ChannelType.GuildText) {
            const target = Object.assign(Object.create(Message.prototype), { author: { bot: true } });
            return Object.defineProperty(target, "channel", { value: { type: channelType } }) as Message;
        }

        beforeEach(() => {
            vi.mocked(dynaSend).mockReset();
        });

        it("throws before sending anything", async () => {
            await expect(promptMessage(botMessage())).rejects.toThrow(/bot's message.*`participants`/);
            await expect(promptMessage(botMessage(), { idle: 1000, content: "x" })).rejects.toThrow(/`participants`/);
            expect(dynaSend).not.toHaveBeenCalled();
        });

        it.each([
            ["participants", botMessage(), { participants: ["a"] }],
            ["an edit", botMessage(), { method: "edit" }],
            ["a DM", botMessage(ChannelType.DM), {}]
        ] as const)("still sends with %s", async (_name, target, options) => {
            const { message, collector } = createFakeMessage();
            vi.mocked(dynaSend).mockResolvedValue(message);
            const result = promptMessage(target, options as never);
            await new Promise(resolve => setImmediate(resolve));
            expect(dynaSend).toHaveBeenCalledOnce();
            collector.emit("end", [], "time");
            await result;
        });
    });

    it("rejects when the sent message has no trigger to read", async () => {
        const { message } = createFakeMessage();
        message.mentions.repliedUser = null;
        vi.mocked(dynaSend).mockResolvedValue(message);
        await expect(promptMessage({} as never)).rejects.toThrow(/participants/);
    });
});
