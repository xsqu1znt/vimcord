import type { ApplicationCommandType } from "discord.js";
import type {
    CommandModuleContext,
    CommandModuleType,
    ContextCommandModuleOptions,
    ResolvedAppCommandRegistration
} from "@/abstracts/index.js";

import { ContextMenuCommandBuilder } from "discord.js";
import { AbstractCommandModule } from "@/abstracts/index.js";
import { applyGuildOnlyContexts, resolveRegistration } from "@/commands/commandRegistration.js";

type ContextCommandModuleType = CommandModuleType.MessageContext | CommandModuleType.UserContext;

/** Shared base for message and user context menu command modules. */
export abstract class ContextCommandModule<T extends ContextCommandModuleType> extends AbstractCommandModule<T> {
    /** Module kind displayed in logs. */
    override moduleType: string = "Command:Context";

    /** Discord.js builder or callback configuring the application command. */
    readonly builder: ContextMenuCommandBuilder;
    /** Guild and global application command registration scopes. */
    readonly registration: ResolvedAppCommandRegistration;

    constructor(
        commandType: ApplicationCommandType.Message | ApplicationCommandType.User,
        options: ContextCommandModuleOptions<T>
    ) {
        const builder =
            typeof options.builder === "function" ? options.builder(new ContextMenuCommandBuilder()) : options.builder;
        builder.setType(commandType);
        applyGuildOnlyContexts(builder, options.guildOnly);

        super({
            name: builder.name,
            ...options,
            execute: options.execute as (ctx: CommandModuleContext<T>) => unknown
        });

        this.builder = builder;
        this.registration = resolveRegistration(options.registration);
    }
}
