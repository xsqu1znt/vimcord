import type {
    APIAttachment,
    APIGuildMember,
    APIMessage,
    APIModalInteractionResponseCallbackData,
    APIUser,
    Client,
    ClientOptions,
    Guild,
    Message
} from "discord.js";
import type { Vimcord } from "@/client/Vimcord.js";
import type { RawChannel, RawDMChannel } from "./payloads.js";
import type { InteractionTurnState, MessageTurnState } from "./turns.js";
import type { TestRequest } from "./types.js";

import { ChannelType, ClientApplication, ClientUser, InteractionResponseType, MessageFlags, Status } from "discord.js";
import {
    addToCache,
    createSnowflake,
    dmChannelPayload,
    gatewayActions,
    guildPayload,
    memberPayload,
    resolveMentions,
    textChannelPayload
} from "./payloads.js";

/** discord.js structure constructors are private in its typings; the gateway calls them with raw data. */
type RawConstructor<T> = new (client: Client, data: unknown) => T;
type MakeRequest = NonNullable<NonNullable<ClientOptions["rest"]>["makeRequest"]>;
type ResponseLike = Awaited<ReturnType<MakeRequest>>;

/** A file attached to a multipart request. */
interface UploadedFile {
    name: string;
    size: number;
    contentType: string | undefined;
}

/** A request with the route details the emulator needs. */
interface ParsedRequest {
    public: TestRequest;
    route: string;
    params: string[];
    query: URLSearchParams;
    body: Record<string, unknown>;
    files: UploadedFile[];
}

interface Intercept {
    match(req: TestRequest): boolean;
    handler(req: TestRequest): unknown;
}

/** A Discord API error the emulator answers with. */
class ApiFailure extends Error {
    constructor(
        readonly status: number,
        readonly code: number,
        message: string
    ) {
        super(message);
    }
}

/** Raw message flags a client can't set or clear by editing. */
const SYSTEM_FLAGS = MessageFlags.Ephemeral | MessageFlags.Loading;

const ROUTES: [name: string, method: string, pattern: RegExp][] = [
    ["createMessage", "POST", /^\/channels\/([^/]+)\/messages$/],
    ["getMessage", "GET", /^\/channels\/([^/]+)\/messages\/([^/]+)$/],
    ["editMessage", "PATCH", /^\/channels\/([^/]+)\/messages\/([^/]+)$/],
    ["deleteMessage", "DELETE", /^\/channels\/([^/]+)\/messages\/([^/]+)$/],
    ["getChannel", "GET", /^\/channels\/([^/]+)$/],
    ["typing", "POST", /^\/channels\/([^/]+)\/typing$/],
    ["callback", "POST", /^\/interactions\/([^/]+)\/([^/]+)\/callback$/],
    ["followUp", "POST", /^\/webhooks\/([^/]+)\/([^/]+)$/],
    ["getWebhookMessage", "GET", /^\/webhooks\/([^/]+)\/([^/]+)\/messages\/([^/]+)$/],
    ["editWebhookMessage", "PATCH", /^\/webhooks\/([^/]+)\/([^/]+)\/messages\/([^/]+)$/],
    ["deleteWebhookMessage", "DELETE", /^\/webhooks\/([^/]+)\/([^/]+)\/messages\/([^/]+)$/],
    ["getMember", "GET", /^\/guilds\/([^/]+)\/members\/([^/]+)$/],
    ["createDM", "POST", /^\/users\/@me\/channels$/],
    ["getUser", "GET", /^\/users\/([^/]+)$/]
];

function jsonResponse(status: number, body: unknown): ResponseLike {
    const text = body === undefined ? "" : JSON.stringify(body);
    const headers = new Headers(body === undefined ? {} : { "Content-Type": "application/json" });
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: String(status),
        headers,
        bodyUsed: false,
        body: null,
        // Pre-resolved, so a response reaches the caller in microtasks.
        json: async () => JSON.parse(text) as unknown,
        text: async () => text,
        arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer
    } as ResponseLike;
}

