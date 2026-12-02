---
"@vimcord/plugin-mongoose": minor
---

Add `withMongoose(options, fn)` for scripts and jobs that run without a bot. Schemas, `transaction()`, `useTransaction()`, and cache invalidation use its connection inside `fn`, and it always disconnects and clears schema caches afterwards.

Add `@vimcord/plugin-mongoose/testing` with `createTestDatabase()`. It starts an in-memory replica set (install `mongodb-memory-server-core`, now an optional peer dependency) or uses a given `uri`, and creates every imported schema's collection and indexes. Schemas and transactions work on `db.plugin` with no bot. Pass `db.plugin` to `createTestBot` to share its connection and run migrations on login. `db.reset()` empties every collection, including `_migrations`, so migrations run again on the next login.

Also in this release:

- `defineMigration(id, run, { timing: "afterLogin" })` runs a migration once the client is ready, with `client.user` set and typed. The default, `"beforeLogin"`, runs where migrations ran before.
- `maxRetries` on `MongooseOptions` sets how many times the initial connection retries (default `3`, and `0` fails at once).
- `install()` reuses a connection that is already open, and `uninstall()` only closes a connection it opened.
- Builders and transactions throw a clear error when two different MongoDB connections are active. Without a client or a `withMongoose` connection, the error is now "No MongoDB connection" instead of "Vimcord client does not exist".
- Compiled models are cached per connection. Schema caches clear when the plugin uninstalls, not when the client emits `destroy`.
- Requires `vimcord` 5.1.0 or later.
