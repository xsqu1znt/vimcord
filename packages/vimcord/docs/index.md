# Vimcord docs

| Topic | Doc | Covers |
| --- | --- | --- |
| Starter template | [templates/basic](https://github.com/xsqu1znt/vimcord/tree/main/templates/basic) | Copyable TypeScript bot with slash/prefix commands, ready event, and dotenv |
| Client and CLI | [client.md](client.md) | Client options, module loading, command sync, staff, status, logging, CLI |
| Commands | [commands.md](commands.md) | Slash, prefix, context menus, autocomplete, permissions, hooks, default replies |
| Events | [events.md](events.md) | `EventModule` options, context types, lifecycle |
| Embeds | [ux/embed.md](ux/embed.md) | `BetterEmbed`, conditional lines, global UX colors |
| Containers | [ux/container.md](ux/container.md) | `BetterContainer` (Components V2), sections, action rows |
| Collectors | [ux/collector.md](ux/collector.md) | `BetterCollector`, participants, click lock, timing, cleanup |
| Paginators | [ux/paginator.md](ux/paginator.md) | `Paginator`, chapters, lazy loaders, navigation, loading states |
| Prompts | [ux/prompt.md](ux/prompt.md) | `promptMessage`, confirm/reject/extra buttons, resolution |
| Modals | [ux/modal.md](ux/modal.md) | `BetterModal`, typed inputs, awaiting submissions |
| Sending | [ux/dyna-send.md](ux/dyna-send.md) | `dynaSend`, target inference, `method` overrides, return types |
| Plugins | [plugins.md](plugins.md) | Writing `VimcordPlugin` subclasses, lifecycle hooks, and health probes |
| Testing | [testing.md](testing.md) | `vimcord/testing`: `createTestBot`, test users, turns, intercepts, cleanup |
| Migration | [migration/v5.md](migration/v5.md) | Upgrading from Vimcord 4 and `@vimcord/plugin-mongoose` 1 |

Official plugins:

- `@vimcord/plugin-dotenv`: loads `.env` files (`node_modules/@vimcord/plugin-dotenv/README.md`)
- `@vimcord/plugin-mongoose`: MongoDB connection, `createMongoSchema`, cache, transactions, and migrations (`node_modules/@vimcord/plugin-mongoose/docs/mongoose.md`, [npm](https://www.npmjs.com/package/@vimcord/plugin-mongoose))
