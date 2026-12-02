import type { ConnectOptions } from "mongoose";
import type { HealthProbeResult, VimcordPluginContext } from "vimcord";

import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { getDevMode, getPackageVersion, Logger, Vimcord, VimcordPlugin } from "vimcord";
import { getStandalone, twoConnectionsError } from "./connection.js";
import { MIGRATIONS_COLLECTION, PLUGIN_NAME } from "./constants.js";
import { isDuplicateKeyError } from "./isDuplicateKeyError.js";
import { MongoosePluginError } from "./MongoosePluginError.js";
import { initBuilders, resetBuilders } from "./registry.js";

interface MigrationRecord {
    _id: string;
    // Absent on claims written by plugin versions before it was recorded.
    claimedAt?: Date;
    ranAt?: Date;
}

type PluginLogger = Vimcord["logger"]["plugin"];
/** What an `afterLogin` migration receives: the plugin, installed on a ready client. */
type ReadyMongoosePlugin = MongoosePlugin & { readonly client: Vimcord<true> };
/** When a migration runs: before the gateway connects, or once the client is ready and `client.user` is set. */
type MigrationTiming = "beforeLogin" | "afterLogin";

interface Migration {
    // A method, so an `afterLogin` migration typed for a ready client can be stored with the rest; it only runs once the client is ready.
    run(ctx: MongoosePlugin): Promise<void>;
    timing: MigrationTiming;
}

/** Connection URI and options for the plugin-owned Mongoose instance. */
export interface MongooseOptions {
    /** MongoDB URI used by the plugin-owned connection. @default MONGO_URI_DEV in dev mode, otherwise MONGO_URI */
    uri?: string;
    /** Options passed to mongoose.connect(); `serverSelectionTimeoutMS` defaults to 10000. */
    connectOptions?: ConnectOptions;
    /** Retries after a failed initial connection, with exponential backoff. `0` fails on the first error. @default 3 */
    maxRetries?: number;
    /**
     * Compiles every imported schema's model once connected and waits for its collection and indexes, so a failed index build fails startup.
     * Schemas imported later still compile on first use. @default true
     */
    initModels?: boolean;
}

const PLUGIN_DESCRIPTION = "Provides an opinionated wrapper over Mongoose for interacting with MongoDB.";
const PLUGIN_VERSION = getPackageVersion("@vimcord/plugin-mongoose", "packages/plugins/mongoose") ?? "unknown";
// How a runner waits on a migration claim another runner holds, such as shards booting together.
const MIGRATION_WAIT_OPTIONS = { pollInterval: 1_000, timeout: 5 * 60_000 } as const;

/** Logs to the console outside a bot, where there is no client logger. Plugin output goes through `Logger` like the client's. */
function createStandaloneLogger(): PluginLogger {
    const logger = new Logger({ prefix: "Mongoose" });
    return {
        log: (_name, ...data) => logger.log(...data),
        debug: (name, ...data) => logger.debug(`<${name}>`, ...data),
        success: (name, ...data) => logger.success(`<${name}>`, ...data),
        error: (name, message, error, ...data) => logger.error(`<${name}>: ${message}`, error, ...data)
    };
}

/** Retries `fn` with exponential backoff and jitter until `attempts` retries are exhausted. */
async function retryWithBackoff<T>(fn: () => Promise<T>, attempts: number): Promise<T> {
    let delay = 500;
    for (let remaining = attempts; ; remaining--) {
        try {
            return await fn();
        } catch (err) {
            if (remaining <= 0) throw err;
            await new Promise(resolve => setTimeout(resolve, delay + Math.random() * 200));
            delay *= 2;
        }
    }
}

/** Owns a Mongoose connection and runs registered migrations during login. */
export class MongoosePlugin extends VimcordPlugin {
    override name = PLUGIN_NAME;
    override description = PLUGIN_DESCRIPTION;
    override version = PLUGIN_VERSION;

    /** The client that installed this plugin, or `null` before install. */
    readonly client: Vimcord | null = null;
    /** Isolated Mongoose instance owned by this plugin, with `runValidators` enabled by default. */
    readonly mongoose: mongoose.Mongoose;

    private readonly uri: string | undefined;
    private readonly connectOptions: ConnectOptions | undefined;
    private readonly maxRetries: number;
    /** @internal Whether `install()`, `withMongoose`, and `createTestDatabase` initialize every registered model. */
    readonly initModels: boolean;
    private readonly migrations = new Map<string, Migration>();
    // Timings whose migrations already ran this login; uninstall clears it so the next login runs them again.
    private readonly finishedTimings = new Set<MigrationTiming>();
    // Whether install() opened the connection, so uninstall() leaves a connection someone else opened.
    private ownsConnection = false;
    private standaloneLogger: PluginLogger | undefined;
    private readonly onDisconnected = (): void => {
        this.client?.logger.plugin.log(this.name, "MongoDB disconnected");
    };
    private readonly onReconnected = (): void => {
        this.client?.logger.plugin.success(this.name, "MongoDB reconnected");
    };

