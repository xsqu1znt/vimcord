import type { TestBot } from "vimcord/testing";

import { Vimcord } from "vimcord";
import { createTestBot } from "vimcord/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MongoosePlugin } from "./MongoosePlugin.js";
import { BUILDERS } from "./registry.js";

let client: Vimcord | undefined;
let bot: TestBot | undefined;

afterEach(async () => {
    await client?.destroy();
    await bot?.destroy();
    client = undefined;
    bot = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("initial MongoDB connection", () => {
    it("rejects login before the gateway after three retries", async () => {
        vi.useFakeTimers();
        const plugin = new MongoosePlugin({ uri: "mongodb://mock.invalid/test" });
        const connect = vi.spyOn(plugin.mongoose, "connect").mockRejectedValue(new Error("Connection refused"));
        const gateway = vi.spyOn(Object.getPrototypeOf(Vimcord.prototype), "login").mockResolvedValue("mock");
        client = new Vimcord({ intents: [], banner: false, plugins: [plugin] });
        const result = expect(client.login("mock")).rejects.toThrow("MongoDB initial connection failed");
        await vi.advanceTimersByTimeAsync(5_000);
        await result;
        expect(connect).toHaveBeenCalledTimes(4);
        expect(gateway).not.toHaveBeenCalled();
        expect(client.plugins.isInstalled("mongoose")).toBe(false);
    });

    it("can connect on the last retry and leaves subsequent reconnects to Mongoose", async () => {
        vi.useFakeTimers();
        const uri = "mongodb://mock.invalid/test";
        const connectOptions = { dbName: "test", maxPoolSize: 5 };
        const plugin = new MongoosePlugin({ uri, connectOptions });
        plugin.mongoose.set("strictQuery", true);
        const connect = vi
            .spyOn(plugin.mongoose, "connect")
            .mockRejectedValueOnce(new Error("Connection refused"))
            .mockRejectedValueOnce(new Error("Connection refused"))
            .mockRejectedValueOnce(new Error("Connection refused"))
            .mockResolvedValue(plugin.mongoose);
        const started = createTestBot({ plugins: [plugin] });
        await vi.advanceTimersByTimeAsync(5_000);
        bot = await started;
        expect(connect).toHaveBeenCalledTimes(4);
        expect(connect).toHaveBeenLastCalledWith(uri, { serverSelectionTimeoutMS: 10_000, ...connectOptions });
        expect(plugin.mongoose.get("strictQuery")).toBe(true);
        expect(plugin.client).toBe(bot.client);
        const log = vi.spyOn(bot.client.logger.plugin, "log");
        plugin.mongoose.connection.emit("disconnected");
        expect(log).toHaveBeenCalledWith("mongoose", "MongoDB disconnected");
        expect(connect).toHaveBeenCalledTimes(4);
    });

    it("fails on the first error with maxRetries: 0, without waiting on a backoff", async () => {
        const plugin = new MongoosePlugin({ uri: "mongodb://mock.invalid/test", maxRetries: 0 });
        const connect = vi.spyOn(plugin.mongoose, "connect").mockRejectedValue(new Error("Connection refused"));
        await expect(createTestBot({ plugins: [plugin] })).rejects.toThrow("MongoDB initial connection failed");
        expect(connect).toHaveBeenCalledOnce();
        expect(() => new MongoosePlugin({ maxRetries: -1 })).toThrow(/maxRetries must be a non-negative integer/);
    });
});

describe("initModels", () => {
    it("initializes registered models on install, failing login when one rejects, unless initModels is false", async () => {
        const init = vi.fn().mockRejectedValue(new Error("E11000 duplicate key error"));
        const builder = { collection: "broken", modelFor: () => ({ init }), reset: () => {} };
        BUILDERS.add(builder);
        try {
            const plugin = new MongoosePlugin({ uri: "mongodb://mock.invalid/test", maxRetries: 0 });
            vi.spyOn(plugin.mongoose, "connect").mockResolvedValue(plugin.mongoose);
            await expect(createTestBot({ plugins: [plugin] })).rejects.toThrow("E11000 duplicate key error");
            expect(init).toHaveBeenCalledOnce();

            const optedOut = new MongoosePlugin({ uri: "mongodb://mock.invalid/test", initModels: false });
            vi.spyOn(optedOut.mongoose, "connect").mockResolvedValue(optedOut.mongoose);
            bot = await createTestBot({ plugins: [optedOut] });
            expect(init).toHaveBeenCalledOnce();
        } finally {
            BUILDERS.delete(builder);
        }
    });
});
