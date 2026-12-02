import type { APIMessage, Guild, Interaction, TextChannel } from "discord.js";
import type { CommandPrefix } from "@/client/managers/CommandManager.js";
import type { WorkKind, WorkOutcome } from "@/utils/workTracker.js";
import type { Resolved, ResolveIds } from "./inputs.js";
import type { InteractionTarget, TurnHost } from "./turns.js";
import type {
    InteractionTurn,
    MessageTurn,
    TestBot,
    TestBotOptions,
    TestModalValue,
    TestModule,
    TestRequest,
    TestUser
} from "./types.js";

import { ApplicationCommandType, InteractionType, Message, PermissionsBitField, User } from "discord.js";
import { Vimcord } from "@/client/Vimcord.js";
import { MessageContextCommandModule } from "@/modules/commands/MessageContextCommandModule.js";
import { PrefixCommandModule } from "@/modules/commands/PrefixCommandModule.js";
import { SlashCommandModule } from "@/modules/commands/SlashCommandModule.js";
import { UserContextCommandModule } from "@/modules/commands/UserContextCommandModule.js";
import { EventModule } from "@/modules/EventModule.js";
import { setWorkReporter } from "@/utils/workTracker.js";
import { countRoutes, endRoutedCollectors } from "@/ux/interactionRouter.js";
import { componentClickData, modalSubmitData, slashCommandData } from "./inputs.js";
import {
    addToCache,
    createSnowflake,
    gatewayActions,
    memberPayload,
    memberPermissions,
    resolveMentions,
    rolePayload,
    userPayload
} from "./payloads.js";
import { afterRealTime, nextMacrotask } from "./realTimers.js";
import { TestDiscord } from "./TestDiscord.js";
import { InteractionTurnState, MessageTurnState } from "./turns.js";

const OPTIONS = {
    guildId: "guild",
    channelId: "channel",
    botId: "bot",
    botUsername: "test-bot",
    timeout: 3_000,
    token: "vimcord-testing-token"
} as const;

function fail(message: string): never {
    throw new Error(`[vimcord/testing] ${message}`);
}

function list(values: readonly string[]): string {
    return values.length ? values.map(v => `\`${v}\``).join(", ") : "none";
}

/** Describes how many routes listen on something, for "nobody acknowledged" errors. */
function describeListeners(count: number, noun: string, where: string): string {
    if (!count) return `no ${noun} is listening ${where}`;
    return `${count} ${noun}${count === 1 ? " is" : "s are"} listening ${where}`;
}

/** Turns a call that validates synchronously into a promise, so a bad input rejects like everything else. */
function attempt<T>(fn: () => Promise<T>): Promise<T> {
    try {
        return fn();
    } catch (error) {
        return Promise.reject(error);
    }
}

function registerModules(client: Vimcord, modules: readonly TestModule[]): void {
    const { commands, events } = client.modules;
    const unknown = modules.find(
        m =>
            !(m instanceof PrefixCommandModule) &&
            !(m instanceof SlashCommandModule) &&
            !(m instanceof MessageContextCommandModule) &&
            !(m instanceof UserContextCommandModule) &&
            !(m instanceof EventModule)
    );
    if (unknown) fail(`createTestBot() can't register ${String((unknown as object).constructor?.name)}`);

    commands.prefix.register(...modules.filter(m => m instanceof PrefixCommandModule));
    commands.slash.register(...modules.filter(m => m instanceof SlashCommandModule));
    commands.context.message.register(...modules.filter(m => m instanceof MessageContextCommandModule));
    commands.context.user.register(...modules.filter(m => m instanceof UserContextCommandModule));
    // Each event module is typed for its own event; the manager stores them all as the base type.
    events.register(...(modules.filter(m => m instanceof EventModule) as never[]));
}

class TestUserHandle implements TestUser {
    constructor(
        private readonly bot: TestBotRuntime,
        readonly id: string
    ) {}

    get user(): User {
        return this.bot.client.users.cache.get(this.id)!;
    }

    send(content: string, options?: { channel?: string; replyTo?: Message }): Promise<MessageTurn> {
        return attempt(() => this.bot.sendMessage(this.id, content, options));
    }

    click(message: Message, customId: string, values?: string[]): Promise<InteractionTurn> {
        return attempt(() => this.bot.click(this.id, message, customId, values));
    }

    submit(opened: InteractionTurn, fields: Record<string, TestModalValue>): Promise<InteractionTurn> {
        return attempt(() => this.bot.submit(this.id, opened, fields));
    }

