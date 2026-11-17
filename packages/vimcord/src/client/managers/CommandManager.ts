import type { GuildResolvable, Interaction, Message, RESTPostAPIApplicationCommandsJSONBody } from "discord.js";
import type { AbstractModule } from "@/abstracts/AbstractModule.js";
import type { CommandModuleType } from "@/abstracts/index.js";
import type {
    MessageContextCommandModule,
    PrefixCommandModule,
    SlashCommandModule,
    UserContextCommandModule
} from "@/modules/index.js";
import type { Vimcord } from "../Vimcord.js";
import type { ApplicationCommandRegistrationScope, RemoteApplicationCommand } from "./applicationCommandData.js";
import type { CommandFilter } from "./BaseCommandManager.js";

import { Routes } from "discord.js";
import { matchesEnvironment } from "@/abstracts/AbstractModule.js";
import { mapWithConcurrency } from "@/utils/arr.js";
import { resolveGuildId } from "@/utils/clientUtils.js";
import {
    createApplicationCommandKey,
    createApplicationCommandSignature,
    createApplicationCommandUpdatePayload
} from "./applicationCommandData.js";
import { BaseCommandManager } from "./BaseCommandManager.js";

type RestRoute = `/${string}`;

interface PreparedCommand {
    payload: RESTPostAPIApplicationCommandsJSONBody;
    key: string;
    signature: string;
}

interface SyncResult {
    created: number;
    updated: number;
    unchanged: number;
    deleted: number;
}

type CommandPrefixResult = string | string[] | null;

/** Message prefixes to listen for. A function runs once per message, sync or async; returning `null` ignores the message. */
export type CommandPrefix = string | string[] | ((message: Message) => CommandPrefixResult | Promise<CommandPrefixResult>);

export interface CommandRoutingOptions extends DispatchMessageOptions {
    /** Omit to listen only for application commands. */
    prefix?: CommandPrefix;
}

export interface DispatchMessageOptions {
    /** Treat a mention of the bot as a prefix. @default false */
    allowMention?: boolean;
}

const COMMAND_MANAGER_LOGGER = "CommandManager";
// A dispatch reads the token synchronously before any handler can run.
const PREFIX_TRIGGER = /\S+/g;
const GUILD_SYNC_CONCURRENCY = 5;

/** Whether a push covers every loaded command, which is the only time it may delete remote commands. */
function isUnfiltered(filter: CommandFilter): boolean {
    return !filter.names?.length && !filter.category && !filter.tag;
}

/** The guild IDs a command's `registration.guilds` names, or null when it names none. */
function getRegistrationGuildIds(guilds: GuildResolvable[] | undefined): Set<string> | null {
    if (!guilds?.length) return null;
    return new Set(guilds.map(resolveGuildId).filter((id): id is string => id !== null));
}

/** Whether a module can run in this process. Sync pushes only these, so a full sync prunes the rest from Discord. */
function canRun(module: Pick<AbstractModule, "enabled" | "environment">, devMode: boolean): boolean {
    return module.enabled && matchesEnvironment(module.environment, devMode);
}

function formatSyncResult(result: SyncResult): string {
    return `╰ ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.deleted} deleted`;
}

export class PrefixCommandManager extends BaseCommandManager<CommandModuleType.Prefix, PrefixCommandModule> {
    private readonly aliases = new Map<string, PrefixCommandModule[]>();

    constructor(client: Vimcord) {
        super(client);
        this.indexes.set("alias", { key: m => m.aliases, map: this.aliases, isArray: true });
    }

    getByTrigger(trigger: string): PrefixCommandModule | undefined {
        return this.getByName(trigger) ?? this.aliases.get(trigger.toLowerCase())?.[0];
    }
}

export class SlashCommandManager extends BaseCommandManager<CommandModuleType.Slash, SlashCommandModule> {}

export class MessageContextCommandManager extends BaseCommandManager<
    CommandModuleType.MessageContext,
    MessageContextCommandModule
> {}

export class UserContextCommandManager extends BaseCommandManager<CommandModuleType.UserContext, UserContextCommandModule> {}