    constructor(config: MongooseOptions = {}) {
        super();

        const { uri, connectOptions, maxRetries = 3, initModels = true } = config;
        if (!Number.isInteger(maxRetries) || maxRetries < 0) {
            throw new MongoosePluginError(`maxRetries must be a non-negative integer, got ${maxRetries}`);
        }
        this.uri = uri;
        this.connectOptions = connectOptions;
        this.maxRetries = maxRetries;
        this.initModels = initModels;
        this.mongoose = new mongoose.Mongoose();
        // Updates honour schema rules such as `min` and `enum`; turn off with `mongoose.set` before login or per call.
        this.mongoose.set("runValidators", true);
    }

    /** The client's plugin logger, or a console logger outside a bot. */
    get logger(): PluginLogger {
        if (this.client) return this.client.logger.plugin;
        this.standaloneLogger ??= createStandaloneLogger();
        return this.standaloneLogger;
    }

    /** Connects to MongoDB, or reuses a connection that is already open, initializes registered models unless `initModels` is `false`, and registers the `mongodb` health probe. */
    override async install({ client, health }: VimcordPluginContext): Promise<void> {
        const standalone = getStandalone();
        if (standalone && standalone !== this) throw twoConnectionsError();

        (this as { client: Vimcord | null }).client = client;
        this.mongoose.connection.on("disconnected", this.onDisconnected);
        this.mongoose.connection.on("reconnected", this.onReconnected);
        if (this.mongoose.connection.readyState !== 1) {
            await this.connect();
            this.ownsConnection = true;
        }
        if (this.initModels) await initBuilders(this);
        health.register({
            id: "mongodb",
            label: "MongoDB",
            check: ({ signal }) => this.checkMongoHealth(signal)
        });
    }

    /** Removes connection listeners, re-arms migrations, and disconnects only if `install()` opened the connection. */
    override async uninstall(): Promise<void> {
        this.mongoose.connection.off("disconnected", this.onDisconnected);
        this.mongoose.connection.off("reconnected", this.onReconnected);
        this.finishedTimings.clear();
        (this as { client: Vimcord | null }).client = null;
        resetBuilders();
        if (!this.ownsConnection) return;
        this.ownsConnection = false;
        await this.mongoose.disconnect();
    }

    /**
     * Opens the connection with the configured retries, without a client: the URI falls back to `MONGO_URI`, or `MONGO_URI_DEV` in dev mode.
     * @internal Used by `withMongoose` and `createTestDatabase`.
     */
    async connect(): Promise<void> {
        const devMode = this.client?.devMode ?? getDevMode();
        const connectionUri = this.uri ?? (devMode ? process.env.MONGO_URI_DEV : process.env.MONGO_URI);
        if (!connectionUri) {
            throw new MongoosePluginError(
                `MONGO_URI Missing: ${devMode ? "DEV MODE is enabled, but MONGO_URI_DEV is not set" : "MONGO_URI not set"}`
            );
        }

        // Progress only prints in a bot; outside one, a failure surfaces as the thrown error.
        this.client?.logger.plugin.log(this.name, "Connecting to MongoDB...");

        // Mongoose's 30s default takes about two minutes over four attempts to fail boot on a wrong host.
        const connectOptions = { serverSelectionTimeoutMS: 10_000, ...this.connectOptions };
        try {
            await retryWithBackoff(() => this.mongoose.connect(connectionUri, connectOptions), this.maxRetries);
            this.client?.logger.plugin.success(this.name, "Connected to MongoDB");
        } catch (err) {
            const retried = this.maxRetries ? ` after ${this.maxRetries} retries` : "";
            this.client?.logger.plugin.error(this.name, `Failed to connect${retried}`, err as Error);
            throw new MongoosePluginError("MongoDB initial connection failed", { cause: err });
        }
    }

    private async checkMongoHealth(signal?: AbortSignal): Promise<HealthProbeResult> {
        if (signal?.aborted) return { status: "unavailable", detail: "Check cancelled" };
        if (this.mongoose.connection.readyState !== 1) {
            return { status: "unavailable", detail: "Not connected" };
        }

        const db = this.mongoose.connection.db;
        if (!db) return { status: "healthy" };

        const startedAt = performance.now();
        try {
            await db.admin().ping();
            return { status: "healthy", latencyMs: performance.now() - startedAt };
        } catch (error) {
            return {
                status: "unavailable",
                detail: error instanceof Error ? error.message : "Ping failed"
            };
        }
    }