    command(name: string, input?: Message | User | Record<string, unknown>): Promise<InteractionTurn> {
        return attempt(() => this.bot.command(this.id, name, input));
    }
}

/** Everything one test bot owns: the client, the in-memory Discord, its users, turns, and waits. */
class TestBotRuntime implements TestBot {
    readonly client: Vimcord<true>;
    readonly discord: TestDiscord;
    readonly host: TurnHost;

    private readonly users = new Map<string, TestUserHandle>();
    private readonly turns = new Map<string, MessageTurnState | InteractionTurnState>();
    private readonly orphans = new Set<Promise<WorkOutcome>>();
    private readonly orphanErrors: Error[] = [];
    private readonly timers = new Set<() => void>();
    private readonly checks = new Set<() => void>();
    private readonly commandIds = new Map<string, string>();
    private checkScheduled = false;
    private destroyed = false;

    constructor(
        client: Vimcord,
        discord: TestDiscord,
        private readonly timeout: number,
        private readonly routing: { prefix?: CommandPrefix; allowMention?: boolean }
    ) {
        this.client = client as Vimcord<true>;
        this.discord = discord;
        this.host = {
            timeout,
            getMessage: (channelId, messageId) => this.discord.getMessage(channelId, messageId),
            schedule: (ms, fn) => this.schedule(ms, fn),
            onSettled: () => this.notify()
        };

        setWorkReporter((trigger, work, kind) => this.track(trigger, work, kind));
        // Runs before any other listener, so a turn has its interaction before handlers report work.
        client.prependListener("interactionCreate", (interaction: Interaction) => {
            const turn = this.turns.get(interaction.id);
            if (turn instanceof InteractionTurnState) turn.received(interaction);
        });

        const asyncDispose = (Symbol as { asyncDispose?: symbol }).asyncDispose;
        if (asyncDispose) Object.defineProperty(this, asyncDispose, { value: () => this.destroy() });
    }

    get guild(): Guild {
        return this.discord.guild;
    }

    get channel(): TextChannel {
        return this.client.channels.cache.get(OPTIONS.channelId) as TextChannel;
    }

    get requests(): readonly TestRequest[] {
        return this.discord.requests;
    }

    private track(trigger: object, work: Promise<WorkOutcome>, kind: WorkKind): void {
        const id = (trigger as { id?: unknown }).id;
        const turn = typeof id === "string" ? this.turns.get(id) : undefined;
        if (turn) return turn.track(work, kind);

        // Work no turn started, such as an event module reacting to the bot's own message.
        this.orphans.add(work);
        void work.then(outcome => {
            this.orphans.delete(work);
            if (outcome.error) this.orphanErrors.push(outcome.error);
        });
    }

    /** Registers a real-time timer that `destroy()` cancels. */
    private schedule(ms: number, fn: () => void): () => void {
        const cancel = afterRealTime(ms, () => {
            this.timers.delete(cancel);
            fn();
        });
        this.timers.add(cancel);
        return () => {
            cancel();
            this.timers.delete(cancel);
        };
    }

    /** Re-runs `until` checks once the code that caused this event has finished its microtasks. */
    readonly notify = (): void => {
        if (this.checkScheduled || !this.checks.size) return;
        this.checkScheduled = true;
        void nextMacrotask().then(() => {
            this.checkScheduled = false;
            for (const check of [...this.checks]) check();
        });
    };

    private assertActive(): void {
        if (this.destroyed) fail("This test bot was destroyed");
    }

    private member(userId: string) {
        return this.discord.members.get(userId) ?? fail(`No test user '${userId}'; create one with bot.user(id)`);
    }

    private describeRouting(): string {
        const { prefix, allowMention } = this.routing;
        const triggers = this.client.modules.commands.prefix.getAll().flatMap(c => [c.name, ...c.aliases]);
        const prefixes =
            typeof prefix === "function"
                ? "a prefix function"
                : prefix === undefined || !prefix.length
                  ? allowMention
                      ? "mentions only"
                      : "none, so prefix commands can't run"
                  : list(typeof prefix === "string" ? [prefix] : prefix);
        return `Prefixes: ${prefixes}. Prefix command triggers: ${list(triggers)}.`;
    }

