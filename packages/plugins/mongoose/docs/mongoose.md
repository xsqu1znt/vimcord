# Mongoose

The plugin owns an isolated `mongoose.Mongoose` instance. Pass it in the client's plugins before login. Its initial connection has three retries with exponential backoff; failure aborts login. Server selection times out after 10 seconds instead of Mongoose's 30, so an unreachable host fails boot in under a minute and operations fail after 10 seconds during an outage instead of hanging for 30; set `connectOptions.serverSelectionTimeoutMS` to change it. Disconnections and reconnections are logged, health is available through `/ping`, and client destruction disconnects it.

```ts
import { MongoosePlugin } from "@vimcord/plugin-mongoose";

const database = new MongoosePlugin({ connectOptions: { maxPoolSize: 10 } });
```

| Plugin option | Meaning | Default |
| --- | --- | --- |
| `uri` | MongoDB connection URI | `MONGO_URI_DEV` in dev mode, otherwise `MONGO_URI` |
| `connectOptions` | Options passed to `mongoose.connect()` | Mongoose defaults, except `serverSelectionTimeoutMS: 10000` |

Use the dotenv plugin first when environment loading is needed. Plugin `mongoose` exposes its owning `client` and isolated `mongoose` instance. Connection setup and teardown belong to the client lifecycle.

## Schemas and indexes

```ts
import type { InferDoc } from "@vimcord/plugin-mongoose";
import { createMongoSchema } from "@vimcord/plugin-mongoose";

const Users = createMongoSchema("users", {
    userId: { type: String, required: true },
    points: { type: Number, default: 0 },
    profile: { imageUrl: String }
}, { timestamps: true });
Users.index({ userId: 1 }, { unique: true });
type UserRecord = InferDoc<typeof Users>;
```

`createMongoSchema(collection, definition, options?)` preserves literal field inference and returns `MongoSchemaBuilder`. Schema options are Mongoose's `SchemaOptions` plus optional `cache`; `versionKey` defaults to false. `schema` exposes the schema for middleware, virtuals, and plugins. `index(fields, options?)` delegates to `schema.index()` and returns the builder.

`model` compiles lazily on the first access or builder operation, after the Mongoose plugin installs. Configure indexes and middleware before that access. Compiling starts Mongoose's background index build; a failure, such as a unique index over existing duplicate data, is logged through the client logger with the collection name and does not stop boot. Await `model.init()` when startup work must fail on it instead. It is a non-null typed getter and throws when the client/plugin is unavailable. `collection` is the collection name. Raw Mongoose reads, writes, queries, sessions, and index initialization are available through `model` and the isolated instance.

## Reads and writes

```ts
const user = await Users.fetch({ userId: USER_ID });
const requiredUser = await Users.fetch({ userId: USER_ID }, { required: true });
const document = await Users.fetch({ userId: USER_ID }, { lean: false });
const points = await Users.fetch({ userId: USER_ID }, { projection: { points: 1 } });
const page = await Users.fetchAll({}, { sort: { _id: 1 }, skip: 20, limit: 20 });
const images = await Users.distinct("profile.imageUrl");
await Users.updateOne({ userId: USER_ID }, { $inc: { points: 5 } });
```

| Method | Result or behavior |
| --- | --- |
| `fetch(filter?, options?)` | First match or null; `required: true` throws `DocumentNotFoundError` instead, a `MongoosePluginError` carrying `collection` and `filter` |
| `fetchAll(filter?, options?)` | All matches |
| `fetchLatest(filter?, options?)` | First match by `options.sort`, else newest by `createdAt`, or null; `required: true` throws `DocumentNotFoundError` |
| `count(filter?, options?)` | Matching document count; unfiltered and session-less, a metadata estimate |
| `exists(filter, options?)` | Boolean; on a cached builder, returns `true` directly from a warm cache hit |
| `distinct(path, filter?, options?)` | Inferred distinct values, including dotted paths and array elements |
| `create(docOrDocs, options?)` | Hydrated document or array; save validation and middleware |
| `insertMany(docs, { ordered?, session?, limit? })` | Hydrated array; validation and insertMany middleware, no save middleware |
| `createUnique(path, doc, generate, maxRetries = 10)` | Generates `path` and creates, retrying collisions on that single-field index; `doc` omits `path` |
| `update(filter, update, options?)` | Updates one and returns it (after the update by default) or null; findOneAndUpdate middleware. Use `updateOne` when the document is not needed |
| `upsert(filter, update, options?)` | Updated or inserted document |
| `updateOne(filter, update, options?)` | Updates one and returns MongoDB write counts only, with no document read; updateOne middleware. Use `update` to get the document back |
| `updateAll(filter, update, options?)` | MongoDB updateMany write counts |
| `delete(filter, options?)` | MongoDB deleteOne result |
| `deleteAll(filter, options?)` | MongoDB deleteMany result |
| `aggregate<Result>(pipeline, options?)` | Aggregated results |
| `bulkWrite(operations, options?)` | MongoDB bulk-write result |
| `bulkSave(documents, options?)` | Bulk result for hydrated documents |

