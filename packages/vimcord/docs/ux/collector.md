# Collectors

`BetterCollector` routes component clicks on a message to per-`customId` handlers with participant filtering, optional click locking, and end cleanup.

```ts
import { ButtonBuilder, ButtonStyle } from "discord.js";
import { BetterCollector, dynaSend } from "vimcord";

const sent = await dynaSend(interaction, {
    content: "Refresh this view.",
    components: [new ButtonBuilder().setCustomId("view:refresh").setLabel("Refresh").setStyle(ButtonStyle.Primary)],
    withResponse: true
});

const collector = new BetterCollector(sent, { clickLock: true });
collector.on("view:refresh", async i => {
    await i.update({ content: "View refreshed." });
});
collector.onCollect(i => console.log(`Accepted ${i.customId}`));
collector.onEnd(reason => console.log(`Ended: ${reason}`));
```

| Option | Meaning | Default |
| --- | --- | --- |
| `participants` | Users, members, IDs, or `"anyone"` (`[]` allows nobody) | Inferred from message trigger |
| `idle` | End after this many ms without an accepted click | Global `defaultIdle` (`60_000`) |
| `timeout` | Absolute duration in ms (mutually exclusive with `idle`) | None |
| `clickLock` | Ignore a user's clicks while their previous handler is running | `false` |
| `max` | Stop after this many accepted clicks | Unlimited |
| `interaction` | Originating interaction (used for trigger inference and ephemeral cleanup) | None |
| `onResolve` | Cleanup action or callback returning a final edit payload | `"disable"` |
| `notAParticipantMessage` | Ephemeral rejection text, or `null` to acknowledge silently | `ux.collector.notAParticipantMessage` |

## Participants

- Allowed user IDs are snapshotted once at creation and checked on every custom ID (including unhandled ones). Rejected clicks do not count toward `max` or reset `idle`.
- When `participants` is omitted, the user is inferred from `interaction.user`, `message.interactionMetadata.user`, or the human author the message replied to (replies to bots have no trigger). Triggerless DMs allow the recipient; triggerless guild messages throw.
- Messages returned by Vimcord sends carry `TriggeredMessage` when a trigger is known. A raw Discord.js `Message` requires explicit `participants` or `interaction`.

```ts
import { BetterCollector } from "vimcord";

const collector = new BetterCollector(message, { participants: [USER_ID], onResolve: "keep" });
collector.on(async i => {
    await i.deferUpdate();
});
```

## Handlers and cleanup

- Click order: `onCollect` observers (awaited in registration order; cannot cancel dispatch) -> matching `on(customId, fn)` handler -> `on(fn)` wildcard handler -> automatic `deferUpdate()`.
- Registering a duplicate `customId` or second wildcard throws. Handlers are responsible for acknowledging interactions. With `clickLock`, the lock releases after observers and the handler finish.
- `stop(reason = "manual")` ends collection; `resetTimer()` restarts the timer (useful after showing a modal); `onEnd(fn)` runs before `onResolve`. Collected interaction history is not retained.
- `onResolve` takes `"disable"`, `"clear"`, `"delete"`, `"keep"`, or `(ctx: { message, reason }) => action | { action, ...messageEdit }`. Content and component cleanup apply in one edit; endings where the message is gone (deleted, or `"clientDestroy"` from `client.destroy()`) run the callback but skip the edit. Pass `interaction` for ephemeral message cleanup.
- Global defaults: `ux.collector.clickLockMessage` (`"Please wait, your previous action is still processing."`) and `ux.collector.notAParticipantMessage` (`"You are not allowed to use this."`).
