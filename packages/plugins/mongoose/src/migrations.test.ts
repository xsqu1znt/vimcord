import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { Vimcord } from "vimcord";
import { createTestBot } from "vimcord/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMongoSchema, MongoosePlugin } from "./index.js";

let firstPlugin: MongoosePlugin;
let secondPlugin: MongoosePlugin;
const LOG_ERROR = vi.fn();
const LOG = vi.fn();
let server: MongoMemoryServer;

function records() {
    return firstPlugin.mongoose.connection.db!.collection<{ _id: string; ranAt?: Date }>("_migrations");
}

beforeAll(async () => {
    server = await MongoMemoryServer.create();
}, 120_000);

beforeEach(async () => {
    firstPlugin = new MongoosePlugin();
    secondPlugin = new MongoosePlugin();
    await firstPlugin.mongoose.connect(server.getUri(), { dbName: "migrations" });
    await secondPlugin.mongoose.connect(server.getUri(), { dbName: "migrations" });
    Object.assign(firstPlugin, { client: { logger: { plugin: { error: LOG_ERROR, log: LOG } } } as unknown as Vimcord });
    Object.assign(secondPlugin, { client: firstPlugin.client });
    await records().deleteMany({});
    LOG_ERROR.mockClear();
    LOG.mockClear();
});

afterEach(async () => {
    vi.restoreAllMocks();
    await firstPlugin.mongoose.disconnect();
    await secondPlugin.mongoose.disconnect();
});

afterAll(async () => {
    await server.stop();
});

