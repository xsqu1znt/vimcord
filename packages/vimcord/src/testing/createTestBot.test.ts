import type { ButtonInteraction, TextChannel } from "discord.js";
import type { VimcordPluginContext } from "@/plugins/Plugin.js";
import type { TestBot, TestBotOptions } from "./index.js";

import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    DiscordAPIError,
    MessageFlags,
    OverflowMenuBuilder,
    SlashCommandBuilder,
    ThumbnailSize
} from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageContextCommandModule } from "@/modules/commands/MessageContextCommandModule.js";
import { PrefixCommandModule } from "@/modules/commands/PrefixCommandModule.js";
import { SlashCommandModule } from "@/modules/commands/SlashCommandModule.js";
import { UserContextCommandModule } from "@/modules/commands/UserContextCommandModule.js";
import { EventModule } from "@/modules/EventModule.js";
import { VimcordPlugin } from "@/plugins/Plugin.js";
import { BetterCollector } from "@/ux/betterCollector.js";
import { BetterContainer } from "@/ux/BetterContainer.js";
import { BetterModal } from "@/ux/betterModal.js";
import { Paginator } from "@/ux/paginator.js";
import { promptMessage } from "@/ux/prompt.js";
import { uxConfig } from "@/ux/uxConfig.js";
import { createTestBot, NoHandlerError } from "./index.js";

let bot: TestBot | undefined;

async function start(options: TestBotOptions = {}): Promise<TestBot> {
    bot = await createTestBot({ prefix: ".", ...options });
    return bot;
}

function button(customId: string, label = customId): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(ButtonStyle.Primary)
    );
}

afterEach(async () => {
    vi.useRealTimers();
    const current = bot;
    bot = undefined;
    await current?.destroy();
});

describe("prefix commands", () => {
    it("routes a message through the real prefix parser and resolves done once the handler finishes", async () => {
        const seen: string[][] = [];
        const ping = new PrefixCommandModule({
            name: "ping",
            aliases: ["p"],
            execute: async ({ message, args }) => {
                seen.push(args);
                await message.reply("pong");
            }
        });
        const bot = await start({ modules: [ping] });

        const run = await bot.user("player").send(".p hello world");
        const reply = await run.reply();
        await run.done;

        expect(reply.content).toBe("pong");
        expect(reply.author.id).toBe(bot.client.user.id);
        expect(reply.reference?.messageId).toBe(run.message.id);
        expect(seen).toEqual([["hello", "world"]]);
        expect(bot.requests.map(r => r.kind)).toEqual(["send"]);
    });

    it("rejects done with NoHandlerError naming the prefix and triggers when nothing handles the message", async () => {
        const bot = await start({ modules: [new PrefixCommandModule({ name: "ping", execute: () => {} })] });

        const run = await bot.user("player").send("!ping");

        await expect(run.done).rejects.toBeInstanceOf(NoHandlerError);
        await expect(run.done).rejects.toThrow(/Prefixes: `\.`.*`ping`/);
    });

    it("rejects done with an error the module's onError hook already handled", async () => {
        const onError = vi.fn();
        const broken = new PrefixCommandModule({
            name: "broken",
            hooks: { onError },
            execute: () => {
                throw new Error("handler failed");
            }
        });
        const bot = await start({ modules: [broken] });

        const run = await bot.user("player").send(".broken");

        await expect(run.done).rejects.toThrow("handler failed");
        expect(onError).toHaveBeenCalledOnce();
    });

    it("throws a handler error no done observed from destroy()", async () => {
        const broken = new PrefixCommandModule({
            name: "broken",
            hooks: { onError: () => {} },
            execute: () => {
                throw new Error("nobody looked");
            }
        });
        const current = await start({ modules: [broken] });
        await current.user("player").send(".broken");

        bot = undefined;
        await expect(current.destroy()).rejects.toThrow("nobody looked");
    });
});