export class CommandManager {
    readonly prefix: PrefixCommandManager;
    readonly slash: SlashCommandManager;
    readonly context: { message: MessageContextCommandManager; user: UserContextCommandManager };

    private interactionListener: ((interaction: Interaction) => Promise<boolean>) | undefined;
    private messageListener: ((message: Message) => Promise<boolean> | boolean) | undefined;
    private cachedMentionUserId: string | undefined;
    private cachedMentionPrefixes: string[] = [];

    constructor(readonly client: Vimcord) {
        this.prefix = new PrefixCommandManager(client);
        this.slash = new SlashCommandManager(client);
        this.context = { message: new MessageContextCommandManager(client), user: new UserContextCommandManager(client) };
    }

    /**
     * Connects Discord events directly to command dispatch.
     * @internal `login()` installs these from the `prefix` and `allowMention` client options.
     */
    installListeners(options: CommandRoutingOptions = {}): void {
        this.removeListeners();
        this.interactionListener = this.dispatchInteraction.bind(this);
        this.client.on("interactionCreate", this.interactionListener);

        const { prefix } = options;
        if (typeof prefix === "function") {
            this.messageListener = message => this.dispatchWithResolver(message, prefix, options);
        } else if (prefix?.length || options.allowMention) {
            const prefixes = typeof prefix === "string" ? [prefix] : (prefix ?? []);
            this.messageListener = message => this.dispatchMessage(message, prefixes, options);
        } else {
            if (this.prefix.getAll().length) {
                this.client.logger.warn(
                    `[${COMMAND_MANAGER_LOGGER}] Prefix commands are loaded, but neither 'prefix' nor 'allowMention' is set, so they can never run.`
                );
            }
            return;
        }
        this.client.on("messageCreate", this.messageListener);
    }

    /**
     * Removes only the Discord event listeners installed by this manager.
     * @internal `destroy()` calls this.
     */
    removeListeners(): void {
        if (this.interactionListener) this.client.off("interactionCreate", this.interactionListener);
        if (this.messageListener) this.client.off("messageCreate", this.messageListener);
        this.interactionListener = undefined;
        this.messageListener = undefined;
    }

    /**
     * Returns slash and context commands that match the provided filter.
     * @param options Filter options.
     */
    getAllAppCommands(
        options: CommandFilter = {}
    ): (SlashCommandModule | MessageContextCommandModule | UserContextCommandModule)[] {
        return [
            ...this.slash.getAll(options),
            ...this.context.message.getAll(options),
            ...this.context.user.getAll(options)
        ];
    }

    /**
     * Returns context commands that match the provided filter.
     * @param options Filter options.
     */
    getAllContextCommands(options: CommandFilter = {}): (MessageContextCommandModule | UserContextCommandModule)[] {
        return [...this.context.message.getAll(options), ...this.context.user.getAll(options)];
    }

    /**
     * Pushes global app commands to the bot application. Modules that are disabled or whose `environment` excludes the current mode are left out. Without a filter it is a full sync that also deletes remote global commands no pushed module matches; a filtered push never deletes.
     * @param options Filter options.
     * @returns Whether command synchronization completed.
     */
    async push(options: CommandFilter = {}): Promise<boolean> {
        const client = await this.getReadyClient("push app commands");
        if (!client) return false;
        const prune = isUnfiltered(options);

        // --- Command Payloads ---
        const commands = this.getAllAppCommands(options)
            .filter(command => command.registration.global && canRun(command, this.client.$devMode))
            .map(command => this.prepareCommand(command.builder.toJSON(), "global"));
        if (!commands.length && !prune) {
            this.client.logger.module(COMMAND_MANAGER_LOGGER, "✖ There are no app commands to push");
            return false;
        }

        this.client.logger.module(
            COMMAND_MANAGER_LOGGER,
            `↑ Pushing ${commands.length} app command${commands.length === 1 ? "" : "s"}...`
        );

        // --- Remote Sync ---
        const existing = (await client.rest.get(Routes.applicationCommands(client.user.id))) as RemoteApplicationCommand[];
        const result = await this.syncRemoteCommands(commands, existing, {
            scope: "global",
            createRoute: Routes.applicationCommands(client.user.id),
            editRoute: commandId => Routes.applicationCommand(client.user.id, commandId),
            deleteRoute: prune ? commandId => Routes.applicationCommand(client.user.id, commandId) : undefined
        });
        this.client.logger.module(COMMAND_MANAGER_LOGGER, "🗸 Pushed app commands");
        this.client.logger.module(COMMAND_MANAGER_LOGGER, formatSyncResult(result));
        return true;
    }

