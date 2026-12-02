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

/**
 * Fetches a guild, first checking the guild cache unless `force` is set.
 * @param client The Vimcord client
 * @param options The ID or options to fetch
 */
export async function fetchGuild(
    client: Vimcord,
    options: string | FetchGuildOptions | null | undefined
): Promise<Guild | null> {
    if (options === null || options === undefined) return null;
    if (typeof options === "string") {
        return client.guilds.cache.get(options) ?? (await client.guilds.fetch(options).catch(() => null));
    }
    if (!options.force) {
        const guildId = client.guilds.resolveId(options.guild);
        const cached = guildId ? client.guilds.cache.get(guildId) : undefined;
        if (cached) return cached;
    }
    return await client.guilds.fetch(options).catch(() => null);
}

/**
 * Fetches a user, first checking the user cache.
 * @param client The Vimcord client
 * @param user The ID or user resolvable to fetch
 */
export async function fetchUser(client: Vimcord, user: UserResolvable | null | undefined): Promise<User | null> {
    if (user === null || user === undefined) return null;
    const userId = client.users.resolveId(user);
    if (!userId) return null;
    return client.users.cache.get(userId) ?? (await client.users.fetch(userId, { cache: true }).catch(() => null));
}

/**
 * Fetches a guild role after checking the guild's role cache.
 * @param guild Guild that owns the role.
 * @param role Role or role ID to resolve.
 */
export async function fetchRole(
    guild: Guild | null | undefined,
    role: RoleResolvable | null | undefined
): Promise<Role | null> {
    if (!guild || role === null || role === undefined) return null;

    const roleId = guild.roles.resolveId(role);
    if (!roleId) return null;
    return guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId, { cache: true }).catch(() => null));
}

/**
 * Fetches a guild member after checking the guild's member cache.
 * @param guild Guild that owns the member.
 * @param member Member, user, or user ID to resolve.
 */
export async function fetchMember(
    guild: Guild | null | undefined,
    member: GuildMemberResolvable | null | undefined
): Promise<GuildMember | null> {
    if (!guild || member === null || member === undefined) return null;

    const memberId = guild.members.resolveId(member);
    if (!memberId) return null;
    return (
        guild.members.cache.get(memberId) ?? (await guild.members.fetch({ user: memberId, cache: true }).catch(() => null))
    );
}

/** Resolves a guild-like value down to its id. */
export function resolveGuildId(guild: GuildResolvable): string | null {
    if (typeof guild === "string") return guild;
    if ("guild" in guild) return guild.guild?.id ?? null;
    return guild.id;
}
