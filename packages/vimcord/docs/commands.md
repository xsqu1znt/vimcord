# Commands

Default-export a command module from each file under the [client's](client.md#module-directories) configured directories. `login()` wires up routing and application command sync.

## Slash commands

```ts
import { SlashCommandModule } from "vimcord";

export default new SlashCommandModule({
    builder: b =>
        b
            .setName("search")
            .setDescription("Finds a saved item.")
            .addStringOption(o => o.setName("query").setDescription("Item name").setAutocomplete(true)),
    deferReply: "ephemeral",
    autocomplete({ focused }) {
        return ["Guide", "Rules"]
            .filter(n => n.toLowerCase().startsWith(String(focused.value).toLowerCase()))
            .map(n => ({ name: n, value: n }));
    },
    async execute({ interaction, user }) {
        await interaction.editReply(`Searching for ${interaction.options.getString("query")} for ${user.username}`);
    }
});
```

- `builder` takes a Discord.js `SlashCommandBuilder` or a callback receiving a fresh one.
- `deferReply` accepts `false` (default), `true`, or `"ephemeral"`, running after gates and right before `execute`.
- `autocomplete` receives `{ client, interaction, focused }` and may return up to 25 choices or call `interaction.respond()` directly.

For routed subcommands, pass a `subcommands` record keyed by `name` or `group:name`. A non-empty `subcommands` record must match the builder's subcommand paths exactly (missing or undeclared entries throw at construction). Without `subcommands`, `execute` handles every subcommand. Each subcommand entry supports `execute`, restrictions, `deferReply` (overrides parent, including `false`), and `autocomplete` (overrides parent).

```ts
import { SlashCommandModule } from "vimcord";

export default new SlashCommandModule({
    builder: b =>
        b
            .setName("notes")
            .setDescription("Manages notes.")
            .addSubcommand(s => s.setName("list").setDescription("Lists your notes.")),
    subcommands: {
        list: {
            async execute({ interaction }) {
                await interaction.reply("No notes yet.");
            }
        }
    }
});
```

## Prefix commands

Enable `GatewayIntentBits.GuildMessages` and `GatewayIntentBits.MessageContent`, and set `prefix` (or `allowMention`) on the client. Returning `null` from a prefix function ignores the message.

```ts
import { PrefixCommandModule } from "vimcord";

export default new PrefixCommandModule({
    name: "echo",
    aliases: ["say"],
    description: "Repeats your text.",
    async execute({ message, content, args, user, prefix, trigger }) {
        if (!args.length) {
            await message.reply(`Usage: ${prefix}${trigger} text`);
            return;
        }
        await message.reply({ content: `${user.username}: ${content}`, allowedMentions: { parse: [] } });
    }
});
```

- Context provides `{ client, user, message, prefix, trigger, subcommand, content, args, lowerArgs }`.
- `content` is the text after the command and matched subcommand. `args` (whitespace-split) and `lowerArgs` compute lazily on first read. For custom delimiters, split `content` directly (for example `content.split("|")`).
- `subcommands` maps canonical names to `{ aliases?, description?, execute, ...restrictions }`. Parent restrictions run before subcommand restrictions; a subcommand's `allowBots` overrides the parent's. If no subcommand matches, `execute` runs as fallback; otherwise `onBlocked` receives `unknownRoute`.

## Context menus

```ts
// quote.mctx.ts
import { MessageContextCommandModule } from "vimcord";

export default new MessageContextCommandModule({
    builder: b => b.setName("Quote message"),
    async execute({ interaction }) {
        await interaction.reply({
            content: interaction.targetMessage.content || "This message has no text.",
            flags: "Ephemeral",
            allowedMentions: { parse: [] }
        });
    }
});
```

```ts
// user-id.uctx.ts
import { UserContextCommandModule } from "vimcord";

export default new UserContextCommandModule({
    builder: b => b.setName("User ID"),
    async execute({ interaction }) {
        await interaction.reply({ content: interaction.targetUser.id, flags: "Ephemeral" });
    }
});
```

Do not call `builder.setType(...)`; the module sets it automatically. Context commands support the same deferral, registration, restrictions, metadata, and hooks as slash commands.

## Shared options

| Option | Meaning | Default |
| --- | --- | --- |
| `id` | Stable module ID | Generated human-readable ID |
| `enabled` | Allow invocation | `true` |
| `requiresReady` | Wait for client readiness | `true` |
| `environment` | `"development"`, `"production"`, or `"both"` | `"both"` |
| `metadata` | `categories`, `tags`, `emoji`, `examples`, `hidden`, or augmented fields | `{}` (`hidden: false`) |
| `singleInvocation` | `true` (command + user) or `{ key: ctx => string }` to skip process-local overlaps | `false` |
| `hooks` | Local `before`, `onBlocked`, `onError` | None |
| `registration.global` | Sync as a global app command | `true` (`false` when `guilds` is set) |
| `registration.guilds` | Guilds to sync this app command to | None |

To annotate a handler declared outside its module, use `SlashCommandContext`, `PrefixCommandContext`, `MessageContextCommandContext`, or `UserContextCommandContext`, or the guild-narrowed variants (`GuildSlashCommandContext`, etc.) when `guildOnly: true`.

## Permissions

```ts
import { PermissionFlagsBits } from "discord.js";
import { PrefixCommandModule } from "vimcord";

export default new PrefixCommandModule({
    name: "audit",
    guildOnly: true,
    botPermissions: [PermissionFlagsBits.SendMessages],
    access: { permissions: [PermissionFlagsBits.ManageGuild], staff: true },
    async execute({ message }) {
        await message.reply(`Auditing ${message.guild.name}`);
    }
});
```

| Restriction | Rule | Default |
| --- | --- | --- |
| `guildOnly` | Require a guild; narrows context and defaults slash/context builders to `InteractionContextType.Guild` | `false` |
| `botPermissions` | Bot must hold all listed permissions in the invoking channel | None |
| `allowBots` | Allow other bots to run the command | `false` |
| `access.permissions` | User holds all listed channel permissions | None |
| `access.users` | User matches a configured user | None |
| `access.roles` | User holds any listed role in the invoking guild or configured staff guild | None |
| `access.guildOwner` | User owns the invoking guild | `false` |
| `access.staff` | User is configured bot staff | `false` |

- Hard restrictions (`guildOnly`, `allowBots`, `botPermissions`) must all pass. Any single matching `access` grant permits access; omitting `access` (or leaving it empty) allows everyone past hard restrictions.
- Unrecognized keys in `access` log a warning at construction and are ignored at runtime.
- Builder contexts set explicitly on a slash/context builder take precedence over `guildOnly: true`.
- `testCommandPermissions(ctx, restrictions)` runs the same check manually. Failed results (and `permission` blocks) discriminate on `reason: MissingPermissionReason`: `MissingUserPermissions` carries `missingUserPermissions`, `MissingBotPermissions` carries `missingBotPermissions`, and `MissingRole` carries `missingRoles`.

## Hooks

Set global hooks on the client's `hooks` option and per-command hooks on each module. Top-level hooks cover every command kind (`client`, `user`, `module`, narrowed via `"interaction" in ctx` or `"message" in ctx`); `prefix`, `slash`, and `context` scope to one kind.

```ts
import type { GlobalCommandHooks } from "vimcord";

const hooks: GlobalCommandHooks = {
    before: async ({ user }) => !user.bot,
    onError({ client }, error) {
        client.logger.error("Command failed", error);
    },
    prefix: {
        async onBlocked({ message }, block) {
            if (block.kind === "running") return;
            await message.reply(block.kind === "unknownRoute" ? "Unknown subcommand." : "You cannot run that here.");
        }
    }
};
```

- `before` chains top-level -> kind -> module; every hook must return `true`. Reply inside `before` if you deny access there.
- `onBlocked(ctx, block)` and `onError(ctx, error)` pick the most specific hook defined (module -> kind -> top-level), falling back to default replies.
- `block.kind` is `"environment"`, `"permission"`, `"running"`, or `"unknownRoute"` (carries `path`). Blocks never go to `onError`.
- Execution order: enabled/readiness -> environment -> parent restrictions -> route & subcommand restrictions -> `before` gates -> `singleInvocation` lock -> `deferReply` -> `execute`.

## Default replies

When no `onBlocked` or `onError` hook handles an invocation, commands reply using `client` option `ux.command`. Set any key to `null` to stay silent (interactions still get a built-in ephemeral message for `environment` and `running` so Discord never times out). Bot invokers never receive block replies.

```ts
const client = new Vimcord({
    intents,
    ux: { command: { noAccess: "Staff only.", running: "Still working on your last one." } }
});
```

| Key | Trigger | Default |
| --- | --- | --- |
| `command.noAccess` | No `access` grant matched | `"You don't have permission to use this command."` |
| `command.botMissingPermissions` | Bot lacks `botPermissions` | `"I'm missing permissions needed to run this command."` |
| `command.notInGuild` | `guildOnly` or guild-only grant used outside a guild | `"This command can only be used in a server."` |
| `command.unknownSubcommand` | `unknownRoute` (`$PATH` interpolates the unmatched path) | `"Subcommand '$PATH' was not found."` |
| `command.environment` | `environment` excludes current mode | `null` (interactions: `"This command isn't available right now."`) |
| `command.running` | `singleInvocation` skipped an overlap | `null` (interactions: `"You're already running this command."`) |
| `command.error` | Handler, gate, or deferral threw (error is still logged) | `"Something went wrong while running this command."` |