    /**
     * Pulls app commands from the bot application.
     * @returns Whether command removal completed.
     */
    async pull(): Promise<boolean> {
        const client = await this.getReadyClient("pull app commands");
        if (!client) return false;

        this.client.logger.module(COMMAND_MANAGER_LOGGER, "↓ Pulling app commands...");
        await client.rest.put(Routes.applicationCommands(client.user.id), { body: [] });
        this.client.logger.module(COMMAND_MANAGER_LOGGER, "🗸 Pulled app commands");
        return true;
    }

    /**
     * Pushes app commands to guilds. With `guilds`, each target gets every matching command except those registered to other guilds. Without it, only commands with `registration.guilds` are pushed, to the guilds they name. Modules that are disabled or whose `environment` excludes the current mode are left out of every payload, though the guilds they name are still targeted. Without a filter, remote commands in each targeted guild that are not in its payload are deleted; a filtered push never deletes. A failed guild is logged and the rest continue.
     * @param options Filter options and explicit target guilds.
     * @returns Whether every targeted guild synchronized.
     */
    async pushByGuild(options: CommandFilter & { guilds?: string[] } = {}): Promise<boolean> {
        const client = await this.getReadyClient("push app commands by guild");
        if (!client) return false;
        const prune = isUnfiltered(options);
        const explicit = Boolean(options.guilds?.length);

        // --- Command Payloads ---
        const scoped = this.getAllAppCommands(options)
            .map(c => ({ targets: getRegistrationGuildIds(c.registration.guilds), command: c }))
            .filter(c => explicit || c.targets);
        const prepared = scoped
            .filter(c => canRun(c.command, this.client.$devMode))
            .map(c => ({ targets: c.targets, command: this.prepareCommand(c.command.builder.toJSON(), "guild") }));
        // A guild named only by a module that cannot run is still visited, so a full sync prunes that module there
        const guildIds = explicit ? options.guilds! : [...new Set(scoped.flatMap(c => [...c.targets!]))];
        if (!guildIds.length || (explicit && !prepared.length)) {
            this.client.logger.module(COMMAND_MANAGER_LOGGER, "✖ There are no app commands to register");
            return false;
        }

        this.client.logger.module(
            COMMAND_MANAGER_LOGGER,
            `↑ Pushing app commands to ${guildIds.length} guild${guildIds.length === 1 ? "" : "s"}...`
        );

        // --- Remote Sync ---
        // Bounded concurrency; a large guild count would otherwise fire every REST request at once
        let failed = 0;
        await mapWithConcurrency(guildIds, GUILD_SYNC_CONCURRENCY, async guildId => {
            const payload = prepared.filter(c => !c.targets || c.targets.has(guildId)).map(c => c.command);
            if (!payload.length && !prune) {
                this.client.logger.debug(`[${COMMAND_MANAGER_LOGGER}] Skipping ${guildId}, no commands target this guild`);
                return;
            }

            const guildName = client.guilds.cache.get(guildId)?.name ?? "n/a";
            try {
                const existing = (await client.rest.get(
                    Routes.applicationGuildCommands(client.user.id, guildId)
                )) as RemoteApplicationCommand[];
                const result = await this.syncRemoteCommands(payload, existing, {
                    scope: "guild",
                    createRoute: Routes.applicationGuildCommands(client.user.id, guildId),
                    editRoute: commandId => Routes.applicationGuildCommand(client.user.id, guildId, commandId),
                    deleteRoute: prune
                        ? commandId => Routes.applicationGuildCommand(client.user.id, guildId, commandId)
                        : undefined
                });
                this.client.logger.module(COMMAND_MANAGER_LOGGER, `Pushed app commands to ${guildName} (${guildId})`);
                this.client.logger.module(COMMAND_MANAGER_LOGGER, formatSyncResult(result));
            } catch (error) {
                failed++;
                this.client.logger.error(
                    `[${COMMAND_MANAGER_LOGGER}] Failed to push app commands to ${guildName} (${guildId})`,
                    error as Error
                );
            }
        });

        this.client.logger.module(
            COMMAND_MANAGER_LOGGER,
            `🗸 Finished pushing app commands to ${guildIds.length - failed} of ${guildIds.length} guild${guildIds.length === 1 ? "" : "s"}`
        );
        return !failed;
    }

