import { afterEach, describe, expect, it, vi } from "vitest";
import { Vimcord } from "@/client/Vimcord.js";
import { SlashCommandModule } from "@/modules/commands/SlashCommandModule.js";
import { VimcordCLI } from "./VimcordCLI.js";

let client: Vimcord | undefined;

afterEach(async () => {
    await client?.destroy();
    client = undefined;
    vi.restoreAllMocks();
});

describe("custom CLI commands", () => {
    it("runs custom commands and aliases with parsed arguments and flags", async () => {
        const cli = new VimcordCLI();
        const execute = vi.fn();
        expect(
            cli.addCommand({
                name: "reload-config",
                aliases: ["reload"],
                description: "Reloads config.",
                requiresClient: false,
                execute
            })
        ).toBe(cli);
        await cli.execute("/reload disk --force");
        expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
                cli,
                client: null,
                logger: cli.logger,
                args: ["disk"],
                flags: new Map([["force", []]])
            })
        );
    });

    it("lists custom commands in help and resolves help by alias", async () => {
        const cli = new VimcordCLI();
        const table = vi.spyOn(cli.logger, "table").mockImplementation(() => {});
        const fields = vi.spyOn(cli.logger, "fields").mockImplementation(() => {});
        vi.spyOn(cli.logger, "header").mockImplementation(() => {});
        cli.addCommand({
            name: "reload-config",
            aliases: ["reload"],
            description: "Reloads config.",
            usage: "/reload-config [--force]",
            execute() {}
        });
        await cli.execute("/help");
        expect(table).toHaveBeenCalledWith(
            expect.any(Array),
            expect.arrayContaining([expect.objectContaining({ command: "/reload-config", description: "Reloads config." })])
        );
        await cli.execute("/help reload");
        expect(fields).toHaveBeenCalledWith(expect.arrayContaining([["Usage", "/reload-config [--force]"]]));
    });

    it("rejects collisions between names and aliases, including built-ins", () => {
        const cli = new VimcordCLI();
        const command = { name: "reload", aliases: ["refresh"], description: "Reloads config.", execute() {} };
        cli.addCommand(command);
        for (const collision of [
            { ...command, name: "help", aliases: [] },
            { ...command, name: "refresh", aliases: [] },
            { ...command, name: "other", aliases: ["reload"] },
            { ...command, name: "other", aliases: ["help"] },
            { ...command, name: "other", aliases: ["other"] }
        ]) {
            expect(() => cli.addCommand(collision)).toThrow(/already registered/);
        }
        expect(cli.getAvailableCommands().filter(c => c.name === "other")).toHaveLength(0);
    });

    it.each(["Reload", "/reload", "", "reload config"])("rejects invalid name or alias %j", name => {
        const cli = new VimcordCLI();
        const command = { name, description: "Reloads config.", execute() {} };
        expect(() => cli.addCommand(command)).toThrow(/Invalid CLI command/);
        expect(() => cli.addCommand({ ...command, name: "valid", aliases: [name] })).toThrow(/Invalid CLI command/);
    });
});

describe("built-in CLI commands", () => {
    it("formats /version fields with a single v prefix", async () => {
        client = new Vimcord({ intents: [], banner: false, name: "Bot", version: "2.3.4" });
        const cli = new VimcordCLI();
        vi.spyOn(cli, "getClient").mockReturnValue(client);
        vi.spyOn(cli.logger, "header").mockImplementation(() => {});
        const fields = vi.spyOn(cli.logger, "fields").mockImplementation(() => {});

        await cli.execute("/version");

        const rows = fields.mock.calls[0]?.[0] as [string, string][];
        expect(rows.find(([label]) => label === "App version")?.[1]).toBe("v2.3.4");
        expect(rows.find(([label]) => label === "Vimcord")?.[1]).toMatch(/^v\d/);
    });

    it("counts only active commands in /register and allows unfiltered global pruning", async () => {
        client = new Vimcord({ intents: [], banner: false, devMode: false });
        client.modules.commands.slash.register(
            new SlashCommandModule({
                builder: b => b.setName("prod").setDescription("Prod"),
                environment: "production",
                execute() {}
            }),
            new SlashCommandModule({
                builder: b => b.setName("devonly").setDescription("Dev"),
                environment: "development",
                execute() {}
            }),
            new SlashCommandModule({
                builder: b => b.setName("off").setDescription("Off"),
                enabled: false,
                execute() {}
            })
        );
        const cli = new VimcordCLI();
        vi.spyOn(cli, "getClient").mockReturnValue(client);
        const push = vi.spyOn(client.modules.commands, "push").mockResolvedValue(true);
        const succeed = vi.fn();
        vi.spyOn(cli.logger, "commandLoader").mockReturnValue({
            update: vi.fn(),
            stop: vi.fn(),
            succeed,
            fail: vi.fn()
        });

        await cli.execute("/register global");
        expect(push).toHaveBeenCalledOnce();
        expect(succeed).toHaveBeenCalledWith("Registered 1 global application command");

        client.modules.commands.slash.clear();
        await cli.execute("/register global");
        expect(push).toHaveBeenCalledTimes(2);
        expect(succeed).toHaveBeenLastCalledWith("Registered 0 global application commands");
    });
});
