import type { Guild, User } from "discord.js";
import type { Vimcord } from "@/client/Vimcord.js";
import type { CLICommandContext } from "../types.js";

const DISCORD_ID_PATTERN = /^\d{17,20}$/;

/** Narrows a command context after the runtime checks the attached client. */
export function requireCLIClient(context: CLICommandContext): Vimcord {
    if (!context.client) throw new Error("This command requires the attached client");
    return context.client;
}

/** Throws if any parsed flag is outside the command's supported list. */
export function rejectUnknownFlags(context: CLICommandContext, allowed: readonly string[]): void {
    const unknown = Array.from(context.flags.keys()).filter(flag => !allowed.includes(flag));
    if (unknown.length) {
        throw new Error(`Unknown flag${unknown.length === 1 ? "" : "s"}: ${unknown.map(flag => `--${flag}`).join(", ")}`);
    }
}

export function formatBytes(bytes: number): string {
    const units = ["B", "KiB", "MiB", "GiB"];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
        value /= 1024;
        unitIndex++;
    }

    return `${value.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

export function formatDuration(milliseconds: number | null): string {
    if (milliseconds === null || milliseconds < 0) return "Unavailable";

    let seconds = Math.floor(milliseconds / 1_000);
    const days = Math.floor(seconds / 86_400);
    seconds %= 86_400;
    const hours = Math.floor(seconds / 3_600);
    seconds %= 3_600;
    const minutes = Math.floor(seconds / 60);
    seconds %= 60;

    return [days ? `${days}d` : "", hours ? `${hours}h` : "", minutes ? `${minutes}m` : "", `${seconds}s`]
        .filter(Boolean)
        .join(" ");
}

export function formatLatency(latencyMs?: number): string {
    return latencyMs === undefined ? "—" : `${latencyMs.toFixed(1)} ms`;
}

function resolveUniqueMatch<T>(query: string, matches: readonly T[], describe: (value: T) => string): T | null {
    if (!matches.length) return null;
    if (matches.length > 1) {
        throw new Error(`'${query}' is ambiguous; matches: ${matches.map(describe).join(", ")}`);
    }
    return matches[0]!;
}

async function resolveCachedEntity<T>(
    query: string,
    options: {
        fetchById(id: string): Promise<T | null>;
        missingByIdMessage: string;
        entries: Iterable<T>;
        names(entry: T): string[];
        describe(entry: T): string;
        notFoundMessage: string;
    }
): Promise<T> {
    if (DISCORD_ID_PATTERN.test(query)) {
        const entity = await options.fetchById(query);
        if (!entity) throw new Error(options.missingByIdMessage);
        return entity;
    }

    const normalized = query.toLowerCase();
    const list = Array.from(options.entries);
    const exact = resolveUniqueMatch(
        query,
        list.filter(entry => options.names(entry).some(name => name.toLowerCase() === normalized)),
        options.describe
    );
    if (exact) return exact;

    const partial = resolveUniqueMatch(
        query,
        list.filter(entry => options.names(entry).some(name => name.toLowerCase().includes(normalized))),
        options.describe
    );
    if (!partial) throw new Error(options.notFoundMessage);
    return partial;
}

/** Resolves a guild id through Discord or a unique cached guild name. */
export function resolveCLIGuild(client: Vimcord, query: string): Promise<Guild> {
    return resolveCachedEntity(query, {
        fetchById: id => client.fetchGuild(id),
        missingByIdMessage: `Guild '${query}' is not available to this client`,
        entries: client.guilds.cache.values(),
        names: guild => [guild.name],
        describe: guild => `${guild.name} (${guild.id})`,
        notFoundMessage: `No cached guild matches '${query}'`
    });
}

/** Resolves a user id through Discord or a unique cached username, tag, or global name. */
export function resolveCLIUser(client: Vimcord, query: string): Promise<User> {
    return resolveCachedEntity(query, {
        fetchById: id => client.fetchUser(id),
        missingByIdMessage: `User '${query}' could not be fetched`,
        entries: client.users.cache.values(),
        names: user => [user.username, user.tag, user.globalName].filter((value): value is string => Boolean(value)),
        describe: user => `${user.tag} (${user.id})`,
        notFoundMessage: `No cached user matches '${query}'; use a Discord user id to fetch one`
    });
}
