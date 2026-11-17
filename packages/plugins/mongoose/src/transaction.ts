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
export class TransactionAbort extends Error {}

/** Throws an expected failure; let it escape the transaction callback to roll back its writes. */
export function abort(message: string): never {
    throw new TransactionAbort(message);
}

/**
 * Runs a transaction with an inherited builder session, then invalidates the cache keys its builder writes touched after commit or rollback.
 * @param fn Callback receiving the transaction session; the driver may retry it
 * @param options MongoDB transaction options
 */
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

/**
 * Runs a transaction and returns its result: `{ success: true, value }` on commit, or `{ success: false, error }` after `abort(message)` rolls it back.
 * @param fn Callback receiving the transaction session; the driver may retry it
 * @param options MongoDB transaction options, plus `fallback`
 */
export async function transaction<T>(
    fn: (session: ClientSession) => Promise<T>,
    options: mongo.TransactionOptions & {
        /** Message returned for unexpected errors, which are logged. Without it, unexpected errors rethrow. */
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