describe("promptMessage", () => {
    function promptCommand(results: string[], timeout = 60_000) {
        return new PrefixCommandModule({
            name: "confirm",
            execute: async ({ message }) => {
                const result = await promptMessage(message, { timeout });
                results.push(result.status);
            }
        });
    }

    it("settles the command's turn after a click resolves the prompt, and edits it once for two clicks that arrive together", async () => {
        const results: string[] = [];
        const bot = await start({ modules: [promptCommand(results)] });
        const player = bot.user("player");

        const run = await player.send(".confirm");
        const prompt = await run.reply();
        const [confirm, reject] = await Promise.all([
            player.click(prompt, "prompt:confirm"),
            player.click(prompt, "prompt:reject")
        ]);
        await run.done;

        expect(results).toEqual(["confirmed"]);
        expect(confirm.response.type).toBe("update");
        expect(reject.response.type).toBe("deferUpdate");
        expect(bot.requests.filter(r => r.kind !== "send" && r.messageId === prompt.id)).toHaveLength(1);
        // The gateway echo keeps the cached prompt current: every button is now disabled.
        const rows = prompt.components.map(row => row.toJSON() as { components?: { disabled?: boolean }[] });
        expect(rows.flatMap(row => row.components ?? []).every(b => b.disabled)).toBe(true);
        await expect(player.click(prompt, "prompt:confirm")).rejects.toThrow(/is disabled/);
    });

    it("rejects a click from someone else with the real ephemeral not-a-participant reply", async () => {
        const bot = await start({ modules: [promptCommand([])] });

        const prompt = await (await bot.user("player").send(".confirm")).reply();
        const intruder = await bot.user("intruder").click(prompt, "prompt:confirm");

        expect(intruder.response).toMatchObject({ type: "reply", ephemeral: true });
        expect(intruder.response.message?.content).toBe(uxConfig.collector.notAParticipantMessage);
        await expect(intruder.done).resolves.toBeUndefined();
    });

    it("keeps its own waits on real time while the runner fakes timers, and sees a prompt expire", async () => {
        const results: string[] = [];
        const bot = await start({ modules: [promptCommand(results, 50)] });
        // discord.js reads collector timers from node:timers, which Vitest doesn't fake, so the prompt expires in real time.
        vi.useFakeTimers();
        const run = await bot.user("player").send(".confirm");
        const prompt = await run.reply();

        await run.done;
        await bot.until(() => prompt.components.length > 0 && JSON.stringify(prompt.components).includes('"disabled":true'));

        expect(results).toEqual(["timeout"]);
    });

    it("fails a turn when an intercepted edit fails, without repeating the work", async () => {
        const results: string[] = [];
        const bot = await start({ modules: [promptCommand(results)] });
        const player = bot.user("player");
        const run = await player.send(".confirm");
        const prompt = await run.reply();
        bot.intercept(
            r => r.messageId === prompt.id && r.kind !== "send",
            () => {
                throw new Error("Result edit failed");
            }
        );

        await expect(player.click(prompt, "prompt:confirm")).rejects.toThrow("Result edit failed");
        await expect(run.done).rejects.toThrow("Result edit failed");
        expect(results).toEqual([]);
    });
});

