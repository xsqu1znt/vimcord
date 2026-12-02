import type { ConnectOptions } from "mongoose";
import type { HealthProbeResult, VimcordPluginContext } from "vimcord";

import { setTimeout as sleep } from "node:timers/promises";
import mongoose from "mongoose";
import { getPackageVersion, Vimcord, VimcordPlugin } from "vimcord";
import { PLUGIN_NAME } from "./constants.js";
import { isDuplicateKeyError } from "./isDuplicateKeyError.js";
import { MongoosePluginError } from "./MongoosePluginError.js";

interface MigrationRecord {
    _id: string;
    // Absent on claims written by plugin versions before it was recorded.
    claimedAt?: Date;
    ranAt?: Date;
}

/** Connection URI and options for the plugin-owned Mongoose instance. */
export interface MongooseOptions {
    /** MongoDB URI used by the plugin-owned connection. @default MONGO_URI_DEV in dev mode, otherwise MONGO_URI */
    uri?: string;
    /** Options passed to mongoose.connect(); `serverSelectionTimeoutMS` defaults to 10000. */
    connectOptions?: ConnectOptions;
}

const PLUGIN_DESCRIPTION = "Provides an opinionated wrapper over Mongoose for interacting with MongoDB.";
const PLUGIN_VERSION = getPackageVersion("@vimcord/plugin-mongoose", "packages/plugins/mongoose") ?? "unknown";
// How a runner waits on a migration claim another runner holds, such as shards booting together.
const MIGRATION_WAIT_OPTIONS = { pollInterval: 1_000, timeout: 5 * 60_000 } as const;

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

/** Owns a Mongoose connection and runs registered startup migrations. */
export class MongoosePlugin extends VimcordPlugin {
    override name = PLUGIN_NAME;
    override description = PLUGIN_DESCRIPTION;
    /** This package's version, or "unknown" when its package.json cannot be read. */
    override version = PLUGIN_VERSION;

    /** The client that installed this plugin; null until install. */
    readonly client: Vimcord | null = null;
    /** Isolated Mongoose instance owned by this plugin, with `runValidators` on by default. */
    readonly mongoose: mongoose.Mongoose;

    private readonly uri: string | undefined;
    private readonly connectOptions: ConnectOptions | undefined;
    private readonly migrations = new Map<string, (ctx: MongoosePlugin) => Promise<void>>();
    private migrationsFinished = false;
    private readonly onDisconnected = (): void => {
        this.client?.logger.plugin.log(this.name, "MongoDB disconnected");
    };
    private readonly onReconnected = (): void => {
        this.client?.logger.plugin.success(this.name, "MongoDB reconnected");
    };

    constructor(config: MongooseOptions = {}) {
        super();

        const { uri, connectOptions } = config;
        this.uri = uri;
        this.connectOptions = connectOptions;
        this.mongoose = new mongoose.Mongoose();
        // Updates honour schema rules such as `min` and `enum`; turn off with `mongoose.set` before login or per call.
        this.mongoose.set("runValidators", true);
    }

    /** Acquires plugin resources during client login. */
    override async install({ client, health }: VimcordPluginContext): Promise<void> {
        (this as { client: Vimcord | null }).client = client;
        this.mongoose.connection.on("disconnected", this.onDisconnected);
        this.mongoose.connection.on("reconnected", this.onReconnected);
        await this.connect();
        health.register({
            id: "mongodb",
            label: "MongoDB",
            check: ({ signal }) => this.checkMongoHealth(signal)
        });
    }

    /** Releases resources acquired by the plugin. */
    override async uninstall(): Promise<void> {
        this.mongoose.connection.off("disconnected", this.onDisconnected);
        this.mongoose.connection.off("reconnected", this.onReconnected);
        this.migrationsFinished = false;
        await this.disconnect();
    }

    private async connect(): Promise<void> {
        if (!this.client) {
            throw new MongoosePluginError("Cannot connect to MongoDB: Plugin has not been installed yet");
        }

        const devMode = this.client.devMode;
        const connectionUri = this.uri ?? (devMode ? process.env.MONGO_URI_DEV : process.env.MONGO_URI);
        if (!connectionUri) {
            throw new MongoosePluginError(
                `MONGO_URI Missing: ${devMode ? "DEV MODE is enabled, but MONGO_URI_DEV is not set" : "MONGO_URI not set"}`
            );
        }

        this.client.logger.plugin.log(this.name, "Connecting to MongoDB...");

        const MAX_RETRIES = 3;
        // Mongoose's 30s default takes about two minutes over four attempts to fail boot on a wrong host.
        const connectOptions = { serverSelectionTimeoutMS: 10_000, ...this.connectOptions };
        try {
            await retryWithBackoff(() => this.mongoose.connect(connectionUri, connectOptions), MAX_RETRIES);
            this.client.logger.plugin.success(this.name, "Connected to MongoDB");
        } catch (err) {
            this.client.logger.plugin.error(this.name, `Failed to connect after ${MAX_RETRIES} retries`, err as Error);
            throw new MongoosePluginError("MongoDB initial connection failed");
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

    private async disconnect(): Promise<void> {
        await this.mongoose.disconnect();
    }

    /**
     * Registers a migration on this plugin instance, preserving registration order. Migrations run during `login()` before the gateway connects, so register them before calling it.
     * @param id Stable unique migration identifier
     * @param run Migration callback receiving this connected plugin
     */
    defineMigration(id: string, run: (ctx: MongoosePlugin) => Promise<void>): void {
        if (this.migrationsFinished) {
            throw new MongoosePluginError(`Migration '${id}' was registered after migrations ran; register it before login`);
        }
        if (!id.trim()) throw new MongoosePluginError("Migration id cannot be empty");
        if (this.migrations.has(id)) throw new MongoosePluginError(`Migration '${id}' is already registered`);
        this.migrations.set(id, run);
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

            this.client?.logger.plugin.log(this.name, `Waiting for another runner to finish migration '${id}'`);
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
        run: (ctx: MongoosePlugin) => Promise<void>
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

    /** Runs registered migrations sequentially inside `login()`; completed ids are skipped. A failure aborts login. */
    override async onPluginsInstalled(): Promise<void> {
        if (!this.migrations.size) {
            this.migrationsFinished = true;
            return;
        }

        const db = this.mongoose.connection.db;
        if (this.mongoose.connection.readyState !== 1 || !db) {
            throw new MongoosePluginError("Cannot run migrations: MongoDB is not connected");
        }
        const records = db.collection<MigrationRecord>("_migrations");
        const completed = new Set(
            (
                await records
                    .find(
                        { _id: { $in: [...this.migrations.keys()] }, ranAt: { $exists: true } },
                        { projection: { _id: 1 }, readPreference: "primary" }
                    )
                    .toArray()
            ).map(record => record._id)
        );

        for (const [id, run] of this.migrations) {
            if (completed.has(id)) continue;
            try {
                await this.runMigration(records, id, run);
            } catch (error) {
                this.client?.logger.plugin.error(this.name, `Migration '${id}' failed`, error);
                throw error;
            }
        }
        this.migrationsFinished = true;
    }
}
