# Mongoose

`@vimcord/plugin-mongoose` owns an isolated `mongoose.Mongoose` instance managed by the Vimcord client lifecycle. Register it in `client`'s `plugins` array (after `DotEnvPlugin` if loading env vars).

```ts
import { MongoosePlugin } from "@vimcord/plugin-mongoose";

const database = new MongoosePlugin({ connectOptions: { maxPoolSize: 10 } });
```

| Plugin option | Meaning | Default |
| --- | --- | --- |
| `uri` | MongoDB connection URI | `MONGO_URI_DEV` in dev mode, else `MONGO_URI` |
| `connectOptions` | Passed to `mongoose.connect()` | Mongoose defaults, except `serverSelectionTimeoutMS: 10_000` |
| `maxRetries` | Retries after a failed initial connection, with exponential backoff; `0` fails on the first error | `3` |
| `initModels` | Once connected, compiles every imported schema's model and waits for its collection and indexes, so an index error fails startup. `withMongoose` and `createTestDatabase` do the same | `true` |

- A failed initial connection aborts `login()` once the retries run out.
- If the plugin's connection is already open when it installs (from `withMongoose` or `createTestDatabase`), it reuses it and leaves it open on uninstall. Otherwise `client.destroy()` disconnects cleanly.
- Disconnections and reconnections are logged, and `/ping` reports MongoDB health.
- `database.mongoose` exposes the isolated Mongoose instance (with `runValidators: true` enabled by default); `database.client` exposes the owning client once installed.

## Schemas and indexes

```ts
import type { InferDoc } from "@vimcord/plugin-mongoose";
import { createMongoSchema } from "@vimcord/plugin-mongoose";

const Users = createMongoSchema(
    "users",
    {
        userId: { type: String, required: true },
        points: { type: Number, default: 0 },
        profile: { imageUrl: String }
    },
    { timestamps: true }
).index({ userId: 1 }, { unique: true });

type UserRecord = InferDoc<typeof Users>;
```

- `createMongoSchema(collection, definition, options?)` returns a `MongoSchemaBuilder` while preserving literal field and option inference. Options are Mongoose's `SchemaOptions` (`versionKey` defaults to `false`) plus optional `cache`.
- `schema` exposes the Mongoose `Schema` for middleware, virtuals, and plugins; `index(fields, options?)` delegates to `schema.index()` and returns `this`.
- `model` compiles lazily on first access or query, on the active connection: the `withMongoose` or test database connection, otherwise the client's installed `MongoosePlugin`. It throws when there is neither. Each connection gets its own compiled model. Configure indexes and middleware before first access.
- Schemas imported before the plugin installs are initialized during `login()` (see `initModels`), so an index build failure, such as a unique index over existing duplicates, aborts boot. Schemas imported later, or every schema with `initModels: false`, compile lazily and only log background index failures; call `await Users.model.init()` when one of those must fail on an index error.

## Reads and writes

```ts
const user = await Users.fetch({ userId: USER_ID });
const requiredUser = await Users.fetch({ userId: USER_ID }, { required: true });
const hydrated = await Users.fetch({ userId: USER_ID }, { lean: false });
const points = await Users.fetch({ userId: USER_ID }, { projection: { points: 1 } });
const page = await Users.fetchAll({}, { sort: { _id: 1 }, skip: 20, limit: 20 });
const images = await Users.distinct("profile.imageUrl");
await Users.updateOne({ userId: USER_ID }, { $inc: { points: 5 } });
```