describe("BetterCollector and BetterModal", () => {
    const opened: string[] = [];
    const form = new PrefixCommandModule({
        name: "form",
        execute: async ({ message }) => {
            const sent = await message.reply({ content: "Fill it in", components: [button("form:open")] });
            new BetterCollector(sent, { idle: 60_000, participants: [message.author] }).on(
                "form:open",
                async interaction => {
                    const modal = new BetterModal({ customId: "form:modal", title: "Form" })
                        .addTextInput({ customId: "form:name", label: "Name", required: true })
                        .addStringSelect({
                            customId: "form:color",
                            label: "Color",
                            options: [
                                { label: "Red", value: "red" },
                                { label: "Blue", value: "blue" }
                            ]
                        })
                        .addCheckbox({ customId: "form:agree", label: "Agree" });
                    const result = await modal.showAndAwait(interaction, { timeout: 60_000 });
                    if (!result) return;
                    opened.push(
                        `${result.fields["form:name"]}:${result.fields["form:color"].join()}:${result.fields["form:agree"]}`
                    );
                    await result.reply({ content: `Saved ${result.fields["form:name"]}`, flags: "Ephemeral" });
                }
            );
        }
    });

    it("opens a modal from a click, routes the submit back to the waiting handler, and finishes the click's turn with it", async () => {
        opened.length = 0;
        const bot = await start({ modules: [form] });
        const player = bot.user("player");
        const message = await (await player.send(".form")).reply();

        const click = await player.click(message, "form:open");
        expect(click.response.type).toBe("modal");
        expect(click.response.modal?.custom_id).toBe("form:modal");

        const submitted = await player.submit(click, { "form:name": "Ada", "form:color": ["blue"], "form:agree": true });
        await click.done;

        expect(submitted.response).toMatchObject({ type: "reply", ephemeral: true });
        expect((await submitted.reply()).content).toBe("Saved Ada");
        expect(opened).toEqual(["Ada:blue:true"]);
    });

    it("checks submitted fields against the modal", async () => {
        const bot = await start({ modules: [form] });
        const player = bot.user("player");
        const click = await player.click(await (await player.send(".form")).reply(), "form:open");

        await expect(player.submit(click, { "form:nmae": "Ada" })).rejects.toThrow(
            /no field `form:nmae`; its fields are `form:name`, `form:color`, `form:agree`/
        );
        await expect(player.submit(click, { "form:name": "Ada", "form:color": ["green"] })).rejects.toThrow(
            /no option `green`/
        );
        await expect(player.submit(click, { "form:color": ["red"] })).rejects.toThrow(/`form:name` is required/);
    });

    it("names the message and its listeners when nobody acknowledges a click", async () => {
        const orphan = new PrefixCommandModule({
            name: "orphan",
            execute: ({ message }) => message.reply({ content: "No collector", components: [button("orphan:button")] })
        });
        const bot = await start({ modules: [orphan], timeout: 100 });
        const player = bot.user("player");
        const message = await (await player.send(".orphan")).reply();

        await expect(player.click(message, "orphan:button")).rejects.toThrow(
            new RegExp(
                `Nobody acknowledged \`orphan:button\` on message ${message.id} within 100ms; no collector is listening on it`
            )
        );
        await expect(player.click(message, "missing")).rejects.toThrow(
            /has no component `missing`; its components are `orphan:button`/
        );
    });

    it("ends every collector on destroy, so no idle timer outlives the bot", async () => {
        const ended: string[] = [];
        const idle = new PrefixCommandModule({
            name: "idle",
            execute: async ({ message }) => {
                const sent = await message.reply({ content: "waiting", components: [button("idle:button")] });
                new BetterCollector(sent, { idle: 10 * 60_000, participants: "anyone" }).onEnd(reason => {
                    ended.push(reason);
                });
            }
        });
        const timers = () => process.getActiveResourcesInfo().filter(r => r === "Timeout").length;
        const before = timers();
        const current = await start({ modules: [idle] });
        const run = await current.user("player").send(".idle");
        await run.reply();
        await run.done;
        const requests = current.requests.length;

        bot = undefined;
        await current.destroy();

        // Ended without trying to disable the message through a client that is going away.
        expect(ended).toEqual(["clientDestroy"]);
        expect(current.requests).toHaveLength(requests);
        expect(timers()).toBeLessThanOrEqual(before);
    });
});

describe("Paginator", () => {
    const pages = new PrefixCommandModule({
        name: "pages",
        execute: ({ message }) =>
            new Paginator({ pages: ["one", "two", "three", "four", "five"], jump: true, idle: 60_000 }).send(message)
    });

    it("navigates with the next button and the jump modal", async () => {
        const bot = await start({ modules: [pages] });
        const player = bot.user("player");
        const page = await (await player.send(".pages")).reply();
        expect(page.content).toBe("one");

        const next = await player.click(page, "paginator:next");
        await next.done;
        expect(next.response.type).toBe("update");
        expect(page.content).toBe("two");

        const jump = await player.click(page, "paginator:jump");
        expect(jump.response.type).toBe("modal");
        const submit = await player.submit(jump, { "paginator:jump:page": "4" });
        await jump.done;
        expect(submit.response.type).toBe("update");
        expect(page.content).toBe("four");
    });

    it("fails the click's turn when an onComponent listener throws, even though the paginator only logs it", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => {});
        const custom = new PrefixCommandModule({
            name: "custom",
            execute: ({ message }) =>
                new Paginator({ pages: ["one", "two"], idle: 60_000 })
                    .insertButtonAt(
                        0,
                        new ButtonBuilder().setCustomId("custom:fail").setLabel("Fail").setStyle(ButtonStyle.Danger)
                    )
                    .onComponent(
                        "custom:fail",
                        () => {
                            throw new Error("listener failed");
                        },
                        { deferUpdate: true }
                    )
                    .send(message)
        });
        const bot = await start({ modules: [custom] });
        const player = bot.user("player");
        const page = await (await player.send(".custom")).reply();

        const click = await player.click(page, "custom:fail");

        await expect(click.done).rejects.toThrow("listener failed");
        errors.mockRestore();
    });
});

