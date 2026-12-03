import type { Guild, GuildMember } from "discord.js";
import type { CommandModuleHookContext, CommandModuleType } from "@/abstracts/commands/CommandModuleTypeKit.js";
import type { VimcordClientOptions } from "./Vimcord.js";

import EventEmitter from "node:events";
import { Client, DiscordAPIError, Status } from "discord.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { testCommandPermissions } from "@/commands/commandPermissions.js";
import { VimcordPlugin } from "@/plugins/Plugin.js";
import { resolveEmbedColor, uxConfig } from "@/ux/uxConfig.js";
import { Vimcord } from "./Vimcord.js";

let client: Vimcord | undefined;

function createClient(options: Partial<VimcordClientOptions> = {}): Vimcord {
    client = new Vimcord({ intents: [], banner: false, ...options });
    client.logger.clientReady = vi.fn();
    return client;
}

class RecordingPlugin extends VimcordPlugin {
    name: string;
    installCalls = 0;
    uninstallCalls = 0;

    constructor(
        name: string,
        private readonly options: { failInstall?: boolean; failUninstall?: boolean } = {}
    ) {
        super();
        this.name = name;
    }

    override install(): void {
        this.installCalls++;
        if (this.options.failInstall) throw new Error(`${this.name} install failed`);
    }

    override uninstall(): void {
        this.uninstallCalls++;
        if (this.options.failUninstall) throw new Error(`${this.name} uninstall failed`);
    }
}

/** Stands in for the gateway: marks the client ready the way discord.js does once READY and the guilds arrive. */
function mockGateway(onConnect?: () => void) {
    return vi.spyOn(Client.prototype, "login").mockImplementation(async function (this: Client) {
        onConnect?.();
        this.ws.status = Status.Ready;
        (this as unknown as EventEmitter).emit("clientReady", this);
        return "token";
    });
}

afterEach(async () => {
    await client?.destroy();
    client = undefined;
    vi.restoreAllMocks();
});

describe("Vimcord.awaitReady", () => {
    it("gives callers independent deadlines and removes the shared listener after timeout", async () => {
        const client = createClient();
        const baseline = client.listenerCount("clientReady");
        const shortWait = client.awaitReady(1);
        const longWait = client.awaitReady(20);

        expect(client.listenerCount("clientReady")).toBe(baseline + 1);
        await expect(shortWait).resolves.toBe(false);
        expect(client.listenerCount("clientReady")).toBe(baseline + 1);
        await expect(longWait).resolves.toBe(false);
        expect(client.listenerCount("clientReady")).toBe(baseline);
    });

    it("settles concurrent waiters from one ready listener", async () => {
        const client = createClient();
        const baseline = client.listenerCount("clientReady");
        const waits = [client.awaitReady(), client.awaitReady(), client.awaitReady()];
        expect(client.listenerCount("clientReady")).toBe(baseline + 1);

        (client as unknown as EventEmitter).emit("clientReady");
        await expect(Promise.all(waits)).resolves.toEqual([true, true, true]);
        expect(client.listenerCount("clientReady")).toBe(1);
    });

    it("finishes client cleanup after a plugin uninstall failure", async () => {
        const plugin = new RecordingPlugin("failing", { failUninstall: true });
        const client = createClient({ plugins: [plugin] });
        await client.plugins.load();

        const wait = client.awaitReady();
        const destroyed = vi.fn();
        const destroyClient = vi.spyOn(Client.prototype, "destroy");
        Vimcord.$events.once("destroy", destroyed);

        await expect(client.destroy()).rejects.toThrow(AggregateError);

        await expect(wait).resolves.toBe(false);
        expect(destroyClient).toHaveBeenCalled();
        expect(Vimcord.getInstance()).toBeUndefined();
        expect(destroyed).toHaveBeenCalledWith(client);
    });
});

describe("Vimcord.login plugin cleanup", () => {
    it("cleans up already-installed plugins when a later login step fails", async () => {
        const plugin = new RecordingPlugin("service");
        const client = createClient({ plugins: [plugin] });
        vi.spyOn(Client.prototype, "login").mockRejectedValue(new Error("network down"));

        await expect(client.login("token")).rejects.toThrow(/network down/);

        expect(plugin.installCalls).toBe(1);
        expect(plugin.uninstallCalls).toBe(1);
        expect(client.plugins.isInstalled(plugin.name)).toBe(false);
    });

    it("keeps the login failure as the primary error even when plugin cleanup also fails", async () => {
        const plugin = new RecordingPlugin("service", { failUninstall: true });
        const client = createClient({ plugins: [plugin] });
        vi.spyOn(Client.prototype, "login").mockRejectedValue(new Error("network down"));

        await expect(client.login("token")).rejects.toThrow(/network down/);
        expect(client.plugins.isInstalled(plugin.name)).toBe(false);
    });
});