| Method | Behavior |
| --- | --- |
| `fetch(filter?, options?)` | First match (lean) or `null`; `required: true` throws `DocumentNotFoundError` |
| `fetchAll(filter?, options?)` | All matches (lean) |
| `fetchLatest(filter?, options?)` | Newest match by `options.sort` or `createdAt` desc (lean) or `null`; supports `required: true` |
| `count(filter?, options?)` | Matching count; unfiltered session-less calls use `estimatedDocumentCount()` |
| `exists(filter, options?)` | Boolean; returns `true` directly on a warm cache hit |
| `distinct(path, filter?, options?)` | Inferred unique values, including dotted paths and array elements |
| `create(docOrDocs, options?)` | Hydrated doc(s) with validation and save middleware (defaults to `ordered: true` in a session) |
| `insertMany(docs, { ordered?, session?, limit? })` | Hydrated array with validation and `insertMany` middleware (no save middleware; `limit` caps validation concurrency) |
| `createUnique(path, doc, fn, maxRetries = 10)` | Generates `path` via `fn` and creates, retrying collisions on that single-field unique index |
| `update(filter, update, options?)` | Updates one doc via `findOneAndUpdate` and returns it (after update by default, lean) or `null` |
| `upsert(filter, update, options?)` | Updates or inserts one doc, returning the resulting document |
| `updateOne(filter, update, options?)` | Updates one doc and returns MongoDB write counts only (no document read) |
| `updateAll(filter, update, options?)` | Updates all matches and returns MongoDB write counts |
| `delete(filter, options?)` / `deleteAll(filter, options?)` | Deletes one or all matches and returns MongoDB delete result |
| `fetchAndDelete(filter, options?)` | Atomically deletes the first match (by `sort`) and returns it lean and projected, or `null`; takes `sort`, `projection`, `collation`, and `session` |
| `aggregate<Result>(pipeline, options?)` | Runs an aggregation pipeline |
| `bulkWrite(ops, options?)` / `bulkSave(docs, options?)` | Runs bulk operations or saves hydrated documents in one command |

Key behavior notes:

- **Lean by default**: `fetch`, `fetchAll`, `fetchLatest`, `update`, and `upsert` return plain objects unless `lean: false` (skipping virtuals, getters, and transforms). `create` and `insertMany` always return hydrated documents.
- **Projections**: pass `options.projection` on `fetch`, `fetchAll`, `fetchLatest`, `update`, and `upsert`. A literal object projection (`{ points: 1 }` or `{ points: 0 }`) narrows the lean return type automatically; string/dotted/operator projections or `populate` keep the full document type. Simple projections can be served from the read cache (see below).
- **Update validators**: `runValidators: true` is enabled on `database.mongoose`, so `update`, `upsert`, `updateOne`, and `updateAll` validate named update paths (override with `runValidators: false` per call or `database.mongoose.set("runValidators", false)` before login). Pipeline updates, `$inc`, and `bulkWrite` updates are not validated by Mongoose.
- **Estimated counts**: `count()` with no filter (or `{}`), no session, and no options beyond `maxTimeMS`/`comment` uses `estimatedDocumentCount()`. Pass `{ _id: { $exists: true } }` when you need an exact count or `countDocuments` middleware.
- **Pipelines and pagination**: `update`, `updateOne`, and `updateAll` accept aggregation update pipelines (not cast to the schema). For paginated queries, pass `{ sort, skip, limit }` to `fetchAll` and call `count` separately, or use `Users.model` for cursor queries.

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

- `isDuplicateKeyError(error, path?)` matches code `11000` or `codeName: "DuplicateKey"`; when `path` is given, it checks `error.keyPattern` (including compound indexes).
- `createUnique(path, doc, fn, maxRetries)` requires an installed single-field unique index on `path` and retries only duplicate errors on that index. Other errors propagate.

## Read cache

Opt in via schema options: `{ cache: { key: "userId", ttl: 60_000 } }`.

| Cache option | Meaning | Default |
| --- | --- | --- |
| `key` | Schema path to key on (`_id`, top-level field, or dotted path), validated at compile and construction time | Required |
| `ttl` | Entry lifetime in milliseconds | Required |
| `maxEntries` | Maximum cached documents. Eviction is FIFO, not LRU: the oldest insertion goes first and reads don't refresh an entry | `1000` |

