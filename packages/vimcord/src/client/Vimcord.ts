import type { ClientOptions, FetchGuildOptions, Guild, User, UserResolvable } from "discord.js";
import type { GlobalCommandHooks } from "@/commands/commandHooks.js";
import type { VimcordPlugin } from "@/plugins/Plugin.js";
import type { PartialDeep } from "@/types/helpers.js";
import type { UxConfig } from "@/ux/uxConfig.js";
import type { AppGlobals, StaffGlobals, StaffOptions } from "./globals.js";
import type { CommandPrefix, CommandRoutingOptions } from "./managers/CommandManager.js";
import type { AppModules } from "./managers/ModuleManager.js";
import type { VimcordStartupBannerHandle } from "./VimcordLogger.js";

import EventEmitter from "node:events";
import { Client } from "discord.js";
import { ModuleManager } from "@/client/managers/ModuleManager.js";
import { VimcordError } from "@/errors/VimcordError.js";
import { PluginManager } from "@/plugins/index.js";
import { fetchGuild, fetchUser } from "@/utils/clientUtils.js";
import { applyUxConfig, resetUxConfig, uxConfig } from "@/ux/uxConfig.js";
import { defaultAppGlobals, defaultStaffGlobals } from "./globals.js";
import { StatusManager } from "./StatusManager.js";
import { VimcordLogger } from "./VimcordLogger.js";

export type VimcordEvents = {
    /** Emitted when a Vimcord client is constructed. */
    create: [Vimcord];
    /** Emitted after the Vimcord client is destroyed. */
    destroy: [Vimcord];
    /** Emitted when the Vimcord client becomes ready. */
    ready: [Vimcord];
};

/** Remembers users missing from the staff guild, so failed staff checks don't fetch the member on every command. */
const STAFF_ROLE_MISS_CACHE = { ttl: 60_000, maxSize: 1_000 } as const;

/** Discord.js client options plus Vimcord settings. */
export interface VimcordClientOptions extends ClientOptions, Partial<AppGlobals> {
    /** Bot staff configuration, exposed on `client.staff`. */
    staff?: StaffOptions;
    /** Plugins installed during `login()` in dependency order. @default [] */
    plugins?: VimcordPlugin[];
    /** Module directories imported by `login()`. A path string loads `.slash`, `.prefix`, `.mctx`, `.uctx`, and `.event` files under it. */
    modules?: AppModules;
    /** Message prefixes. Omit to listen only for application commands. */
    prefix?: CommandPrefix;
    /** Treat a mention of the bot as a prefix. @default false */
    allowMention?: boolean;
    /** Sync global and guild application commands on ready, pruning stale remote commands. @default true */
    syncCommands?: boolean;
    /** Global command hooks: top-level hooks apply to all commands; `prefix`, `slash`, and `context` scope to one kind. */
    hooks?: GlobalCommandHooks;
    /** UX defaults merged over the built-in config (`devMode` follows the client). */
    ux?: PartialDeep<Omit<UxConfig, "devMode">>;
}

/** Discord.js client with modules, plugins, command routing, and shared bot settings. */
export class Vimcord<Ready extends boolean = boolean> extends Client<Ready> {
    /** The one live Vimcord client for this process. */
    private static instance: Vimcord | undefined;
    /** Global event emitter for Vimcord client lifecycle events. */
    static $events = new EventEmitter<VimcordEvents>().setMaxListeners(0);

    /** Gets the live Vimcord client for this process. */
    static getInstance(): Vimcord | undefined {
        return Vimcord.instance;
    }

    /** Logger for this client's lifecycle and commands. */
    readonly logger: VimcordLogger;

    /** Bot name displayed in logs and the startup banner. */
    name: string;
    /** Bot version displayed in logs. */
    version: string;
    /** Logs delivery, preparation, and execution timings for completed commands. */
    commandLogging: boolean;
    /** Whether this client attaches to an initialized process CLI. */
    readonly cli: boolean;
    /** Whether the startup ASCII banner prints during login. */
    readonly banner: boolean;
    /** Resolved staff users, roles, and staff guild. */
    readonly staff: StaffGlobals;
    /** Global command hooks shared across commands. */
    hooks: GlobalCommandHooks | undefined;

    /** Plugin registration and lifecycle manager. */
    readonly plugins: PluginManager;
    /** Loaded commands, events, and their managers. */
    readonly modules: ModuleManager;
    /** Presence profile and rotation manager. */
    readonly status: StatusManager;