describe("Vimcord.login startup", () => {
    it("runs plugins, the plugin step, modules, the gateway, the ready step, then listeners, in that order", async () => {
        const order: string[] = [];
        const installed: boolean[] = [];
        class Step extends RecordingPlugin {
            override install(): void {
                order.push(`install:${this.name}`);
            }
            override onPluginsInstalled(): void {
                order.push(`step:${this.name}`);
                installed.push(client!.plugins.isInstalled("a") && client!.plugins.isInstalled("b"));
            }
            override onReady(): void {
                order.push(`ready:${this.name}:${client!.isReady()}:${client!.listenerCount("messageCreate")}`);
            }
        }
        const client = createClient({
            plugins: [new Step("a"), new Step("b")],
            modules: {},
            prefix: "!"
        });
        vi.spyOn(client.modules, "load").mockImplementation(async () => {
            order.push("modules");
        });
        mockGateway(() => {
            order.push(`gateway:${client.listenerCount("interactionCreate")}:${client.listenerCount("messageCreate")}`);
        });

        await client.login("token");

        expect(order).toEqual([
            "install:a",
            "install:b",
            "step:a",
            "step:b",
            "modules",
            "gateway:0:0",
            "ready:a:true:0",
            "ready:b:true:0"
        ]);
        expect(installed).toEqual([true, true]);
        expect(client.listenerCount("interactionCreate")).toBe(1);
        expect(client.listenerCount("messageCreate")).toBe(1);
    });

    it("disconnects and releases plugins and modules when a plugin's ready step fails, and can log in again", async () => {
        let fail = true;
        class Ready extends RecordingPlugin {
            override onReady(): void {
                if (fail) throw new Error("ready step failed");
            }
        }
        const plugin = new Ready("ready");
        const client = createClient({ plugins: [plugin], prefix: "!" });
        const gateway = mockGateway();
        const disconnect = vi.spyOn(Client.prototype, "destroy");

        const error = (await client.login("token").catch(e => e)) as Error;

        expect(error.message).toMatch(/ready step failed/);
        expect(disconnect).toHaveBeenCalledOnce();
        expect(plugin.uninstallCalls).toBe(1);
        expect(client.plugins.isInstalled("ready")).toBe(false);
        expect(client.listenerCount("messageCreate")).toBe(0);
        expect(Vimcord.getInstance()).toBe(client);

        fail = false;
        await client.login("token");
        expect(gateway).toHaveBeenCalledTimes(2);
        expect(plugin.installCalls).toBe(2);
        expect(client.listenerCount("messageCreate")).toBe(1);
    });

    it("rejects a missing token before running the plugin step", async () => {
        const step = vi.fn();
        class Step extends RecordingPlugin {
            override onPluginsInstalled(): void {
                step();
            }
        }
        const client = createClient({ plugins: [new Step("a")] });
        vi.stubEnv("TOKEN", "");
        vi.stubEnv("TOKEN_DEV", "");

        await expect(client.login()).rejects.toThrow(/TOKEN Missing/);

        expect(step).not.toHaveBeenCalled();
        vi.unstubAllEnvs();
    });

    it("uninstalls every plugin when the plugin step fails, and can retry with the same plugins", async () => {
        let fail = true;
        class Step extends RecordingPlugin {
            override onPluginsInstalled(): void {
                if (fail) throw new Error("migration failed");
            }
        }
        const first = new RecordingPlugin("first");
        const failing = new Step("failing");
        const client = createClient({ plugins: [first, failing] });
        const gateway = mockGateway();

        const error = (await client.login("token").catch(e => e)) as Error;

        expect(error.message).toMatch(/migration failed/);
        expect(error.cause).toBeInstanceOf(Error);
        expect(gateway).not.toHaveBeenCalled();
        expect(first.uninstallCalls).toBe(1);
        expect(failing.uninstallCalls).toBe(1);

        fail = false;
        await client.login("token");
        expect(first.installCalls).toBe(2);
        expect(gateway).toHaveBeenCalledOnce();
    });

    it("refuses a second login without tearing down the running client", async () => {
        const plugin = new RecordingPlugin("service");
        const client = createClient({ plugins: [plugin] });
        mockGateway();
        await client.login("token");

        await expect(client.login("token")).rejects.toThrow(/already called/);

        expect(plugin.uninstallCalls).toBe(0);
        expect(client.plugins.isInstalled("service")).toBe(true);
    });

    it("removes the command listeners on destroy", async () => {
        const client = createClient({ prefix: "!" });
        mockGateway();
        await client.login("token");
        expect(client.listenerCount("messageCreate")).toBe(1);

        await client.destroy();

        expect(client.listenerCount("interactionCreate")).toBe(0);
        expect(client.listenerCount("messageCreate")).toBe(0);
    });

    it("strips Vimcord settings before configuring Discord.js", () => {
        const client = createClient({ name: "Bot", staff: { users: ["1"] }, closeTimeout: 1234 });
        expect(client.options).toMatchObject({ closeTimeout: 1234 });
        expect(client.options).not.toHaveProperty("name");
        expect(client.options).not.toHaveProperty("staff");
        expect(client.name).toBe("Bot");
        expect(client.staff.users).toEqual(["1"]);
    });

    it("falls back to version 1.0.0 when package.json is absent from cwd", () => {
        vi.spyOn(process, "cwd").mockReturnValue("/nonexistent-vimcord-dir");
        const client = createClient();
        expect(client.version).toBe("1.0.0");
    });
});

