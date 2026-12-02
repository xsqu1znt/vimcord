---
"vimcord": major
---

Release Vimcord v5: an ESM-only major rewrite that simplifies client setup, command modules, UX helpers, and public exports.

- **Packaging & requirements**: ship ESM-only builds, require Node.js `>=20.19.0`, and move `discord.js` to a peer dependency (`^14.26.4`).
- **Client & startup**: flatten client, app, staff, UX, CLI, plugin, and module options directly onto `new Vimcord(...)` and run startup through `login()` (`configure()`, `use()`, `plugins.load()`, `modules.load()`, and `commands.mount()` are removed). Unify `fetchGuild` and `fetchUser` onto `Vimcord` and streamline command dispatch ([#52](https://github.com/xsqu1znt/vimcord/pull/52)).
- **Commands, permissions & hooks**: flatten `access` rules and command hooks, simplify staff role grants, rename `metadata.category` to `metadata.categories` and `customId` to `id`, add default command replies via `ux.command`, update `MissingPermissionReason` values and `onError(ctx, error)`, and warn on unrecognized `access` keys.
- **Module registration**: require explicit `suffix` per per-type directory entry (or `null` for all `.ts`/`.js` files), support a root directory string with conventional suffixes, and remove `AbstractModuleImporter`.
- **UX helpers**: remove embed and status token substitution, rename `sendMethod` to `method`, infer participant permissions from the bot's message, default `onResolve` to `"disable"` across collectors, prompts, and paginators, type `BetterModal` fields through the builder chain, simplify `BetterContainer` and `BetterCollector`, and flatten `promptMessage` options.
- **CLI & exports**: support custom CLI commands, animate loaders only on TTY output, and trim root exports to the application API.

See the [v5 migration guide](https://github.com/xsqu1znt/vimcord/blob/main/packages/vimcord/docs/migration/v5.md) for the full upgrade mapping from v4.