    private readonly resolveIds: ResolveIds = (kind, ids) => {
        const resolved: Resolved = {};
        const add = (key: keyof Resolved, id: string, value: unknown) => {
            resolved[key] = { ...resolved[key], [id]: value };
        };
        for (const id of ids) {
            const known = this.discord.members.get(id);
            const role = this.guild.roles.cache.get(id);
            if ((kind === "user" || kind === "mentionable") && known) {
                const { user, ...member } = known.member;
                add("users", id, known.user);
                add("members", id, { ...member, permissions: memberPermissions(this.guild.members.cache.get(id)) });
            } else if ((kind === "role" || kind === "mentionable") && role) {
                add("roles", id, rolePayload(role.id, role.name, role.permissions.bitfield, role.position));
            } else if (kind === "channel") {
                add("channels", id, { ...this.discord.ensureChannel(id), permissions: PermissionsBitField.All.toString() });
            } else {
                fail(
                    `No ${kind} '${id}' in the test guild; create users with bot.user(id) and roles with bot.user(id, { roles })`
                );
            }
        }
        return resolved;
    };

    // --- Users ---
    user(id: string, data: { username?: string; bot?: boolean; roles?: string[]; avatar?: string | null } = {}): TestUser {
        this.assertActive();
        if (id === this.client.user.id) fail(`'${id}' is the bot's own id`);
        const previous = this.discord.members.get(id);
        const roles = data.roles ?? previous?.member.roles ?? [];
        for (const role of roles) {
            if (!this.guild.roles.cache.has(role)) addToCache(this.guild.roles, rolePayload(role, role, 0n, 1));
        }
        const user = userPayload(id, {
            username: data.username ?? previous?.user.username,
            bot: data.bot ?? previous?.user.bot,
            avatar: data.avatar !== undefined ? data.avatar : previous?.user.avatar
        });
        const member = memberPayload(user, roles);
        this.discord.members.set(id, { user, member });
        addToCache(this.guild.members, structuredClone(member));

        let handle = this.users.get(id);
        if (!handle) this.users.set(id, (handle = new TestUserHandle(this, id)));
        return handle;
    }

    async sendMessage(
        userId: string,
        content: string,
        options: { channel?: string; replyTo?: Message } = {}
    ): Promise<MessageTurn> {
        this.assertActive();
        if (!content) fail("Discord doesn't deliver an empty message");
        const known = this.member(userId);
        const channelId = options.channel ?? OPTIONS.channelId;
        this.discord.ensureChannel(channelId);
        const referenced = options.replyTo ? this.discord.messages.get(options.replyTo.id) : undefined;
        if (options.replyTo && !referenced) fail(`Message ${options.replyTo.id} isn't in the test Discord`);

        const { user: _user, ...member } = known.member;
        const id = createSnowflake();
        const raw = {
            id,
            channel_id: channelId,
            guild_id: OPTIONS.guildId,
            author: known.user,
            member,
            content,
            timestamp: new Date().toISOString(),
            edited_timestamp: null,
            tts: false,
            mention_everyone: false,
            ...resolveMentions(content, this.guild, this.discord.members),
            attachments: [],
            embeds: [],
            components: [],
            pinned: false,
            type: referenced ? 19 : 0,
            flags: 0,
            ...(referenced
                ? {
                      message_reference: {
                          type: 0,
                          message_id: referenced.id,
                          channel_id: referenced.channel_id,
                          guild_id: OPTIONS.guildId
                      },
                      referenced_message: referenced
                  }
                : {})
        } as APIMessage;
        this.discord.messages.set(id, raw);

        const turn = new MessageTurnState(id, this.host, channelId, () => this.describeRouting());
        this.turns.set(id, turn);
        this.discord.messageTurns.set(id, turn);
        const { message } = gatewayActions(this.client).MessageCreate.handle(structuredClone(raw));
        if (!message) fail(`discord.js dropped message ${id}`);
        turn.delivered(message);
        return turn;
    }