describe("application commands", () => {
    it("runs a slash subcommand with checked options, a deferred reply, and a follow-up", async () => {
        const giveaway = new SlashCommandModule({
            builder: new SlashCommandBuilder()
                .setName("giveaway")
                .setDescription("Giveaways")
                .addSubcommand(sub =>
                    sub
                        .setName("start")
                        .setDescription("Start one")
                        .addStringOption(o => o.setName("prize").setDescription("Prize").setRequired(true))
                        .addIntegerOption(o => o.setName("winners").setDescription("Winners"))
                        .addUserOption(o => o.setName("host").setDescription("Host"))
                ),
            deferReply: true,
            subcommands: {
                start: {
                    execute: async ({ interaction }) => {
                        const prize = interaction.options.getString("prize", true);
                        const host = interaction.options.getUser("host");
                        await interaction.editReply(
                            `${prize} x${interaction.options.getInteger("winners") ?? 1} by ${host?.id}`
                        );
                        await interaction.followUp({ content: "Good luck", flags: MessageFlags.Ephemeral });
                    }
                }
            }
        });
        const bot = await start({ modules: [giveaway] });
        const host = bot.user("host");

        const run = await bot.user("player").command("giveaway start", { prize: "Card", winners: 2, host: host.user });
        expect(run.response.type).toBe("deferReply");
        expect((await run.reply()).content).toBe("Card x2 by host");
        expect((await run.followUp()).flags.has(MessageFlags.Ephemeral)).toBe(true);
        await run.done;

        await expect(bot.user("player").command("giveaway start", { prize: 3 })).rejects.toThrow(/`prize` takes a string/);
        await expect(bot.user("player").command("giveaway", { prize: "x" })).rejects.toThrow(/needs a subcommand/);
        await expect(bot.user("player").command("giveaway start", { winners: 1 })).rejects.toThrow(/`prize` is required/);
    });

    it("runs message and user context commands on their targets", async () => {
        const targets: string[] = [];
        const quote = new MessageContextCommandModule({
            builder: b => b.setName("Quote"),
            execute: async ({ interaction }) => {
                targets.push(interaction.targetMessage.content);
                await interaction.reply({ content: "quoted", flags: MessageFlags.Ephemeral });
            }
        });
        const profile = new UserContextCommandModule({
            builder: b => b.setName("Profile"),
            execute: async ({ interaction }) => {
                targets.push(interaction.targetUser.id);
                await interaction.reply("profile");
            }
        });
        const bot = await start({ modules: [quote, profile] });
        const player = bot.user("player");
        const said = await player.send("remember this");

        const quoted = await player.command("Quote", said.message);
        const profiled = await player.command("Profile", bot.user("other").user);
        await Promise.all([quoted.done, profiled.done, expect(said.done).rejects.toBeInstanceOf(NoHandlerError)]);

        expect(targets).toEqual(["remember this", "other"]);
        expect(quoted.response).toMatchObject({ type: "reply", ephemeral: true });
    });
});