    private _devMode: boolean;
    private _verbose: boolean;
    private readonly awaitReadyWaiters = new Set<(ready: boolean) => void>();
    private readonly handleAwaitReady = (): void => this.resolveAwaitReady(true);
    private startupBannerHandle: VimcordStartupBannerHandle | undefined;
    private readonly pendingStaffRoleLookups = new Map<string, Promise<string[]>>();
    /** User ID to the time its staff guild member miss expires. */
    private readonly staffRoleMisses = new Map<string, number>();
    private readonly moduleImports: AppModules | undefined;
    private readonly commandRouting: CommandRoutingOptions;
    private loginStarted = false;

    constructor(options: VimcordClientOptions) {
        if (Vimcord.instance) throw new VimcordError("Only one Vimcord client can exist in a process", "CLIENT_ERROR");

        const defaults = defaultAppGlobals(options.version);
        const {
            name = defaults.name,
            version = defaults.version,
            devMode = defaults.devMode,
            verbose = defaults.verbose,
            commandLogging = defaults.commandLogging,
            cli = defaults.cli,
            banner = defaults.banner,
            staff,
            plugins,
            modules,
            prefix,
            allowMention,
            syncCommands = true,
            hooks,
            ux,
            ...clientOptions
        } = options;

        super(clientOptions);

        this.name = name;
        this.version = version;
        this._devMode = devMode;
        this._verbose = verbose;
        this.commandLogging = commandLogging;
        this.cli = cli;
        this.banner = banner;
        this.staff = { ...defaultStaffGlobals(), ...staff };
        this.hooks = hooks;
        this.moduleImports = modules;
        this.commandRouting = { prefix, allowMention };
        applyUxConfig({ ...ux, devMode });

        this.logger = new VimcordLogger({ verbose });

        this.plugins = new PluginManager(this, plugins);
        this.modules = new ModuleManager(this);
        this.status = new StatusManager(this);

        Vimcord.instance = this;
        Vimcord.$events.emit("create", this);

        this.once("clientReady", () => {
            Vimcord.$events.emit("ready", this);
            this.startupBannerHandle?.complete();
            this.startupBannerHandle = undefined;
            this.logger.clientReady(this as Vimcord<true>);
            if (syncCommands) void this.syncApplicationCommands();
        });
    }

    /** Current dev mode state. Updating it also syncs UX colors. */
    get devMode(): boolean {
        return this._devMode;
    }
    set devMode(mode: boolean) {
        this._devMode = mode;
        uxConfig.devMode = mode;
    }

    /** Current verbose logging state. Updating it also updates the client logger. */
    get verbose(): boolean {
        return this._verbose;
    }
    set verbose(mode: boolean) {
        this._verbose = mode;
        this.logger.setVerbose(mode);
    }

    // --- Main ---
    /** Fully syncs global commands, and guild commands in the guilds modules name. Each scope logs its own failure, so neither can stop the bot or the other scope. */
    private async syncApplicationCommands(): Promise<void> {
        const { commands } = this.modules;
        const appCommands = commands.getAllAppCommands();
        if (!appCommands.length) return;

        const sync = async (scope: string, run: () => Promise<boolean>): Promise<void> => {
            try {
                await run();
            } catch (error) {
                this.logger.error(`[Vimcord] Failed to sync ${scope} application commands`, error as Error);
            }
        };
        const tasks = [sync("global", () => commands.push())];
        if (appCommands.some(command => command.registration.guilds?.length)) {
            tasks.push(sync("guild", () => commands.pushByGuild()));
        }
        await Promise.all(tasks);
    }

    /** Releases everything a failed login acquired so calling `login()` again starts clean. */
    private async cleanupFailedLogin(): Promise<void> {
        this.loginStarted = false;
        this.modules.unload();
        try {
            await this.plugins.unload();
        } catch (cleanupError) {
            this.logger.error("[Vimcord] Failed to clean up plugins after a failed login", cleanupError as Error);
        }

        this.startupBannerHandle?.clear();
        this.startupBannerHandle = undefined;
    }

    /** Installs plugins, loads modules, attaches command routing, and logs in. Defaults to `TOKEN_DEV` in dev mode, otherwise `TOKEN`. */
    override async login(token?: string): Promise<string> {
        if (this.loginStarted) throw new VimcordError("login() was already called on this client", "CLIENT_ERROR");
        this.loginStarted = true;

        try {
            if (this.banner) this.startupBannerHandle = this.logger.startupBanner(this);

            // --- Plugins ---
            if (this.plugins.getAll().length) this.logger.log("Loading plugins...");
            await this.plugins.load();

            // Read after plugins so DotEnvPlugin can supply it, but before migrations and other startup work.
            token ??= this.devMode ? process.env.TOKEN_DEV : process.env.TOKEN;
            if (!token) {
                throw new Error(
                    `TOKEN Missing; ${this.devMode ? "devMode is enabled, but TOKEN_DEV is not set" : "TOKEN not set"}`
                );
            }

            await this.plugins.runInstalledStep();

            // --- Modules ---
            if (this.moduleImports) await this.modules.load(this.moduleImports);
            this.modules.commands.installListeners(this.commandRouting);

            // --- Gateway ---
            this.logger.log("Logging in to Discord...");
            return await super.login(token);
        } catch (err) {
            await this.cleanupFailedLogin();
            throw new VimcordError(`Failed to login\n╰ ${(err as Error).message}`, "CLIENT_ERROR", { cause: err });
        }
    }

