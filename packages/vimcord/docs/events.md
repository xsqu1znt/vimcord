# Events

Default-export an `EventModule` from an event directory and `login()` will load and mount it. Discord.js event names and argument tuples are unchanged, except `clientReady` has an empty `args` tuple since `client` is already on the context.

```ts
import { EventModule } from "vimcord";

export default new EventModule({
    name: "ready-log",
    event: "clientReady",
    once: true,
    execute({ client }) {
        client.logger.success(`Ready as ${client.user.tag}`);
    }
});
```

```ts
import { EventModule } from "vimcord";

export default new EventModule({
    event: "guildMemberAdd",
    execute({ client, args: [member] }) {
        client.logger.info(`${member.user.tag} joined ${member.guild.name}`);
    }
});
```

| Option | Meaning | Default |
| --- | --- | --- |
| `event` | Discord.js client event | Required |
| `execute` | Handler receiving `{ client, args }` | Required |
| `name` | Module name in logs and `getByName()` (need not be unique) | The event name |
| `once` | Unregister after running once | `false` |
| `id` | Stable module ID | Generated human-readable ID |
| `enabled` | Allow invocation | `true` |
| `requiresReady` | Wait for client readiness | `false` |
| `environment` | `"development"`, `"production"`, or `"both"` | `"both"` |
| `metadata` | `categories`, `tags`, or augmented fields | `{}` |
| `singleInvocation` | `{ key: ctx => string }` to skip overlapping runs | Disabled |
| `hooks` | Local `before`, `onBlocked`, and `onError` | None |

- Events share the [module hook lifecycle](commands.md#hooks), without global command hooks or command permissions.
- `clientReady` types `client` as `Vimcord<true>`, so `client.user` is guaranteed. Other events type `client` as `Vimcord<boolean>`; check `client.isReady()` before reading ready-only properties.
- Annotate standalone handlers with `EventContext<"guildMemberAdd">` (or any event name).
- Event listeners are unmounted automatically when `client.destroy()` runs.
