import type { CommandBlock, CommandModuleHookContext, CommandModuleType } from "@/abstracts/index.js";

import { MessageFlags } from "discord.js";
import { uxConfig } from "@/ux/uxConfig.js";
import { MissingPermissionReason } from "./commandPermissions.js";

/** Sent to an interaction when `running` or `environment` is null, since an unanswered interaction shows Discord's "did not respond" error. Prefix commands stay silent instead. */
const INTERACTION_FALLBACKS = {
    running: "You're already running this command.",
    environment: "This command isn't available right now."
} as const;

/**
 * Picks the configured default reply for a block no `onBlocked` hook took, or `null` to stay silent. Callers skip bot invokers.
 * @param block The block to answer
 * @param isInteraction Whether the invocation is an interaction, which must always be answered
 */
export function resolveBlockReply(block: CommandBlock, isInteraction: boolean): string | null {
    const messages = uxConfig.command;
    switch (block.kind) {
        case "environment":
            return messages.environment ?? (isInteraction ? INTERACTION_FALLBACKS.environment : null);
        case "running":
            return messages.running ?? (isInteraction ? INTERACTION_FALLBACKS.running : null);
        case "unknownRoute":
            return messages.unknownSubcommand?.replaceAll("$PATH", block.path) ?? null;
        case "permission":
            if (block.reason === MissingPermissionReason.MissingBotPermissions) return messages.botMissingPermissions;
            if (block.reason === MissingPermissionReason.NotInGuild) return messages.notInGuild;
            return messages.noAccess;
    }
}

/**
 * Sends a default command reply: ephemeral for interactions (completing a pending deferral, or following up an answered one) and a ping-free reply for messages.
 * @param ctx The invocation to answer
 * @param content The reply text
 */
export async function sendCommandReply<K extends CommandModuleType>(
    ctx: CommandModuleHookContext<K>,
    content: string
): Promise<void> {
    if ("message" in ctx) {
        await ctx.message.reply({ content, allowedMentions: { parse: [], repliedUser: false } });
        return;
    }

    const { interaction } = ctx;
    if (interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    else if (interaction.deferred) await interaction.editReply({ content });
    else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}
