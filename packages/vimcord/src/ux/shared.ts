import type { GuildMember, MessageComponentInteraction, MessageEditOptions, MessageMentionOptions, User } from "discord.js";
import type {
    DynaSendOptions,
    InteractionBasedSendHandler,
    SendHandler,
    SendMethod,
    TriggeredSendHandler
} from "./dynaSend.js";

import { ChannelType, ComponentType, Message } from "discord.js";
import { uxConfig } from "./uxConfig.js";

// --- Participants ---
export type Participant = GuildMember | User | string;

/** Users allowed to click (`[]` allows nobody, `"anyone"` allows everyone). */
export type ParticipantsOption = Participant[] | "anyone";

/** Send options when `participants` is inferred from the target (disallows `method: "edit"` on messages). */
export type InferredSendOptions<T> = [Extract<T, Message>] extends [never]
    ? DynaSendOptions
    : DynaSendOptions & { method?: Exclude<SendMethod, "edit"> };

/** Trailing arguments for collector-backed sends; requires explicit `participants` when `T` has no trigger. */
export type ParticipantSendArgs<T, Inferred extends unknown[], Explicit extends unknown[]> = [T] extends [
    TriggeredSendHandler
]
    ? Inferred | Explicit
    : Explicit;

/**
 * The one rule for who may click a collector, paginator, or prompt: the explicit option, otherwise whoever triggered the bot's message. Throws when nothing says who that is, rather than silently opening the buttons. Resolves to user IDs so each click is a cheap lookup. An empty list resolves to an empty set, so nobody can click. `null` means clicks aren't filtered: `"anyone"`, or a DM with no trigger, where only the recipient can click.
 * @param participants The explicit option, if any
 * @param message The bot's message
 * @param interaction The interaction that sent the message, if known
 */
export function resolveParticipantIds(
    participants: ParticipantsOption | undefined,
    message: Message,
    interaction?: InteractionBasedSendHandler
): ReadonlySet<string> | null {
    if (participants === "anyone") return null;
    if (participants) return new Set(participants.map(p => (typeof p === "string" ? p : p.id)));

    // Bots can't click, so a reply to any bot's message, including this bot's own, doesn't count as a trigger.
    const replied = message.mentions.repliedUser;
    const trigger = interaction?.user ?? message.interactionMetadata?.user ?? (replied?.bot ? null : replied);
    if (trigger) return new Set([trigger.id]);

    // Only the recipient can click in a DM. An uncached channel isn't assumed to be one.
    if (message.channel?.type === ChannelType.DM) return null;
    throw new Error(
        '[Participants] This message has no trigger to read. Pass `participants`, or `"anyone"` to leave it open'
    );
}

/**
 * Fails a paginator or prompt before it sends anything, when its reply to a bot's message would have no trigger and post buttons nobody can use. Bots can't click. A DM stays open to the recipient, so it's let through.
 * @param target The send target
 * @param participants The explicit option, if any
 * @param method The send's explicit method, if any
 */
export function assertTargetHasTrigger(
    target: SendHandler,
    participants: ParticipantsOption | undefined,
    method: SendMethod | undefined
): void {
    if (!(target instanceof Message) || !target.author.bot || participants || method === "edit") return;
    if (target.channel?.type === ChannelType.DM) return;
    throw new Error("[Participants] This is a bot's message, so pass `participants`");
}

// --- Timing ---
/** Idle or absolute timeout (never both); defaults to `uxConfig.defaultIdle`. */
export type TimingOptions =
    | {
          /** Milliseconds without an accepted click before ending. @default UX config's defaultIdle */
          idle?: number;
          timeout?: never;
      }
    | {
          /** Absolute duration in milliseconds before ending. */
          timeout?: number;
          idle?: never;
      };

export interface ResolvedTiming {
    idle: number | null;
    timeout: number | null;
}

/** Resolves shared collector/prompt timing options, falling back to the global default idle. */
export function resolveTiming(options: TimingOptions): ResolvedTiming {
    if (options.idle !== undefined && options.timeout !== undefined) {
        throw new Error("Only one of idle or timeout can be provided");
    }
    if (options.timeout !== undefined) return { idle: null, timeout: options.timeout };
    return { idle: options.idle ?? uxConfig.defaultIdle, timeout: null };
}