function readBody(body: unknown): { body: Record<string, unknown>; files: UploadedFile[] } {
    if (typeof body === "string") return { body: JSON.parse(body) as Record<string, unknown>, files: [] };
    if (!(body instanceof FormData)) return { body: {}, files: [] };

    const payload = body.get("payload_json");
    const files: UploadedFile[] = [];
    for (const [key, value] of body.entries()) {
        if (key === "payload_json" || typeof value === "string") continue;
        files.push({ name: value.name, size: value.size, contentType: value.type || undefined });
    }
    return { body: typeof payload === "string" ? (JSON.parse(payload) as Record<string, unknown>) : {}, files };
}

/**
 * An in-memory Discord with one guild. It answers the bot's REST requests and echoes the gateway events Discord
 * would send back (message create, update, and delete), driving discord.js's own actions so its caches stay real.
 */
export class TestDiscord {
    readonly requests: TestRequest[] = [];
    readonly channels = new Map<string, RawChannel>();
    readonly messages = new Map<string, APIMessage>();
    readonly members = new Map<string, { user: APIUser; member: APIGuildMember }>();
    /** Interaction turns by token. */
    readonly interactions = new Map<string, InteractionTurnState>();
    /** Message turns by the user's message id. */
    readonly messageTurns = new Map<string, MessageTurnState>();

    private readonly intercepts = new Set<Intercept>();
    private client!: Vimcord;

    constructor(
        readonly ids: { guild: string; channel: string; bot: string; botRole: string },
        readonly botUser: APIUser,
        /** Called after Discord answers a request, so `until` checks can re-run. */
        private readonly onActivity: () => void
    ) {}

    get guild(): Guild {
        return this.client.guilds.cache.get(this.ids.guild)!;
    }

    /** Applies READY: the bot user, application, guild, and ready state, the way the gateway does. */
    connect(client: Vimcord): void {
        this.client = client;
        const user = new (ClientUser as unknown as RawConstructor<ClientUser>)(client, this.botUser);
        client.user = user;
        client.users.cache.set(user.id, user);
        client.application = new (ClientApplication as unknown as RawConstructor<ClientApplication>)(client, {
            id: this.ids.bot,
            name: this.botUser.username,
            flags: 0
        });

        const channel = textChannelPayload(this.ids.channel, this.ids.guild);
        this.channels.set(channel.id, channel);
        const botMember = memberPayload(this.botUser, [this.ids.botRole]);
        this.members.set(this.botUser.id, { user: this.botUser, member: botMember });
        addToCache(client.guilds, guildPayload(this.ids.guild, channel, botMember, this.ids.botRole));

        client.ws.status = Status.Ready;
        client.readyTimestamp = Date.now();
        client.emit("ready", client as Vimcord<true>);
        client.emit("clientReady", client as Vimcord<true>);
    }

    /** Adds an interceptor. Returns its unsubscribe. */
    intercept(match: Intercept["match"], handler: Intercept["handler"]): () => void {
        const entry = { match, handler };
        this.intercepts.add(entry);
        return () => this.intercepts.delete(entry);
    }

    /** Returns a channel, creating a text channel in the guild for an id the tests haven't used yet. */
    ensureChannel(id: string): RawChannel {
        const existing = this.channels.get(id);
        if (existing) return existing;
        const channel = textChannelPayload(id, this.ids.guild);
        this.channels.set(id, channel);
        gatewayActions(this.client).ChannelCreate.handle(structuredClone(channel));
        return channel;
    }

    /** Returns a user's DM channel, creating and caching it on first open. */
    ensureDMChannel(recipient: APIUser): RawDMChannel {
        const id = `dm-${recipient.id}`;
        const existing = this.channels.get(id);
        if (existing?.type === ChannelType.DM) return existing;
        const channel = dmChannelPayload(id, recipient);
        this.channels.set(id, channel);
        addToCache(this.client.channels, structuredClone(channel));
        return channel;
    }

    /** The cached discord.js message for a raw message Discord already sent. */
    getMessage(channelId: string, messageId: string): Message {
        const channel = this.client.channels.cache.get(channelId);
        const message = channel?.isTextBased() ? channel.messages.cache.get(messageId) : undefined;
        if (!message) throw new Error(`[vimcord/testing] Message ${messageId} is not cached in channel ${channelId}`);
        return message;
    }