describe("Vimcord command sync", () => {
    function createSyncClient(options: Partial<VimcordClientOptions> = {}) {
        const client = createClient(options);
        const commands = client.modules.commands;
        const push = vi.spyOn(commands, "push").mockResolvedValue(true);
        const pushByGuild = vi.spyOn(commands, "pushByGuild").mockResolvedValue(true);
        const getAll = vi
            .spyOn(commands, "getAllAppCommands")
            .mockReturnValue([{ registration: { global: true } }] as never);
        return { client, push, pushByGuild, getAll };
    }

    const settle = () => new Promise(resolve => setImmediate(resolve));

    it("syncs guild scope only when a module names guilds, without a failed global sync stopping it", async () => {
        const { client, push, pushByGuild, getAll } = createSyncClient();
        (client as unknown as EventEmitter).emit("clientReady");
        await settle();
        expect(pushByGuild).not.toHaveBeenCalled();

        getAll.mockReturnValue([{ registration: { global: false, guilds: ["staff"] } }] as never);
        push.mockRejectedValue(new Error("rest down"));
        const logged = vi.spyOn(client.logger, "error").mockImplementation(() => {});
        await (client as unknown as { syncApplicationCommands(): Promise<void> }).syncApplicationCommands();
        expect(logged).toHaveBeenCalledOnce();
        expect(pushByGuild).toHaveBeenCalledExactlyOnceWith();
    });

    it("syncs once the client is ready, and not before", () => {
        const { client, push } = createSyncClient();
        expect(push).not.toHaveBeenCalled();
        (client as unknown as EventEmitter).emit("clientReady");
        expect(push).toHaveBeenCalledOnce();
    });

    it("skips syncing with syncCommands: false", () => {
        const { client, push } = createSyncClient({ syncCommands: false });
        (client as unknown as EventEmitter).emit("clientReady");
        expect(push).not.toHaveBeenCalled();
    });

    it("logs a sync failure instead of raising it", async () => {
        const { client, push } = createSyncClient();
        const logged = vi.spyOn(client.logger, "error").mockImplementation(() => {});
        push.mockRejectedValue(new Error("rest down"));
        (client as unknown as EventEmitter).emit("clientReady");
        await new Promise(resolve => setImmediate(resolve));
        expect(logged).toHaveBeenCalledOnce();
    });
});

describe("Vimcord ux option", () => {
    it("applies embedColorDev from the constructor option and the devMode setter", () => {
        const client = createClient({ devMode: true, ux: { embedColor: "#111111", embedColorDev: "#222222" } });
        expect(resolveEmbedColor()).toBe("#222222");

        client.devMode = false;
        expect(resolveEmbedColor()).toBe("#111111");
    });

    it("merges nested sections over the defaults and restores them on destroy", async () => {
        const defaults = structuredClone(uxConfig.command);
        const client = createClient({ ux: { command: { error: null } } });
        expect(uxConfig.command).toEqual({ ...defaults, error: null });

        await client.destroy();
        expect(uxConfig.command).toEqual(defaults);
    });
});

