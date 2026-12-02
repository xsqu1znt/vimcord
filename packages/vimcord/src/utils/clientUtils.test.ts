import type { Guild } from "discord.js";
import type { Vimcord } from "@/client/index.js";

import { DiscordAPIError } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { fetchGuild, fetchMember, fetchRole, fetchUser } from "./clientUtils.js";

function discordError(code: number, status = 404): DiscordAPIError {
    return new DiscordAPIError({ code, message: "error" }, code, status, "GET", "/test", {});
}

/** A manager with an empty cache whose fetch rejects with `error`. */
function manager(error: unknown) {
    return { cache: new Map(), resolveId: (id: string) => id, fetch: vi.fn().mockRejectedValue(error) };
}

// Each helper with the codes it treats as "does not exist".
const CASES = [
    {
        name: "fetchMember",
        codes: [10007, 10013],
        run: (error: unknown) => fetchMember({ members: manager(error) } as unknown as Guild, "1")
    },
    {
        name: "fetchRole",
        codes: [10011],
        run: (error: unknown) => fetchRole({ roles: manager(error) } as unknown as Guild, "1")
    },
    {
        name: "fetchUser",
        codes: [10013],
        run: (error: unknown) => fetchUser({ users: manager(error) } as unknown as Vimcord, "1")
    },
    {
        name: "fetchGuild",
        codes: [10004, 50001],
        run: (error: unknown) => fetchGuild({ guilds: manager(error) } as unknown as Vimcord, "1")
    }
];

describe.each(CASES)("$name", ({ codes, run }) => {
    it("returns null only when Discord reports the entity as unknown", async () => {
        for (const code of codes) expect(await run(discordError(code))).toBeNull();
    });

    it("rethrows transient and unrelated errors", async () => {
        const outage = discordError(0, 503);
        await expect(run(outage)).rejects.toBe(outage);
        const network = new Error("socket hang up");
        await expect(run(network)).rejects.toBe(network);
        await expect(run(discordError(50013, 403))).rejects.toBeInstanceOf(DiscordAPIError);
    });
});
