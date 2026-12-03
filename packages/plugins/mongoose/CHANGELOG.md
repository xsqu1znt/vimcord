# @vimcord/plugin-mongoose

## 2.1.1

### Patch Changes

- [#63](https://github.com/xsqu1znt/vimcord/pull/63) [`ec6138b`](https://github.com/xsqu1znt/vimcord/commit/ec6138b55df075f0c829e3f3b22b6283add0952f) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - **vimcord**
  
  - `client.fetchGuild`, `client.fetchUser`, `fetchMember`, and `fetchRole` now return `null` only for empty input or a lookup Discord rejects as unknown (`UnknownGuild`/`MissingAccess`, `UnknownUser`, `UnknownMember`/`UnknownUser`, `UnknownRole`). Rate limits, outages, and other errors are thrown instead of reading as "not found".
  - `getStaffGuildRoleIds` remembers a staff guild miss only when Discord reports the member or user as unknown. A transient error returns `[]` for that call without caching the miss, so a real staff member is no longer locked out for a minute after a blip.
  - `isBotStaff` accepts a `GuildMember` as well as a user ID. A member of the staff guild is checked against its cached roles with no REST fetch.
  
  **@vimcord/plugin-mongoose**
  
  - `fetch()` and `exists()` on a cached schema serve simple projections (all-include or all-exclude `0`/`1`/`true`/`false` flags over top-level fields, no `select: false` paths) from the cached document. A projected miss loads the whole document and shares the request with concurrent full reads; a hit returns a fresh frozen pick or omit. Other projections still query MongoDB.
  - Added `fetchAndDelete(filter, options?)`: an atomic find-and-delete returning the lean, projected document or `null`, with `sort`, `projection`, `collation`, and automatic transaction session. An unpinned filter clears only the deleted document's cache key.
  - The plugin now initializes every imported schema's model on install, after connecting, so an index build failure fails startup. `withMongoose` and `createTestDatabase` do the same. Opt out with `initModels: false`; schemas imported later still compile on first use.
  - Documented that `cache.maxEntries` eviction is FIFO, not LRU.

## 2.1.0

### Minor Changes

- [`cda5130`](https://github.com/xsqu1znt/vimcord/commit/cda51306fcac5d8ab24c3480baf676703dd0125b) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Add `withMongoose(options, fn)` for scripts and jobs that run without a bot. Schemas, `transaction()`, `useTransaction()`, and cache invalidation use its connection inside `fn`, and it always disconnects and clears schema caches afterwards.
  
  Add `@vimcord/plugin-mongoose/testing` with `createTestDatabase()`. It starts an in-memory replica set (install `mongodb-memory-server-core`, now an optional peer dependency) or uses a given `uri`, and creates every imported schema's collection and indexes. Schemas and transactions work on `db.plugin` with no bot. Pass `db.plugin` to `createTestBot` to share its connection and run migrations on login. `db.reset()` empties every collection, including `_migrations`, so migrations run again on the next login.
  
  Also in this release:
  
  - `defineMigration(id, run, { timing: "afterLogin" })` runs a migration once the client is ready, with `client.user` set and typed. The default, `"beforeLogin"`, runs where migrations ran before.
  - `maxRetries` on `MongooseOptions` sets how many times the initial connection retries (default `3`, and `0` fails at once).
  - `install()` reuses a connection that is already open, and `uninstall()` only closes a connection it opened.
  - Builders and transactions throw a clear error when two different MongoDB connections are active. Without a client or a `withMongoose` connection, the error is now "No MongoDB connection" instead of "Vimcord client does not exist".
  - Compiled models are cached per connection. Schema caches clear when the plugin uninstalls, not when the client emits `destroy`.
  - Requires `vimcord` 5.1.0 or later.

## 2.0.0

### Major Changes

- [#53](https://github.com/xsqu1znt/vimcord/pull/53) [`8bf21c0`](https://github.com/xsqu1znt/vimcord/commit/8bf21c042bfc8944acfee37102eac42c84d10bae) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Release `@vimcord/plugin-mongoose` v2 for Vimcord v5: an ESM-only major rewrite of the plugin lifecycle, schema builder, caching, transactions, and migrations.
  
  - **Packaging & requirements**: ship ESM-only builds, require Node.js `>=20.19.0`, and require `vimcord` `^5.0.0` as a peer dependency.
  - **Connection & migrations**: `MongoosePlugin` now owns the connection lifecycle through `login()`/`destroy()` (removing public `connect()`, `disconnect()`, and `runMigrations()`), defaults `serverSelectionTimeoutMS` to 10 seconds and `runValidators` to `true`, and runs multi-runner-safe startup migrations with primary-read claim coordination.
  - **Schemas & queries**: expose `model` lazily so indexes and middleware can be configured first, default reads and returned-document writes to lean, move positional projections on `fetch`/`fetchAll`/`fetchLatest` into `options.projection` with narrowed literal projection types, type cached lean results as readonly, accept aggregation pipelines in `updateAll`/`updateOne` without extra options ([#51](https://github.com/xsqu1znt/vimcord/pull/51)), throw `DocumentNotFoundError` on required misses, replace `.unique()` with `.createUnique()`, and remove `.paginate()`/`.paginateCursor()`.
  - **Caching**: type `cache.key` against schema paths, cache `exists()`, invalidate targeted keys on creates, deletes, updates, and transactions, and clear caches on client destroy.
  - **Transactions & exports**: replace schema/plugin session wrappers and `tryTransaction` with top-level `transaction(fn, options?)` and `useTransaction(fn, options?)` with automatic session inheritance, export `MongoosePluginError`, and remove `PLUGIN_NAME`/`PLUGIN_DESCRIPTION`/`PLUGIN_VERSION` constants.
  
  See the [v5 migration guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/vimcord/docs/migration/v5.md) and [Mongoose plugin guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/plugins/mongoose/docs/mongoose.md).

## 1.4.2

### Patch Changes

- [#46](https://github.com/xsqu1znt/vimcord/pull/46) [`589148d`](https://github.com/xsqu1znt/vimcord/commit/589148d1d5872c6d9f611e443a1ca00c2c5e05fb) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Allow aggregation pipelines in the `updateAll()` update argument while preserving its `mongo.UpdateResult` return type.

- [#50](https://github.com/xsqu1znt/vimcord/pull/50) [`7fc6314`](https://github.com/xsqu1znt/vimcord/commit/7fc63148656e0267d1da3f9f8a69cf982ed19ce8) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Keyed updates keep unrelated cache entries ([#47](https://github.com/xsqu1znt/vimcord/pull/47)). `update()`, `upsert()`, `updateOne()` and `updateAll()` now invalidate only the pinned cache key when the update leaves that path untouched, so frequent writes to one document no longer evict cached reads for others. Key changes, overlapping paths, `$rename` destinations, collations and document-replacing pipelines still clear the whole cache.

## 1.4.1

### Patch Changes

- [#44](https://github.com/xsqu1znt/vimcord/pull/44) [`3a61404`](https://github.com/xsqu1znt/vimcord/commit/3a614047ea18a6c57214292c24c863fe495f92ca) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Include configured timestamp fields in hydrated documents and `create().toObject()` return types, preserving default names and disabled timestamp settings. Respect explicit `_id` exclusion in `update()` and `upsert()` projections and infer its absence for literal object projections in lean and hydrated results.

    Add `TransactionAbort`, `abort()`, `tryTransaction()`, and `TransactionResult<T>` so expected transaction failures return a typed result after rollback. Unexpected errors rethrow unless a fallback message is supplied, in which case the original error is logged.

## 1.4.0

### Minor Changes

- 79df347: Add typed dotted schema paths to `MongoSchemaBuilder.distinct()`. Nested object and array paths now infer their distinct value types, so `distinct("asset.imageUrl")` returns `string[]` for a string field while invalid paths remain type errors.

## 1.3.0

### Minor Changes

- ea84877: Add prefix subcommands with aliases, descriptions, remaining-argument contexts and parent command hooks.

    Add isDuplicateKeyError for driver and plain duplicate-key errors, plus instance-scoped run-once migrations with atomic claims, ordered execution and failure retries.

## 1.2.1

### Patch Changes

- f836146: Allow vimcord v4 as a peer dependency while preserving v3 compatibility.

## 1.2.0

### Minor Changes

- b8142cb: Reduce component and modal listener fan-out with shared indexed routing, preserve collector lifecycle behavior, and avoid retaining paginator interaction history. Reduce prepared-page navigation calls, registration work, empty module pipeline work, timestamp formatting costs, and embed substitution work.

    Improve Mongoose cache eviction, expiry, query eligibility, and invalidation of pending reads. Add cursor pagination, bulk insertion, update-only writes, and index-backed unique creation while preserving existing APIs.

## 1.1.0

### Minor Changes

- e96cdfe: `MongoSchemaBuilder.update()` now accepts aggregation update pipelines and a `returnDocument` option (`"before"` or `"after"`, default `"after"`). Pipelines enable Mongoose's `updatePipeline` option automatically. The result type is nullable unless the call is an upsert that returns `"after"`, so `{ upsert: true, returnDocument: "before" }` returns `null` when it inserted.

## 1.0.3

### Patch Changes

- 11426a7: Publish the plugins with vimcord as a peer dependency so consumers use one vimcord version.

## 1.0.2

### Patch Changes

- Updated dependencies [753c288]
    - vimcord@3.1.0

## 1.0.1

### Patch Changes

- 25cdf2a: Fix `InferDoc`, `InferHydratedDoc`, and `CreateDocument` failing to compile: a type name collision with the internal document type used by `create()`, and a missing `CreateDocInput` reference.

## 1.0.0

### Major Changes

- c4f56fc: ### Breaking

    - `MongoSchemaBuilder` inference now derives document types from the schema definition. The builder includes `_id` and schema timestamps, supports `leanByDefault`, and has the new `MongoSchemaBuilder<Def, Opts>` type signature.
    - A failed initial MongoDB connection throws during install by default. Set `requireConnection` to `false` to keep the old behavior.
    - Removed `MongoSchemaBuilder.extend()`. Use plain functions, or `Object.assign` when you want method syntax on the schema object.
    - Removed the plugin's `connectionRefresh` option and `MongooseConnectionRefreshOptions`. Mongoose and the MongoDB driver reconnect on their own.
    - Removed automatic ObjectId normalization from query filters. Mongoose now casts filters directly from the schema.
    - Now depends on `vimcord` instead of `@vimcord/core`, which is merged into it.

    ### Added
    - MongoDB disconnect and reconnect logging.
    - `connectOptions` for MongoDB connect settings, and a single-document `create` overload.
    - An opt-in per-schema read cache with request coalescing.
    - Implicit session propagation inside `useSession` and `useTransaction`, plus a `paginate` helper.

    ### Changed
    - `useSession` returns its callback's value.

    ### Fixed
    - Restored support for `autoIndex: false`, which a hardcoded connect option silently overrode.
    - `fetchLatest` preserves a caller's `sort`, and throws without an explicit sort when no `createdAt` path exists.

### Patch Changes

- Updated dependencies [c4f56fc]
    - vimcord@3.0.0