// These assignments are checked by pnpm check, including non-literal staff options.
const staffWithRoles = { roles: ["staff-role"] };
void ({ intents: [], staff: { users: ["user"] } } satisfies VimcordClientOptions);
void ({ intents: [], staff: { roles: ["staff-role"], guildId: "staff-guild" } } satisfies VimcordClientOptions);
// @ts-expect-error Staff roles require guildId.
void ({ intents: [], staff: { roles: ["staff-role"] } } satisfies VimcordClientOptions);
// @ts-expect-error Variables with staff roles also require guildId.
void ({ intents: [], staff: staffWithRoles } satisfies VimcordClientOptions);

describe("Vimcord staff identity", () => {
    it("does not treat command-only role grants as bot staff", async () => {
        const client = createClient({ staff: { users: ["listed"], roles: ["staff-role"], guildId: "staff-guild" } });
        const lookup = vi.spyOn(client, "getStaffGuildRoleIds").mockResolvedValue(["helper"]);
        expect(await client.isBotStaff("listed")).toBe(true);
        expect(lookup).not.toHaveBeenCalled();
        const ctx = {
            client,
            interaction: { user: { id: "helper-user", bot: false }, guildId: null, member: null }
        } as unknown as CommandModuleHookContext<CommandModuleType.Slash>;
        expect(await testCommandPermissions(ctx, { access: { roles: ["helper"] } })).toEqual({ passed: true });
        expect(await client.isBotStaff("helper-user")).toBe(false);
        lookup.mockResolvedValue(["staff-role"]);
        expect(await client.isBotStaff("staff-user")).toBe(true);
        lookup.mockClear();

        // A staff guild member is read from its cached roles; a member of another guild still goes through the lookup.
        const asMember = (guildId: string, roles: string[]) =>
            ({
                id: "member",
                guild: { id: guildId },
                roles: { cache: new Map(roles.map(r => [r, {}])) }
            }) as unknown as GuildMember;
        expect(await client.isBotStaff(asMember("staff-guild", ["staff-role"]))).toBe(true);
        expect(await client.isBotStaff(asMember("staff-guild", ["helper"]))).toBe(false);
        expect(lookup).not.toHaveBeenCalled();
        expect(await client.isBotStaff(asMember("other-guild", []))).toBe(true);
        expect(lookup).toHaveBeenCalledWith("member");
    });
});

function discordError(code: number, status = 404): DiscordAPIError {
    return new DiscordAPIError({ code, message: "error" }, code, status, "GET", "/test", {});
}

describe("Vimcord.getStaffGuildRoleIds", () => {
    it("remembers a missing staff guild member until the miss expires or the member is cached", async () => {
        const client = createClient({ staff: { roles: ["staff-role"], guildId: "staff-guild" } });
        const member = { roles: { cache: new Map([["staff-role", {}]]) } };
        const members = { cache: new Map<string, unknown>(), fetch: vi.fn().mockRejectedValue(discordError(10007)) };
        vi.spyOn(client, "fetchGuild").mockResolvedValue({ members } as unknown as Guild);
        const now = vi.spyOn(Date, "now").mockReturnValue(0);

        expect(await client.getStaffGuildRoleIds("user")).toEqual([]);
        expect(await client.getStaffGuildRoleIds("user")).toEqual([]);
        expect(members.fetch).toHaveBeenCalledTimes(1);

        now.mockReturnValue(60_000);
        expect(await client.getStaffGuildRoleIds("user")).toEqual([]);
        expect(members.fetch).toHaveBeenCalledTimes(2);

        members.cache.set("user", member);
        members.fetch.mockResolvedValue(member);
        expect(await client.getStaffGuildRoleIds("user")).toEqual(["staff-role"]);
        expect(members.fetch).toHaveBeenCalledTimes(3);
    });

    it("fails closed on a transient error without remembering a miss", async () => {
        const client = createClient({ staff: { roles: ["staff-role"], guildId: "staff-guild" } });
        const member = { roles: { cache: new Map([["staff-role", {}]]) } };
        const members = { cache: new Map<string, unknown>(), fetch: vi.fn().mockRejectedValueOnce(discordError(0, 503)) };
        vi.spyOn(client, "fetchGuild").mockResolvedValue({ members } as unknown as Guild);

        expect(await client.getStaffGuildRoleIds("user")).toEqual([]);
        members.fetch.mockResolvedValue(member);
        expect(await client.getStaffGuildRoleIds("user")).toEqual(["staff-role"]);
        expect(members.fetch).toHaveBeenCalledTimes(2);
    });
});
