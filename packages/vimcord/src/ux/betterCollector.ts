import type { CollectedMessageInteraction, InteractionCollector, Message, MessageComponentInteraction } from "discord.js";
import type { InteractionBasedSendHandler, TriggeredMessage } from "./dynaSend.js";
import type { OnResolve, ParticipantsOption, TimingOptions } from "./shared.js";

import { reportWork } from "@/utils/workTracker.js";
import { createRoutedMessageCollector } from "./interactionRouter.js";
import { handleResolveAction, isMessageGone, resolveParticipantIds, resolveTiming } from "./shared.js";
import { uxConfig } from "./uxConfig.js";

type ClickListener = (interaction: MessageComponentInteraction) => unknown;

/** Context passed to `onResolve` when the collector ends. */
export interface CollectorResolveContext {
    /** Message the collector was attached to. */
    message: Message;
    /** Reason the collector ended. */
    reason: string;
}

interface BetterCollectorBaseOptions {
    /** Users allowed to click (`[]` allows nobody, `"anyone"` allows everyone). @default inferred from message trigger */
    participants?: ParticipantsOption;
    /** Ignore a user's clicks while their previous handler is still running. @default false */
    clickLock?: boolean;
    /** End the collector after this many accepted clicks. */
    max?: number;
    /** Interaction that sent the message; needed for ephemeral cleanup and inferring the triggering user. */
    interaction?: InteractionBasedSendHandler;
    /** Cleanup action or final edit callback run once the collector ends. @default "disable" */
    onResolve?: OnResolve<CollectorResolveContext>;
    /** Rejection reply for non-participants, or `null` to acknowledge silently. @default UX config's collector.notAParticipantMessage */
    notAParticipantMessage?: string | null;
}

/** Options for `BetterCollector`. */
export type BetterCollectorOptions = BetterCollectorBaseOptions & TimingOptions;

/** Component collector with participant checks, optional per-user click lock, per-customId handlers, and end cleanup. */
export class BetterCollector {
    private readonly message: Message;
    private readonly options: BetterCollectorOptions;
    private readonly collector: InteractionCollector<CollectedMessageInteraction>;
    private readonly participantIds: ReadonlySet<string> | null;
    private readonly notAParticipantMessage: string | null;

    private readonly handlers = new Map<string, ClickListener>();
    private wildcard: ClickListener | null = null;
    private readonly collectListeners: ClickListener[] = [];
    private readonly endListeners: ((reason: string) => unknown)[] = [];
    private readonly activeUsers = new Set<string>();
    /** Click handlers still running, which `onResolve` waits for so a `max: 1` end can't race them. */
    private readonly pendingClicks = new Set<Promise<void>>();

    /** Attaches a collector to a message; messages without an inferred trigger require `participants` or `interaction` outside DMs. */
    constructor(message: TriggeredMessage, options?: BetterCollectorOptions);
    constructor(
        message: Message,
        options: BetterCollectorOptions &
            (
                | {
                      /** Users allowed to click (`[]` allows nobody, `"anyone"` allows everyone). */
                      participants: ParticipantsOption;
                  }
                | {
                      /** Interaction that sent the message. */
                      interaction: InteractionBasedSendHandler;
                  }
            )
    );
    constructor(message: Message, options: BetterCollectorOptions = {}) {
        this.message = message;
        this.options = options;
        this.participantIds = resolveParticipantIds(options.participants, message, options.interaction);
        this.notAParticipantMessage =
            options.notAParticipantMessage === undefined
                ? uxConfig.collector.notAParticipantMessage
                : options.notAParticipantMessage;
        const timing = resolveTiming(options);

        this.collector = createRoutedMessageCollector(message, {
            idle: timing.idle ?? undefined,
            time: timing.timeout ?? undefined,
            max: options.max,
            filter: interaction => this.filterClick(interaction)
        });

        // Discord.js counts `max` with `total`, so history is unused. Dropping it keeps interactions out of memory.
        this.collector.collected.set = () => this.collector.collected;
        this.collector.users.set = () => this.collector.users;

        this.collector.on("collect", interaction => {
            const click = this.handleCollect(interaction);
            this.pendingClicks.add(click);
            void click.finally(() => this.pendingClicks.delete(click));
        });
        this.collector.on("end", (_collected, reason) => {
            this.handleEnd(reason).catch(err => console.error("[BetterCollector] Resolution error:", err));
        });
    }

