# Writing plugins

Extend `VimcordPlugin` and pass instances in the client's `plugins` option. Dependencies reference other plugins by `name`; missing names and cycles fail at client construction.

```ts
import type { VimcordPluginContext } from "vimcord";
import { VimcordPlugin } from "vimcord";

export class MetricsPlugin extends VimcordPlugin {
    name = "metrics";
    override description = "Reports in-process metrics health.";
    override version = "1.0.0";

    install({ health }: VimcordPluginContext): void {
        health.register({
            id: "metrics",
            label: "Metrics",
            timeout: 1000,
            check: ({ signal }) => ({ status: signal.aborted ? "unavailable" : "healthy" })
        });
    }
}
```

| Member | Purpose | Default |
| --- | --- | --- |
| `name` | Unique plugin ID and dependency key | Required |
| `description`, `version` | Displayed in `/plugins` | Optional |
| `dependencies` | Plugin names that must install first | `[]` |
| `install(context)` | Set up plugin resources; throw to abort login | Required |
| `onPluginsInstalled(context)` | Runs during `login()` after all plugins install and token validation succeeds, before modules/gateway | No-op |
| `onReady(context)` | Runs during `login()` once the client is ready (`client.user` is set), before command listeners attach; throw to disconnect and abort login | No-op |
| `uninstall()` | Clean up resources on `destroy()` or failed login | No-op |

- `login()` runs: `install` for each plugin, `onPluginsInstalled`, module loading, the gateway connection, `onReady`, then command listeners. It resolves once all of that finishes, so no command runs before `onReady` does.
- `install` runs in dependency order; `uninstall` runs in reverse. Registered health probes are removed automatically on uninstall.
- Plugins remain registered after unload so a failed `login()` can be retried.
- Read installed plugins with `client.plugins.get<MyPlugin>("name")` (or `get<MyPlugin>("name", true)` to throw if not installed), `getAll()`, `has()`, and `isInstalled()`.

## Health probes

Register probes inside `install` via `context.health.register(probe)`. `/ping` runs all registered probes alongside Discord health.

| Probe field | Meaning | Default |
| --- | --- | --- |
| `id` | Client-wide unique probe ID | Required |
| `label` | Service name displayed in `/ping` | Required |
| `timeout` | Timeout in milliseconds | `2000` |
| `check({ client, signal })` | Sync/async function returning `{ status, latencyMs?, detail? }` | Required |

`status` is `"healthy"`, `"degraded"`, or `"unavailable"`. Respect `signal`, which aborts on timeout or when the CLI command stops.

Official plugins: [@vimcord/plugin-dotenv](https://www.npmjs.com/package/@vimcord/plugin-dotenv) and [@vimcord/plugin-mongoose](https://www.npmjs.com/package/@vimcord/plugin-mongoose).