    // --- REST ---
    /** The `rest.makeRequest` the test client uses instead of the network. */
    readonly makeRequest = async (url: string, init: { method?: string; body?: unknown }): Promise<ResponseLike> => {
        const req = this.parse(url, init);
        this.requests.push(req.public);

        const interaction = req.route === "callback" ? this.interactions.get(req.params[1]!) : undefined;
        for (const intercept of this.intercepts) {
            if (!intercept.match(req.public)) continue;
            let result: unknown;
            try {
                result = await intercept.handler(req.public);
            } catch (error) {
                interaction?.ackFailed(error instanceof Error ? error : new Error(String(error)));
                throw error;
            }
            if (!isResponseOverride(result)) break;
            if (result.status >= 400) {
                interaction?.ackFailed(new Error(`Discord answered the acknowledgement with ${result.status}`));
            }
            this.onActivity();
            return jsonResponse(result.status, result.body);
        }

        try {
            return this.handle(req);
        } catch (error) {
            if (!(error instanceof ApiFailure)) throw error;
            interaction?.ackFailed(error);
            return jsonResponse(error.status, { code: error.code, message: error.message });
        } finally {
            this.onActivity();
        }
    };

    private parse(url: string, init: { method?: string; body?: unknown }): ParsedRequest {
        const parsed = new URL(url);
        const path = parsed.pathname.replace(/^\/api\/v\d+/, "");
        const method = (init.method ?? "GET").toUpperCase() as TestRequest["method"];
        const { body, files } = readBody(init.body);
        const [route, params] = this.matchRoute(method, path);

        const req: ParsedRequest = {
            public: { method, path, kind: "other", body },
            route,
            params,
            query: parsed.searchParams,
            body,
            files
        };
        this.classify(req);
        return req;
    }

    private matchRoute(method: string, path: string): [route: string, params: string[]] {
        for (const [name, routeMethod, pattern] of ROUTES) {
            if (routeMethod !== method) continue;
            const match = pattern.exec(path);
            if (match) return [name, match.slice(1).map(decodeURIComponent)];
        }
        return ["unsupported", []];
    }

    /** Fills in what a request does, generating a created message's id up front so intercepts can match it. */
    private classify(req: ParsedRequest): void {
        const out = req.public;
        const [, second, third] = req.params;
        switch (req.route) {
            case "createMessage":
                out.kind = "send";
                out.messageId = createSnowflake();
                return;
            case "editMessage":
            case "deleteMessage":
                out.kind = req.route === "editMessage" ? "edit" : "delete";
                out.messageId = second;
                return;
            case "callback": {
                const interaction = this.interactions.get(second!);
                out.kind = "interactionResponse";
                out.interactionId = req.params[0];
                const type = req.body.type;
                if (type === InteractionResponseType.UpdateMessage) out.messageId = interaction?.componentMessageId;
                if (
                    type === InteractionResponseType.ChannelMessageWithSource ||
                    type === InteractionResponseType.DeferredChannelMessageWithSource
                ) {
                    out.messageId = createSnowflake();
                }
                return;
            }
            case "followUp":
                out.kind = "followUp";
                out.messageId = createSnowflake();
                out.interactionId = this.interactions.get(second!)?.id;
                return;
            case "editWebhookMessage":
            case "deleteWebhookMessage": {
                const interaction = this.interactions.get(second!);
                out.kind = req.route === "editWebhookMessage" ? "edit" : "delete";
                out.interactionId = interaction?.id;
                out.messageId = third === "@original" ? interaction?.original?.id : third;
                return;
            }
        }
    }

