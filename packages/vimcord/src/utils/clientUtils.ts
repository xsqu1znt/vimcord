import type {
    FetchGuildOptions,
    Guild,
    GuildMember,
    GuildMemberResolvable,
    GuildResolvable,
    Role,
    RoleResolvable,
    User,
    UserResolvable
} from "discord.js";
import type { Vimcord } from "@/client/index.js";

import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";

/** Whether `error` is a Discord API error carrying one of `codes`, such as a permanent "unknown" lookup. */
export function isDiscordErrorCode(error: unknown, ...codes: RESTJSONErrorCodes[]): boolean {
    return error instanceof DiscordAPIError && codes.includes(error.code as RESTJSONErrorCodes);
}

// Only a lookup Discord says doesn't exist becomes `null`; rate limits, outages, and timeouts reach the caller.
function nullIf(...codes: RESTJSONErrorCodes[]) {
    return (error: unknown): null => {
        if (isDiscordErrorCode(error, ...codes)) return null;
        throw error;
    };
}

// A guild the bot was never in answers Missing Access rather than Unknown Guild.
const unknownGuild = nullIf(RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess);

/**
 * Fetches a guild, first checking the guild cache unless `force` is set.
 * Returns `null` for empty input or a guild Discord reports as unknown or inaccessible; other errors are thrown.
 * @param client The Vimcord client
 * @param options The ID or options to fetch
 */
export async function fetchGuild(
    client: Vimcord,
    options: string | FetchGuildOptions | null | undefined
): Promise<Guild | null> {
    if (options === null || options === undefined) return null;
    if (typeof options === "string") {
        return client.guilds.cache.get(options) ?? (await client.guilds.fetch(options).catch(unknownGuild));
    }
    if (!options.force) {
        const guildId = client.guilds.resolveId(options.guild);
        const cached = guildId ? client.guilds.cache.get(guildId) : undefined;
        if (cached) return cached;
    }
    return await client.guilds.fetch(options).catch(unknownGuild);
}

/**
 * Fetches a user, first checking the user cache.
 * Returns `null` for empty input or an unknown user; other errors are thrown.
 * @param client The Vimcord client
 * @param user The ID or user resolvable to fetch
 */
export async function fetchUser(client: Vimcord, user: UserResolvable | null | undefined): Promise<User | null> {
    if (user === null || user === undefined) return null;
    const userId = client.users.resolveId(user);
    if (!userId) return null;
    return (
        client.users.cache.get(userId) ??
        (await client.users.fetch(userId, { cache: true }).catch(nullIf(RESTJSONErrorCodes.UnknownUser)))
    );
}

/** Fetches a guild role, checking the guild cache first. Returns `null` for empty input or an unknown role; other errors are thrown. */
export async function fetchRole(
    guild: Guild | null | undefined,
    role: RoleResolvable | null | undefined
): Promise<Role | null> {
    if (!guild || role === null || role === undefined) return null;

    const roleId = guild.roles.resolveId(role);
    if (!roleId) return null;
    return (
        guild.roles.cache.get(roleId) ??
        (await guild.roles.fetch(roleId, { cache: true }).catch(nullIf(RESTJSONErrorCodes.UnknownRole)))
    );
}

/** Fetches a guild member, checking the guild cache first. Returns `null` for empty input or an unknown member or user; other errors are thrown. */
export async function fetchMember(
    guild: Guild | null | undefined,
    member: GuildMemberResolvable | null | undefined
): Promise<GuildMember | null> {
    if (!guild || member === null || member === undefined) return null;

    const memberId = guild.members.resolveId(member);
    if (!memberId) return null;
    return (
        guild.members.cache.get(memberId) ??
        (await guild.members
            .fetch({ user: memberId, cache: true })
            .catch(nullIf(RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser)))
    );
}

/** Resolves a guild-like value down to its id. */
export function resolveGuildId(guild: GuildResolvable): string | null {
    if (typeof guild === "string") return guild;
    if ("guild" in guild) return guild.guild?.id ?? null;
    return guild.id;
}