`fetch`, `fetchAll`, `fetchLatest`, `update`, and `upsert` return lean objects unless options specify `lean: false`. Lean reads skip virtuals, getters, defaults on reading, and toJSON/toObject transforms. `create` and `insertMany` always return hydrated documents. With a session, including the one a transaction supplies, `create` saves several documents in series (`ordered: true`) unless options set `ordered` themselves.

`update` returns the after document by default; use `returnDocument: "before"` when needed. It may take an aggregation update pipeline, as may updateOne and updateAll. Pipeline stages are not cast to the schema. `upsert` forces upsert true and returnDocument after.

The plugin sets Mongoose's `runValidators` on its isolated instance, so `update`, `upsert`, `updateOne`, and `updateAll` run update validators (`min`, `enum`, `required` on `$unset`, custom validators) without a per-call option. Pass `runValidators: false` to skip them for one call, or call `database.mongoose.set("runValidators", false)` before login to turn them off. Update validators check only the paths an update names: on an upsert they validate `$set` and `$setOnInsert` values, but not values copied from the filter, and they do not enforce `required` on fields the insert leaves out. `$inc` and other arithmetic operators are not validated. Aggregation pipeline updates and `bulkWrite` update operations never run update validators; `bulkWrite` `insertOne` and `replaceOne` validate as documents.

`fetch`, `fetchAll`, and `fetchLatest` take a projection as `options.projection`, Mongoose's own query option. A projected read skips the cache.

A literal object projection narrows the lean result type of `fetch`, `fetchAll`, `fetchLatest`, `update`, and `upsert`, with no `as const` needed. Inclusion (`{ points: 1 }`) picks the named top-level fields plus `_id` unless the projection sets `_id: 0` or false; exclusion (`{ points: 0 }`) omits them. String projections, dotted paths, operators such as `$slice` or `$elemMatch`, mixed inclusion and exclusion, projections typed as a wider variable, and any projection combined with `populate` (Mongoose selects populated paths itself) keep the full document type. Hydrated (`lean: false`) reads keep the full document type; hydrated `update` and `upsert` results only drop `_id` for `_id: 0` or false.

For bounded query results use `fetchAll` options such as `{ sort: { _id: 1 }, skip: 20, limit: 20 }`, and call `count` separately when a total is needed. `count()` with no filter (or `{}`), no session, and no options besides `maxTimeMS` and `comment` uses `estimatedDocumentCount()`: a collection-metadata estimate that skips `countDocuments` middleware and can drift after an unclean shutdown or on sharded clusters with orphaned documents. Pass a filter such as `{ _id: { $exists: true } }` for an exact count. Use the raw model for cursor queries. `insertMany.limit` bounds validation concurrency, not MongoDB batch size.

## Duplicate keys

```ts
import { isDuplicateKeyError } from "@vimcord/plugin-mongoose";

try {
    await Users.create({ userId: USER_ID });
} catch (error) {
    if (!isDuplicateKeyError(error, "userId")) throw error;
    console.log("That user already exists.");
}
```

`isDuplicateKeyError(error, path?)` accepts driver errors and plain objects with code 11000 or codeName DuplicateKey. A supplied path must appear in the error's own keyPattern; compound indexes match. It does not search nested causes or bulk-write error arrays.

`createUnique` requires an installed single-field unique index. It uses create and retries only driver errors with code 11000 on exactly that index. Other duplicate indexes, validation failures, and exhausted retries propagate. Save middleware can run on every attempt. Ensure indexes exist with `await Users.model.init()` before depending on uniqueness during startup work.

## Read cache

| Cache option | Meaning | Default |
| --- | --- | --- |
| `key` | Single schema path used as the lookup key: `_id`, a top-level field of the definition, or a dotted path under one, checked at compile time and when the builder is created | Required |
| `ttl` | Entry lifetime in milliseconds | Required |
| `maxEntries` | Retained documents; oldest insertion evicted first | `1000` |

Set schema options to `{ cache: { key: "userId", ttl: 60_000 } }` to opt in. Only full lean `fetch({ userId })` reads without other meaningful options are cached; `exists({ userId })` also returns `true` immediately from a warm cache hit (misses still query MongoDB). Projections, active sessions, populate, sort, lean option objects, and other query options bypass caching. Explicit session null can use the cache. Missing documents are not cached. Destroying the owning `Vimcord` client clears the cache and detaches the compiled model so a recreated client starts clean.

Plain objects and arrays freeze once on insertion, so a cached document is shared and frozen: copy the parts you change instead (`{ ...user, points: user.points + 1 }`). On a cached builder, lean `fetch` results are typed with readonly top-level fields, which still assign to `InferDoc`; nested objects and arrays are frozen too but keep mutable types. Date, ObjectId, Decimal128, and Buffer instances remain unfrozen. An unreferenced timer removes expired entries. Matching concurrent reads share work. Builder writes invalidate completed and pending reads, including failed or ambiguous writes; in-progress callers may receive an earlier result but cannot repopulate invalidated entries.

