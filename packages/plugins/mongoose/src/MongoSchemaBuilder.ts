import type {
    AggregateOptions,
    ApplySchemaOptions,
    CreateOptions,
    DefaultSchemaOptions,
    HydratedDocument,
    InferRawDocType,
    InsertManyOptions,
    Model,
    mongo,
    MongooseBaseQueryOptions,
    MongooseBulkSaveOptions,
    MongooseBulkWriteOptions,
    MongooseUpdateQueryOptions,
    ObtainDocumentType,
    PipelineStage,
    QueryFilter,
    QueryOptions,
    SchemaDefinition,
    SchemaOptions,
    UpdateQuery,
    UpdateWithAggregationPipeline
} from "mongoose";
import type { MongoosePlugin } from "./MongoosePlugin.js";

import mongoose, { Schema } from "mongoose";
import { resolvePlugin } from "./connection.js";
import { PLUGIN_NAME } from "./constants.js";
import { DocumentNotFoundError } from "./DocumentNotFoundError.js";
import { isDuplicateKeyError } from "./isDuplicateKeyError.js";
import { MongoosePluginError } from "./MongoosePluginError.js";
import { BUILDERS } from "./registry.js";
import { sessionContext } from "./sessionContext.js";

type DistinctValue<Value> = Value extends readonly (infer Item)[] ? NonNullable<Item> : NonNullable<Value>;
// Resolve only the requested path, traversing optional objects and array elements without expanding every schema path.
type DistinctPathValue<Doc, Path extends string> = unknown extends Doc
    ? Doc
    : Doc extends readonly (infer Item)[]
      ? DistinctPathValue<Item, Path>
      : Doc extends Date | Uint8Array | { _bsontype: string }
        ? never
        : Doc extends object
          ? Path extends keyof Doc
              ? Doc[Path]
              : Path extends `${infer Key}.${infer Rest}`
                ? Key extends keyof Doc
                    ? DistinctPathValue<Doc[Key], Rest>
                    : never
                : never
          : never;
type DistinctPath<Doc, Path extends string> = Path extends unknown
    ? [DistinctPathValue<Doc, Path>] extends [never]
        ? never
        : Path
    : never;
type BuilderDefaults = Omit<DefaultSchemaOptions, "versionKey"> & { versionKey: false };
// Mongoose defaults omitted timestamp names at runtime, but its type resolver only includes explicit keys.
type TimestampOpts<Opts> = Opts extends object ? Omit<{ createdAt: true; updatedAt: true }, keyof Opts> & Opts : Opts;
// Never intersect options with the defaults: `timestamps: true & false` becomes `never` and corrupts every document field.
type SchemaOpts<Opts> = Omit<BuilderDefaults, keyof Opts> & {
    [Key in keyof Opts]: Key extends "timestamps" ? TimestampOpts<Opts[Key]> : Opts[Key];
};

type LeanDoc<Def, Opts> = InferRawDocType<Def, SchemaOpts<Opts>>;
type HydDoc<
    Def,
    Opts,
    Doc = ApplySchemaOptions<ObtainDocumentType<Def, unknown, SchemaOpts<Opts>>, SchemaOpts<Opts>>
> = HydratedDocument<Doc, {}, {}, {}, Doc, SchemaOpts<Opts>>;

/** The lean document type a `MongoSchemaBuilder` infers, for naming it as a consumer-facing interface. */
export type InferDoc<B> = B extends MongoSchemaBuilder<infer Def, infer Opts> ? LeanDoc<Def, Opts> : never;

// A widened `number` or `boolean` flag could be either mode, so it reads as "unknown".
type ProjectionMode<Flag> = [Flag] extends [1 | true] ? "include" : [Flag] extends [0 | false] ? "exclude" : "unknown";
type FieldModes<P> = { [Key in Exclude<keyof P, "_id">]-?: ProjectionMode<P[Key]> }[Exclude<keyof P, "_id">];
type IdMode<P> = "_id" extends keyof P ? ProjectionMode<P["_id"]> : "default";
// Only all-inclusion or all-exclusion flags over top-level fields are modeled; any other shape keeps the full document.
type ApplyProjection<Doc, P, Mode = FieldModes<P>, Id = IdMode<P>> = [Id] extends ["unknown"]
    ? Doc
    : [Mode] extends [never]
      ? Id extends "include"
          ? Pick<Doc, "_id" & keyof Doc>
          : Id extends "exclude"
            ? Omit<Doc, "_id">
            : Doc
      : [Mode] extends ["include"]
        ? Pick<Doc, (Exclude<keyof P, "_id"> | (Id extends "exclude" ? never : "_id")) & keyof Doc>
        : [Mode] extends ["exclude"]
          ? Omit<Doc, Exclude<keyof P, "_id"> | (Id extends "exclude" ? "_id" : never)>
          : Doc;
/** Narrows a lean document to a literal object projection; string, dotted, operator, and widened projections keep the full document, as does any `populate`, since Mongoose selects populated paths itself. */
type ProjectedDoc<Doc, QOpts> = "populate" extends keyof QOpts
    ? Doc
    : QOpts extends { projection: infer P extends object }
      ? string extends keyof P
          ? Doc
          : [Exclude<keyof P, keyof Doc>] extends [never]
            ? ApplyProjection<Doc, P>
            : Doc
      : Doc;