    private handle(req: ParsedRequest): ResponseLike {
        const [first, second] = req.params;
        switch (req.route) {
            case "createMessage":
                return jsonResponse(200, this.createChannelMessage(first!, req));
            case "getMessage":
                return jsonResponse(200, this.findMessage(first!, second!));
            case "editMessage": {
                const message = this.findMessage(first!, second!);
                if (message.author.id !== this.botUser.id) {
                    throw new ApiFailure(403, 50005, "Cannot edit a message authored by another user");
                }
                return jsonResponse(200, this.editMessage(message, req));
            }
            case "deleteMessage":
                this.deleteMessage(this.findMessage(first!, second!));
                return jsonResponse(204, undefined);
            case "getChannel":
                return jsonResponse(200, this.ensureChannel(first!));
            case "typing":
                this.ensureChannel(first!);
                return jsonResponse(204, undefined);
            case "callback":
                return this.answerInteraction(first!, second!, req);
            case "followUp": {
                const interaction = this.findInteraction(second!);
                const message = this.createInteractionMessage(interaction, req.body, req.files, req.public.messageId!);
                interaction.followUpCreated(message.id);
                return jsonResponse(200, message);
            }
            case "getWebhookMessage":
                return jsonResponse(200, this.findWebhookMessage(second!, req.params[2]!).message);
            case "editWebhookMessage": {
                const { interaction, message } = this.findWebhookMessage(second!, req.params[2]!);
                const edited = this.editMessage(message, req);
                if (interaction.original?.id === edited.id) {
                    interaction.original.loading = false;
                    interaction.originalChanged();
                }
                return jsonResponse(200, edited);
            }
            case "deleteWebhookMessage":
                this.deleteMessage(this.findWebhookMessage(second!, req.params[2]!).message);
                return jsonResponse(204, undefined);
            case "getMember": {
                if (first !== this.ids.guild) throw new ApiFailure(404, 10004, "Unknown Guild");
                const known = this.members.get(second!);
                if (!known) throw new ApiFailure(404, 10007, "Unknown Member");
                return jsonResponse(200, known.member);
            }
            case "createDM": {
                const recipientId = typeof req.body.recipient_id === "string" ? req.body.recipient_id : undefined;
                const known = recipientId ? this.members.get(recipientId) : undefined;
                if (!known) throw new ApiFailure(404, 10013, "Unknown User");
                return jsonResponse(200, this.ensureDMChannel(known.user));
            }
            case "getUser": {
                const known = this.members.get(first!);
                if (!known) throw new ApiFailure(404, 10013, "Unknown User");
                return jsonResponse(200, known.user);
            }
        }
        throw new Error(
            `[vimcord/testing] The test Discord doesn't emulate ${req.public.method} ${req.public.path}; answer it with bot.intercept`
        );
    }

    // --- Messages ---
    private findMessage(channelId: string, messageId: string): APIMessage {
        const message = this.messages.get(messageId);
        if (!message || message.channel_id !== channelId) throw new ApiFailure(404, 10008, "Unknown Message");
        return message;
    }

    private findInteraction(token: string): InteractionTurnState {
        const interaction = this.interactions.get(token);
        if (!interaction?.acked) throw new ApiFailure(404, 10015, "Unknown Webhook");
        return interaction;
    }

    private findWebhookMessage(token: string, messageId: string) {
        const interaction = this.findInteraction(token);
        const id = messageId === "@original" ? interaction.original?.id : messageId;
        const message = id ? this.messages.get(id) : undefined;
        if (!message) throw new ApiFailure(404, 10008, "Unknown Message");
        return { interaction, message };
    }

    private attachments(
        requested: unknown,
        files: UploadedFile[],
        channelId: string,
        existing: APIAttachment[] = []
    ): APIAttachment[] {
        if (!Array.isArray(requested)) return existing;
        return requested.flatMap((entry: { id?: string | number; filename?: string; description?: string }) => {
            const kept = existing.find(a => a.id === String(entry.id));
            if (kept) return [kept];
            const file = files[Number(entry.id)];
            if (!file) return [];
            const id = createSnowflake();
            const filename = entry.filename ?? file.name;
            const url = `https://cdn.discordapp.com/attachments/${channelId}/${id}/${filename}`;
            return [
                {
                    id,
                    filename,
                    description: entry.description,
                    content_type: file.contentType,
                    size: file.size,
                    url,
                    proxy_url: url
                }
            ];
        });
    }