// --- Resolve Actions ---
/** What happens to the message once a paginator, prompt, or collector ends. */
export type ResolveAction = "disable" | "clear" | "delete" | "keep";

/** Message edit returned by a resolution callback; the action is applied to its components in the same edit. */
export interface ResolvePayload extends MessageEditOptions {
    /** Cleanup action applied to the message components. */
    action: ResolveAction;
}

/** Cleanup action or final message payload returned by a resolution callback. */
export type ResolveResult = ResolveAction | ResolvePayload;
/** A fixed cleanup action or an awaited callback returning the final message payload. */
export type OnResolve<Context> = ResolveAction | ((context: Context) => ResolveResult | Promise<ResolveResult>);

// `clientDestroy` counts too: the client that would make the edit is going away.
const MESSAGE_GONE_REASONS = new Set([
    "messageDelete",
    "messageDeleteBulk",
    "channelDelete",
    "threadDelete",
    "guildDelete",
    "clientDestroy"
]);

/** Whether a collector ended because its message no longer exists or its client is being destroyed, so there's nothing left to edit. */
export function isMessageGone(reason: string): boolean {
    return MESSAGE_GONE_REASONS.has(reason);
}

interface ComponentLike {
    type: ComponentType;
    [key: string]: unknown;
}

const INTERACTIVE_COMPONENT_TYPES = new Set<ComponentType>([
    ComponentType.Button,
    ComponentType.StringSelect,
    ComponentType.UserSelect,
    ComponentType.RoleSelect,
    ComponentType.MentionableSelect,
    ComponentType.ChannelSelect,
    ComponentType.MenuActionItem
]);

/** Disables interactive components anywhere in the tree: action rows, overflow menus, containers, collapsibles, and section accessories. */
function disableComponent(component: ComponentLike): ComponentLike {
    if (component.type === ComponentType.ActionRow) {
        return { ...component, components: (component.components as ComponentLike[]).map(disableComponent) };
    }

    if (INTERACTIVE_COMPONENT_TYPES.has(component.type)) {
        return { ...component, disabled: true };
    }

    if (component.type === ComponentType.OverflowMenu) {
        return {
            ...component,
            groups: (component.groups as { components: ComponentLike[] }[]).map(group => ({
                ...group,
                components: group.components.map(disableComponent)
            }))
        };
    }

    if (component.type === ComponentType.Container) {
        return { ...component, components: (component.components as ComponentLike[]).map(disableComponent) };
    }

    if (component.type === ComponentType.Collapsible) {
        return {
            ...component,
            items: (component.items as { components: ComponentLike[] }[]).map(item => ({
                ...item,
                components: item.components.map(disableComponent)
            }))
        };
    }

    if (component.type === ComponentType.Section) {
        return { ...component, accessory: disableComponent(component.accessory as ComponentLike) };
    }

    // Text display, media gallery, file, separator, thumbnail: nothing interactive to disable.
    return component;
}

/** Removes interactive components anywhere in the tree while preserving noninteractive content. A section's accessory is required by Discord's API and cannot be deleted outright, so interactive accessories (buttons and overflow menus) are disabled instead to keep the section valid. */
function clearComponent(component: ComponentLike): ComponentLike | null {
    if (
        component.type === ComponentType.ActionRow ||
        component.type === ComponentType.OverflowMenu ||
        INTERACTIVE_COMPONENT_TYPES.has(component.type)
    ) {
        return null;
    }

    if (component.type === ComponentType.Container) {
        const children = (component.components as ComponentLike[])
            .map(clearComponent)
            .filter((c): c is ComponentLike => c !== null);
        return { ...component, components: children };
    }

    if (component.type === ComponentType.Collapsible) {
        const items = (component.items as { components: ComponentLike[] }[])
            .map(item => ({
                ...item,
                components: item.components.map(clearComponent).filter((c): c is ComponentLike => c !== null)
            }))
            .filter(item => item.components.length > 0);
        return items.length ? { ...component, items } : null;
    }

    if (component.type === ComponentType.Section) {
        return { ...component, accessory: disableComponent(component.accessory as ComponentLike) };
    }

    return component;
}