    /** Discord.js-level filter. Rejecting here keeps a click from being collected, so it doesn't count toward `max` or reset the idle timer. */
    private filterClick(interaction: CollectedMessageInteraction): boolean | Promise<boolean> {
        const userId = interaction.user.id;
        if (this.participantIds && !this.participantIds.has(userId)) {
            return this.rejectClick(interaction, this.notAParticipantMessage);
        }
        if (!this.options.clickLock) return true;

        if (this.activeUsers.has(userId)) {
            return this.rejectClick(interaction, uxConfig.collector.clickLockMessage);
        }
        this.activeUsers.add(userId);
        return true;
    }

    private async rejectClick(interaction: CollectedMessageInteraction, content: string | null): Promise<false> {
        const acknowledge = () => interaction.deferUpdate().catch(() => {});
        if (content) await interaction.reply({ content, flags: "Ephemeral" }).catch(acknowledge);
        else await acknowledge();
        return false;
    }

    private async handleCollect(interaction: CollectedMessageInteraction): Promise<void> {
        try {
            for (const fn of this.collectListeners) await this.runListener(fn, interaction);

            const handler = this.handlers.get(interaction.customId) ?? this.wildcard;
            if (handler) await this.runListener(handler, interaction);
            else await interaction.deferUpdate().catch(() => {});
        } finally {
            if (this.options.clickLock) this.activeUsers.delete(interaction.user.id);
        }
    }

    private async runListener(fn: ClickListener, interaction: MessageComponentInteraction): Promise<void> {
        const run = (async () => {
            try {
                await fn(interaction);
                return {};
            } catch (err) {
                console.error("[BetterCollector] Listener error:", err);
                return { error: err as Error };
            }
        })();
        reportWork(interaction, run);
        await run;
    }

    private async handleEnd(reason: string): Promise<void> {
        for (const fn of this.endListeners) {
            try {
                await fn(reason);
            } catch (err) {
                console.error("[BetterCollector] End listener error:", err);
            }
        }

        await Promise.allSettled(this.pendingClicks);
        const onResolve = this.options.onResolve ?? "disable";
        const result = typeof onResolve === "function" ? await onResolve({ message: this.message, reason }) : onResolve;
        if (isMessageGone(reason)) return;
        await handleResolveAction(this.message, result, undefined, this.options.interaction);
    }

    /** Registers the handler for a specific component `customId` (throws if already registered). */
    on(customId: string, fn: ClickListener): this;
    /** Registers a fallback handler for clicks with no matching `customId` handler (throws if already registered). */
    on(fn: ClickListener): this;
    on(customIdOrFn: string | ClickListener, fn?: ClickListener): this {
        if (typeof customIdOrFn === "function") {
            if (this.wildcard) throw new Error("[BetterCollector] A wildcard handler is already registered");
            this.wildcard = customIdOrFn;
            return this;
        }

        if (this.handlers.has(customIdOrFn)) {
            throw new Error(`[BetterCollector] A handler for customId "${customIdOrFn}" is already registered`);
        }
        this.handlers.set(customIdOrFn, fn!);
        return this;
    }

    /** Runs a listener before the click handler on every accepted click. */
    onCollect(fn: ClickListener): this {
        this.collectListeners.push(fn);
        return this;
    }

    /** Registers a listener called with the end reason before `onResolve` runs. */
    onEnd(fn: (reason: string) => unknown): this {
        this.endListeners.push(fn);
        return this;
    }

    /** Restarts the idle or timeout timer. */
    resetTimer(): this {
        this.collector.resetTimer();
        return this;
    }

    /** Stops the collector with the given reason (default `"manual"`). */
    stop(reason: string = "manual"): void {
        this.collector.stop(reason);
    }
}
