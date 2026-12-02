import type { AnyCommandModuleHooks, CommandModuleHooks, CommandModuleType } from "@/abstracts/index.js";

/**
 * Client-level command hooks. Top-level hooks apply to all commands; `prefix`, `slash`, and `context` scope to one kind.
 * `before` chains shared → kind → module; `onBlocked` and `onError` use the most specific hook defined.
 */
export interface GlobalCommandHooks extends AnyCommandModuleHooks {
    /** Hooks for prefix commands. */
    prefix?: CommandModuleHooks<CommandModuleType.Prefix>;
    /** Hooks for slash commands. */
    slash?: CommandModuleHooks<CommandModuleType.Slash>;
    /** Hooks for message and user context commands. */
    context?: CommandModuleHooks<CommandModuleType.MessageContext | CommandModuleType.UserContext>;
}
