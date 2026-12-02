import type { ContextCommandModuleOptions } from "@/abstracts/index.js";

import { ApplicationCommandType } from "discord.js";
import { CommandModuleType } from "@/abstracts/index.js";
import { ContextCommandModule } from "./ContextCommandModule.js";

/** Defines a context menu command targeting a message. */
export class MessageContextCommandModule extends ContextCommandModule<CommandModuleType.MessageContext> {
    /** Command kind used for dispatch. */
    override type: CommandModuleType.MessageContext = CommandModuleType.MessageContext;

    constructor(options: ContextCommandModuleOptions<CommandModuleType.MessageContext>) {
        super(ApplicationCommandType.Message, options);
    }
}
