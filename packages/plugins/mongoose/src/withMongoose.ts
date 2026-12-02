import type mongoose from "mongoose";
import type { MongooseOptions } from "./MongoosePlugin.js";

import { closeStandalone, openStandalone } from "./connection.js";
import { MongoosePlugin } from "./MongoosePlugin.js";
import { initBuilders, resetBuilders } from "./registry.js";

/**
 * Connects to MongoDB for the length of `fn`, for scripts and jobs that run without a bot.
 * Every imported schema's model is initialized first unless `initModels` is `false`. Schemas, `transaction()`, and `useTransaction()` use this connection inside `fn`. It always disconnects and clears schema caches afterwards.
 * Throws if a different `MongoosePlugin` connection is already active.
 * @param options Connection options; `uri` falls back to `MONGO_URI`, or `MONGO_URI_DEV` in dev mode.
 * @param fn Runs while connected and receives the Mongoose instance.
 */
export async function withMongoose<T>(
    options: MongooseOptions,
    fn: (ctx: { mongoose: mongoose.Mongoose }) => Promise<T> | T
): Promise<T> {
    const plugin = new MongoosePlugin(options);
    openStandalone(plugin);
    try {
        await plugin.connect();
        if (plugin.initModels) await initBuilders(plugin);
        return await fn({ mongoose: plugin.mongoose });
    } finally {
        closeStandalone(plugin);
        resetBuilders();
        await plugin.mongoose.disconnect();
    }
}