/** Applies cleanup and returned content in one edit (or in one `update()` when given an unacknowledged component click), returning Discord's updated message. Edit failures propagate. */
export async function handleResolveAction(
    message: Message | null | undefined,
    result: ResolveResult,
    allowedMentions?: MessageMentionOptions,
    interaction?: InteractionBasedSendHandler,
    replyInteraction?: MessageComponentInteraction
): Promise<Message | null | undefined> {
    const canUpdateClick = Boolean(replyInteraction && !replyInteraction.replied && !replyInteraction.deferred);
    if (!message) {
        if (canUpdateClick) await replyInteraction!.deferUpdate().catch(() => {});
        return message;
    }
    const { action, ...payload } = typeof result === "string" ? { action: result } : result;
    if (action === "delete") {
        if (canUpdateClick) await replyInteraction!.deferUpdate().catch(() => {});
        if (interaction) await interaction.webhook.deleteMessage(message.id);
        else if (message.deletable) await message.delete();
        return message;
    }

    const hasPayload = Object.keys(payload).length > 0;
    if (!interaction && !canUpdateClick && !message.editable) {
        if (hasPayload) throw new Error("[ResolveAction] Message is not editable");
        return message;
    }

    const current = message.components.map(c => c.toJSON());
    const source = payload.components?.map(c => ("toJSON" in c ? c.toJSON() : c)) ?? current;
    let components = source as ComponentLike[];
    if (action === "disable") components = components.map(disableComponent);
    if (action === "clear") {
        components = components.map(clearComponent).filter((c): c is ComponentLike => c !== null);
    }
    const changedComponents = JSON.stringify(components) !== JSON.stringify(current);
    if (!hasPayload && !changedComponents) {
        if (canUpdateClick) await replyInteraction!.deferUpdate().catch(() => {});
        return message;
    }

    const data: MessageEditOptions = {
        allowedMentions,
        ...payload,
        ...(changedComponents || payload.components ? { components: components as never } : {})
    };
    if (canUpdateClick) {
        const response = await replyInteraction!.update({ ...data, withResponse: true } as never);
        return response?.resource?.message ?? message;
    }
    return interaction ? interaction.webhook.editMessage(message.id, data) : message.edit(data);
}

// --- Text & Delayed Acknowledgement ---
/** A text line or a falsey conditional value that should be omitted. */
export type ConditionalLine = string | false | 0 | 0n | null | undefined;

/** Joins lines with newlines, dropping conditional falsey values while keeping empty strings as blank lines. */
export function joinLines(text: ConditionalLine | ConditionalLine[]): string {
    const lines = Array.isArray(text) ? text : [text];
    return lines.filter(line => typeof line === "string").join("\n");
}

/** Safety margin before Discord's 3-second interaction deadline to fall back to `deferUpdate()`. */
export const SAFETY_DEFER_MS = 1_000;

export interface DeferGuard {
    /** Cancels the timer and waits for any in-flight `deferUpdate()` to settle before updating/editing. */
    settle(): Promise<void>;
    /** Runs `deferUpdate()` immediately if not already responded or deferring. */
    deferNow(): Promise<void>;
}

/**
 * Arms a timer that calls `deferUpdate()` if an unacknowledged interaction is still waiting after `delayMs`.
 * Fast work completes without a separate `deferUpdate()` call so the caller can finish in one `update()`.
 */
export function startDeferGuard(
    interaction: { replied: boolean; deferred: boolean; deferUpdate(): Promise<unknown> } | undefined,
    delayMs = SAFETY_DEFER_MS
): DeferGuard {
    let deferring: Promise<unknown> | undefined;
    const deferNow = (): Promise<void> => {
        if (!interaction || interaction.replied || interaction.deferred) return Promise.resolve();
        deferring ??= interaction.deferUpdate().catch(() => {});
        return deferring.then(() => {});
    };

    const timer =
        interaction && !interaction.replied && !interaction.deferred
            ? setTimeout(() => void deferNow(), delayMs)
            : undefined;
    timer?.unref?.();

    return {
        deferNow,
        async settle(): Promise<void> {
            if (timer) clearTimeout(timer);
            if (deferring) await deferring;
        }
    };
}