- **What is cached**: only lean `fetch({ [key]: value })` reads with no extra options (`session: null` is allowed) besides a simple `projection`. Misses are never cached. `exists({ [key]: value })` returns `true` immediately on a warm hit, under the same option rule. Concurrent matching reads share one query.
- **Projected reads**: a projection is served from the cache when it is a plain object of `0`/`1`/`true`/`false` flags over top-level schema fields, all including or all excluding (apart from `_id`), and the schema has no `select: false` path. A miss loads the whole document, sharing the request with concurrent full reads, and a hit returns a fresh frozen pick or omit of the cached document with the same keys MongoDB would return. Dotted paths, operators (`$elemMatch`, `$slice`, `$meta`), string projections, and `populate` query MongoDB directly.
- **Frozen entries**: cached plain objects and arrays are deep-frozen (Date, ObjectId, Decimal128, and Buffer stay unfrozen) and typed with readonly top-level fields. Copy before mutating (`{ ...user, points: user.points + 1 }`).
- **Invalidation**: builder writes invalidate completed and in-flight reads. Updates/deletes pinned to a key (direct value or `$eq`, no collation, and key unchanged) and `create`/`insertMany` with readable key values invalidate only affected keys; broader writes, schema setters on the key path (`lowercase`, `trim`, custom `set`), `bulkWrite`/`bulkSave`, and `$out`/`$merge` pipelines clear the whole cache. `fetchAndDelete` with an unpinned filter clears the deleted document's key, or the whole cache when its projection drops the key.
- **Lifecycle**: raw `model` writes and `doc.save()` bypass builder invalidation. Uninstalling the plugin (on `client.destroy()`), leaving `withMongoose`, switching connections, and `db.reset()` all clear every cache.

## Transactions

```ts
import { abort, transaction } from "@vimcord/plugin-mongoose";

const result = await transaction(
    async () => {
        const source = await Users.fetch({ userId: SOURCE_ID }, { required: true });
        if (source.points < 1) abort("Not enough points.");
        await Users.updateOne({ userId: SOURCE_ID }, { $inc: { points: -1 } });
        const dest = await Users.updateOne({ userId: DESTINATION_ID }, { $inc: { points: 1 } });
        if (!dest.matchedCount) abort("The destination no longer exists.");
        return { transferred: 1 };
    },
    { fallback: "The transfer failed.", readConcern: "snapshot" }
);

if (result.success) console.log(result.value.transferred);
else console.log(result.error);
```

- `transaction(fn, options?)` returns `{ success: true, value }` on commit or `{ success: false, error }` when `abort(message)` rolls back the transaction. Options accept MongoDB `TransactionOptions` plus `fallback` (when set, unexpected errors are logged and return `{ success: false, error: fallback }`; otherwise they rethrow).
- `useTransaction(fn, options?)` is the throwing equivalent: it returns `fn`'s value and rethrows `abort()` and other errors.
- Builder operations inside the callback inherit the session automatically (pass `{ session: null }` to opt out of a call). Touched cache keys are invalidated again once commit or rollback finishes.
- Let `abort(message)` escape the callback so MongoDB rolls back. Keep operations sequential inside the callback, avoid external side effects until after commit (the driver may retry), and run on a replica set or sharded cluster.
- For manual sessions, use `database.mongoose.startSession()` and close it in `finally`.

## Startup migrations

```ts
import { GatewayIntentBits } from "discord.js";
import { Vimcord } from "vimcord";
import { MongoosePlugin } from "@vimcord/plugin-mongoose";

const database = new MongoosePlugin();
database.defineMigration("2026-10-backfill-active", async ({ mongoose }) => {
    await mongoose.connection
        .collection("cards")
        .updateMany({ active: { $exists: false } }, { $set: { active: true } });
});
database.defineMigration(
    "2026-11-bot-wallet",
    async ({ client }) => {
        await Users.upsert({ userId: client.user.id }, { $setOnInsert: { points: 0 } });
    },
    { timing: "afterLogin" }
);

const client = new Vimcord({ intents: [GatewayIntentBits.Guilds], plugins: [database] });
await client.login();
```

