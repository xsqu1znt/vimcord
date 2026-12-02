# Sending messages

`dynaSend(target, options)` infers how to send based on the Discord target. At least one content field (`content`, `embeds`, `components`, `files`, `stickers`, `poll`, or `forward`) is required.

```ts
import { MessageFlags } from "discord.js";
import { BetterContainer, BetterEmbed, dynaSend } from "vimcord";

const sent = await dynaSend(interaction, {
    embeds: [new BetterEmbed({ title: "Saved" })],
    withResponse: true
});
await dynaSend(sent, { content: "Updated", method: "edit" });
await dynaSend(interaction, { content: "One more thing", method: "followUp" });
await dynaSend(channel, { components: [new BetterContainer().addText("Ready")], flags: MessageFlags.IsComponentsV2 });
```

## Target inference

| Target | Inferred delivery |
| --- | --- |
| Fresh repliable interaction | `interaction.reply()` |
| Replied or deferred interaction | `interaction.editReply()` |
| Message | `message.reply()` |
| Text-based channel | `channel.send()` |
| User or guild member | DM (`send()`) |

## Options

| Option | Meaning | Default |
| --- | --- | --- |
| `method` | Override delivery: `"followUp"` (interactions) or `"edit"` (interactions/messages) | Inferred |
| `content`, `embeds`, `files`, `stickers`, `poll`, `forward` | Message payload fields (`embeds` accepts `BetterEmbed`) | Omitted |
| `components` | Action rows, `ContainerBuilder`, `BetterContainer`, or flat `ButtonBuilder[]` (split into rows of 5) | Omitted |
| `flags` | Discord message flags | Omitted |
| `withResponse` | Return the sent message on a fresh interaction reply (throws if Discord returns none) | `false` |
| `allowedMentions`, `reply`, `tts` | Standard Discord.js send options | Discord.js defaults |
| `deleteAfter` | Delete the returned message after this many ms (no-op if no message was returned) | Disabled |

- Passing an incompatible `method` for the target throws.
- `Ephemeral` is stripped on non-interaction sends; edits strip both `Ephemeral` and `SuppressNotifications`.
- Direct Components V2 sends require `flags: MessageFlags.IsComponentsV2` (`BetterContainer.send()` adds it automatically).

## Return types

- Fresh interaction replies return `null` unless `withResponse: true`. Message, channel, DM, follow-up, and edit sends always return the `Message`.
- Targets that identify the invoking user (interactions, human messages, users, members) return `TriggeredMessage`, allowing [BetterCollector](collector.md) to infer `participants`. That includes `dynaSend(interaction, { method: "edit" })`; editing a `Message` and sending to a guild channel return a plain `Message`.
- `BetterEmbed` and `BetterContainer` expose `.send()`, `.followUp()`, and `.edit()` with the same rules. `Paginator` and `promptMessage` always set `withResponse: true`.
