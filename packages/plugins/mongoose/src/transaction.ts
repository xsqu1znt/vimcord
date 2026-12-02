import type { ClientSession, mongo } from "mongoose";
import type { MongoosePlugin } from "./MongoosePlugin.js";
import type { TransactionContext } from "./sessionContext.js";

import { Vimcord } from "vimcord";
import { PLUGIN_NAME } from "./constants.js";
import { MongoosePluginError } from "./MongoosePluginError.js";
import { sessionContext } from "./sessionContext.js";

/** The committed callback value or a message from an aborted transaction. */
export type TransactionResult<T> =
    | {
          /** Whether the transaction committed successfully. */
          success: true;
          /** The callback's return value. */
          value: T;
      }
    | {
          /** Whether the transaction committed successfully. */
          success: false;
          /** The abort message. */
          error: string;
      };

/** An expected failure thrown inside a transaction so its writes roll back. */
export class TransactionAbort extends Error {
    constructor(message: string) {
        super(message);
        this.name = "TransactionAbort";
    }
}

/** Throws an expected failure; let it escape the transaction callback to roll back its writes. */
export function abort(message: string): never {
    throw new TransactionAbort(message);
}

/** Runs a callback inside a MongoDB transaction; builder calls inside automatically inherit its session. */
export async function useTransaction<T>(
    fn: (session: ClientSession) => Promise<T>,
    options?: mongo.TransactionOptions
): Promise<T> {
    const client = Vimcord.getInstance();
    if (!client) throw new MongoosePluginError("Vimcord client does not exist");
    const plugin = client.plugins.get<MongoosePlugin>(PLUGIN_NAME, true);
    const session = await plugin.mongoose.startSession();
    const context: TransactionContext = { session, writtenCaches: new Map() };
    try {
        return await session.withTransaction(() => sessionContext.run(context, () => fn(session)), options);
    } finally {
        // Outside reads may have cached pre-commit data for written keys while the transaction ran.
        for (const [clear, cacheKeys] of context.writtenCaches) {
            if (!cacheKeys) clear();
            else for (const cacheKey of cacheKeys) clear(cacheKey);
        }
        await session.endSession();
    }
}

/** Runs a transaction, returning `{ success: true, value }` on commit or `{ success: false, error }` on `abort()`. */
export async function transaction<T>(
    fn: (session: ClientSession) => Promise<T>,
    options: mongo.TransactionOptions & {
        /** Error message returned for unexpected failures; omit to rethrow them. */
        fallback?: string;
    } = {}
): Promise<TransactionResult<T>> {
    const { fallback, ...transactionOptions } = options;
    try {
        return { success: true, value: await useTransaction(fn, transactionOptions) };
    } catch (error) {
        if (error instanceof TransactionAbort) return { success: false, error: error.message };
        if (fallback === undefined) throw error;

        Vimcord.getInstance()?.logger.plugin.error(PLUGIN_NAME, `Transaction failed: ${fallback}`, error);
        return { success: false, error: fallback };
    }
}