    /** Unloads modules and plugins, restores the default UX config, then destroys the client. */
    override async destroy(): Promise<void> {
        this.startupBannerHandle?.clear();
        this.startupBannerHandle = undefined;
        this.resolveAwaitReady(false);
        this.loginStarted = false;
        this.staffRoleMisses.clear();

        const errors: unknown[] = [];
        try {
            this.status.destroy();
        } catch (error) {
            errors.push(error);
        }
        try {
            this.modules.unload();
        } catch (error) {
            errors.push(error);
        }
        try {
            await this.plugins.unload();
        } catch (error) {
            errors.push(error);
        }
        try {
            await super.destroy();
        } catch (error) {
            errors.push(error);
        }

        if (Vimcord.instance === this) {
            Vimcord.instance = undefined;
            resetUxConfig();
        }
        Vimcord.$events.emit("destroy", this);

        if (errors.length) throw new AggregateError(errors, "Failed to destroy Vimcord cleanly");
    }

    /** Waits for the client to become ready, returning `false` if `timeout` (default `60_000`ms) expires. */
    async awaitReady(timeout: number = 60_000): Promise<boolean> {
        if (this.isReady()) return true;

        return new Promise(resolve => {
            let settled = false;
            const finish = (ready: boolean): void => {
                if (settled) return;

                settled = true;
                clearTimeout(timer);
                this.awaitReadyWaiters.delete(finish);
                if (!this.awaitReadyWaiters.size) this.off("clientReady", this.handleAwaitReady);
                resolve(ready);
            };
            const timer = setTimeout(() => finish(false), timeout);

            const listen = !this.awaitReadyWaiters.size;
            this.awaitReadyWaiters.add(finish);
            if (listen) this.on("clientReady", this.handleAwaitReady);
        });
    }

    private resolveAwaitReady(ready: boolean): void {
        for (const finish of [...this.awaitReadyWaiters]) finish(ready);
    }

    /** Fetches a guild, checking the cache first unless `force` is set. */
    async fetchGuild(options: string | FetchGuildOptions | null | undefined): Promise<Guild | null> {
        return fetchGuild(this, options);
    }

    /** Fetches a user, checking the cache first. */
    async fetchUser(user: UserResolvable | null | undefined): Promise<User | null> {
        return fetchUser(this, user);
    }

    private rememberStaffRoleMiss(userId: string): void {
        this.staffRoleMisses.delete(userId);
        if (this.staffRoleMisses.size >= STAFF_ROLE_MISS_CACHE.maxSize) {
            const oldest = this.staffRoleMisses.keys().next().value;
            if (oldest !== undefined) this.staffRoleMisses.delete(oldest);
        }
        this.staffRoleMisses.set(userId, Date.now() + STAFF_ROLE_MISS_CACHE.ttl);
    }

    /**
     * Returns the role IDs a user holds in the configured staff guild, sharing concurrent lookups.
     * A user missing from the guild is remembered for a short time instead of being fetched again.
     */
    async getStaffGuildRoleIds(userId: string): Promise<string[]> {
        if (!this.staff.guildId) return [];

        const pending = this.pendingStaffRoleLookups.get(userId);
        if (pending) return await pending;

        const lookup = (async () => {
            const guild = await this.fetchGuild(this.staff.guildId);
            if (!guild) return [];
            if (!guild.members.cache.has(userId) && (this.staffRoleMisses.get(userId) ?? 0) > Date.now()) return [];

            const member = await guild.members.fetch(userId).catch(() => null);
            if (!member) {
                this.rememberStaffRoleMiss(userId);
                return [];
            }

            this.staffRoleMisses.delete(userId);
            return [...member.roles.cache.keys()];
        })();

        this.pendingStaffRoleLookups.set(userId, lookup);
        try {
            return await lookup;
        } finally {
            this.pendingStaffRoleLookups.delete(userId);
        }
    }

    /** Checks whether a user is configured as bot staff. */
    async isBotStaff(userId: string): Promise<boolean> {
        if (this.staff.users.includes(userId)) return true;
        if (!this.staff.roles.length) return false;

        const staffGuildRoleIds = await this.getStaffGuildRoleIds(userId);
        return this.staff.roles.some(roleId => staffGuildRoleIds.includes(roleId));
    }
}