Updates, `delete`, and `deleteAll` invalidate just the pinned key when a direct value or `$eq` identifies it and no collation applies; updates must also preserve the key and its parent/child paths. Extra filter predicates are allowed. Deletes with unpinned or collated filters clear the whole cache. Key-changing updates, unpinned filters, collations, and unsupported pipeline stages clear the whole cache. `$set`, `$addFields`, and `$unset` pipelines can preserve unrelated keys. Because misses are never cached, `create` and `insertMany` (and so `createUnique`) clear only the inserted documents' keys, read from each input document, dotted keys included; when one lacks a string, number, boolean, or ObjectId key value, they clear the whole cache. Bulk operations clear the whole cache. When the key's schema path has setters (`lowercase`, `uppercase`, `trim`, or a custom `set`), the stored spelling can differ from the one a write names, so every write clears the whole cache.

Raw model writes and hydrated document save bypass builder invalidation. Use `transaction` (or `useTransaction`) with builder writes so the keys they touched clear again when commit or rollback finishes. Only the keys written during the transaction, across every driver retry, clear again; a write that would clear a builder's whole cache outside a transaction clears it whole again too.

## Transactions

```ts
import { abort, transaction } from "@vimcord/plugin-mongoose";

const result = await transaction(async () => {
    const source = await Users.fetch({ userId: SOURCE_ID }, { required: true });
    if (source.points < 1) abort("Not enough points.");
    await Users.updateOne({ userId: SOURCE_ID }, { $inc: { points: -1 } });
    const destination = await Users.updateOne({ userId: DESTINATION_ID }, { $inc: { points: 1 } });
    if (!destination.matchedCount) abort("The destination no longer exists.");
    return { transferred: 1 };
}, { fallback: "The transfer failed.", readConcern: "snapshot" });
if (result.success) console.log(result.value.transferred);
else console.log(result.error);
```

Use `transaction(callback, options?)`. It returns `TransactionResult<T>`: `{ success: true, value }` on commit, or `{ success: false, error }` after `abort(message)` rolls the writes back. Options are MongoDB's transaction options (`readConcern`, `writeConcern`, `readPreference`, `maxCommitTimeMS`) plus `fallback`. Without `fallback`, unexpected errors reject. With it, an unexpected error is logged through the client logger and `{ success: false, error: fallback }` is returned. Expected aborts are never logged.

`useTransaction(callback, transactionOptions?)` is the throwing primitive under `transaction`: it returns the callback's value and rejects on `abort()` like any other error. It starts a session on the plugin's isolated connection, runs the driver's transaction wrapper, clears the cache keys its builder writes touched once commit or rollback finishes, and ends the session. The callback receives the session, but builder calls inherit it automatically. Explicit `{ session: null }` opts one operation out. Await all callback work and run transaction operations sequentially. The driver may retry the callback, so perform external side effects after successful completion. MongoDB transactions require a replica set or sharded deployment.

`abort(message)` throws `TransactionAbort`. Let it escape the callback so the writes roll back; catching it inside the callback commits them.

For a manual session use `database.mongoose.startSession()` and end it in finally; raw calls require that session explicitly. Use the top-level wrapper when builder cache invalidation is needed.

## Startup migrations

```ts
import { GatewayIntentBits } from "discord.js";
import { Vimcord } from "vimcord";
import { MongoosePlugin } from "@vimcord/plugin-mongoose";

const database = new MongoosePlugin();
database.defineMigration("2026-10-backfill-active", async ({ mongoose }) => {
    await mongoose.connection.collection("cards").updateMany(
        { active: { $exists: false } }, { $set: { active: true } }
    );
});
const client = new Vimcord({ intents: [GatewayIntentBits.Guilds], plugins: [database] });
await client.login();
```

Register migrations before login. They run in registration order after all plugins install and token validation succeeds, before modules load or the gateway connects. Callbacks receive the connected MongoosePlugin. IDs must be nonempty and unique; registration after migrations finish throws.

The `_migrations` collection uses each ID as a string `_id`. An atomic insert claims work and records `claimedAt`; success sets ranAt, and completed IDs are skipped across restarts and processes. When another runner holds an unfinished claim, such as several shard processes booting together, this runner waits instead of running concurrently or advancing to later migrations. It polls the claim every second: once the owner records ranAt it skips the migration, and if the owner releases a failed claim it tries to claim it. After five minutes without either, login aborts with an error that gives the claim's `claimedAt` time; claims written by earlier plugin versions have none, and the message leaves it out.

Callback or completion-write failure releases an unfinished claim, logs, and aborts login. Ambiguous completion does not delete a record already marked complete. Cleanup failure reports both errors. Callbacks must tolerate partial work because body and completion record are not one transaction. A killed runner leaves a claim without ranAt, which other runners wait on until they time out; after confirming the owning process stopped, remove that unfinished record from `_migrations` by hand to retry. Claims do not expire. Migrations do not run on reconnect.
