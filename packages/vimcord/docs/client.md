# Client

`Vimcord` extends Discord.js `Client` as a one-per-process singleton. Pass Discord.js `ClientOptions` and Vimcord options flat in the same object. `Vimcord.getInstance()` returns the live client; `destroy()` ends every collector, paginator, and prompt (end reason `"clientDestroy"`), unloads everything, resets UX defaults, and releases the singleton.

```ts
import { ActivityType, GatewayIntentBits } from "discord.js";
import { Vimcord } from "vimcord";
import { DotEnvPlugin } from "@vimcord/plugin-dotenv";

const client = new Vimcord({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    name: "Example Bot",
    plugins: [new DotEnvPlugin()],
    prefix: "!",
    modules: "./",
    ux: { embedColor: "Blue", command: { error: null } }
});

await client.status.set({
    interval: 60_000,
    activity: { type: ActivityType.Watching, name: c => `${c.guilds.cache.size} servers` }
});
await client.login();
```

## Options

| Option | Meaning | Default |
| --- | --- | --- |
| Discord.js options | Intents, partials, caches, and other `ClientOptions` | Discord.js defaults (`intents` required) |
| `name` | Bot name in logs and startup banner | `"Discord Bot"` |
| `version` | Bot version in logs | Working directory `package.json` version, or `"1.0.0"` |
| `devMode` | Uses dev tokens, environment rules, and `embedColorDev` | Process `--dev` flag |
| `verbose` | Enables `debug()` logs | `false` |
| `commandLogging` | Logs delivery, prep, and exec timings per command | `true` |
| `cli` | Attach to the process CLI when initialized | `true` |
| `banner` | Print startup ASCII banner during `login()` | `true` |
| `plugins` | Plugins installed in dependency order | `[]` |
| `modules` | Root directory string or per-type directory map | None |
| `prefix` | `string`, `string[]`, or sync/async `(message) => string \| string[] \| null` | None |
| `allowMention` | Treat a bot mention as a prefix | `false` |
| `syncCommands` | Sync global and guild app commands on ready | `true` |
| `hooks` | Global command hooks (`before`, `onBlocked`, `onError`, plus `prefix`/`slash`/`context`) | None |
| `ux` | Deep-merged UX defaults (see [Embeds](ux/embed.md#global-colors)) | Built-in defaults |
| `staff` | Staff user IDs, role IDs, and staff guild | Empty |

- `login(token?)` installs plugins, resolves `token` (`TOKEN_DEV` in dev mode, else `TOKEN`), runs `onPluginsInstalled`, loads `modules`, connects, waits for ready, runs plugin `onReady` hooks, and then attaches command listeners. It resolves once the client is ready.
- Missing or cyclic plugin dependencies throw in the constructor. Failed plugin or module startup unloads acquired resources and aborts `login()` so it can be retried.
- Settings live flat on the instance (`client.name`, `client.devMode`, `client.verbose`, `client.staff`, `client.hooks`, etc.). Updating `client.devMode` syncs UX colors; updating `client.verbose` updates `client.logger`.
- `await client.awaitReady(timeout = 60_000)` resolves to `true` once ready or `false` on timeout.
- `client.fetchGuild(idOrOptions)` and `client.fetchUser(user)` check cache before hitting Discord. They return `null` only for empty input or a lookup Discord rejects as unknown (`UnknownGuild` or `MissingAccess`, `UnknownUser`); rate limits, outages, and other errors are thrown. The root `fetchMember(guild, member)` and `fetchRole(guild, role)` follow the same rule with `UnknownMember`/`UnknownUser` and `UnknownRole`.

## Command sync

When `syncCommands` is `true`, readiness syncs global commands and then guild commands for guilds named in modules' `registration.guilds` (never every cached guild).

- Unfiltered syncs (startup sync, `push()`, `pushByGuild()`, `/register` without filters) create missing commands, patch changed ones, and delete stale remote commands in that scope.
- Filtered pushes (`--names`, `--category`, `--tag`, or `CommandFilter`) only create and patch; they never delete.
- A failed scope or guild is logged without stopping the bot or other scopes.
- `/unregister` clears an entire scope.

## Module directories

Pass a directory string (`modules: "./"`, relative to the entry file) to scan recursively for conventional suffixes: `.slash`, `.prefix`, `.mctx`, `.uctx`, and `.event`. Missing types are fine in string mode; a missing root directory aborts `login()`.

For custom layouts, pass an object with `slashCommands`, `prefixCommands`, `messageContextCommands`, `userContextCommands`, and `events`. Each entry requires:

- `dir: string | string[]` (relative to the entry file, scanned recursively for `.ts`/`.js`, excluding `.d.ts`)
- `suffix: string | string[] | null`: files not matching a suffix are skipped silently (useful for helper files). `null` imports every `.ts`/`.js` file, and every file must default-export that entry's module class.

In object mode, a missing directory, zero matches, import error, wrong default export, or duplicate module ID aborts `login()`.

## Staff

```ts
import type { StaffOptions } from "vimcord";

const staff: StaffOptions = {
    users: [OWNER_ID, STAFF_ID],
    roles: [STAFF_ROLE_ID],
    guildId: STAFF_GUILD_ID
};
```

| Option | Meaning | Default |
| --- | --- | --- |
| `users` | User IDs granted staff access | `[]` |
| `roles` | Role IDs checked in `guildId` (requires `guildId`) | `[]` |
| `guildId` | Guild used for staff roles and `access.roles` fallbacks | `null` |

`client.isBotStaff(user)` takes a user ID or a `GuildMember`. It checks `staff.users`, then `staff.roles`: a member of the staff guild is read from its cached roles with no fetch; anything else goes through `client.getStaffGuildRoleIds(userId)`, which uses the Discord.js member cache and deduplicates concurrent fetches. That lookup remembers a user Discord reports as not in the staff guild for a minute; a transient Discord error returns `[]` for that call only, so staff checks fail closed without caching the miss. Staff is granted per command via `access: { staff: true }` and does not bypass hard restrictions.

## Status

Call `client.status.set(config)` with a single profile or `{ production?, development? }` (at least one required). Omitting the active environment clears presence. Control rotation with `start()`, `pause()`, and `clear()`.

| Profile option | Meaning | Default |
| --- | --- | --- |
| `activity` | One activity or an array of activities | Required |
| `interval` | Rotation or dynamic-name refresh interval in ms | Apply once |
| `randomize` | Pick a different activity at random on each tick | `false` |

Each activity accepts Discord.js `ActivityOptions` plus `status` (default `"online"`), with `name` as a string or `(client: Vimcord<true>) => string | Promise<string>`. A single static-name activity never rotates. Errors from `name()` are logged and keep the previous presence.

```ts
import { ActivityType } from "discord.js";

await client.status.set({
    production: {
        interval: 60_000,
        activity: { type: ActivityType.Watching, name: c => `${c.guilds.cache.size} servers` }
    },
    development: { activity: { name: "Development" } }
});
```

## Logging

`client.logger` exposes `log`, `info`, `success`, `warn`, `error`, and `debug` (toggled via `setVerbose(boolean)`). Command usage lines only log when the handler actually ran (not on blocks or failed deferrals).

```ts
import { Logger } from "vimcord";

const logger = new Logger({ prefix: "Import", verbose: true });
const loader = logger.loader("Importing records");
loader.update("Importing next batch");
loader.succeed("Import complete");
```

`Logger` options: `{ prefix?: string | null, verbose?: boolean, silent?: boolean, colors?: Partial<ColorScheme> }` (defaults: `null`, `false`, `false`, `DEFAULT_COLORS`). `silent` drops all output, including errors and loaders; toggle it later with `setSilent(boolean)`. `loader(message, { cycle?, interval? })` animates only on TTY stdout and returns `{ update, stop, succeed, fail }` (idempotent completion).

## CLI

Call `setupCLI()` once to listen for slash-prefixed stdin commands (works on promptless hosting consoles). Built-in commands: `/help`, `/version`, `/plugins`, `/modules`, `/ping`, `/stats`, `/guildinfo`, `/userinfo`, `/register`, `/unregister`, `/clear`, `/exit` (`/exit --confirm` destroys the client and stops the CLI).

```ts
import type { CLICommand } from "vimcord";
import { getCLI, hasCLIFlag, setupCLI } from "vimcord";

setupCLI().addCommand({
    name: "reload-config",
    description: "Reloads config from disk.",
    usage: "/reload-config [--force]",
    async execute({ client, logger, args, flags }) {
        if (!client) throw new Error("No client attached");
        await reloadConfig({ force: hasCLIFlag(flags, "force"), file: args[0] });
        logger.line(`Reloaded config for ${client.name}`);
    }
});

const uptime: CLICommand = {
    name: "uptime",
    description: "Displays process uptime.",
    requiresClient: false,
    execute({ logger }) {
        logger.line(`${Math.floor(process.uptime())} seconds`);
    }
};
getCLI()?.addCommand(uptime);
```

| Command option | Meaning | Default |
| --- | --- | --- |
| `name` | Lowercase trigger without leading slash or whitespace | Required |
| `description` | One-line `/help` description | Required |
| `usage` | Usage string shown in `/help <cmd>` | `/${name}` |
| `aliases` | Additional lowercase triggers | `[]` |
| `requiresClient` | Fail if no client is attached | `true` |
| `execute` | Sync/async handler receiving `CLICommandContext` | Required |

- `addCommand()` throws on duplicate names/aliases (including built-ins) and returns the CLI for chaining.
- `CLICommandContext` provides `{ cli, logger, client, args, flags, signal }`. Commands run serially; stopping the CLI aborts `signal`.
- Place positional `args` before `--flags`. Flags consume following non-flag tokens or `--key=value`, support quotes and repeated values, and normalize names to lowercase. Read them with `hasCLIFlag`, `getCLIFlagValue`, and `getCLIFlagValues`. `--client` is reserved and rejected.
- `CLILogger` provides `header`, `line`, `group`, `fields`, `table`, `json`, `commandLoader`, and `failure`. `VimcordCLI` and `CLILogger` are type-only exports; get instances via `setupCLI()`, `getCLI()`, or command context.
