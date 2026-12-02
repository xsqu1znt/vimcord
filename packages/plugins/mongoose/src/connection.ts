import type { MongoosePlugin } from "./MongoosePlugin.js";

import { Vimcord } from "vimcord";
import { PLUGIN_NAME } from "./constants.js";
import { MongoosePluginError } from "./MongoosePluginError.js";

// The connection `withMongoose` or `createTestDatabase` opened outside a bot.
let standalone: MongoosePlugin | undefined;

/** The error for a standalone connection and a different plugin on the client, which would split reads and writes across two connections. */
export function twoConnectionsError(): MongoosePluginError {
    return new MongoosePluginError(
        "Two MongoDB connections are active: withMongoose() or createTestDatabase() opened one, and a different MongoosePlugin owns the other. Pass the same plugin to the client (such as db.plugin), or close one connection first"
    );
}

/** Makes `plugin` the connection builders and transactions use outside a bot. */
export function openStandalone(plugin: MongoosePlugin): void {
    if (standalone && standalone !== plugin) throw twoConnectionsError();
    const registered = Vimcord.getInstance()?.plugins.get<MongoosePlugin>(PLUGIN_NAME);
    if (registered && registered !== plugin) throw twoConnectionsError();
    standalone = plugin;
}

/** Releases the standalone slot if `plugin` holds it. */
export function closeStandalone(plugin: MongoosePlugin): void {
    if (standalone === plugin) standalone = undefined;
}

/** The standalone connection, if one is open. */
export function getStandalone(): MongoosePlugin | undefined {
    return standalone;
}

/** The plugin builders and transactions use, or `undefined` when none can be found. Never throws. */
export function findPlugin(): MongoosePlugin | undefined {
    return standalone ?? Vimcord.getInstance()?.plugins.get<MongoosePlugin>(PLUGIN_NAME);
}

/** The plugin every builder and transaction runs on: the standalone connection, otherwise the client's installed plugin. */
export function resolvePlugin(): MongoosePlugin {
    const client = Vimcord.getInstance();
    if (standalone) {
        const registered = client?.plugins.get<MongoosePlugin>(PLUGIN_NAME);
        if (registered && registered !== standalone) throw twoConnectionsError();
        return standalone;
    }
    if (!client) {
        throw new MongoosePluginError(
            "No MongoDB connection: install MongoosePlugin on a Vimcord client, or run this inside withMongoose()"
        );
    }
    return client.plugins.get<MongoosePlugin>(PLUGIN_NAME, true);
}