    // --- Interactions ---
    private dispatchInteraction(
        userId: string,
        channelId: string,
        type: InteractionType,
        payload: { data: Record<string, unknown>; message?: APIMessage },
        componentMessageId: string | undefined,
        target: InteractionTarget
    ): Promise<InteractionTurn> {
        const known = this.member(userId);
        const channel = this.discord.ensureChannel(channelId);
        const id = createSnowflake();
        const token = `interaction-token-${id}`;
        const turn = new InteractionTurnState(id, this.host, token, type, channelId, userId, componentMessageId, target);
        this.turns.set(id, turn);
        this.discord.interactions.set(token, turn);

        gatewayActions(this.client).InteractionCreate.handle(
            structuredClone({
                id,
                token,
                type,
                version: 1,
                application_id: this.client.user.id,
                guild_id: OPTIONS.guildId,
                guild: { id: OPTIONS.guildId, locale: "en-US", features: [] },
                channel_id: channelId,
                channel,
                member: { ...known.member, permissions: memberPermissions(this.guild.members.cache.get(userId)) },
                app_permissions: PermissionsBitField.All.toString(),
                locale: "en-US",
                guild_locale: "en-US",
                entitlements: [],
                authorizing_integration_owners: { 0: OPTIONS.guildId },
                context: 0,
                attachment_size_limit: 10 * 1024 * 1024,
                ...payload
            })
        );
        return turn.acknowledged;
    }

    async click(userId: string, message: Message, customId: string, values?: string[]): Promise<InteractionTurn> {
        this.assertActive();
        const raw = this.discord.messages.get(message.id) ?? fail(`Message ${message.id} isn't in the test Discord`);
        const data = componentClickData(raw, customId, values, this.resolveIds);
        return this.dispatchInteraction(
            userId,
            raw.channel_id,
            InteractionType.MessageComponent,
            { data, message: { ...raw } },
            raw.id,
            {
                label: `\`${customId}\` on message ${raw.id}`,
                describeListeners: () =>
                    describeListeners(countRoutes(this.client, { messageId: raw.id }).message, "collector", "on it")
            }
        );
    }

    async submit(userId: string, opened: InteractionTurn, fields: Record<string, TestModalValue>): Promise<InteractionTurn> {
        this.assertActive();
        if (!(opened instanceof InteractionTurnState) || this.turns.get(opened.id) !== opened) {
            fail("submit() takes an interaction turn this bot returned");
        }
        const { type, modal } = opened.response;
        if (type !== "modal" || !modal) fail(`Interaction ${opened.id} was answered with ${type}, not a modal`);
        if (opened.userId !== userId)
            fail(`Only '${opened.userId}', who opened modal \`${modal.custom_id}\`, can submit it`);

        const data = modalSubmitData(modal, fields, this.resolveIds);
        const message = opened.componentMessageId ? this.discord.messages.get(opened.componentMessageId) : undefined;
        return this.dispatchInteraction(
            userId,
            opened.channelId,
            InteractionType.ModalSubmit,
            { data, ...(message ? { message: { ...message } } : {}) },
            opened.componentMessageId,
            {
                label: `the submit of modal \`${modal.custom_id}\``,
                describeListeners: () =>
                    describeListeners(
                        countRoutes(this.client, { modalCustomId: modal.custom_id }).modal,
                        "modal wait",
                        "for it"
                    )
            }
        );
    }

    private commandId(name: string): string {
        let id = this.commandIds.get(name);
        if (!id) this.commandIds.set(name, (id = createSnowflake()));
        return id;
    }

    async command(userId: string, name: string, input?: Message | User | Record<string, unknown>): Promise<InteractionTurn> {
        this.assertActive();
        const [commandName = "", ...path] = name.trim().split(/\s+/);
        const { commands } = this.client.modules;
        let data: Record<string, unknown>;
        let channelId: string = OPTIONS.channelId;

        if (input instanceof Message || input instanceof User) {
            const manager = input instanceof Message ? commands.context.message : commands.context.user;
            const kind = input instanceof Message ? "message" : "user";
            const module =
                manager.getByName(commandName) ??
                fail(
                    `No ${kind} context command '${commandName}'; the registered ones are ${list(manager.getAll().map(c => c.name))}`
                );
            if (path.length) fail(`Context command '${commandName}' has no subcommands`);
            if (input instanceof Message) {
                const raw = this.discord.messages.get(input.id) ?? fail(`Message ${input.id} isn't in the test Discord`);
                channelId = raw.channel_id;
                data = {
                    type: ApplicationCommandType.Message,
                    target_id: raw.id,
                    resolved: { messages: { [raw.id]: raw } }
                };
            } else {
                data = {
                    type: ApplicationCommandType.User,
                    target_id: input.id,
                    resolved: this.resolveIds("user", [input.id])
                };
            }
            data = { id: this.commandId(`${kind}:${module.name}`), name: module.name, ...data };
        } else {
            const module =
                commands.slash.getByName(commandName) ??
                fail(
                    `No slash command '${commandName}'; the registered ones are ${list(commands.slash.getAll().map(c => c.name))}`
                );
            const { options, resolved } = slashCommandData(module.builder.toJSON(), path, input ?? {}, this.resolveIds);
            data = {
                id: this.commandId(`slash:${module.name}`),
                name: module.name,
                type: ApplicationCommandType.ChatInput,
                options,
                ...(Object.keys(resolved).length ? { resolved } : {})
            };
        }

        return this.dispatchInteraction(userId, channelId, InteractionType.ApplicationCommand, { data }, undefined, {
            label: `/${name.trim()}`,
            describeListeners: () => "its command is registered"
        });
    }

