import type { RESTPostAPIApplicationCommandsJSONBody } from "discord.js";
import type { RemoteApplicationCommand } from "./applicationCommandData.js";

import { describe, expect, it } from "vitest";
import { createApplicationCommandSignature, createApplicationCommandUpdatePayload } from "./applicationCommandData.js";

function createCommand(contexts?: number[]): RESTPostAPIApplicationCommandsJSONBody {
    return { name: "ping", description: "Ping", ...(contexts ? { contexts } : {}) };
}

function createRemoteCommand(contexts: number[]): RemoteApplicationCommand {
    return { id: "command", name: "ping", description: "Ping", contexts };
}

function hasChanged(
    local: RESTPostAPIApplicationCommandsJSONBody,
    remote: RemoteApplicationCommand,
    scope: "global" | "guild"
): boolean {
    return createApplicationCommandSignature(local, scope) !== createApplicationCommandSignature(remote, scope);
}

describe("application command comparison", () => {
    it("keeps global guild-only contexts distinct from the global default", () => {
        expect(hasChanged(createCommand([0]), createRemoteCommand([0, 1, 2]), "global")).toBe(true);
    });

    it("treats context and integration_types order and guild command contexts as immaterial", () => {
        expect(hasChanged(createCommand([2, 0, 1]), createRemoteCommand([0, 1, 2]), "global")).toBe(false);
        expect(hasChanged(createCommand([0]), createRemoteCommand([0, 1, 2]), "guild")).toBe(false);
        expect(
            hasChanged(
                { ...createCommand([0, 1, 2]), integration_types: [1, 0] },
                { ...createRemoteCommand([0, 1, 2]), integration_types: [0, 1] },
                "global"
            )
        ).toBe(false);
    });

    it("matches a guild-only command against the contexts Discord returns for it", () => {
        expect(hasChanged({ ...createCommand(), dm_permission: false }, createRemoteCommand([0]), "global")).toBe(false);
    });

    it("sends the global default contexts when a patch restores omitted contexts", () => {
        expect(createApplicationCommandUpdatePayload(createCommand(), "global")).toMatchObject({ contexts: [0, 1, 2] });
        expect(createApplicationCommandUpdatePayload({ ...createCommand(), dm_permission: false }, "global")).toMatchObject({
            contexts: [0]
        });
    });
});