/** Reads return lean documents, narrowed by a literal projection, unless the call explicitly requests hydration. */
type ResolvedDoc<Def, Opts, QOpts> = QOpts extends { lean: false }
    ? HydDoc<Def, Opts>
    : ProjectedDoc<LeanDoc<Def, Opts>, QOpts>;

/** Lean `fetch` results on a cached builder may be the frozen cache entry, so their top-level fields are readonly. */
type FetchDoc<Def, Opts, QOpts> = Opts extends { cache: object }
    ? QOpts extends { lean: false }
        ? HydDoc<Def, Opts>
        : Readonly<ResolvedDoc<Def, Opts, QOpts>>
    : ResolvedDoc<Def, Opts, QOpts>;

/** Hydrated write results also drop `_id` for a literal `_id: 0` or `_id: false` projection. */
type ProjectedWriteDoc<Def, Opts, QOpts> = QOpts extends { lean: false; projection: { _id: 0 | false } }
    ? Omit<HydDoc<Def, Opts>, "_id">
    : ResolvedDoc<Def, Opts, QOpts>;

/** `update()` returns `null` when nothing matched. An upsert always yields a document, unless `returnDocument` can be `"before"`: an inserted document had no previous state. */
type UpdateResult<Def, Opts, QOpts> =
    | ProjectedWriteDoc<Def, Opts, QOpts>
    | (QOpts extends { upsert: true } ? ("before" extends QOpts[keyof QOpts & "returnDocument"] ? null : never) : null);

type BuilderSchema<Def, Opts> = Schema<LeanDoc<Def, Opts>>;
type BuilderModel<Def, Opts> = Model<
    LeanDoc<Def, Opts>,
    {},
    {},
    {},
    HydDoc<Def, Opts>,
    BuilderSchema<Def, Opts>,
    LeanDoc<Def, Opts>
>;
type CreateDocInput<Def, Opts> = Parameters<BuilderModel<Def, Opts>["create"]>[0];
type BulkWriteOperations<Def, Opts> = Parameters<BuilderModel<Def, Opts>["bulkWrite"]>[0];
type WithSession<Options> = Omit<Options, "session"> & { session?: mongoose.ClientSession | null };

// `_id` is always a schema path, and its ObjectId values are valid cache keys.
type CacheKeyPath<Def> = "_id" | (keyof Def & string) | `${keyof Def & string}.${string}`;

/** Mongoose schema options plus an optional lean-document cache. */
export interface MongoSchemaBuilderOptions<Key extends string = string> extends SchemaOptions {
    /** Version key stored on documents, or `false` to omit it. @default false */
    versionKey?: SchemaOptions["versionKey"];
    /** Caches lean single-key `fetch()` reads, including simple top-level projections served from the cached document; omit to disable caching. */
    cache?: {
        /** Schema path to key the cache on (for example `_id` or `"guildId"`). */
        key: Key;
        /** Entry lifetime in milliseconds. */
        ttl: number;
        /** Maximum cached documents before evicting the oldest-inserted entry. Eviction is FIFO, not LRU: reads don't refresh an entry. @default 1000 */
        maxEntries?: number;
    };
}

