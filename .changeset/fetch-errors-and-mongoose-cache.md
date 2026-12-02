---
"vimcord": patch
"@vimcord/plugin-mongoose": patch
---

**vimcord**

- `client.fetchGuild`, `client.fetchUser`, `fetchMember`, and `fetchRole` now return `null` only for empty input or a lookup Discord rejects as unknown (`UnknownGuild`/`MissingAccess`, `UnknownUser`, `UnknownMember`/`UnknownUser`, `UnknownRole`). Rate limits, outages, and other errors are thrown instead of reading as "not found".
- `getStaffGuildRoleIds` remembers a staff guild miss only when Discord reports the member or user as unknown. A transient error returns `[]` for that call without caching the miss, so a real staff member is no longer locked out for a minute after a blip.
- `isBotStaff` accepts a `GuildMember` as well as a user ID. A member of the staff guild is checked against its cached roles with no REST fetch.

**@vimcord/plugin-mongoose**

- `fetch()` and `exists()` on a cached schema serve simple projections (all-include or all-exclude `0`/`1`/`true`/`false` flags over top-level fields, no `select: false` paths) from the cached document. A projected miss loads the whole document and shares the request with concurrent full reads; a hit returns a fresh frozen pick or omit. Other projections still query MongoDB.
- Added `fetchAndDelete(filter, options?)`: an atomic find-and-delete returning the lean, projected document or `null`, with `sort`, `projection`, `collation`, and automatic transaction session. An unpinned filter clears only the deleted document's cache key.
- The plugin now initializes every imported schema's model on install, after connecting, so an index build failure fails startup. `withMongoose` and `createTestDatabase` do the same. Opt out with `initModels: false`; schemas imported later still compile on first use.
- Documented that `cache.maxEntries` eviction is FIFO, not LRU.