    // --- Bot ---
    intercept(match: (req: TestRequest) => boolean, handler: (req: TestRequest) => unknown): () => void {
        return this.discord.intercept(match, handler);
    }

    until<T>(check: () => T | null | undefined | false, options: { timeout?: number } = {}): Promise<T> {
        this.assertActive();
        const first = check();
        if (first) return Promise.resolve(first);

        const timeout = options.timeout ?? this.timeout;
        return new Promise((resolve, reject) => {
            const finish = () => {
                cancel();
                this.checks.delete(recheck);
            };
            const recheck = () => {
                let value: T | null | undefined | false;
                try {
                    value = check();
                } catch (error) {
                    finish();
                    reject(error);
                    return;
                }
                if (!value) return;
                finish();
                resolve(value);
            };
            const cancel = this.schedule(timeout, () => {
                this.checks.delete(recheck);
                reject(new Error(`[vimcord/testing] until() timed out after ${timeout}ms`));
            });
            this.checks.add(recheck);
        });
    }

    async destroy(): Promise<void> {
        if (this.destroyed) return;
        this.destroyed = true;

        // --- Let in-flight work finish ---
        // Ending collectors first resolves prompts and modal waits, so commands awaiting them can return.
        endRoutedCollectors(this.client, "clientDestroy");
        await new Promise<void>(resolve => {
            const cancel = afterRealTime(this.timeout, resolve);
            void Promise.all([...[...this.turns.values()].map(t => t.settled), ...this.orphans]).then(() => {
                cancel();
                resolve();
            });
        });
        for (const cancel of this.timers) cancel();
        this.timers.clear();
        this.checks.clear();

        // --- Tear down ---
        const errors: unknown[] = [];
        try {
            await this.client.destroy();
        } catch (error) {
            errors.push(error);
        }
        setWorkReporter(undefined);

        for (const turn of this.turns.values()) if (turn.error && !turn.observed) errors.push(turn.error);
        errors.push(...this.orphanErrors);
        if (errors.length === 1) throw errors[0];
        if (errors.length) throw new AggregateError(errors, "[vimcord/testing] Handler errors that no `done` observed");
    }
}

/**
 * Starts a real Vimcord client against an in-memory Discord: the same startup as `login()`, real plugins and command
 * routing, no network. One bot can run per process at a time, so destroy it before creating another.
 */
export async function createTestBot(options: TestBotOptions = {}): Promise<TestBot> {
    const { modules = [], botUser, timeout = OPTIONS.timeout, logs = false, rest, ...clientOptions } = options;
    const ids = {
        guild: OPTIONS.guildId,
        channel: OPTIONS.channelId,
        bot: botUser?.id ?? OPTIONS.botId,
        botRole: "bot-role"
    };

    let runtime: TestBotRuntime | undefined;
    const discord = new TestDiscord(
        ids,
        userPayload(ids.bot, { username: botUser?.username ?? OPTIONS.botUsername, bot: true }),
        () => runtime?.notify()
    );
    const client = new Vimcord({
        ...clientOptions,
        intents: [],
        cli: false,
        banner: false,
        syncCommands: false,
        rest: {
            ...rest,
            retries: 0,
            globalRequestsPerSecond: Number.POSITIVE_INFINITY,
            makeRequest: discord.makeRequest
        }
    });
    client.logger.setSilent(!logs);
    client.rest.setToken(OPTIONS.token);
    runtime = new TestBotRuntime(client, discord, timeout, {
        prefix: clientOptions.prefix,
        allowMention: clientOptions.allowMention
    });

    try {
        await client.startClient({
            loadModules: () => registerModules(client, modules),
            connect: async () => discord.connect(client)
        });
    } catch (error) {
        await runtime.destroy().catch(() => {});
        throw error;
    }
    return runtime;
}
