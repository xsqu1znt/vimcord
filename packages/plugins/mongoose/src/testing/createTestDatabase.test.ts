import type { TestDatabase } from "./index.js";

import { VimcordPlugin } from "vimcord";
import { createTestBot } from "vimcord/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMongoSchema, MongoosePlugin, transaction, useTransaction, withMongoose } from "../index.js";
import { createTestDatabase } from "./index.js";

const Players = createMongoSchema(
    "players",
    { userId: { type: String, required: true, unique: true }, petals: { type: Number, default: 0 } },
    { cache: { key: "userId", ttl: 60_000 } }
);
let db: TestDatabase;

beforeAll(async () => {
    db = await createTestDatabase();
}, 120_000);

beforeEach(async () => {
    await db.reset();
});

afterAll(async () => {
    await db?.stop();
});

describe("createTestDatabase", () => {
    it("runs schemas and transactions with no Vimcord client, with indexes already built", async () => {
        await Players.create({ userId: "player", petals: 100 });
        // The unique index exists before the first write, so a transaction can rely on it.
        await expect(Players.create({ userId: "player" })).rejects.toMatchObject({ code: 11000 });

        const result = await transaction(async () => {
            await Players.update({ userId: "player" }, { $inc: { petals: -30 } });
            return "spent";
        });
        expect(result).toEqual({ success: true, value: "spent" });
        expect(await Players.fetch({ userId: "player" })).toMatchObject({ petals: 70 });
        await useTransaction(async () => {
            await Players.update({ userId: "player" }, { $inc: { petals: 5 } });
        });
        expect(await Players.fetch({ userId: "player" })).toMatchObject({ petals: 75 });
    });

    it("empties every collection and schema cache on reset, and sets up schemas created later", async () => {
        await Players.create({ userId: "player", petals: 1 });
        expect(await Players.fetch({ userId: "player" })).toMatchObject({ petals: 1 });
        const Later = createMongoSchema("laterRecords", { key: { type: String, unique: true } });

        await db.reset();
        expect(await Players.fetch({ userId: "player" })).toBeNull();
        const collections = await db.plugin.mongoose.connection.listCollections();
        expect(collections.map(c => c.name)).toContain("laterRecords");
        await Later.create({ key: "a" });
        await expect(Later.create({ key: "a" })).rejects.toMatchObject({ code: 11000 });
    });

    it("shares its connection with a bot, running beforeLogin migrations before other plugins and afterLogin with client.user", async () => {
        const order: string[] = [];
        await Players.create({ userId: "seeded", petals: 10 });
        db.plugin.defineMigration(`double-${Date.now()}`, async () => {
            order.push(`beforeLogin:${db.plugin.client?.user?.id ?? "no user"}`);
            await Players.update({ userId: "seeded" }, { $mul: { petals: 2 } });
        });
        db.plugin.defineMigration(
            `welcome-${Date.now()}`,
            async ctx => {
                order.push(`afterLogin:${ctx.client.user.id}`);
                await Players.create({ userId: ctx.client.user.id });
            },
            { timing: "afterLogin" }
        );
        class Consumer extends VimcordPlugin {
            override name = "consumer";
            override install(): void {}
            override async onPluginsInstalled(): Promise<void> {
                order.push(`consumer:${(await Players.fetch({ userId: "seeded" }))?.petals}`);
            }
            override onReady(): void {
                order.push("consumer:ready");
            }
        }

        const bot = await createTestBot({ plugins: [db.plugin, new Consumer()], botUser: { id: "bloom" } });
        await bot.destroy();
        expect(order).toEqual(["beforeLogin:no user", "consumer:20", "afterLogin:bloom", "consumer:ready"]);
        expect(await Players.count({ userId: "bloom" })).toBe(1);
        // The bot didn't open the connection, so destroying it left the connection up.
        expect(db.plugin.mongoose.connection.readyState).toBe(1);

        // Without a reset, the next login skips migrations that already ran.
        const again = await createTestBot({ plugins: [db.plugin], botUser: { id: "bloom" } });
        await again.destroy();
        expect(order).toHaveLength(4);

        // reset() empties _migrations, so the next login runs them again.
        await db.reset();
        await Players.create({ userId: "seeded", petals: 3 });
        const rerun = await createTestBot({ plugins: [db.plugin], botUser: { id: "bloom" } });
        await rerun.destroy();
        expect(order.slice(4)).toEqual(["beforeLogin:no user", "afterLogin:bloom"]);
        expect(await Players.fetch({ userId: "seeded" })).toMatchObject({ petals: 6 });
    });

    it("refuses a second MongoDB connection while it is active", async () => {
        const other = new MongoosePlugin({ uri: db.uri, maxRetries: 0 });
        const connect = vi.spyOn(other.mongoose, "connect");
        await expect(createTestBot({ plugins: [other] })).rejects.toThrow(/Two MongoDB connections are active/);
        expect(connect).not.toHaveBeenCalled();
        await expect(withMongoose({ uri: db.uri }, () => "nested")).rejects.toThrow(/Two MongoDB connections are active/);
        expect(await Players.count({})).toBe(0);
    });
});