describe("run-once migrations", () => {
    it("records completion in order, supplies the plugin, and skips ids across runners", async () => {
        const order: string[] = [];
        firstPlugin.defineMigration("first", async ctx => {
            expect(ctx).toBe(firstPlugin);
            expect(ctx.mongoose.connection.readyState).toBe(1);
            order.push("first");
        });
        firstPlugin.defineMigration("second", async () => {
            expect(await records().findOne({ _id: "first" })).toHaveProperty("ranAt");
            order.push("second");
        });
        await firstPlugin.onPluginsInstalled();
        await firstPlugin.onPluginsInstalled();
        const other = vi.fn(async () => {});
        secondPlugin.defineMigration("first", other);
        secondPlugin.defineMigration("second", other);
        await secondPlugin.onPluginsInstalled();
        expect(other).not.toHaveBeenCalled();
        expect(order).toEqual(["first", "second"]);
        expect(await records().findOne({ _id: "second" })).toMatchObject({ ranAt: expect.any(Date) });
        expect(LOG).not.toHaveBeenCalledWith("mongoose", expect.stringContaining("Waiting for another runner"));
    });

    it("waits on another runner's active claim, then skips it once that runner completes", async () => {
        let started!: () => void;
        let finish!: () => void;
        const entered = new Promise<void>(r => {
            started = r;
        });
        const blocked = new Promise<void>(r => {
            finish = r;
        });
        const first = vi.fn(async () => {
            started();
            await blocked;
        });
        const second = vi.fn(async () => {});
        const later = vi.fn(async () => {});
        firstPlugin.defineMigration("contended", first);
        secondPlugin.defineMigration("contended", second);
        secondPlugin.defineMigration("later", later);
        const owner = firstPlugin.onPluginsInstalled();
        await entered;
        let waiter: Promise<void> | undefined;
        try {
            waiter = secondPlugin.onPluginsInstalled();
            await vi.waitFor(() =>
                expect(LOG).toHaveBeenCalledWith("mongoose", "Waiting for another runner to finish migration 'contended'")
            );
            expect(second).not.toHaveBeenCalled();
            expect(later).not.toHaveBeenCalled();
            expect(await records().findOne({ _id: "contended" })).toEqual({ _id: "contended", claimedAt: expect.any(Date) });
        } finally {
            finish();
            await owner;
        }
        await waiter;
        expect(first).toHaveBeenCalledOnce();
        expect(second).not.toHaveBeenCalled();
        expect(later).toHaveBeenCalledOnce();
    });

    it("times out on a claim that never completes and names the manual cleanup", async () => {
        await records().insertOne({ _id: "stuck" });
        const run = vi.fn(async () => {});
        secondPlugin.defineMigration("stuck", run);
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            const waiting = secondPlugin.onPluginsInstalled();
            await vi.waitFor(() =>
                expect(LOG).toHaveBeenCalledWith("mongoose", "Waiting for another runner to finish migration 'stuck'")
            );
            vi.setSystemTime(Date.now() + 5 * 60_000);
            await expect(waiting).rejects.toThrow(/'stuck' is already running.*_migrations collection by hand/);
        } finally {
            vi.useRealTimers();
        }
        expect(run).not.toHaveBeenCalled();
        expect(await records().findOne({ _id: "stuck" })).toEqual({ _id: "stuck" });
    });

    it("releases a failed claim, logs and rejects, and retries without running later work early", async () => {
        const error = new Error("backfill failed");
        let shouldFail = true;
        const run = vi.fn(async () => {
            if (shouldFail) throw error;
        });
        const later = vi.fn(async () => {});
        firstPlugin.defineMigration("retry", run);
        firstPlugin.defineMigration("after-retry", later);
        await expect(firstPlugin.onPluginsInstalled()).rejects.toBe(error);
        expect(await records().findOne({ _id: "retry" })).toBeNull();
        expect(later).not.toHaveBeenCalled();
        expect(LOG_ERROR).toHaveBeenCalledWith("mongoose", "Migration 'retry' failed", error);

        shouldFail = false;
        await firstPlugin.onPluginsInstalled();
        expect(run).toHaveBeenCalledTimes(2);
        expect(later).toHaveBeenCalledOnce();
        expect(await records().findOne({ _id: "retry" })).toHaveProperty("ranAt");
    });

    it("rejects duplicate registrations and disconnected runners", async () => {
        const plugin = new MongoosePlugin();
        plugin.defineMigration("stable-id", async () => {});
        expect(() => plugin.defineMigration("stable-id", async () => {})).toThrow(/already registered/);
        await expect(plugin.onPluginsInstalled()).rejects.toThrow(/not connected/);
    });

    it("releases the claim when recording completion fails so a future runner can retry", async () => {
        const error = new Error("completion write failed");
        const run = vi.fn(async () => {});
        firstPlugin.defineMigration("completion", run);
        vi.spyOn(mongoose.mongo.Collection.prototype, "updateOne").mockRejectedValueOnce(error);

        await expect(firstPlugin.onPluginsInstalled()).rejects.toBe(error);
        expect(await records().findOne({ _id: "completion" })).toBeNull();
        await firstPlugin.onPluginsInstalled();
        expect(run).toHaveBeenCalledTimes(2);
        expect(await records().findOne({ _id: "completion" })).toHaveProperty("ranAt");
    });

    it("reports both errors if a failed migration's claim cannot be released", async () => {
        const error = new Error("migration failed");
        const cleanupError = new Error("cleanup failed");
        firstPlugin.defineMigration("cleanup", async () => {
            throw error;
        });
        vi.spyOn(mongoose.mongo.Collection.prototype, "deleteOne").mockRejectedValueOnce(cleanupError);

        await expect(firstPlugin.onPluginsInstalled()).rejects.toMatchObject({ errors: [error, cleanupError] });
        expect(await records().findOne({ _id: "cleanup" })).toEqual({ _id: "cleanup", claimedAt: expect.any(Date) });
    });

    it("skips the connection check when no migrations are registered", async () => {
        await expect(new MongoosePlugin().onPluginsInstalled()).resolves.toBeUndefined();
    });

    it("rejects a migration registered after migrations ran, instead of silently never running it", async () => {
        await firstPlugin.onPluginsInstalled();
        expect(() => firstPlugin.defineMigration("late", async () => {})).toThrow(/before login/);
    });

    it("runs migrations inside login with schema builders usable, and aborts login on failure", async () => {
        const Items = createMongoSchema("migration_items", { name: { type: String, required: true } });
        const order: string[] = [];
        const plugin = new MongoosePlugin({ uri: server.getUri(), connectOptions: { dbName: "login-migrations" } });
        plugin.defineMigration(`builder-${Date.now()}`, async () => {
            await Items.create([{ name: "from-migration" }]);
            order.push(`migration:${await Items.count({ name: "from-migration" }).then(n => n > 0)}`);
        });
        const bot = await createTestBot({ plugins: [plugin] });
        await bot.destroy();
        expect(order).toEqual(["migration:true"]);
        expect(plugin.mongoose.connection.readyState).toBe(0);

        const failing = new MongoosePlugin({ uri: server.getUri(), connectOptions: { dbName: "login-migrations" } });
        failing.defineMigration(`fails-${Date.now()}`, async () => {
            throw new Error("backfill failed");
        });
        await expect(createTestBot({ plugins: [failing] })).rejects.toThrow(/backfill failed/);
        expect(failing.mongoose.connection.readyState).toBe(0);
    });

    it("keeps beforeLogin and afterLogin registrations open until their own timing runs", async () => {
        firstPlugin.defineMigration("early", async () => {});
        await firstPlugin.onPluginsInstalled();
        expect(() => firstPlugin.defineMigration("late-early", async () => {})).toThrow(/after beforeLogin migrations ran/);
        const late = vi.fn(async () => {});
        firstPlugin.defineMigration("late", late, { timing: "afterLogin" });
        await firstPlugin.onReady();
        expect(late).toHaveBeenCalledOnce();
        expect(() => firstPlugin.defineMigration("too-late", async () => {}, { timing: "afterLogin" })).toThrow(
            /after afterLogin migrations ran/
        );
        await firstPlugin.uninstall();
        expect(() => firstPlugin.defineMigration("re-armed", async () => {})).not.toThrow();
    });
});
