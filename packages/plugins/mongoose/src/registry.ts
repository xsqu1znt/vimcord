import type { MongoosePlugin } from "./MongoosePlugin.js";

/** What the plugin and the testing helpers need from a builder, without reaching into its internals. */
export interface RegisteredBuilder {
    /** MongoDB collection the builder writes to. */
    readonly collection: string;
    /** Compiles, or returns, the builder's model on `plugin`'s connection. */
    modelFor(plugin: MongoosePlugin): { init(): Promise<unknown> };
    /** Drops the cached document reads and the remembered connection. */
    reset(): void;
}

/** Every builder created in this process, filled by the `MongoSchemaBuilder` constructor. */
export const BUILDERS = new Set<RegisteredBuilder>();

/** Clears every builder's cache, for when a connection closes or a test database empties. */
export function resetBuilders(): void {
    for (const builder of BUILDERS) builder.reset();
}

/** Compiles every registered builder's model on `plugin`'s connection and waits for its collection and indexes, rejecting if any fails. */
export async function initBuilders(plugin: MongoosePlugin): Promise<void> {
    await Promise.all([...BUILDERS].map(b => b.modelFor(plugin).init()));
}