    /**
     * Registers a run-once migration by unique ID. Register it before `login()`.
     * `beforeLogin` (the default) runs before the gateway connects; `afterLogin` runs once the client is ready, with `client.user` set.
     * @param id Unique ID recorded in the `_migrations` collection once the migration completes.
     * @param run The migration. It receives this plugin.
     * @param options `timing` picks when it runs.
     */
    defineMigration(id: string, run: (ctx: MongoosePlugin) => Promise<void>, options?: { timing?: "beforeLogin" }): void;
    defineMigration(id: string, run: (ctx: ReadyMongoosePlugin) => Promise<void>, options: { timing: "afterLogin" }): void;
    defineMigration(
        id: string,
        run: ((ctx: MongoosePlugin) => Promise<void>) | ((ctx: ReadyMongoosePlugin) => Promise<void>),
        options: { timing?: MigrationTiming } = {}
    ): void {
        const timing = options.timing ?? "beforeLogin";
        if (this.finishedTimings.has(timing)) {
            throw new MongoosePluginError(
                `Migration '${id}' was registered after ${timing} migrations ran; register it before login`
            );
        }
        if (!id.trim()) throw new MongoosePluginError("Migration id cannot be empty");
        if (this.migrations.has(id)) throw new MongoosePluginError(`Migration '${id}' is already registered`);
        this.migrations.set(id, { run, timing });
    }

    /** Claims `id`, or waits for the runner holding it: false once it completes, a new claim attempt if it releases a failed claim. */
    private async claimMigration(records: mongoose.mongo.Collection<MigrationRecord>, id: string): Promise<boolean> {
        const deadline = Date.now() + MIGRATION_WAIT_OPTIONS.timeout;
        for (;;) {
            try {
                await records.insertOne({ _id: id, claimedAt: new Date() });
                return true;
            } catch (error) {
                if (!isDuplicateKeyError(error)) throw error;
            }

            this.logger.log(this.name, `Waiting for another runner to finish migration '${id}'`);
            for (;;) {
                // The primary, so a lagging secondary can't report a live claim as released.
                const record = await records.findOne({ _id: id }, { readPreference: "primary" });
                if (!record) break; // The owning runner released a failed claim; try to claim it.
                if (record.ranAt) return false;
                if (Date.now() >= deadline) {
                    const claimed = record.claimedAt ? ` (claimed at ${record.claimedAt.toISOString()})` : "";
                    throw new MongoosePluginError(
                        `Migration '${id}' is already running in another runner${claimed} that did not finish within ${MIGRATION_WAIT_OPTIONS.timeout / 60_000} minutes; a claim left by a killed process must be removed from the _migrations collection by hand`
                    );
                }
                await sleep(MIGRATION_WAIT_OPTIONS.pollInterval);
            }
        }
    }

    private async runMigration(
        records: mongoose.mongo.Collection<MigrationRecord>,
        id: string,
        run: Migration["run"]
    ): Promise<void> {
        if (!(await this.claimMigration(records, id))) return;
        try {
            await run(this);
            await records.updateOne({ _id: id }, { $set: { ranAt: new Date() } });
        } catch (error) {
            try {
                await records.deleteOne({ _id: id, ranAt: { $exists: false } });
            } catch (cleanupError) {
                throw new AggregateError(
                    [error, cleanupError],
                    `Migration '${id}' failed and its claim could not be released`
                );
            }
            throw error;
        }
    }

    /** Runs the pending migrations for `timing` in registration order, aborting on the first failure. */
    private async runMigrations(timing: MigrationTiming): Promise<void> {
        const pending = [...this.migrations].filter(([, migration]) => migration.timing === timing);
        if (!pending.length) {
            this.finishedTimings.add(timing);
            return;
        }

        const db = this.mongoose.connection.db;
        if (this.mongoose.connection.readyState !== 1 || !db) {
            throw new MongoosePluginError("Cannot run migrations: MongoDB is not connected");
        }
        const records = db.collection<MigrationRecord>(MIGRATIONS_COLLECTION);
        const completed = new Set(
            (
                await records
                    .find(
                        { _id: { $in: pending.map(([id]) => id) }, ranAt: { $exists: true } },
                        { projection: { _id: 1 }, readPreference: "primary" }
                    )
                    .toArray()
            ).map(record => record._id)
        );

        for (const [id, { run }] of pending) {
            if (completed.has(id)) continue;
            try {
                await this.runMigration(records, id, run);
            } catch (error) {
                this.logger.error(this.name, `Migration '${id}' failed`, error);
                throw error;
            }
        }
        this.finishedTimings.add(timing);
    }

    /** Runs pending `beforeLogin` migrations during `login()`, before the gateway connects. */
    override async onPluginsInstalled(): Promise<void> {
        await this.runMigrations("beforeLogin");
    }

    /** Runs pending `afterLogin` migrations once the client is ready, before commands are routed. */
    override async onReady(): Promise<void> {
        await this.runMigrations("afterLogin");
    }
}
