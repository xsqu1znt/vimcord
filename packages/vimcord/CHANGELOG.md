# vimcord

## 5.2.0

### Minor Changes

- [#67](https://github.com/xsqu1znt/vimcord/pull/67) [`c813d63`](https://github.com/xsqu1znt/vimcord/commit/c813d636e1533f211c3c6348ad90598a7117e158) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Upgraded `discord.js` peer and dev dependencies to `^14.29.0` and added typed support for the new Discord Components V2 and modal components:
  
  - `BetterModal.addColorPicker()` adds a `ColorPicker` inside a `Label`, returning `number` in `result.fields` when required (the default) and `number | null` when `required: false`.
  - `BetterContainer.addSection()` now accepts `overflowMenu` accessories (`OverflowMenuBuilder` or plain data) and sized thumbnails (`ThumbnailBuilder`, `{ url, size?, description?, spoiler? }`, or `APIThumbnailComponent` with `ThumbnailSize`).
  - `BetterContainer.addRow()` now allows `OverflowMenuBuilder` alongside `ButtonBuilder` (chunked into rows of 5) while continuing to reject mixing them with select menus.
  - `BetterContainer.addCollapsible()` adds `Collapsible` components from ergonomic `{ label, description?, expanded?, content }` items, `CollapsibleItemBuilder` / `APICollapsibleItem`, or `CollapsibleBuilder`s directly.
  - Collector resolution (`disable` and `clear`) now recursively handles `OverflowMenu` (`MenuActionItem` items) and `Collapsible` trees, and `vimcord/testing` supports clicking `MenuActionItem`s and submitting `ColorPicker` modal fields.

## 5.1.5

### Patch Changes

- [#65](https://github.com/xsqu1znt/vimcord/pull/65) [`a35645d`](https://github.com/xsqu1znt/vimcord/commit/a35645d8fa135ac80dc034c86788045014e9e244) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - With `ux.prompt.highlightSelectedButton` on, a pressed confirm or reject button styled `ButtonStyle.Secondary` now turns green or red. It used to stay gray and look the same as the dimmed button next to it. Buttons in any other style keep their own color.

## 5.1.4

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

## 5.1.3

### Patch Changes

- [#61](https://github.com/xsqu1znt/vimcord/pull/61) [`e5f27ba`](https://github.com/xsqu1znt/vimcord/commit/e5f27ba449af935fc00c0e0e822a96f1c128197f) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Clone raw message, interaction, channel, and member payloads before passing them to discord.js gateway handlers in `vimcord/testing`, preventing circular references when clicking and editing messages that mention guild members.

## 5.1.2

### Patch Changes

- [#59](https://github.com/xsqu1znt/vimcord/pull/59) [`56a1b88`](https://github.com/xsqu1znt/vimcord/commit/56a1b884a4d3d9ac580207f1cc6f0ea07f36c398) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Fix `vimcord/testing` crashing with circular JSON when bot messages mention guild members (clone raw payloads before passing to discord.js gateway handlers), and yield one macrotask in `MessageQueue.next()` when a reply was queued before `reply()` was called so collectors attach before immediate clicks.

## 5.1.1

### Patch Changes

- [#57](https://github.com/xsqu1znt/vimcord/pull/57) [`d58b603`](https://github.com/xsqu1znt/vimcord/commit/d58b6033dca68110e13c6a30f2cd596c938683e6) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Fix `user.displayAvatarURL()` crashing on readable non-numeric user IDs in `vimcord/testing` by giving non-numeric test users a default synthetic avatar, and add DM channel emulation (`POST /users/@me/channels`) so `user.send()` works in tests.

## 5.1.0

### Minor Changes

- [`cda5130`](https://github.com/xsqu1znt/vimcord/commit/cda51306fcac5d8ab24c3480baf676703dd0125b) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Add `vimcord/testing`, a headless toolkit that logs a real client in to an in-memory Discord. `createTestBot({ modules, plugins, prefix })` returns test users who `send` messages, `click` components, `submit` modals, and run slash and context `command`s through real routing. Each action returns a turn whose `done` settles when every handler it started has finished, and rejects with the first error, even one `onError` handled. An unhandled `send` rejects with `NoHandlerError`. `bot.requests`, `bot.intercept`, and `bot.until` inspect, delay, fail, or answer the bot's REST requests. See `docs/testing.md`.
  
  Also in this release:
  
  - Plugins get an `onReady(context)` hook. It runs once the client is ready (`client.user` is set), before command listeners attach. If it throws, login disconnects, unloads modules and plugins, and rejects.
  - `login()` now resolves after the client is ready and every `onReady` hook has run, and command listeners attach only then. Code that mocks the gateway's `login` must emit `clientReady` for `login()` to resolve.
  - `client.destroy()` ends every collector, paginator, and prompt with end reason `"clientDestroy"`. Their idle timers no longer outlive the client, and their `onResolve` cleanup skips the message edit.
  - `Logger` and `client.logger` take a `silent` option and a `setSilent()` method that drop all output.

## 5.0.0

### Major Changes

- [#53](https://github.com/xsqu1znt/vimcord/pull/53) [`8bf21c0`](https://github.com/xsqu1znt/vimcord/commit/8bf21c042bfc8944acfee37102eac42c84d10bae) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Release Vimcord v5: an ESM-only major rewrite that simplifies client setup, command modules, UX helpers, and public exports.
  
  - **Packaging & requirements**: ship ESM-only builds, require Node.js `>=20.19.0`, and move `discord.js` to a peer dependency (`^14.26.4`).
  - **Client & startup**: flatten client, app, staff, UX, CLI, plugin, and module options directly onto `new Vimcord(...)` and run startup through `login()` (`configure()`, `use()`, `plugins.load()`, `modules.load()`, and `commands.mount()` are removed). Unify `fetchGuild` and `fetchUser` onto `Vimcord` and streamline command dispatch ([#52](https://github.com/xsqu1znt/vimcord/pull/52)).
  - **Commands, permissions & hooks**: flatten `access` rules and command hooks, simplify staff role grants, rename `metadata.category` to `metadata.categories` and `customId` to `id`, add default command replies via `ux.command`, update `MissingPermissionReason` values and `onError(ctx, error)`, and warn on unrecognized `access` keys.
  - **Module registration**: require explicit `suffix` per per-type directory entry (or `null` for all `.ts`/`.js` files), support a root directory string with conventional suffixes, and remove `AbstractModuleImporter`.
  - **UX helpers**: remove embed and status token substitution, rename `sendMethod` to `method`, infer participant permissions from the bot's message, default `onResolve` to `"disable"` across collectors, prompts, and paginators, type `BetterModal` fields through the builder chain, simplify `BetterContainer` and `BetterCollector`, and flatten `promptMessage` options.
  - **CLI & exports**: support custom CLI commands, animate loaders only on TTY output, and trim root exports to the application API.
  
  See the [v5 migration guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/vimcord/docs/migration/v5.md) for the full upgrade mapping from v4.

## 4.5.1

### Patch Changes

- [#50](https://github.com/xsqu1znt/vimcord/pull/50) [`7fc6314`](https://github.com/xsqu1znt/vimcord/commit/7fc63148656e0267d1da3f9f8a69cf982ed19ce8) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Paginator navigation no longer times out on slow pages ([#49](https://github.com/xsqu1znt/vimcord/pull/49)). Arrow buttons, chapter selection and jump-modal submissions acknowledge the interaction with `deferUpdate()` before preparing the next page or attachment, then edit the existing message.

## 4.5.0

### Minor Changes

- 91c6ef4: Page loaders receive a `setPageCount(count)` context so a paginator can follow data that changes while it's open. When the requested page no longer exists, the new last page loads instead of an empty one.

### Patch Changes

- 91c6ef4: `BetterModal` now enforces Discord's limit of 5 top-level components instead of 25.

## 4.4.0

### Minor Changes

- e3bf173: Add `BetterCollector.resetTimer()` to renew its configured idle or timeout window after modal submissions and result updates.

## 4.3.0

### Minor Changes

- ea84877: Add prefix subcommands with aliases, descriptions, remaining-argument contexts and parent command hooks.

    Add isDuplicateKeyError for driver and plain duplicate-key errors, plus instance-scoped run-once migrations with atomic claims, ordered execution and failure retries.

## 4.2.0

### Minor Changes

- 762ef4c: Add `Paginator`'s `chapterSelectPosition` option. Set it to `"beforeComponents"` to place the chapter select above caller-supplied action rows while preserving their grouping and leaving built-in navigation below them. The default `"afterComponents"` preserves existing ordering. Navigation, refresh, chapter replacement, and timeout cleanup retain the selected layout.

## 4.1.0

### Minor Changes

- a5852f3: Accept any MessageComponentInteraction in send helpers. Resolve prompts, collectors and paginators through the sending interaction webhook so ephemeral messages can be edited and deleted. BetterCollector accepts an interaction option for cleanup. Add Paginator.replaceChapters to re-render rebuilt chapters while preserving the selected chapter and page.

## 4.0.0

### Major Changes

- f836146: Unify prompt, collector, and paginator resolution under `onResolve`, using the existing `ResolveAction` enum or an awaited callback returning `{ action, ...messageEditOptions }`. Apply final content and component cleanup in one message edit, preserve selected prompt button highlighting, and return the updated prompt message after the edit completes. Resolution callbacks run once; failed edits never rerun application side effects.

    Breaking: replace prompt `onConfirm`, `onReject`, `onCustom`, and `onTimeout` with `onResolve` and branch on its `status` (`confirmed`, `rejected`, `custom`, or `timeout`). Rename paginator `onTimeout`, including its global default, to `onResolve`. Collector callbacks receive `message`, `reason`, and `collected`; paginator callbacks receive `message` and `reason` after pending navigation finishes. Fixed actions and existing defaults remain available. Prompt resolution errors now propagate; collector and paginator resolution errors are logged.

## 3.2.0

### Minor Changes

- 1aa7b90: Add `globals.app.commandLogging` to select delivery, pre-execute, execute, and total command timings in display order. Usage logs now default to execute-only timing and omit guild IDs. Execute timing excludes automatic deferral and includes awaited prompts. `false` or an empty array disables logging by default; explicit per-command `metadata.logUsage: true` opts back in with execute timing, while `false` always suppresses that command.

### Patch Changes

- b8142cb: Reduce component and modal listener fan-out with shared indexed routing, preserve collector lifecycle behavior, and avoid retaining paginator interaction history. Reduce prepared-page navigation calls, registration work, empty module pipeline work, timestamp formatting costs, and embed substitution work.

    Improve Mongoose cache eviction, expiry, query eligibility, and invalidation of pending reads. Add cursor pagination, bulk insertion, update-only writes, and index-backed unique creation while preserving existing APIs.

## 3.1.2

### Patch Changes

- a0e5ffa: Preserve allowed mentions when paginator timeout cleanup edits message components.

## 3.1.1

### Patch Changes

- 41b7428: Selected additional prompt buttons now use Primary when highlighting is enabled. Each additional button can override its selected style.

## 3.1.0

### Minor Changes

- 753c288: Add `resolveOnAdditionalButton` to `promptMessage`, letting an extra button end the prompt like confirm and reject do.

    Turn it on and a press of any button in `additionalButtons` resolves the prompt with `status: "custom"` and `customId` set to the button that was pressed. `onCustom` picks the resolve action, defaulting to `ResolveAction.DeleteMessage` like the other three. With `highlightSelectedButton` on, the pressed button keeps its style and both confirm and reject grey out.

    The flag is off by default, so callers driving extra buttons through `onCollector` keep their current behavior. An additional button using the reserved `prompt:confirm` or `prompt:reject` custom ID now throws at build time.

## 3.0.0

### Major Changes

- c4f56fc: ### Breaking

    - `@vimcord/core` is merged into `vimcord`. There is no separate core package anymore; `vimcord` holds the full implementation.
    - Only one Vimcord client can exist per process. A second constructor call throws, `Vimcord.getInstance()` no longer takes a client ID, and `Vimcord.$instances`, `client.id`, the `customId` option, and `clone()` are gone. The `destroy` lifecycle event now returns the client instead of its ID.
    - Removed the client's `features` and `logger` options, along with `VimcordFeatures`, `maxLoginAttempts`, and `toOptions()`.
    - Removed the client's `connectionRefresh` option and `VimcordConnectionRefreshOptions`. Discord.js handles reconnects.
    - The CLI targets the attached client only. The `clients` and `use` commands, `CLICommandContext.clients`, `CLICommand.supportsAllClients`, `CORE_CLI_COMMAND_NAMES`, and `RegisteredCLICommand` are gone, as is the `@vimcord/plugin-multi-instance` package.
    - Plugins can no longer register CLI commands. `VimcordPluginContext.cli` is gone, `health.register` no longer returns a disposer, and `uninstall` is now optional.
    - Command permission options renamed: `userWhitelist` to `users`, `guildOwnerOnly` to `guildOwner`, `botOwnerOnly` to `botOwner`, `botStaffOnly` to `botStaff`. `MissingPermissionReason.UserNotWhitelisted` is now `UserNotAllowed`.
    - Permission checks run in two stages. `guildOnly`, `guildWhitelist`, `guildBlacklist`, `userBlacklist`, `roleBlacklist`, `client`, and `allowBots` are hard restrictions that all must pass. `user`, `users`, `roles`, `guildOwner`, `botOwner`, and `botStaff` are additive grants where any one allows the command. A command with no grants is open to anyone who passes the restrictions.
    - `globals.staff.bypassers` is now `globals.staff.bypassesStaff`, and it grants access only to commands that set `botStaff: true` instead of skipping every permission check.
    - Removed the `onUsedWhenDisabled` command hook and the `categoryEmoji` command metadata field.
    - Event modules no longer accept `priority`.
    - Paginator rewrite:
        - Navigation layout and Jump are explicit. `dynamic`, `uxConfig.paginator.longThreshold`, and `uxConfig.paginator.jumpableThreshold` are gone; pass `jump: true` to show the Jump control.
        - `PaginationTimeout` is replaced by the shared `ResolveAction` enum.
        - `beforePageChange`, `pageChange`, and the per-direction events collapse into one `paginate` event carrying `previous`, `destination`, `action`, and `page`.
        - Custom component handlers move from `on()` to `onComponent()`, so a custom ID is never read as an event name.
        - `addChapter` takes an array of pages only. An inner array is one page with several embeds, and files move into the page payload they belong to.
        - `chapters[i].pages` and `chapters[i].files` are replaced by `chapters[i].source`.
        - `beforeChapterChange` and `hydrateChapter` are replaced by `addLazyChapter`, `addPageLoader`, and `reloadChapter`.
        - A paginator cannot mix ordinary pages and Components V2 containers. Static mixtures fail before send, invalid lazy results fail before edit.
    - Prompt results report `status` (`"confirmed"`, `"rejected"`, `"timeout"`, plus `"invalid"` for modals) instead of the `confirmed`, `rejected`, `answered`, and `submitted` booleans.
    - Modal submit results take a component type: `getField("subject", ComponentType.TextInput, true)` instead of a type argument and getter name. Deferral methods moved to `result.interaction`.
    - Collector listeners always run in order. `CollectorMode`, parallel execution, `uxConfig.collector.mode`, and the per-listener `finally` option are gone.

    ### Added
    - Slash command autocomplete, per command and per route, with `SlashCommandAutocompleteHandler` and `SlashCommandAutocompleteContext`. Handlers run outside the module pipeline, so no permissions or hooks apply.
    - Route-level `conditions`, `permissions`, and `deferReply` on slash routes. They run after the command's own checks pass, and a route's `deferReply` overrides the command setting.
    - `singleInvocation` on modules, which skips a new invocation while a matching one is still running, plus the `onAlreadyRunning` hook. Commands accept `true` to key on module and user. The guard is in-memory and covers one process.
    - Prefix dispatch through a bot mention with `DispatchMessageOptions.allowMention`.
    - `metadata.logUsage` to turn off usage logging for a command.
    - Paginator lazy loading: `addLazyChapter` caches a chapter once, `addPageLoader` fetches one page per navigation, and `onLoading` supplies a placeholder. A failed reload keeps the previous chapter.
    - `uxConfig.paginator.messages` for the `loadFailed`, `expired`, and `chapterChanged` responses. All default to `null`, which acknowledges silently.

    ### Changed
    - Permission checks use the member's permissions in the invoking channel rather than guild-wide permissions.
    - Concurrent staff role lookups for the same user share one in-flight request.
    - Guild command sync runs under a concurrency limit, and per-guild payloads only include commands that target that guild.
    - Application command diffing moved to `applicationCommandData.ts` and normalizes payloads per scope, so global and guild commands compare against Discord's own defaults.
    - Embeds resolve a random color pool and `timestamp: true` once at serialization instead of once per setter call.
    - `BetterContainer.clone()` deep copies components, so mutating the clone no longer touches the original.

    ### Fixed
    - `awaitReady` gives each caller its own timeout and removes its listener after settling.
    - `destroy()` runs every cleanup step, collects failures, and throws an `AggregateError` instead of stopping at the first one.
    - Status updates apply in order. A stale in-flight profile or activity update can no longer overwrite a newer `set()` or `clear()`.
    - `once` event handlers unregister before running, so a reentrant emit can't fire them twice. Registering or unregistering a handler no longer remounts the underlying listener.
    - Command dispatch no longer swallows thrown errors, and failed executions are logged on `ModuleRunResult`.
    - `ModuleManager.load`/`unload` mount and clear events instead of re-registering everything.
    - Plugins are unloaded when login fails after they installed.