function isDocumentArray<Document>(value: Document | Document[]): value is Document[] {
    return Array.isArray(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (value === null || typeof value !== "object") return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

function isCacheKeyValue(value: unknown): value is string | number | boolean | mongoose.Types.ObjectId {
    return (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean" ||
        value instanceof mongoose.Types.ObjectId
    );
}

// Only narrow invalidation when every modified path leaves the cache key intact.
function preservesCacheKey(update: unknown, key: string): boolean {
    const overlaps = (path: string) => path === key || path.startsWith(`${key}.`) || key.startsWith(`${path}.`);
    if (Array.isArray(update)) {
        return update.every(
            stage =>
                isPlainObject(stage) &&
                Object.entries(stage).every(([operator, fields]) => {
                    if (operator === "$set" || operator === "$addFields") return preservesCacheKey(fields, key);
                    if (operator !== "$unset") return false;
                    const paths = typeof fields === "string" ? [fields] : fields;
                    return Array.isArray(paths) && paths.every(p => typeof p === "string" && !overlaps(p));
                })
        );
    }
    if (!isPlainObject(update)) return false;

    return Object.entries(update).every(([path, fields]) => {
        if (!path.startsWith("$")) return !overlaps(path);
        if (!isPlainObject(fields) || Object.keys(fields).some(overlaps)) return false;
        return path !== "$rename" || Object.values(fields).every(p => typeof p === "string" && !overlaps(p));
    });
}

type Projector = (doc: Record<string, unknown>) => Record<string, unknown>;

/** Freezes plain objects and arrays in place, leaving class instances such as ObjectId, Date, Decimal128, and Buffer untouched. Freezing those reaches their internal typed arrays and throws. */
function deepFreeze<T>(value: T): T {
    if (Array.isArray(value)) {
        value.forEach(deepFreeze);
        Object.freeze(value);
    } else if (isPlainObject(value)) {
        Object.values(value).forEach(deepFreeze);
        Object.freeze(value);
    }
    return value;
}

// Keep literal definitions and options narrow for document inference.
/** Creates a schema builder while preserving literal field and option inference. */
export function createMongoSchema<
    const Def extends SchemaDefinition<any>,
    const Opts extends MongoSchemaBuilderOptions<CacheKeyPath<Def>> = {}
>(collection: string, definition: Def, options?: Opts): MongoSchemaBuilder<Def, Opts> {
    return new MongoSchemaBuilder(collection, definition, options);
}

/** Wraps an inferred Mongoose schema with lean reads and optional caching. */
export class MongoSchemaBuilder<
    Def extends SchemaDefinition<any> = SchemaDefinition<any>,
    Opts extends MongoSchemaBuilderOptions<CacheKeyPath<Def>> = {}
> {
    /** MongoDB collection used by this builder. */
    readonly collection: string;
    /** Mongoose schema configured before the first model access. */
    readonly schema: BuilderSchema<Def, Opts>;
    // Models are compiled per connection; the last one is the fast path, since a process almost always has one.
    private readonly models = new WeakMap<MongoosePlugin, BuilderModel<Def, Opts>>();
    private lastPlugin: MongoosePlugin | null = null;
    private lastModel: BuilderModel<Def, Opts> | null = null;
    private readonly cacheEntries = new Map<string, { value: unknown; expiresAt: number }>();
    private readonly inFlight = new Map<string, Promise<unknown>>();
    private cacheTimer: ReturnType<typeof setTimeout> | undefined;
    private cacheKeySetters: boolean | undefined;
    private deselectedPaths: boolean | undefined;

    constructor(
        collectionName: string,
        definition: Def,
        private options: Opts = {} as Opts
    ) {
        this.collection = collectionName;
        this.schema = MongoSchemaBuilder.createSchema(definition, options);

        const cache = options.cache;
        if (cache && !this.schema.path(cache.key)) {
            throw new MongoosePluginError(`Cache key "${cache.key}" does not exist on the ${collectionName} schema`);
        }

        BUILDERS.add({
            collection: collectionName,
            modelFor: plugin => this.modelFor(plugin),
            reset: () => {
                this.lastPlugin = null;
                this.lastModel = null;
                this.clearCache();
            }
        });
    }

    private static createSchema<Def extends SchemaDefinition<any>, Opts extends MongoSchemaBuilderOptions>(
        definition: Def,
        options: Opts
    ): BuilderSchema<Def, Opts> {
        const { cache, ...schemaOptions } = options;
        const schema = new Schema(definition, { versionKey: false, ...schemaOptions });
        return schema as BuilderSchema<Def, Opts>;
    }

    /** Compiled Mongoose model on the active connection: the `withMongoose` or test database connection, otherwise the client's `MongoosePlugin`. */
    get model(): BuilderModel<Def, Opts> {
        return this.modelFor(resolvePlugin());
    }

    private modelFor(plugin: MongoosePlugin): BuilderModel<Def, Opts> {
        if (plugin === this.lastPlugin && this.lastModel) return this.lastModel;
        // Cached reads came from the other connection's database.
        if (this.lastPlugin) this.clearCache();

        const model = this.models.get(plugin) ?? this.compile(plugin);
        this.lastPlugin = plugin;
        this.lastModel = model;
        return model;
    }

    private compile(plugin: MongoosePlugin): BuilderModel<Def, Opts> {
        const model = plugin.mongoose.model<LeanDoc<Def, Opts>, BuilderModel<Def, Opts>>(
            this.collection,
            this.schema,
            this.collection
        );
        // Mongoose builds indexes in the background and reports a failure, such as a unique index over duplicates, only here.
        model.on("index", (error: unknown) => {
            if (error) plugin.logger.error(PLUGIN_NAME, `[${this.collection}] Index build failed`, error);
        });
        this.models.set(plugin, model);
        plugin.logger.debug(PLUGIN_NAME, `[${this.collection}] Compiled!`);
        return model;
    }

    /** Registers an index on this builder's schema. */
    index(...args: Parameters<BuilderSchema<Def, Opts>["index"]>): this {
        this.schema.index(...args);
        return this;
    }

    // An explicit session (or `null` to opt out) wins; `session: undefined` still joins the active transaction.
    private resolveOptions<Options extends object>(options?: Options): Options {
        if (options && (options as { session?: unknown }).session !== undefined) return options;

        const session = sessionContext.getStore()?.session;
        return (session ? { ...options, session } : (options ?? {})) as Options;
    }

    private getCacheKey(filter: QueryFilter<LeanDoc<Def, Opts>> | undefined): string | undefined {
        const cache = this.options.cache;
        if (!cache || !isPlainObject(filter)) return undefined;

        let found = false;
        for (const key in filter) {
            if (key !== cache.key) return undefined;
            found = true;
        }
        if (!found) return undefined;

        const value = filter[cache.key];
        return isCacheKeyValue(value) ? String(value) : undefined;
    }

    // Clears one cache key with its pending read, or the whole cache; transactions call it again after settling.
    private readonly clearCache = (cacheKey?: string): void => {
        if (cacheKey !== undefined) {
            this.cacheEntries.delete(cacheKey);
            this.inFlight.delete(cacheKey);
            return;
        }

        this.cacheEntries.clear();
        this.inFlight.clear();
        if (this.cacheTimer) clearTimeout(this.cacheTimer);
        this.cacheTimer = undefined;
    };

    // Driver retries reuse the transaction context, so written keys accumulate across attempts.
    private recordTransactionWrite(cacheKeys?: readonly string[]): void {
        const written = sessionContext.getStore()?.writtenCaches;
        if (!written) return;

        const previous = written.get(this.clearCache);
        if (!cacheKeys || previous === null) {
            written.set(this.clearCache, null);
            return;
        }

        const keys = previous ?? new Set<string>();
        for (const cacheKey of cacheKeys) keys.add(cacheKey);
        written.set(this.clearCache, keys);
    }

    /** Clears the cache keys a write may have changed, or everything without `cacheKeys`, and records them for an enclosing transaction. */
    private invalidateCache(cacheKeys?: readonly string[]): void {
        if (!this.options.cache) return;
        this.recordTransactionWrite(cacheKeys);
        if (!cacheKeys) return this.clearCache();
        for (const cacheKey of cacheKeys) this.clearCache(cacheKey);
    }

    // Setters (`lowercase`, `trim`, a custom `set`) store a different spelling than the caller wrote; read on the first write, after schema plugins run.
    private cacheKeyHasSetters(): boolean {
        const key = this.options.cache?.key;
        if (this.cacheKeySetters === undefined && key) {
            const path = this.schema.path(key);
            this.cacheKeySetters = "setters" in path && Array.isArray(path.setters) && path.setters.length > 0;
        }
        return this.cacheKeySetters ?? false;
    }

    // Misses are never cached, so an insert can only change its own keys; unknown or setter-normalized keys clear everything.
    // Inserted documents carry generated `_id`s and defaults the raw input lacks, so callers pass them when the write succeeded.
    private insertedCacheKeys(docs: readonly unknown[]): string[] | undefined {
        const key = this.options.cache?.key;
        if (!key || this.cacheKeyHasSetters()) return undefined;

        const cacheKeys: string[] = [];
        for (const doc of docs) {
            const value =
                doc instanceof mongoose.Document
                    ? doc.get(key)
                    : key.split(".").reduce<unknown>((v, part) => (isPlainObject(v) ? v[part] : undefined), doc);
            if (!isCacheKeyValue(value)) return undefined;
            cacheKeys.push(String(value));
        }
        return cacheKeys;
    }

    // A direct value or `$eq` pins the filter to one cache key; extra predicates only narrow it, but a collation or a setter-normalized key can match other spellings.
    private pinnedCacheKeys(filter: QueryFilter<LeanDoc<Def, Opts>>, collation: unknown): string[] | undefined {
        const key = this.options.cache?.key;
        if (!key || this.cacheKeyHasSetters() || !isPlainObject(filter) || collation || this.options.collation) {
            return undefined;
        }

        const condition = filter[key];
        const value = isPlainObject(condition) ? condition.$eq : condition;
        return isCacheKeyValue(value) ? [String(value)] : undefined;
    }

    private invalidateUpdateCache(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        update: unknown,
        options?: { collation?: unknown }
    ): void {
        const key = this.options.cache?.key;
        this.invalidateCache(
            key && preservesCacheKey(update, key) ? this.pinnedCacheKeys(filter, options?.collation) : undefined
        );
    }

    // `select: false` paths are left out of the cached document, but a projection can ask for them; read once, after schema plugins run.
    private hasDeselectedPaths(): boolean {
        if (this.deselectedPaths === undefined) {
            let found = false;
            this.schema.eachPath((_path, type) => {
                if (type.options?.select === false) found = true;
            });
            this.deselectedPaths = found;
        }
        return this.deselectedPaths;
    }

    /** Builds a shallow pick/omit for an all-include or all-exclude flag projection over top-level schema keys, or `undefined` for any other shape. */
    private projectorFor(projection: unknown): Projector | undefined {
        if (!isPlainObject(projection) || this.hasDeselectedPaths()) return undefined;

        const keys = new Set<string>();
        let include: boolean | undefined;
        let keepId = true;
        for (const key in projection) {
            const flag = projection[key];
            // Operators such as `$elemMatch`, `$slice`, and `$meta` arrive as objects and fail this check.
            if (flag !== 0 && flag !== 1 && flag !== true && flag !== false) return undefined;
            const included = flag === 1 || flag === true;
            if (key === "_id") {
                keepId = included;
                continue;
            }

            const pathType = this.schema.pathType(key);
            if (key.includes(".") || key.startsWith("$") || (pathType !== "real" && pathType !== "nested")) return undefined;
            if (include !== undefined && include !== included) return undefined;
            include = included;
            keys.add(key);
        }

        // `{}` returns the whole document; `{ _id: 1 }` alone keeps only `_id`, `{ _id: 0 }` alone drops only `_id`.
        if (include === undefined) {
            if (!Object.hasOwn(projection, "_id")) return doc => doc;
            include = keepId;
        }
        const listedMode = include;
        return doc => {
            const projected: Record<string, unknown> = {};
            for (const key in doc) {
                if (key === "_id" ? keepId : keys.has(key) === listedMode) projected[key] = doc[key];
            }
            return Object.freeze(projected);
        };
    }

    /** How a cached document serves a read with these options: `null` for the whole document, a projector, or `undefined` to skip the cache. */
    private cacheProjector(options: Record<string, unknown> | undefined): Projector | null | undefined {
        let projection: unknown;
        for (const key in options) {
            const value = options[key];
            if (value === undefined) continue;
            if (key === "lean" && value === true) continue;
            if (key === "session" && value === null) continue;
            if (key === "projection") {
                projection = value;
                continue;
            }
            return undefined;
        }
        return projection === undefined || projection === null ? null : this.projectorFor(projection);
    }

    // One unreferenced timer per builder removes expired one-time keys even when reads stop.
    private scheduleCacheExpiry(): void {
        if (this.cacheTimer || !this.cacheEntries.size) return;
        const first = this.cacheEntries.values().next().value!;
        if (!Number.isFinite(first.expiresAt)) return;
        this.cacheTimer = setTimeout(
            () => {
                this.cacheTimer = undefined;
                const now = Date.now();
                for (const [key, entry] of this.cacheEntries) {
                    if (entry.expiresAt > now) break;
                    this.cacheEntries.delete(key);
                }
                this.scheduleCacheExpiry();
            },
            // Node fires delays past 2^31 - 1 ms immediately, so a long ttl re-arms the timer instead
            Math.min(2_147_483_647, Math.max(1, first.expiresAt - Date.now()))
        );
        this.cacheTimer.unref();
    }

    private async readCached<T>(cacheKey: string, ttl: number, read: () => Promise<T>): Promise<T> {
        const entry = this.cacheEntries.get(cacheKey);
        if (entry?.expiresAt && entry.expiresAt > Date.now()) return entry.value as T;
        this.cacheEntries.delete(cacheKey);

        const existing = this.inFlight.get(cacheKey);
        if (existing) return (await existing) as T;

        const request = Promise.resolve()
            .then(read)
            .then(doc => {
                // Invalidated reads may finish for their caller, but must not populate or replace the cache.
                if (doc && this.inFlight.get(cacheKey) === request) {
                    const maxEntries = this.options.cache?.maxEntries ?? 1000;
                    if (maxEntries > 0 && ttl > 0) {
                        while (this.cacheEntries.size >= maxEntries) {
                            this.cacheEntries.delete(this.cacheEntries.keys().next().value!);
                        }
                        this.cacheEntries.set(cacheKey, { value: deepFreeze(doc), expiresAt: Date.now() + ttl });
                        this.scheduleCacheExpiry();
                    }
                }
                return doc;
            });

        this.inFlight.set(cacheKey, request);
        try {
            return await request;
        } finally {
            if (this.inFlight.get(cacheKey) === request) this.inFlight.delete(cacheKey);
        }
    }

    // --- CRUD Methods ---
    /** Counts matching documents, or uses `estimatedDocumentCount()` when called without a filter. */
    async count(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: WithSession<mongo.CountOptions & MongooseBaseQueryOptions<LeanDoc<Def, Opts>> & mongo.Abortable>
    ): Promise<number> {
        const model = this.model;
        const queryOptions = this.resolveOptions(options);
        const unfiltered = filter === undefined || (isPlainObject(filter) && !Reflect.ownKeys(filter).length);
        const estimable = Object.entries(queryOptions).every(
            ([key, value]) =>
                value === undefined || (key === "session" && value === null) || key === "maxTimeMS" || key === "comment"
        );
        if (unfiltered && estimable) return await model.estimatedDocumentCount().setOptions(queryOptions);

        return await model.countDocuments(filter).setOptions(queryOptions);
    }

    /** Returns whether at least one matching document exists. */
    async exists(filter: QueryFilter<LeanDoc<Def, Opts>>, options?: QueryOptions<LeanDoc<Def, Opts>>): Promise<boolean> {
        const model = this.model;
        const resolvedOptions = this.resolveOptions(options);
        if (this.options.cache && this.cacheProjector(resolvedOptions as Record<string, unknown>) !== undefined) {
            const cacheKey = this.getCacheKey(filter);
            if (cacheKey !== undefined) {
                const entry = this.cacheEntries.get(cacheKey);
                if (entry) {
                    if (entry.expiresAt > Date.now()) return true;
                    this.cacheEntries.delete(cacheKey);
                }
                const pending = this.inFlight.get(cacheKey);
                if (pending) return Boolean(await pending);
            }
        }
        return !!(await model.exists(filter).setOptions(resolvedOptions));
    }

    /** Creates one hydrated document with validation and save middleware. */
    async create(doc: CreateDocInput<Def, Opts>, options?: CreateOptions): Promise<HydDoc<Def, Opts>>;
    /** Creates hydrated documents with validation and save middleware (defaults to `ordered: true` in a session). */
    async create(docs: CreateDocInput<Def, Opts>[], options?: CreateOptions): Promise<HydDoc<Def, Opts>[]>;
    async create(
        docOrDocs: CreateDocInput<Def, Opts> | CreateDocInput<Def, Opts>[],
        options?: CreateOptions
    ): Promise<HydDoc<Def, Opts> | HydDoc<Def, Opts>[]> {
        const model = this.model;
        const docs = isDocumentArray(docOrDocs) ? docOrDocs : [docOrDocs];
        const resolved = this.resolveOptions(options);
        // Mongoose rejects several documents with a session unless they save in series.
        const createOptions = resolved.session && resolved.ordered === undefined ? { ...resolved, ordered: true } : resolved;
        let created: HydDoc<Def, Opts>[] | undefined;
        try {
            created = await model.create(docs, createOptions);
        } finally {
            this.invalidateCache(this.insertedCacheKeys(created ?? docs));
        }

        return isDocumentArray(docOrDocs) ? created : created[0]!;
    }

    /** Inserts multiple documents in one batch, skipping save middleware. */
    async insertMany(
        docs: CreateDocInput<Def, Opts>[],
        options?: Pick<InsertManyOptions, "ordered" | "session" | "limit">
    ): Promise<HydDoc<Def, Opts>[]> {
        let inserted: HydDoc<Def, Opts>[] | undefined;
        try {
            inserted = (await this.model.insertMany(docs, this.resolveOptions(options))) as unknown as HydDoc<Def, Opts>[];
            return inserted;
        } finally {
            this.invalidateCache(this.insertedCacheKeys(inserted ?? docs));
        }
    }

    /** Creates a document with a generated value for `path`, retrying duplicate-key collisions up to `maxRetries` times (default `10`). */
    async createUnique<Path extends keyof LeanDoc<Def, Opts> & string>(
        path: Path,
        doc: Omit<CreateDocInput<Def, Opts>, Path>,
        fn: () => LeanDoc<Def, Opts>[Path] | Promise<LeanDoc<Def, Opts>[Path]>,
        maxRetries?: number
    ): Promise<HydDoc<Def, Opts>>;
    // TypeScript cannot prove a generic `Omit` plus `path` is the create input, so only callers see the omission.
    async createUnique<Path extends keyof LeanDoc<Def, Opts> & string>(
        path: Path,
        doc: CreateDocInput<Def, Opts>,
        fn: () => LeanDoc<Def, Opts>[Path] | Promise<LeanDoc<Def, Opts>[Path]>,
        maxRetries: number = 10
    ): Promise<HydDoc<Def, Opts>> {
        if (maxRetries < 0) throw new MongoosePluginError("maxRetries must be greater than or equal to 0");
        for (let attempt = 0; ; attempt++) {
            const value = await fn();
            try {
                return await this.create(Object.assign({}, doc, { [path]: value }));
            } catch (err) {
                if (
                    !(err instanceof mongoose.mongo.MongoServerError) ||
                    err.code !== 11000 ||
                    Object.keys(err.keyPattern ?? {}).length !== 1 ||
                    !isDuplicateKeyError(err, path) ||
                    attempt >= maxRetries
                )
                    throw err;
            }
        }
    }

    /** Updates one document and returns write counts only; use `update()` to get the document back. */
    async updateOne(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        update: UpdateQuery<LeanDoc<Def, Opts>> | UpdateWithAggregationPipeline,
        options?: WithSession<mongo.UpdateOptions & MongooseUpdateQueryOptions<LeanDoc<Def, Opts>>>
    ): Promise<mongo.UpdateResult> {
        const queryOptions = this.resolveOptions(options);
        try {
            const result = await this.model.updateOne(filter, update, {
                ...queryOptions,
                updatePipeline: Array.isArray(update) || queryOptions.updatePipeline
            } as mongo.UpdateOptions & MongooseUpdateQueryOptions<LeanDoc<Def, Opts>>);
            return result;
        } finally {
            this.invalidateUpdateCache(filter, update, queryOptions);
        }
    }

    /** Updates the first matching document, or inserts a new one if none matches, returning the resulting document. */
    async upsert<const Options extends Omit<QueryOptions<LeanDoc<Def, Opts>>, "new" | "returnDocument" | "upsert">>(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        update: UpdateQuery<LeanDoc<Def, Opts>>,
        options?: Options
    ): Promise<ProjectedWriteDoc<Def, Opts, Options>> {
        return (await this.update(filter, update, {
            ...options,
            returnDocument: "after",
            upsert: true
        })) as unknown as ProjectedWriteDoc<Def, Opts, Options>;
    }

    /** Deletes the first matching document. */
    async delete(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        options?: WithSession<mongo.DeleteOptions & MongooseBaseQueryOptions<LeanDoc<Def, Opts>>>
    ): Promise<mongo.DeleteResult> {
        const model = this.model;
        try {
            const result = await model.deleteOne(filter).setOptions(this.resolveOptions(options));
            return result;
        } finally {
            this.invalidateCache(this.pinnedCacheKeys(filter, options?.collation));
        }
    }

    /** Deletes all matching documents. */
    async deleteAll(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        options?: WithSession<mongo.DeleteOptions & MongooseBaseQueryOptions<LeanDoc<Def, Opts>>>
    ): Promise<mongo.DeleteResult> {
        const model = this.model;
        try {
            const result = await model.deleteMany(filter).setOptions(this.resolveOptions(options));
            return result;
        } finally {
            this.invalidateCache(this.pinnedCacheKeys(filter, options?.collation));
        }
    }

    /** Atomically deletes the first matching document and returns it (lean), or `null` when nothing matched. */
    async fetchAndDelete<
        const Options extends Pick<QueryOptions<LeanDoc<Def, Opts>>, "sort" | "projection" | "collation" | "session">
    >(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options
    ): Promise<ProjectedDoc<LeanDoc<Def, Opts>, Options> | null> {
        const model = this.model;
        const queryOptions = this.resolveOptions(options);
        // `undefined` until the delete settles; `null` when it matched nothing.
        let deleted: unknown;
        try {
            // The model shortcut applies projections twice, dropping `_id: 0` from inclusion projections.
            deleted = await model.findOne().findOneAndDelete(filter, { ...queryOptions, lean: true });
            return deleted as ProjectedDoc<LeanDoc<Def, Opts>, Options> | null;
        } finally {
            // A filter pinned to one key clears it; otherwise the deleted document names its key, and a failed or projected-away key clears everything.
            const cacheKeys =
                this.pinnedCacheKeys(filter, queryOptions.collation) ??
                (deleted === null ? [] : deleted === undefined ? undefined : this.insertedCacheKeys([deleted]));
            this.invalidateCache(cacheKeys);
        }
    }

    /** Returns unique values for a top-level field across matching documents. */
    async distinct<Path extends keyof LeanDoc<Def, Opts> & string>(
        path: Path,
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: QueryOptions<LeanDoc<Def, Opts>>
    ): Promise<DistinctValue<LeanDoc<Def, Opts>[Path]>[]>;
    /** Returns unique values for a dotted field path (such as `"profile.imageUrl"`) across matching documents. */
    async distinct<Path extends string>(
        path: Path & DistinctPath<LeanDoc<Def, Opts>, Path>,
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: QueryOptions<LeanDoc<Def, Opts>>
    ): Promise<DistinctValue<DistinctPathValue<LeanDoc<Def, Opts>, Path>>[]>;
    async distinct(
        path: string,
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: QueryOptions<LeanDoc<Def, Opts>>
    ): Promise<unknown[]> {
        const model = this.model;
        const values = await model.distinct(path, filter, this.resolveOptions(options));

        return values;
    }

    /** Fetches the first matching document (lean by default), or `null` when none exists. */
    async fetch<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            /** Throw `DocumentNotFoundError` instead of returning `null`. @default false */
            required?: false;
        }
    ): Promise<FetchDoc<Def, Opts, Options> | null>;
    /** Fetches the first matching document (lean by default), throwing `DocumentNotFoundError` when none exists. */
    async fetch<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            /** Throw `DocumentNotFoundError` when no document matches. */
            required: true;
        }
    ): Promise<FetchDoc<Def, Opts, Options>>;
    async fetch<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            required?: boolean;
        }
    ): Promise<FetchDoc<Def, Opts, Options> | null> {
        const model = this.model;
        const cache = this.options.cache;
        const required = options?.required === true;
        let queryOptions: QueryOptions<LeanDoc<Def, Opts>> | undefined = options;
        if (options && Object.hasOwn(options, "required")) {
            const { required: _required, ...rest } = options as QueryOptions<LeanDoc<Def, Opts>> & {
                required?: boolean;
            };
            queryOptions = rest;
        }
        const resolvedOptions = this.resolveOptions(queryOptions);
        const lean = resolvedOptions.lean ?? true;
        const projector =
            cache && lean === true ? this.cacheProjector(resolvedOptions as Record<string, unknown>) : undefined;
        const cacheKey = projector !== undefined ? this.getCacheKey(filter) : undefined;
        const findOptions = options || resolvedOptions.session ? { ...resolvedOptions, lean } : { lean: true };

        let result: unknown;
        if (cacheKey === undefined || !cache) {
            result = await model.findOne(filter, null, findOptions);
        } else {
            // Projected reads load the whole document, so they share one in-flight request and cache entry with full reads.
            const { projection: _projection, ...fullOptions } = findOptions as QueryOptions<LeanDoc<Def, Opts>>;
            const doc = await this.readCached(cacheKey, cache.ttl, () =>
                model.findOne(filter, null, fullOptions).lean<Record<string, unknown>>().exec()
            );
            result = doc && projector ? projector(doc) : doc;
        }
        if (required && !result) throw new DocumentNotFoundError(this.collection, filter);

        return result as FetchDoc<Def, Opts, Options> | null;
    }

    /** Fetches all matching documents (lean by default). */
    async fetchAll<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options
    ): Promise<ResolvedDoc<Def, Opts, Options>[]> {
        const model = this.model;
        const queryOptions = this.resolveOptions(options);
        const results = await model.find(filter, null, {
            ...queryOptions,
            lean: queryOptions.lean ?? true
        });

        return results as ResolvedDoc<Def, Opts, Options>[];
    }

    /** Fetches the latest matching document (sorted by `createdAt` descending by default), or `null` when none exists. */
    async fetchLatest<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            /** Throw `DocumentNotFoundError` instead of returning `null`. @default false */
            required?: false;
        }
    ): Promise<ResolvedDoc<Def, Opts, Options> | null>;
    /** Fetches the latest matching document (sorted by `createdAt` descending by default), throwing `DocumentNotFoundError` when none exists. */
    async fetchLatest<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            /** Throw `DocumentNotFoundError` when no document matches. */
            required: true;
        }
    ): Promise<ResolvedDoc<Def, Opts, Options>>;
    async fetchLatest<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter?: QueryFilter<LeanDoc<Def, Opts>>,
        options?: Options & {
            required?: boolean;
        }
    ): Promise<ResolvedDoc<Def, Opts, Options> | null> {
        if (!options?.sort && !this.schema.path("createdAt")) {
            throw new MongoosePluginError(
                "fetchLatest needs either a createdAt path, via timestamps or an explicit field, or an explicit sort"
            );
        }

        const model = this.model;
        const { required = false, ...rawOptions } = (options ?? {}) as QueryOptions<LeanDoc<Def, Opts>> & {
            required?: boolean;
        };
        const queryOptions = this.resolveOptions(rawOptions);
        const result = await model.findOne(filter, null, {
            ...queryOptions,
            lean: queryOptions.lean ?? true,
            sort: queryOptions.sort ?? { createdAt: -1 }
        });
        if (required && !result) throw new DocumentNotFoundError(this.collection, filter);

        return result as ResolvedDoc<Def, Opts, Options> | null;
    }

    /** Updates one document and returns the updated document (lean by default), or `null` when nothing matched. */
    async update<const Options extends QueryOptions<LeanDoc<Def, Opts>>>(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        update: UpdateQuery<LeanDoc<Def, Opts>> | UpdateWithAggregationPipeline,
        options?: Options
    ): Promise<UpdateResult<Def, Opts, Options>> {
        const model = this.model;
        const queryOptions = this.resolveOptions(options);
        try {
            // The model shortcut applies projections twice, dropping `_id: 0` from inclusion projections.
            const result = await model.findOne().findOneAndUpdate(filter, update, {
                ...queryOptions,
                lean: queryOptions.lean ?? true,
                returnDocument: queryOptions.returnDocument ?? "after",
                updatePipeline: Array.isArray(update) || queryOptions.updatePipeline
            });

            return result as UpdateResult<Def, Opts, Options>;
        } finally {
            this.invalidateUpdateCache(filter, update, queryOptions);
        }
    }

    /** Updates all matching documents. */
    async updateAll(
        filter: QueryFilter<LeanDoc<Def, Opts>>,
        update: UpdateQuery<LeanDoc<Def, Opts>> | UpdateWithAggregationPipeline,
        options?: WithSession<mongo.UpdateOptions & MongooseUpdateQueryOptions<LeanDoc<Def, Opts>>>
    ): Promise<mongo.UpdateResult> {
        const model = this.model;
        const queryOptions = this.resolveOptions(options);
        try {
            const result = await model.updateMany(filter, update, {
                ...queryOptions,
                updatePipeline: Array.isArray(update) || queryOptions.updatePipeline
            } as mongo.UpdateOptions & MongooseUpdateQueryOptions<LeanDoc<Def, Opts>>);
            return result;
        } finally {
            this.invalidateUpdateCache(filter, update, queryOptions);
        }
    }

    /** Runs an aggregation pipeline against the collection. */
    async aggregate<Result = unknown>(pipeline: PipelineStage[], options?: AggregateOptions): Promise<Result[]> {
        const model = this.model;
        const writes = pipeline.some(stage => "$out" in stage || "$merge" in stage);
        try {
            return await model.aggregate<Result>(pipeline, this.resolveOptions(options));
        } finally {
            if (writes) this.invalidateCache();
        }
    }

    /** Runs multiple write operations in a single bulk command. */
    async bulkWrite(
        ops: BulkWriteOperations<Def, Opts>,
        options?: WithSession<MongooseBulkWriteOptions>
    ): Promise<mongo.BulkWriteResult> {
        const model = this.model;
        try {
            return await model.bulkWrite(ops, this.resolveOptions(options) as MongooseBulkWriteOptions);
        } finally {
            this.invalidateCache();
        }
    }

    /** Saves multiple hydrated documents in a single bulk write. */
    async bulkSave(
        docs: HydDoc<Def, Opts>[],
        options?: WithSession<MongooseBulkSaveOptions>
    ): Promise<mongo.BulkWriteResult> {
        const model = this.model;
        try {
            return await model.bulkSave(docs, this.resolveOptions(options) as MongooseBulkSaveOptions);
        } finally {
            this.invalidateCache();
        }
    }
}
