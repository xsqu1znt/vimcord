import type { ContextCommandModuleOptions } from "@/abstracts/index.js";

import { ApplicationCommandType } from "discord.js";
import { CommandModuleType } from "@/abstracts/index.js";
import { ContextCommandModule } from "./ContextCommandModule.js";

/** Defines a context menu command targeting a user. */
export class UserContextCommandModule extends ContextCommandModule<CommandModuleType.UserContext> {
    /** Command kind used for dispatch. */
    override type: CommandModuleType.UserContext = CommandModuleType.UserContext;

    constructor(options: ContextCommandModuleOptions<CommandModuleType.UserContext>) {
        super(ApplicationCommandType.User, options);
    }
}
