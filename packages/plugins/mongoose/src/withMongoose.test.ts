import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createMongoSchema, transaction, useTransaction, withMongoose } from "./index.js";

const Wallets = createMongoSchema(
    "wallets",
    { userId: { type: String, required: true }, petals: { type: Number, default: 0 } },
    { cache: { key: "userId", ttl: 60_000 } }
);
let replSet: MongoMemoryReplSet;
let uri: string;

beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    uri = replSet.getUri("withMongoose");
    // A transaction can't create the collection it writes to.
    await withMongoose({ uri }, () => Wallets.model.init());
}, 120_000);

afterEach(() => {
    vi.unstubAllEnvs();
});

afterAll(async () => {
    await replSet.stop();
});

describe("withMongoose", () => {
    it("runs schemas, transactions, and cache invalidation on its connection, then disconnects", async () => {
        let connection: { readyState: number } | undefined;
        const result = await withMongoose({ uri }, async ({ mongoose }) => {
            connection = mongoose.connection;
            await Wallets.deleteAll({});
            await Wallets.create({ userId: "player", petals: 100 });
            expect(await Wallets.fetch({ userId: "player" })).toMatchObject({ petals: 100 });

            await useTransaction(async () => {
                await Wallets.update({ userId: "player" }, { $inc: { petals: -40 } });
            });
            // The cached read was invalidated by the committed write.
            expect(await Wallets.fetch({ userId: "player" })).toMatchObject({ petals: 60 });

            const aborted = await transaction(
                async () => {
                    await Wallets.update({ userId: "player" }, { $inc: { petals: -60 } });
                    throw new Error("rolled back");
                },
                { fallback: "spin failed" }
            );
            expect(aborted).toEqual({ success: false, error: "spin failed" });
            expect(await Wallets.fetch({ userId: "player" })).toMatchObject({ petals: 60 });
            return "done";
        });

        expect(result).toBe("done");
        expect(connection?.readyState).toBe(0);
        await expect(Wallets.fetch({ userId: "player" })).rejects.toThrow(/No MongoDB connection/);
    });

    it("disconnects and clears schema caches when the callback throws", async () => {
        let connection: { readyState: number } | undefined;
        await expect(
            withMongoose({ uri }, async ({ mongoose }) => {
                connection = mongoose.connection;
                await Wallets.deleteAll({});
                await Wallets.create({ userId: "cached", petals: 5 });
                await Wallets.fetch({ userId: "cached" });
                throw new Error("script failed");
            })
        ).rejects.toThrow("script failed");
        expect(connection?.readyState).toBe(0);

        // Change the document behind the schema's back: a stale cache entry would still answer 5.
        const petals = await withMongoose({ uri }, async ({ mongoose }) => {
            await mongoose.connection.collection("wallets").updateOne({ userId: "cached" }, { $set: { petals: 9 } });
            return (await Wallets.fetch({ userId: "cached" }))?.petals;
        });
        expect(petals).toBe(9);
    });

    it("refuses a second connection while one is active", async () => {
        await withMongoose({ uri }, async () => {
            await expect(withMongoose({ uri }, () => "nested")).rejects.toThrow(/Two MongoDB connections are active/);
            // The rejected call didn't close the active connection.
            expect(await Wallets.count({})).toBeGreaterThanOrEqual(0);
        });
    });

    it("falls back to MONGO_URI and fails at once with maxRetries: 0", async () => {
        vi.stubEnv("MONGO_URI", uri);
        await expect(withMongoose({}, async () => Wallets.count({}))).resolves.toBeGreaterThanOrEqual(0);

        const startedAt = Date.now();
        await expect(
            withMongoose(
                { uri: "mongodb://127.0.0.1:1/none", maxRetries: 0, connectOptions: { serverSelectionTimeoutMS: 200 } },
                () => "unreachable"
            )
        ).rejects.toThrow("MongoDB initial connection failed");
        expect(Date.now() - startedAt).toBeLessThan(2_000);
    });
});