    /** Builds a raw bot message from a send body, the way Discord fills one in. */
    private buildMessage(
        id: string,
        channelId: string,
        body: Record<string, unknown>,
        files: UploadedFile[],
        extra: Partial<APIMessage> = {}
    ): APIMessage {
        const content = typeof body.content === "string" ? body.content : "";
        const channel = this.channels.get(channelId);
        const guildId = channel && "guild_id" in channel ? channel.guild_id : undefined;
        return {
            id,
            channel_id: channelId,
            ...(guildId ? { guild_id: guildId } : {}),
            author: this.botUser,
            content,
            timestamp: new Date().toISOString(),
            edited_timestamp: null,
            tts: Boolean(body.tts),
            mention_everyone: false,
            ...resolveMentions(content, this.guild, this.members),
            attachments: this.attachments(body.attachments, files, channelId),
            embeds: (body.embeds as APIMessage["embeds"] | undefined) ?? [],
            components: (body.components as APIMessage["components"] | undefined) ?? [],
            pinned: false,
            type: 0,
            flags: typeof body.flags === "number" ? body.flags : 0,
            ...extra
        } as APIMessage;
    }

    private createChannelMessage(channelId: string, req: ParsedRequest): APIMessage {
        const channel = this.ensureChannel(channelId);
        const guildId = "guild_id" in channel ? channel.guild_id : undefined;
        const reference = req.body.message_reference as { message_id?: string; fail_if_not_exists?: boolean } | undefined;
        const referenced = reference?.message_id ? this.messages.get(reference.message_id) : undefined;
        if (reference?.message_id && !referenced && reference.fail_if_not_exists !== false) {
            throw new ApiFailure(400, 50035, "Invalid Form Body: Unknown message");
        }

        const message = this.buildMessage(
            req.public.messageId!,
            channelId,
            req.body,
            req.files,
            referenced
                ? {
                      type: 19,
                      message_reference: {
                          type: 0,
                          message_id: referenced.id,
                          channel_id: referenced.channel_id,
                          ...(guildId ? { guild_id: guildId } : {})
                      },
                      referenced_message: referenced
                  }
                : {}
        );
        this.storeCreated(message);
        if (referenced) this.messageTurns.get(referenced.id)?.replyCreated(message.id);
        return message;
    }

    /** Creates a reply or follow-up, which Discord marks with the interaction that caused it. */
    createInteractionMessage(
        interaction: InteractionTurnState,
        body: Record<string, unknown>,
        files: UploadedFile[],
        id: string,
        extraFlags = 0
    ): APIMessage {
        const flags = (typeof body.flags === "number" ? body.flags : 0) | extraFlags;
        const message = this.buildMessage(id, interaction.channelId, { ...body, flags }, files, {
            webhook_id: this.ids.bot,
            application_id: this.ids.bot,
            interaction_metadata: {
                id: interaction.id,
                type: interaction.interactionType,
                user: this.members.get(interaction.userId)!.user,
                authorizing_integration_owners: { 0: this.ids.guild },
                ...(interaction.componentMessageId ? { interacted_message_id: interaction.componentMessageId } : {})
            } as APIMessage["interaction_metadata"]
        });
        this.storeCreated(message);
        return message;
    }

    /** Stores a new bot message and echoes MESSAGE_CREATE. Ephemeral messages have no gateway event, so they are only cached. */
    private storeCreated(message: APIMessage): void {
        this.messages.set(message.id, message);
        // Clone before handing to discord.js: its handlers mutate raw payloads (e.g. `mention.member.user = mention`),
        // which would turn `message` circular before `jsonResponse` stringifies it.
        const copy = structuredClone(message);
        if ((message.flags ?? 0) & MessageFlags.Ephemeral) {
            const channel = this.client.channels.cache.get(message.channel_id);
            if (channel?.isTextBased()) addToCache(channel.messages, copy);
            return;
        }
        gatewayActions(this.client).MessageCreate.handle(copy);
    }