    /**
     * Pulls app commands from each guild the bot application is in.
     * @param options Filter options.
     * @returns Whether command removal completed.
     */
    async pullByGuild(options: { guilds?: string[] } = {}): Promise<boolean> {
        const client = await this.getReadyClient("pull app commands by guild");
        if (!client) return false;

        // Empty each guild command registry instead of deleting commands one at a time
        const guildIds = options.guilds?.length ? options.guilds : client.guilds.cache.map(guild => guild.id);
        this.client.logger.module(
            COMMAND_MANAGER_LOGGER,
            `↓ Pulling app commands from ${guildIds.length} guild${guildIds.length === 1 ? "" : "s"}...`
        );

        await mapWithConcurrency(guildIds, GUILD_SYNC_CONCURRENCY, async guildId => {
            await client.rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body: [] });
            const guildName = client.guilds.cache.get(guildId)?.name ?? "n/a";
            this.client.logger.module(COMMAND_MANAGER_LOGGER, `Pulled app commands from ${guildName} (${guildId})`);
        });

        this.client.logger.module(
            COMMAND_MANAGER_LOGGER,
            `🗸 Finished pulling app commands from ${guildIds.length} guild${guildIds.length === 1 ? "" : "s"}`
        );
        return true;
    }

    /**
     * Dispatches a Discord interaction to the matching slash or context command module.
     * @internal
     */
    dispatchInteraction(interaction: Interaction): Promise<boolean> {
        if (interaction.isChatInputCommand()) {
            const command = this.slash.getByName(interaction.commandName);
            return command ? command.dispatch(interaction) : Promise.resolve(false);
        }
        if (interaction.isMessageContextMenuCommand()) {
            const command = this.context.message.getByName(interaction.commandName);
            return command ? command.dispatch(interaction) : Promise.resolve(false);
        }
        if (interaction.isUserContextMenuCommand()) {
            const command = this.context.user.getByName(interaction.commandName);
            return command ? command.dispatch(interaction) : Promise.resolve(false);
        }
        // Autocomplete bypasses command tests and usage timing; it fires on every keystroke.
        if (interaction.isAutocomplete()) {
            return this.slash.getByName(interaction.commandName)?.handleAutocomplete(interaction) ?? Promise.resolve(false);
        }
        return Promise.resolve(false);
    }

    /** Resolves a function prefix once for this message. A failed resolver ignores the message. */
    private dispatchWithResolver(
        message: Message,
        resolver: Extract<CommandPrefix, Function>,
        options: DispatchMessageOptions
    ): Promise<boolean> | boolean {
        // Without content (or the MessageContent intent) no prefix can match, so skip the resolver's lookup.
        if (!message.content) return false;

        const dispatch = (result: CommandPrefixResult) => {
            if (result === null) return false;
            return this.dispatchMessage(message, typeof result === "string" ? [result] : result, options);
        };
        const failed = (error: unknown) => {
            this.client.logger.error(`[${COMMAND_MANAGER_LOGGER}] The prefix function failed`, error as Error);
            return false;
        };

        try {
            const result = resolver(message);
            return result instanceof Promise ? result.then(dispatch).catch(failed) : dispatch(result);
        } catch (error) {
            return failed(error);
        }
    }

    /**
     * Dispatches a Discord message to the matching prefix command module.
     * @internal
     */
    dispatchMessage(message: Message, allowedPrefixes: string[], options: DispatchMessageOptions = {}): Promise<boolean> {
        const prefix = this.findLongestPrefix(
            message.content,
            allowedPrefixes,
            options.allowMention ? this.getMentionPrefixes() : undefined
        );
        if (!prefix) return Promise.resolve(false);

        // The first token after the prefix is the command name or alias
        PREFIX_TRIGGER.lastIndex = prefix.length;
        const trigger = PREFIX_TRIGGER.exec(message.content)?.[0];
        if (!trigger) return Promise.resolve(false);

        const command = this.prefix.getByTrigger(trigger);
        if (!command) return Promise.resolve(false);

        return command.dispatch(message, prefix, trigger);
    }

    /** Mention forms Discord may send for this bot. Rebuilt only if the client user changes. */
    private getMentionPrefixes(): string[] {
        const userId = this.client.user?.id;
        if (!userId) return [];

        if (this.cachedMentionUserId !== userId) {
            this.cachedMentionUserId = userId;
            this.cachedMentionPrefixes = [`<@${userId}>`, `<@!${userId}>`];
        }
        return this.cachedMentionPrefixes;
    }

    /** Returns the longest prefix the content starts with, so "!!" wins over "!". */
    private findLongestPrefix(
        content: string,
        prefixes: readonly string[],
        mentions?: readonly string[]
    ): string | undefined {
        let match: string | undefined;
        for (const candidate of prefixes) {
            if (candidate.length > (match?.length ?? 0) && content.startsWith(candidate)) match = candidate;
        }
        if (!mentions) return match;
        for (const candidate of mentions) {
            if (candidate.length > (match?.length ?? 0) && content.startsWith(candidate)) match = candidate;
        }
        return match;
    }

    private async getReadyClient(action: string): Promise<Vimcord<true> | null> {
        const ready = await this.client.awaitReady();
        if (!ready || !this.client.isReady()) {
            // REST routes need the application id from the ready client user
            this.client.logger.error(`[${COMMAND_MANAGER_LOGGER}] Failed to ${action}: client is not ready`);
            return null;
        }

        return this.client;
    }

    private prepareCommand(
        payload: RESTPostAPIApplicationCommandsJSONBody,
        scope: ApplicationCommandRegistrationScope
    ): PreparedCommand {
        return {
            payload,
            key: createApplicationCommandKey(payload),
            signature: createApplicationCommandSignature(payload, scope)
        };
    }

    /** Creates missing commands and patches changed ones in one scope, then deletes unmatched remote commands when `deleteRoute` is given. */
    private async syncRemoteCommands(
        commands: PreparedCommand[],
        existing: RemoteApplicationCommand[],
        routes: {
            scope: ApplicationCommandRegistrationScope;
            createRoute: RestRoute;
            editRoute(commandId: string): RestRoute;
            deleteRoute?(commandId: string): RestRoute;
        }
    ): Promise<SyncResult> {
        const result: SyncResult = { created: 0, updated: 0, unchanged: 0, deleted: 0 };

        // Name and type form Discord's stable command identity across local and remote payloads
        const existingByKey = new Map(existing.map(command => [createApplicationCommandKey(command), command]));

        for (const command of commands) {
            const existingCommand = existingByKey.get(command.key);
            existingByKey.delete(command.key);
            if (!existingCommand) {
                // Missing remote commands can be created without disturbing existing ids
                await this.client.rest.post(routes.createRoute, { body: command.payload });
                result.created++;
                continue;
            }

            if (command.signature !== createApplicationCommandSignature(existingCommand, routes.scope)) {
                // Patch changed commands so unchanged command ids and permissions stay intact
                await this.client.rest.patch(routes.editRoute(existingCommand.id), {
                    body: createApplicationCommandUpdatePayload(command.payload, routes.scope)
                });
                result.updated++;
                continue;
            }

            result.unchanged++;
        }

        // Whatever is left has no local module
        if (!routes.deleteRoute) return result;
        for (const stale of existingByKey.values()) {
            await this.client.rest.delete(routes.deleteRoute(stale.id));
            result.deleted++;
        }
        return result;
    }
}
