import type { APIModalInteractionResponseCallbackData, Guild, Interaction, Message, TextChannel, User } from "discord.js";
import type { Vimcord, VimcordClientOptions } from "@/client/Vimcord.js";
import type { MessageContextCommandModule } from "@/modules/commands/MessageContextCommandModule.js";
import type { PrefixCommandModule } from "@/modules/commands/PrefixCommandModule.js";
import type { SlashCommandModule } from "@/modules/commands/SlashCommandModule.js";
import type { UserContextCommandModule } from "@/modules/commands/UserContextCommandModule.js";
import type { EventModule, VimcordClientEvents } from "@/modules/EventModule.js";

/** A module `createTestBot` can register directly. */
export type TestModule =
    | PrefixCommandModule
    | SlashCommandModule
    | MessageContextCommandModule
    | UserContextCommandModule
    | { [E in keyof VimcordClientEvents]: EventModule<E> }[keyof VimcordClientEvents];

/** Client options for `createTestBot`. Intents, the CLI, the banner, and command sync are always off. */
export interface TestBotOptions extends Omit<
    VimcordClientOptions,
    "intents" | "modules" | "cli" | "banner" | "syncCommands"
> {
    /** Modules to register directly, instead of scanning directories. @default [] */
    modules?: TestModule[];
    /** The bot's own user. @default { id: "bot", username: "test-bot" } */
    botUser?: { id?: string; username?: string };
    /** Default limit for every wait (acks, replies, follow-ups, `until`, and `destroy`), in ms. @default 3000, Discord's ack window */
    timeout?: number;
    /** Print vimcord and plugin logs. @default false */
    logs?: boolean;
}

/** One request the bot made to the in-memory Discord. */
export interface TestRequest {
    /** HTTP method. */
    method: "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
    /** Route without the API prefix or query, such as `/channels/channel/messages/123`. */
    path: string;
    /** What the request does to a message. Interaction callbacks are `interactionResponse`, including updates. */
    kind: "send" | "edit" | "delete" | "interactionResponse" | "followUp" | "other";
    /** The message it creates, edits, or deletes. */
    messageId?: string;
    /** The interaction it answers, for interaction callbacks and webhook requests. */
    interactionId?: string;
    /** Parsed JSON body, or `payload_json` for multipart requests. */
    body: unknown;
}

/** A file a test user uploads through a modal. */
export interface TestAttachment {
    /** File name. */
    name: string;
    /** CDN URL. @default a fake URL built from the name */
    url?: string;
    /** MIME type. */
    contentType?: string;
    /** Size in bytes. @default 0 */
    size?: number;
}

/** Something a test user did. */
export interface Turn {
    /**
     * Settles when every handler this action started has finished. Rejects with the first error one threw, even if `onError` handled it.
     * Work in code that was awaiting the user (a prompt, a modal) finishes with the turn that started that code.
     */
    readonly done: Promise<void>;
}

/** A message a test user posted. */
export interface MessageTurn extends Turn {
    /** The user's real message. */
    readonly message: Message;
    /** The next bot message in this channel that replies to this one. Each call returns the next reply. */
    reply(): Promise<Message>;
}

/** How the bot acknowledged an interaction. */
export interface InteractionResponse {
    /** The callback the bot sent. */
    type: "modal" | "deferUpdate" | "update" | "deferReply" | "reply";
    /** Whether the reply is only visible to the user. */
    ephemeral: boolean;
    /** The updated message for `update`, or the reply for `reply`. */
    message?: Message;
    /** The modal the bot showed, for `modal`. */
    modal?: APIModalInteractionResponseCallbackData;
}

/** A click, modal submit, or command a test user sent. */
export interface InteractionTurn extends Turn {
    /** The real discord.js interaction, such as a `ButtonInteraction` or `ModalSubmitInteraction`. */
    readonly interaction: Interaction;
    /** How the bot acknowledged it. */
    readonly response: InteractionResponse;
    /** The interaction's reply once it has content (after `editReply`, for a deferred reply). */
    reply(): Promise<Message>;
    /** The next follow-up sent on this interaction. Each call returns the next one. */
    followUp(): Promise<Message>;
}

/** Values `submit` accepts per modal field: text, color integer, select values, a radio choice, a checkbox, or uploaded files. */
export type TestModalValue = string | number | string[] | boolean | null | TestAttachment[];

/** A member of the test guild who sends messages, clicks components, submits modals, and runs app commands. */
export interface TestUser {
    /** The real discord.js user, cached as a guild member. */
    readonly user: User;
    /** Posts a message. Prefix commands and `messageCreate` events run through real routing. Resolves once it's delivered. */
    send(content: string, options?: { channel?: string; replyTo?: Message }): Promise<MessageTurn>;
    /** Clicks a button, or picks select `values`, on a message. Resolves when the bot acknowledges it. */
    click(message: Message, customId: string, values?: string[]): Promise<InteractionTurn>;
    /** Submits the modal `opened` showed. Field ids and value kinds are checked against the modal. Resolves when the bot acknowledges it. */
    submit(opened: InteractionTurn, fields: Record<string, TestModalValue>): Promise<InteractionTurn>;
    /**
     * Runs a slash command with an options object (`"name sub"` for a subcommand), or a message or user context command on a target.
     * Options are checked against the registered command. Resolves when the bot acknowledges it.
     */
    command(name: string, input?: Message | User | Record<string, unknown>): Promise<InteractionTurn>;
}

/** A real Vimcord client logged in to an in-memory Discord: real plugins, real routing, no network. */
export interface TestBot {
    /** The ready client. */
    readonly client: Vimcord<true>;
    /** The test guild, id `"guild"`. */
    readonly guild: Guild;
    /** The default channel, id `"channel"`. */
    readonly channel: TextChannel;
    /** A member of the test guild. Calling it again with the same id returns the same user, updated with `data`. */
    user(id: string, data?: { username?: string; bot?: boolean; roles?: string[]; avatar?: string | null }): TestUser;
    /** Every request the bot made to Discord, in order. */
    readonly requests: readonly TestRequest[];
    /**
     * Handles matching bot requests yourself: delay them (await a gate, then return nothing), fail them (throw),
     * or answer them (`{ status, body }`, which becomes a real `DiscordAPIError` for a 4xx). Returns an unsubscribe.
     */
    intercept(match: (req: TestRequest) => boolean, handler: (req: TestRequest) => unknown): () => void;
    /** Resolves once `check` returns a truthy value. Re-checks after each Discord request and after each settled turn, never on a timer. */
    until<T>(check: () => T | null | undefined | false, options?: { timeout?: number }): Promise<T>;
    /** Ends every collector, uninstalls plugins, and destroys the client. Throws handler errors no `done` observed. */
    destroy(): Promise<void>;
}