    /** Applies an edit the way Discord merges it, then echoes MESSAGE_UPDATE so cached messages update in place. */
    private editMessage(message: APIMessage, req: ParsedRequest): APIMessage {
        const { body } = req;
        const edited: APIMessage = { ...message, edited_timestamp: new Date().toISOString() };
        if ("content" in body) {
            edited.content = typeof body.content === "string" ? body.content : "";
            Object.assign(edited, resolveMentions(edited.content, this.guild, this.members));
        }
        if ("embeds" in body) edited.embeds = (body.embeds as APIMessage["embeds"] | null) ?? [];
        if ("components" in body) edited.components = (body.components as APIMessage["components"] | null) ?? [];
        if ("attachments" in body) {
            edited.attachments = this.attachments(body.attachments, req.files, message.channel_id, message.attachments);
        }
        // A deferred reply leaves its loading state on its first edit.
        const editable = typeof body.flags === "number" ? body.flags & ~SYSTEM_FLAGS : (message.flags ?? 0) & ~SYSTEM_FLAGS;
        edited.flags = editable | ((message.flags ?? 0) & MessageFlags.Ephemeral);

        this.messages.set(edited.id, edited);
        const { old, updated } = gatewayActions(this.client).MessageUpdate.handle(structuredClone(edited));
        if (old && updated && !(edited.flags & MessageFlags.Ephemeral)) this.client.emit("messageUpdate", old, updated);
        return edited;
    }

    private deleteMessage(message: APIMessage): void {
        this.messages.delete(message.id);
        const channel = this.channels.get(message.channel_id);
        const guildId = channel && "guild_id" in channel ? channel.guild_id : undefined;
        gatewayActions(this.client).MessageDelete.handle({
            id: message.id,
            channel_id: message.channel_id,
            ...(guildId ? { guild_id: guildId } : {})
        });
    }

    // --- Interactions ---
    private answerInteraction(interactionId: string, token: string, req: ParsedRequest): ResponseLike {
        const interaction = this.interactions.get(token);
        if (!interaction || interaction.id !== interactionId) throw new ApiFailure(404, 10062, "Unknown interaction");
        if (interaction.acked) throw new ApiFailure(400, 40060, "Interaction has already been acknowledged.");

        const data = (req.body.data ?? {}) as Record<string, unknown>;
        const ephemeral = typeof data.flags === "number" && (data.flags & MessageFlags.Ephemeral) !== 0;
        let message: APIMessage | undefined;
        switch (req.body.type) {
            case InteractionResponseType.ChannelMessageWithSource:
                message = this.createInteractionMessage(interaction, data, req.files, req.public.messageId!);
                interaction.ackAccepted({ type: "reply", ephemeral, messageId: message.id });
                break;
            case InteractionResponseType.DeferredChannelMessageWithSource:
                message = this.createInteractionMessage(
                    interaction,
                    { flags: data.flags },
                    [],
                    req.public.messageId!,
                    MessageFlags.Loading
                );
                interaction.ackAccepted({ type: "deferReply", ephemeral, messageId: message.id });
                break;
            case InteractionResponseType.DeferredMessageUpdate:
                interaction.ackAccepted({ type: "deferUpdate", ephemeral: false });
                break;
            case InteractionResponseType.UpdateMessage: {
                const target = interaction.componentMessageId && this.messages.get(interaction.componentMessageId);
                if (!target) throw new ApiFailure(400, 50035, "Invalid Form Body: this interaction has no message");
                message = this.editMessage(target, { ...req, body: data });
                interaction.ackAccepted({ type: "update", ephemeral: false, messageId: message.id });
                break;
            }
            case InteractionResponseType.Modal:
                interaction.ackAccepted({
                    type: "modal",
                    ephemeral: false,
                    modal: data as unknown as APIModalInteractionResponseCallbackData
                });
                break;
            default:
                throw new Error(
                    `[vimcord/testing] The test Discord doesn't emulate interaction callback type ${String(req.body.type)}; answer it with bot.intercept`
                );
        }

        if (req.query.get("with_response") !== "true") return jsonResponse(204, undefined);
        return jsonResponse(200, {
            interaction: {
                id: interaction.id,
                type: interaction.interactionType,
                response_message_id: message?.id,
                response_message_loading: req.body.type === InteractionResponseType.DeferredChannelMessageWithSource,
                response_message_ephemeral: ephemeral
            },
            resource: { type: req.body.type, ...(message ? { message } : {}) }
        });
    }
}

function isResponseOverride(value: unknown): value is { status: number; body?: unknown } {
    return typeof value === "object" && value !== null && typeof (value as { status?: unknown }).status === "number";
}
