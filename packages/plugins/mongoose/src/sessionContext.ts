import type { ClientSession } from "mongoose";

import { AsyncLocalStorage } from "node:async_hooks";

export interface TransactionContext {
    session: ClientSession;
    // Each written builder's stable cache clearer, with the cache keys it wrote or null when a write was not pinned to one key.
    writtenCaches: Map<(cacheKey?: string) => void, Set<string> | null>;
}

export const sessionContext = new AsyncLocalStorage<TransactionContext>();
