---
"vimcord": minor
---

Add `vimcord/testing`, a headless toolkit that logs a real client in to an in-memory Discord. `createTestBot({ modules, plugins, prefix })` returns test users who `send` messages, `click` components, `submit` modals, and run slash and context `command`s through real routing. Each action returns a turn whose `done` settles when every handler it started has finished, and rejects with the first error, even one `onError` handled. An unhandled `send` rejects with `NoHandlerError`. `bot.requests`, `bot.intercept`, and `bot.until` inspect, delay, fail, or answer the bot's REST requests. See `docs/testing.md`.

Also in this release:

- Plugins get an `onReady(context)` hook. It runs once the client is ready (`client.user` is set), before command listeners attach. If it throws, login disconnects, unloads modules and plugins, and rejects.
- `login()` now resolves after the client is ready and every `onReady` hook has run, and command listeners attach only then. Code that mocks the gateway's `login` must emit `clientReady` for `login()` to resolve.
- `client.destroy()` ends every collector, paginator, and prompt with end reason `"clientDestroy"`. Their idle timers no longer outlive the client, and their `onResolve` cleanup skips the message edit.
- `Logger` and `client.logger` take a `silent` option and a `setSilent()` method that drop all output.