describe("Discord emulation", () => {
    it("materializes another channel for client.channels.fetch and sends there", async () => {
        const announce = new PrefixCommandModule({
            name: "announce",
            execute: async ({ message }) => {
                const channel = (await message.client.channels.fetch("giveaways")) as TextChannel;
                await channel.send("Giveaway started");
                await message.reply("done");
            }
        });
        const bot = await start({ modules: [announce] });

        const run = await bot.user("player").send(".announce");
        await run.done;

        const posted = bot.requests.find(r => r.kind === "send" && r.path === "/channels/giveaways/messages");
        expect(posted?.body).toMatchObject({ content: "Giveaway started" });
        expect(bot.client.channels.cache.get("giveaways")?.isTextBased()).toBe(true);
    });

    it("answers an intercepted request with a real DiscordAPIError", async () => {
        const errors: unknown[] = [];
        const edit = new PrefixCommandModule({
            name: "edit",
            execute: async ({ message }) => {
                const sent = await message.reply("first");
                await sent.edit("second").catch(error => errors.push(error));
            }
        });
        const bot = await start({ modules: [edit] });
        bot.intercept(
            r => r.kind === "edit",
            () => ({ status: 404, body: { code: 10008, message: "Unknown Message" } })
        );

        await (
            await bot.user("player").send(".edit")
        ).done;

        expect(errors[0]).toBeInstanceOf(DiscordAPIError);
        expect((errors[0] as DiscordAPIError).code).toBe(10008);
    });

    it("runs plugins through the real login steps, with the client ready before onReady", async () => {
        const steps: string[] = [];
        class Recorder extends VimcordPlugin {
            name = "recorder";
            install(): void {
                steps.push("install");
            }
            override onPluginsInstalled(): void {
                steps.push("installed");
            }
            override onReady({ client }: VimcordPluginContext): void {
                steps.push(`ready:${client.user?.id}`);
            }
            override uninstall(): void {
                steps.push("uninstall");
            }
        }
        const current = await start({ plugins: [new Recorder()], botUser: { id: "custom-bot" } });

        expect(steps).toEqual(["install", "installed", "ready:custom-bot"]);
        expect(current.guild.members.me?.permissions.has("Administrator")).toBe(true);
        bot = undefined;
        await current.destroy();
        expect(steps.at(-1)).toBe("uninstall");
    });

    it("dispatches clicks to event modules too", async () => {
        const clicks: string[] = [];
        const listener = new EventModule({
            event: "interactionCreate",
            execute: async ({ args: [interaction] }) => {
                if (!interaction.isButton()) return;
                clicks.push(interaction.customId);
                await (interaction as ButtonInteraction).deferUpdate();
            }
        });
        const post = new PrefixCommandModule({
            name: "post",
            execute: ({ message }) => message.reply({ content: "claim", components: [button("drop:claim")] })
        });
        const bot = await start({ modules: [post, listener] });
        const player = bot.user("player");
        const drop = await (await player.send(".post")).reply();

        const claim = await player.click(drop, "drop:claim");
        await claim.done;

        expect(claim.response.type).toBe("deferUpdate");
        expect(clicks).toEqual(["drop:claim"]);
    });

    it("exposes Symbol.asyncDispose at runtime", async () => {
        const current = await start();
        const dispose = (Symbol as { asyncDispose?: symbol }).asyncDispose;
        if (!dispose) return;
        bot = undefined;
        await (current as unknown as Record<symbol, () => Promise<void>>)[dispose]!();
        // Disposing released the process-wide client slot.
        await (await createTestBot()).destroy();
    });

    it("supports displayAvatarURL() on readable non-numeric user IDs", async () => {
        const current = await start();
        const player = current.user("player");
        const numeric = current.user("123456789012345678");

        expect(player.user.displayAvatarURL()).toContain("/avatars/player/");
        expect(current.client.user.displayAvatarURL()).toContain("/avatars/bot/");
        expect(numeric.user.avatar).toBeNull();
        expect(numeric.user.displayAvatarURL()).toContain("/embed/avatars/");
    });

    it("opens DM channels and delivers user.send() messages, supporting closed-DM intercepts", async () => {
        const current = await start();
        const player = current.user("player");

        const dm = await player.user.send("Hello via DM");
        expect(dm.content).toBe("Hello via DM");
        expect(dm.channelId).toBe("dm-player");
        expect(dm.guildId).toBeNull();

        current.intercept(
            r => r.kind === "send" && r.path === "/channels/dm-player/messages",
            () => ({ status: 403, body: { code: 50007, message: "Cannot send messages to this user" } })
        );
        await expect(player.user.send("Blocked")).rejects.toMatchObject({ code: 50007 });
    });

    it("delivers bot messages mentioning a guild member without circular JSON errors", async () => {
        const mention = new PrefixCommandModule({
            name: "ping-me",
            execute: async ({ message }) => {
                const sent = await message.reply({ content: `<@${message.author.id}> hello`, components: [button("edit")] });
                new BetterCollector(sent, { idle: 60_000, participants: [message.author] }).on("edit", async i => {
                    await i.deferUpdate();
                    await i.editReply({ content: `<@${message.author.id}> updated`, components: [] });
                });
            }
        });
        const current = await start({ modules: [mention] });
        const player = current.user("player");
        const run = await player.send(".ping-me");
        const reply = await run.reply();
        await run.done;

        const click = await player.click(reply, "edit");
        await click.done;

        expect(reply.content).toBe("<@player> updated");
        expect(reply.mentions.users.has("player")).toBe(true);
    });

    it("lets a prompt attach its collector even when the reply was queued before reply() was called", async () => {
        const results: string[] = [];
        const fastPrompt = new PrefixCommandModule({
            name: "fast",
            execute: async ({ message }) => {
                const res = await promptMessage(message, { content: "Confirm?" });
                results.push(res.status);
            }
        });
        const current = await start({ modules: [fastPrompt] });
        const player = current.user("player");
        const run = await player.send(".fast");
        // Yield once so promptMessage sends its reply before we call `run.reply()`.
        await Promise.resolve();
        const prompt = await run.reply();
        await player.click(prompt, "prompt:confirm");
        await run.done;

        expect(results).toEqual(["confirmed"]);
    });

    it("routes overflow menu clicks inside containers and collapsibles into BetterCollector and submits color picker modals", async () => {
        const observed: { isMenuActionItem: boolean; primary: number; accent: number | null }[] = [];
        const dyeCommand = new SlashCommandModule({
            builder: new SlashCommandBuilder().setName("dye").setDescription("Open dye lab"),
            execute: async ({ interaction }) => {
                const container = new BetterContainer({ color: 0x5865f2 })
                    .addSection({
                        text: "## Mini Dye Lab",
                        thumbnail: { url: "https://example.com/swatch.png", size: ThumbnailSize.Small }
                    })
                    .addCollapsible({
                        label: "Actions",
                        expanded: true,
                        content: body =>
                            body.addRow(
                                new OverflowMenuBuilder({
                                    groups: [
                                        {
                                            label: "Color",
                                            components: [
                                                {
                                                    type: ComponentType.MenuActionItem,
                                                    customId: "dye:pick",
                                                    label: "Pick Color"
                                                }
                                            ]
                                        }
                                    ]
                                })
                            )
                    });

                const message = await container.send(interaction, { withResponse: true });
                const collector = new BetterCollector(message, { idle: 60_000, max: 1 });
                collector.on("dye:pick", async click => {
                    const modal = new BetterModal({ title: "Pick Dye Color" })
                        .addColorPicker({ customId: "primary", label: "Primary", default: 0x5865f2 })
                        .addColorPicker({ customId: "accent", label: "Accent", required: false });
                    const submitted = await modal.showAndAwait(click);
                    if (!submitted) return;
                    observed.push({
                        isMenuActionItem: click.isMenuActionItem(),
                        primary: submitted.fields.primary,
                        accent: submitted.fields.accent
                    });
                    await submitted.reply({ content: `Picked #${submitted.fields.primary.toString(16)}` });
                });
            }
        });

        const current = await start({ modules: [dyeCommand] });
        const player = current.user("player");
        const cmd = await player.command("dye");
        const message = await cmd.reply();
        await cmd.done;

        const opened = await player.click(message, "dye:pick");
        expect(opened.response.type).toBe("modal");

        const submitted = await player.submit(opened, { primary: 0xff00aa });
        const reply = await submitted.reply();
        await submitted.done;
        await opened.done;

        expect(observed).toEqual([{ isMenuActionItem: true, primary: 0xff00aa, accent: null }]);
        expect(reply.content).toBe("Picked #ff00aa");

        // Collector ended after max: 1 with default onResolve: "disable", disabling the MenuActionItem.
        await current.until(() => current.requests.some(r => r.kind === "edit" && r.messageId === message.id));
        await expect(player.click(message, "dye:pick")).rejects.toThrow(/is disabled/);
    });
});
