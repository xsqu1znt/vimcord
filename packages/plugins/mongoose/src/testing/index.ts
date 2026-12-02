import type { MongoMemoryReplSet } from "mongodb-memory-server-core";
import type { RegisteredBuilder } from "../registry.js";

import { closeStandalone, openStandalone } from "../connection.js";
import { MongoosePlugin } from "../MongoosePlugin.js";
import { MongoosePluginError } from "../MongoosePluginError.js";
import { BUILDERS, resetBuilders } from "../registry.js";

/** A connected database for tests, shared by schemas, transactions, and any bot it's passed to. */
export interface TestDatabase {
    /** Connection URI, for tools that open their own connection. */
    readonly uri: string;
    /**
     * A `MongoosePlugin` already connected to this database. Schemas, `transaction()`, and `useTransaction()` work with no bot.
     * Pass it to `createTestBot({ plugins: [db.plugin] })` to share the connection and run its migrations on login.
     */
    readonly plugin: MongoosePlugin;
    /** Empties every collection, including `_migrations` so the next login runs migrations again, and clears schema caches. Indexes stay. */
    reset(): Promise<void>;
    /** Disconnects, then stops the in-memory server if this database started it. */
    stop(): Promise<void>;
}

/** Starts a single-node in-memory replica set, so transactions work. */
async function startReplSet(): Promise<MongoMemoryReplSet> {
    const memoryServer = await import("mongodb-memory-server-core").catch((error: unknown) => {
        throw new MongoosePluginError(
            "createTestDatabase() needs mongodb-memory-server-core: add it as a dev dependency, or pass { uri } for a running replica set",
            { cause: error }
        );
    });
    return memoryServer.MongoMemoryReplSet.create({ replSet: { count: 1 } });
}

/** Uses `uri` as given, or starts a server and uses its URI. */
async function openServer(uri: string | undefined): Promise<{ uri: string; server?: MongoMemoryReplSet }> {
    if (uri) return { uri };
    const server = await startReplSet();
    return { uri: server.getUri(), server };
}

/**
 * Starts an in-memory single-node replica set (or connects to `uri`), and creates every imported schema's collection and indexes.
 * The connection is active with no bot. `reset()` empties every collection, so never point `uri` at a database you want to keep.
 * @param options `uri` connects to an existing replica set instead of starting one.
 */
export async function createTestDatabase(options: { uri?: string } = {}): Promise<TestDatabase> {
    const { uri, server } = await openServer(options.uri);
    // A test database should fail at once, not back off for seconds.
    const plugin = new MongoosePlugin({ uri, maxRetries: 0 });
    // Builders imported after this call are set up on the next reset().
    const ready = new Set<RegisteredBuilder>();

    /** Creates the collection and indexes of every builder not set up yet; a transaction can't create a collection with an index build. */
    async function initBuilders(): Promise<void> {
        for (const builder of BUILDERS) {
            if (ready.has(builder)) continue;
            await builder.modelFor(plugin).init();
            ready.add(builder);
        }
    }

    async function stop(): Promise<void> {
        closeStandalone(plugin);
        resetBuilders();
        try {
            await plugin.mongoose.disconnect();
        } finally {
            await server?.stop();
        }
    }

    try {
        openStandalone(plugin);
        await plugin.connect();
        await initBuilders();
    } catch (error) {
        await stop();
        throw error;
    }

    return {
        uri,
        plugin,
        async reset() {
            const db = plugin.mongoose.connection.db;
            if (!db) throw new MongoosePluginError("Cannot reset the test database: it is not connected");
            const collections = await db.collections();
            await Promise.all(collections.map(c => c.deleteMany({})));
            resetBuilders();
            await initBuilders();
        },
        stop
    };
}
