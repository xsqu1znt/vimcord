import type { Vimcord } from "@/client/Vimcord.js";
import type { ImportedModule } from "@/utils/import.js";

import { ModuleError } from "@/errors/ModuleError.js";
import {
    EventModule,
    MessageContextCommandModule,
    PrefixCommandModule,
    SlashCommandModule,
    UserContextCommandModule
} from "@/modules/index.js";
import { importModuleFiles, importModulesFromDir, isTSOrJS, walkModuleDir } from "@/utils/import.js";
import { CommandManager } from "./CommandManager.js";
import { EventManager } from "./EventManager.js";

/** Module directory entries loaded during login. */
export interface AppModuleImports {
    /** Directories containing default-exported slash command modules. */
    slashCommands?: AppModuleImportOptions;
    /** Directories containing default-exported message context command modules. */
    messageContextCommands?: AppModuleImportOptions;
    /** Directories containing default-exported user context command modules. */
    userContextCommands?: AppModuleImportOptions;
    /** Directories containing default-exported prefix command modules. */
    prefixCommands?: AppModuleImportOptions;
    /** Directories containing default-exported event modules. */
    events?: AppModuleImportOptions;
}

/** Directories and filename suffixes for one module kind. */
export interface AppModuleImportOptions {
    /** The directories the modules can be found in, relative to the entry file. */
    dir: string | string[];
    /** Imports only files ending with these suffixes; other files are skipped silently. `null` imports every file, and each one must then default-export a module of this entry's type. */
    suffix: string | string[] | null;
}

/** Module directories imported by `login()`: per-type entries, or one directory searched for the conventional suffixes. */
export type AppModules = string | AppModuleImports;

/** The suffix each module type uses under the `modules: "./dir"` shorthand. */
const CONVENTIONAL_SUFFIXES = {
    slashCommands: ".slash",
    prefixCommands: ".prefix",
    messageContextCommands: ".mctx",
    userContextCommands: ".uctx",
    events: ".event"
} as const satisfies Record<keyof AppModuleImports, string>;

function describeExport(value: unknown): string {
    if (value === undefined) return "no default export";
    return `a default export of type '${(value as object | null)?.constructor?.name ?? typeof value}'`;
}

export class ModuleManager {
    commands: CommandManager;
    events: EventManager;

    constructor(readonly client: Vimcord) {
        this.commands = new CommandManager(client);
        this.events = new EventManager(client);
    }

    /** Validates imported modules for one entry and registers the whole batch at once to avoid per-module reindexing. */
    private registerResults<T extends { id: string }>(
        key: keyof AppModuleImports,
        moduleClass: abstract new (...args: never[]) => T,
        manager: { modules: Map<string, T>; register(...modules: T[]): void },
        results: ImportedModule<{ default?: unknown }>[],
        dir: string
    ): void {
        if (!results.length) return;
        const batch: T[] = [];
        const seen = new Set<string>();
        for (const { module, path } of results) {
            const value = module.default;
            if (!(value instanceof moduleClass)) {
                throw new ModuleError(
                    `'${path}' has ${describeExport(value)}; modules.${key} expects a ${moduleClass.name}`
                );
            }
            if (manager.modules.has(value.id) || seen.has(value.id)) {
                throw new ModuleError(`'${path}' has a duplicate module id '${value.id}'`);
            }
            seen.add(value.id);
            batch.push(value);
        }
        manager.register(...batch);
        this.client.logger.debug(
            `[ModuleManager] Imported ${results.length} ${results.length === 1 ? "module" : "modules"} from '${dir}'`
        );
    }

    /** Imports one configured entry, rejecting any matched file that isn't this entry's module type. */
    private async loadEntry<T extends { id: string }>(
        key: keyof AppModuleImports,
        moduleClass: abstract new (...args: never[]) => T,
        manager: { modules: Map<string, T>; register(...modules: T[]): void },
        entry: AppModuleImportOptions | undefined
    ): Promise<void> {
        if (!entry) return;

        const dirs = typeof entry.dir === "string" ? [entry.dir] : entry.dir;
        const imported = await Promise.all(
            dirs.map(async dir => ({
                dir,
                results: await importModulesFromDir<{ default?: unknown }>(dir, entry.suffix, false)
            }))
        );
        for (const { dir, results } of imported) {
            this.registerResults(key, moduleClass, manager, results, dir);
        }
    }

    /**
     * Imports the modules configured on the client. A directory string loads every conventional suffix under it in one walk, and a type with no files is fine there.
     * @internal `login()` calls this; configure modules through the `modules` client option.
     */
    async load(modules: AppModules): Promise<void> {
        if (typeof modules === "string") {
            const { root, files } = walkModuleDir(modules);
            const entries = [
                ["slashCommands", SlashCommandModule, this.commands.slash],
                ["prefixCommands", PrefixCommandModule, this.commands.prefix],
                ["messageContextCommands", MessageContextCommandModule, this.commands.context.message],
                ["userContextCommands", UserContextCommandModule, this.commands.context.user],
                ["events", EventModule, this.events]
            ] as const;

            const imported = await Promise.all(
                entries.map(async ([key, moduleClass, manager]) => {
                    const matched = files.filter(file => isTSOrJS(file, CONVENTIONAL_SUFFIXES[key]));
                    const results = await importModuleFiles<{ default?: unknown }>(modules, root, matched);
                    return { key, moduleClass, manager, results };
                })
            );
            for (const { key, moduleClass, manager, results } of imported) {
                this.registerResults(key, moduleClass as never, manager as never, results, modules);
            }
            return;
        }

        await Promise.all([
            this.loadEntry("slashCommands", SlashCommandModule, this.commands.slash, modules.slashCommands),
            this.loadEntry("prefixCommands", PrefixCommandModule, this.commands.prefix, modules.prefixCommands),
            this.loadEntry(
                "messageContextCommands",
                MessageContextCommandModule,
                this.commands.context.message,
                modules.messageContextCommands
            ),
            this.loadEntry(
                "userContextCommands",
                UserContextCommandModule,
                this.commands.context.user,
                modules.userContextCommands
            ),
            this.loadEntry("events", EventModule, this.events, modules.events)
        ]);
    }

    /** Removes the command listeners and unloads all modules. */
    unload(): void {
        this.commands.removeListeners();
        this.events.clear();
        this.commands.slash.clear();
        this.commands.prefix.clear();
        this.commands.context.message.clear();
        this.commands.context.user.clear();
    }
}
