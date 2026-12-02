import type { APIGuildMember, APIMessage, APIUser, Client, ClientEvents, Guild, GuildMember, Message } from "discord.js";

import { ChannelType, PermissionsBitField, SnowflakeUtil } from "discord.js";

/** Raw channel JSON for a guild text channel. */
export interface RawTextChannel {
    id: string;
    type: ChannelType.GuildText;
    guild_id: string;
    name: string;
    position: number;
    permission_overwrites: [];
    nsfw: boolean;
    topic: null;
    last_message_id: string | null;
    rate_limit_per_user: number;
    parent_id: null;
}

/** Raw channel JSON for a DM channel. */
export interface RawDMChannel {
    id: string;
    type: ChannelType.DM;
    last_message_id: string | null;
    recipients: APIUser[];
}

export type RawChannel = RawTextChannel | RawDMChannel;

/** discord.js internals the toolkit drives, typed in one place: its gateway actions and cache inserts. */
interface ClientInternals {
    actions: {
        MessageCreate: { handle(data: unknown): { message?: Message } };
        MessageUpdate: {
            handle(data: unknown): { old?: ClientEvents["messageUpdate"][0]; updated?: ClientEvents["messageUpdate"][1] };
        };
        MessageDelete: { handle(data: unknown): unknown };
        InteractionCreate: { handle(data: unknown): unknown };
        ChannelCreate: { handle(data: unknown): unknown };
    };
}

/** Owner of the test guild: nobody the tests create, so no test user gets owner permissions. */
const GUILD_OWNER_ID = "owner";

/** A new unique snowflake, for messages, interactions, and attachments. */
export function createSnowflake(): string {
    return SnowflakeUtil.generate().toString();
}

/** The discord.js gateway actions, which turn raw packets into cached structures and events. */
export function gatewayActions(client: Client): ClientInternals["actions"] {
    return (client as unknown as ClientInternals).actions;
}

/** Inserts raw data into a discord.js cache manager the way the gateway does. */
export function addToCache<T>(manager: unknown, data: unknown): T {
    return (manager as { _add(data: unknown): T })._add(data);
}

const SNOWFLAKE_PATTERN = /^\d+$/;

export function userPayload(id: string, data: { username?: string; bot?: boolean; avatar?: string | null } = {}): APIUser {
    // discord.js hashes default avatars from `BigInt(user.id)` when `avatar` is null and `discriminator` is "0",
    // which throws on readable non-numeric test IDs. A synthetic avatar keeps `displayAvatarURL()` working.
    const avatar = data.avatar !== undefined ? data.avatar : SNOWFLAKE_PATTERN.test(id) ? null : "0";
    return {
        id,
        username: data.username ?? id,
        global_name: null,
        discriminator: "0",
        avatar,
        bot: data.bot ?? false
    };
}

export function memberPayload(user: APIUser, roles: string[]): APIGuildMember {
    return {
        user,
        roles,
        nick: null,
        avatar: null,
        joined_at: new Date().toISOString(),
        premium_since: null,
        deaf: false,
        mute: false,
        flags: 0,
        pending: false,
        communication_disabled_until: null
    };
}

export function textChannelPayload(id: string, guildId: string): RawTextChannel {
    return {
        id,
        type: ChannelType.GuildText,
        guild_id: guildId,
        name: id,
        position: 0,
        permission_overwrites: [],
        nsfw: false,
        topic: null,
        last_message_id: null,
        rate_limit_per_user: 0,
        parent_id: null
    };
}

export function dmChannelPayload(id: string, recipient: APIUser): RawDMChannel {
    return {
        id,
        type: ChannelType.DM,
        last_message_id: null,
        recipients: [recipient]
    };
}

export function rolePayload(id: string, name: string, permissions: bigint, position: number) {
    return {
        id,
        name,
        color: 0,
        colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
        hoist: false,
        icon: null,
        unicode_emoji: null,
        position,
        permissions: permissions.toString(),
        managed: false,
        mentionable: false,
        flags: 0
    };
}

/** GUILD_CREATE data for the test guild: `@everyone` with Discord's default permissions, and the bot as an Administrator. */
export function guildPayload(guildId: string, channel: RawChannel, botMember: APIGuildMember, botRoleId: string) {
    return {
        id: guildId,
        name: "Test Guild",
        icon: null,
        splash: null,
        discovery_splash: null,
        banner: null,
        description: null,
        owner_id: GUILD_OWNER_ID,
        afk_channel_id: null,
        afk_timeout: 300,
        verification_level: 0,
        default_message_notifications: 0,
        explicit_content_filter: 0,
        mfa_level: 0,
        nsfw_level: 0,
        premium_tier: 0,
        premium_progress_bar_enabled: false,
        preferred_locale: "en-US",
        features: [],
        application_id: null,
        system_channel_id: null,
        system_channel_flags: 0,
        rules_channel_id: null,
        public_updates_channel_id: null,
        safety_alerts_channel_id: null,
        vanity_url_code: null,
        roles: [
            rolePayload(guildId, "@everyone", PermissionsBitField.Default, 0),
            rolePayload(botRoleId, "bot", PermissionsBitField.Flags.Administrator, 1)
        ],
        emojis: [],
        stickers: [],
        joined_at: new Date().toISOString(),
        large: false,
        unavailable: false,
        member_count: 1,
        members: [botMember],
        channels: [channel],
        threads: [],
        presences: [],
        voice_states: [],
        stage_instances: [],
        guild_scheduled_events: [],
        soundboard_sounds: []
    };
}

/** Users and roles a message's content mentions, as Discord resolves them. */
export function resolveMentions(
    content: string,
    guild: Guild,
    users: ReadonlyMap<string, { user: APIUser; member: APIGuildMember }>
): Pick<APIMessage, "mentions" | "mention_roles"> {
    const mentions: APIMessage["mentions"] = [];
    for (const [, id] of content.matchAll(/<@!?([^>\s]+)>/g)) {
        const known = users.get(id!);
        if (!known || mentions.some(m => m.id === id)) continue;
        const { user: _user, ...member } = known.member;
        mentions.push({ ...known.user, member } as APIMessage["mentions"][number]);
    }
    const roles = [...content.matchAll(/<@&([^>\s]+)>/g)].map(([, id]) => id!).filter(id => guild.roles.cache.has(id));
    return { mentions, mention_roles: [...new Set(roles)] };
}

/** The permissions Discord sends with an interaction for `member`. */
export function memberPermissions(member: GuildMember | undefined): string {
    return (member?.permissions.bitfield ?? PermissionsBitField.Default).toString();
}