- Register migrations before `login()`. They run sequentially in registration order, never on reconnect.
    - `timing: "beforeLogin"` (the default) runs during `onPluginsInstalled`: after all plugins install and token validation succeeds, before modules load or the gateway connects.
    - `timing: "afterLogin"` runs during `onReady`: once the client is ready, before command listeners attach. The callback's `client` is typed as ready, so `client.user` is set.
- Registering a migration after its timing already ran this login throws. `destroy()` re-arms both timings for the next login.
- Progress is tracked in `_migrations` by string `_id` (`claimedAt` on claim, `ranAt` on completion). Completed IDs are skipped across restarts and shards.
- Concurrent runners wait on an active claim (polling every 1s for up to 5 minutes) instead of running in parallel. Failed callbacks release their unfinished claim and abort `login()`.
- Write idempotent migrations: a killed process can leave an unfinished claim in `_migrations` without `ranAt`, which must be removed manually once the dead runner is confirmed stopped.

## Scripts without a bot

`withMongoose(options, fn)` connects for the length of `fn`, for CLI scripts and jobs that don't log in a bot. Schemas, `transaction()`, `useTransaction()`, and cache invalidation work inside `fn`. It always disconnects and clears schema caches afterwards, even when `fn` throws.

```ts
import { withMongoose } from "@vimcord/plugin-mongoose";

const moved = await withMongoose({ maxRetries: 0 }, async () => {
    const result = await Users.updateAll({ points: { $lt: 0 } }, { $set: { points: 0 } });
    return result.modifiedCount;
});
```

- `options` are the plugin options. `uri` falls back to `MONGO_URI`, or `MONGO_URI_DEV` in dev mode.
- Only one connection can be active. `withMongoose` throws if another `withMongoose`, a test database, or a different `MongoosePlugin` on the live client is already active, so reads and writes never split across two connections.

## Testing

`@vimcord/plugin-mongoose/testing` exports `createTestDatabase()`. It needs `mongodb-memory-server-core` as a dev dependency (an optional peer dependency of this package), unless you pass `{ uri }` for a running replica set.

```ts
import { createTestDatabase, type TestDatabase } from "@vimcord/plugin-mongoose/testing";
import { createTestBot } from "vimcord/testing";

let db: TestDatabase;
beforeAll(async () => {
    db = await createTestDatabase();
});
beforeEach(() => db.reset());
afterAll(() => db?.stop());

test("a transfer moves points", async () => {
    await Users.create([{ userId: "a", points: 5 }, { userId: "b" }]);
    const result = await transfer("a", "b"); // uses transaction(); no bot needed
    expect(result.success).toBe(true);
});

test("login runs migrations against seeded data", async () => {
    // A registered migration sets `points: 0` on users missing it.
    await Users.create({ userId: "legacy" });
    const bot = await createTestBot({ plugins: [db.plugin] });
    await bot.destroy();
    expect(await Users.fetch({ userId: "legacy" })).toMatchObject({ points: 0 });
});
```

- `createTestDatabase({ uri? })` starts a single-node in-memory replica set (so transactions work), connects with `maxRetries: 0`, and creates the collections and indexes of every schema imported so far.
- `db.plugin` is a connected `MongoosePlugin`. Schemas and transactions use it with no bot. Pass it to `createTestBot` to share the connection and run its migrations on login; destroying the bot leaves the connection open.
- `db.reset()` empties every collection, including `_migrations`, so the next login runs migrations again. It also clears schema caches and sets up schemas imported since the last call. Indexes stay. Never point `uri` at a database you want to keep.
- `db.stop()` disconnects and stops the server it started.
- A different `MongoosePlugin` can't log in while the test database is active: pass `db.plugin` instead.
