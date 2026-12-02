---
"@vimcord/plugin-mongoose": major
---

Release `@vimcord/plugin-mongoose` v2 for Vimcord v5: an ESM-only major rewrite of the plugin lifecycle, schema builder, caching, transactions, and migrations.

- **Packaging & requirements**: ship ESM-only builds, require Node.js `>=20.19.0`, and require `vimcord` `^5.0.0` as a peer dependency.
- **Connection & migrations**: `MongoosePlugin` now owns the connection lifecycle through `login()`/`destroy()` (removing public `connect()`, `disconnect()`, and `runMigrations()`), defaults `serverSelectionTimeoutMS` to 10 seconds and `runValidators` to `true`, and runs multi-runner-safe startup migrations with primary-read claim coordination.
- **Schemas & queries**: expose `model` lazily so indexes and middleware can be configured first, default reads and returned-document writes to lean, move positional projections on `fetch`/`fetchAll`/`fetchLatest` into `options.projection` with narrowed literal projection types, type cached lean results as readonly, accept aggregation pipelines in `updateAll`/`updateOne` without extra options ([#51](https://github.com/xsqu1znt/vimcord/pull/51)), throw `DocumentNotFoundError` on required misses, replace `.unique()` with `.createUnique()`, and remove `.paginate()`/`.paginateCursor()`.
- **Caching**: type `cache.key` against schema paths, cache `exists()`, invalidate targeted keys on creates, deletes, updates, and transactions, and clear caches on client destroy.
- **Transactions & exports**: replace schema/plugin session wrappers and `tryTransaction` with top-level `transaction(fn, options?)` and `useTransaction(fn, options?)` with automatic session inheritance, export `MongoosePluginError`, and remove `PLUGIN_NAME`/`PLUGIN_DESCRIPTION`/`PLUGIN_VERSION` constants.

See the [v5 migration guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/vimcord/docs/migration/v5.md) and [Mongoose plugin guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/plugins/mongoose/docs/mongoose.md).
