# Testing

`vimcord/testing` logs a real `Vimcord` client in to an in-memory Discord. Commands, events, collectors, prompts, modals, and paginators run through real discord.js objects and real Vimcord routing, with no network. It works with any test runner (Vitest, `node:test`, Jest).

```ts
import { PrefixCommandModule, promptMessage } from "vimcord";
import { createTestBot } from "vimcord/testing";

const gacha = new PrefixCommandModule({
    name: "gacha",
    execute: async ({ message }) => {
        const result = await promptMessage(message, { timeout: 60_000 });
        if (result.status === "confirmed") await message.reply("You won a card");
    }
});

test("a confirmed spin awards a card", async () => {
    const bot = await createTestBot({ prefix: ".", modules: [gacha] });
    try {
        const player = bot.user("player");
        const run = await player.send(".gacha");
        const prompt = await run.reply();
        await player.click(prompt, "prompt:confirm");
        expect((await run.reply()).content).toBe("You won a card");
        await run.done;
    } finally {
        await bot.destroy();
    }
});
```

## `createTestBot(options?)`

Takes the client options (`prefix`, `plugins`, `hooks`, `staff`, `ux`, and the rest) except `intents`, `modules`, `cli`, `banner`, and `syncCommands`, which are always off. It also takes:

| Option | Meaning | Default |
| --- | --- | --- |
| `modules` | Module instances to register directly (`PrefixCommandModule`, `SlashCommandModule`, context commands, `EventModule`) | `[]` |
| `botUser` | The bot's own `{ id, username }` | `{ id: "bot", username: "test-bot" }` |
| `timeout` | Limit for every wait: acks, replies, follow-ups, `until`, and `destroy` | `3000` (Discord's ack window) |
| `logs` | Print Vimcord and plugin logs | `false` |

It runs the same startup as `login()`: plugins install, `onPluginsInstalled`, modules load, the fake gateway marks the client ready (setting `client.user` and `client.application`), `onReady`, then command listeners attach.

The guild is `bot.guild` (id `"guild"`) and the default channel is `bot.channel` (id `"channel"`). IDs you pick stay readable. Messages and interactions get real snowflakes. Readable IDs get a synthetic avatar so `user.displayAvatarURL()` works, but they aren't snowflakes, so `user.createdAt` and other `SnowflakeUtil` getters throw on non-numeric IDs.

## Users and turns

`bot.user(id, { username?, bot?, roles? })` returns a guild member who acts like a real user. Calling it again with the same `id` returns the same user. Each action returns a turn:

| Action | Resolves | Turn |
| --- | --- | --- |
| `send(content, { channel?, replyTo? })` | Once the message is delivered | `MessageTurn`: `message`, `reply()`, `done` |
| `click(message, customId, values?)` | Once the bot acknowledges the click | `InteractionTurn`: `interaction`, `response`, `reply()`, `followUp()`, `done` |
| `submit(opened, fields)` | Once the bot acknowledges the submit | `InteractionTurn` |
| `command(name, input?)` | Once the bot acknowledges the command | `InteractionTurn` |

- `done` settles when every handler the action started has finished. It rejects with the first error a handler threw, **even when `onError` handled it**. If a click resolves a prompt or a modal that a command was awaiting, that command's work finishes with the command's turn, not with the click's.
- `send()` rejects `done` with `NoHandlerError` when no prefix command or `messageCreate` event handled the message. The error lists the prefixes and command triggers. If a message should be ignored, assert that: `await expect(run.done).rejects.toBeInstanceOf(NoHandlerError)`.
- `MessageTurn.reply()` returns the next bot message that **replies to** this one (`message.reply()`, or a send with a reply reference). Each call returns the next one. A plain `channel.send()` isn't a reply: read it from `bot.requests` or the channel's cache instead.
- `click` checks the component exists, isn't disabled, and fits `values` (the select type, option values, and count). A click that nobody acknowledges within `timeout` fails with the message ID and the listeners on it, such as a collector that ended or a participant filter.
- `submit(opened, fields)` submits the modal that the `opened` click or command showed. Only the user who opened it can submit. Field IDs, required fields, and value kinds are checked against the modal: a string for text, `string[]` for selects, a `boolean` for a checkbox, or `TestAttachment[]` for file uploads.
- `command("name sub", options)` runs a slash command, checking options against its builder: types, choices, required options, and subcommands. Users, roles, and channels resolve from the guild. `command("name", message)` and `command("name", user)` run message and user context commands.

## Requests and intercepts

- `bot.requests` lists every REST request the bot made, in order. Each has a `method`, a `path`, a `kind` (`send`, `edit`, `delete`, `interactionResponse`, `followUp`, or `other`), a `messageId`, an `interactionId`, and the parsed `body`.
- `bot.intercept(match, handler)` takes over the matching requests and returns an unsubscribe function. The handler can:
    - delay a request: await a gate, then return nothing
    - fail it: throw, and the REST call rejects (retries are off)
    - answer it: return `{ status, body }`, which becomes a real `DiscordAPIError` for a 4xx, such as `{ status: 404, body: { code: 10008, message: "Unknown Message" } }`
- `bot.until(check)` resolves once `check()` returns a truthy value. It re-checks after each Discord request and each settled turn, never on a timer.
- Fetching or sending to an unknown channel ID creates a text channel with that ID, so cross-channel code needs no setup. `user.send()` opens a DM channel (`dm-<userId>`) for any test user.

## Cleanup and timers

- `bot.destroy()` ends every collector (with end reason `"clientDestroy"`), waits for running handlers, uninstalls plugins, and destroys the client. It then throws any handler error that no `done` observed, so call it in `afterEach` and let it fail the test.
- `Vimcord` is one per process, so destroy each bot before creating the next.
- Collector, prompt, and paginator timeouts use discord.js's own timers. discord.js reads `setTimeout` from `node:timers` when it loads, so neither Vitest's `vi.useFakeTimers()` nor `node:test`'s `mock.timers` can fast-forward them. To test an expiry, pass a short `timeout` (for example `50`) and await `done`. The toolkit's own waits always use real time, so faking timers elsewhere in a test doesn't stall it.

## With a database

`@vimcord/plugin-mongoose/testing` adds `createTestDatabase()`, an in-memory replica set that schemas and transactions use with no bot. Pass `db.plugin` to `createTestBot({ plugins: [db.plugin] })` to share its connection and run its migrations on login. See the [Mongoose guide](https://www.npmjs.com/package/@vimcord/plugin-mongoose).
