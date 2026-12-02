import type { AbstractCommandModule, CommandModuleType } from "@/abstracts/index.js";
import type { Vimcord } from "../Vimcord.js";

import { AbstractModuleImporter } from "@/abstracts/AbstractModuleImporter.js";
import { ModuleError } from "@/errors/ModuleError.js";

type CommandModuleIndexType = "name" | "category" | "tag" | "alias";

const COMMAND_MANAGER_LOGGER = "CommandManager";

export interface CommandFilter {
    names?: string[];
    category?: string;
    tag?: string;
}

export class BaseCommandManager<
    K extends CommandModuleType = CommandModuleType,
    T extends AbstractCommandModule<K> = AbstractCommandModule<K>
> extends AbstractModuleImporter<T, CommandModuleIndexType> {
    constructor(client: Vimcord) {
        super(client);

        this.indexes.set("name", { key: m => m.name.toLowerCase(), map: new Map() });
        this.indexes.set("category", { key: m => m.metadata.categories, map: new Map(), isArray: true });
        this.indexes.set("tag", { key: m => m.metadata.tags, map: new Map(), isArray: true });
    }

    override getAll(options: CommandFilter = {}): T[] {
        return super.getAll().filter(command => {
            if (options.names?.length && !options.names.includes(command.name)) return false;
            if (options.category && !command.metadata.categories?.includes(options.category)) return false;
            if (options.tag && !command.metadata.tags?.includes(options.tag)) return false;
            return true;
        });
    }

    getByName(name: string): T | undefined {
        return this.getIndex("name", name.toLowerCase());
    }

    getByCategory(category: string): T[] {
        return this.getIndex("category", category, true);
    }

    getByTag(tag: string): T[] {
        return this.getIndex("tag", tag, true);
    }

    /** Lowercase triggers that dispatch to `command`; prefix commands add their aliases. */
    protected triggersOf(command: T): string[] {
        return [command.name.toLowerCase()];
    }

    /** Registers commands, rejecting a reused module ID or a trigger another command already answers to. */
    register(...commands: T[]): void {
        const ids = new Set(this.modules.keys());
        const owners = new Map<string, T>();
        for (const command of this.modules.values()) {
            for (const trigger of this.triggersOf(command)) owners.set(trigger, command);
        }

        for (const command of commands) {
            if (ids.has(command.id)) throw new ModuleError(`Duplicate command module key '${command.id}'`);
            ids.add(command.id);

            for (const trigger of this.triggersOf(command)) {
                const owner = owners.get(trigger);
                if (owner && owner !== command) {
                    throw new ModuleError(
                        `Command '${command.name}' (${command.id}) reuses '${trigger}', already used by command '${owner.name}' (${owner.id})`
                    );
                }
                owners.set(trigger, command);
            }
        }

        for (const command of commands) {
            command.inject(this.client);
            this.modules.set(command.id, command);
        }

        this.reindex();
        commands.forEach(command =>
            this.client.logger.debug(`[${COMMAND_MANAGER_LOGGER}] Registered '${command.name}' (${command.id})`)
        );
    }

    unregister(...ids: string[]): void {
        const commands = ids.map(id => this.modules.get(id)).filter((command): command is T => Boolean(command));
        if (!commands.length) return;

        commands.forEach(command => this.modules.delete(command.id));
        this.reindex();
        commands.forEach(command =>
            this.client.logger.debug(`[${COMMAND_MANAGER_LOGGER}] Unregistered '${command.name}' (${command.id})`)
        );
    }
}
