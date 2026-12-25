# Prompts

`promptMessage(target, options?)` sends confirm/reject buttons (plus optional extra buttons) and resolves with the decision and final message.

```ts
import { ButtonBuilder, ButtonStyle } from "discord.js";
import { promptMessage } from "vimcord";

const result = await promptMessage(interaction, {
    content: "Delete this draft?",
    flags: "Ephemeral",
    extraButtons: [
        new ButtonBuilder().setCustomId("draft:archive").setLabel("Archive instead").setStyle(ButtonStyle.Secondary)
    ],
    onResolve: ({ status }) => ({ action: "disable", content: `Decision: ${status}` })
});

if (result.status === "confirmed") await deleteDraft();
if (result.status === "custom" && result.customId === "draft:archive") await archiveDraft();
```

| Option | Meaning | Default |
| --- | --- | --- |
| `participants` | Users, members, IDs, or `"anyone"` (`[]` allows nobody) | Inferred from target |
| `embed` | Embed above buttons, or `null` to suppress the default prompt embed | Built-in prompt embed (when no other content is provided) |
| `buttons.confirm`, `buttons.reject` | `ButtonBuilder` or `(defaultBtn) => ButtonBuilder` override | Global prompt buttons |
| `extraButtons` | Up to 3 extra `ButtonBuilder`s with unique `customId`s (not `prompt:confirm`/`prompt:reject`) | `[]` |
| `idle` / `timeout` | Idle or absolute duration in ms (mutually exclusive) | Global `defaultIdle` (`60_000`) |
| `onResolve` | `"disable"`, `"clear"`, `"delete"`, `"keep"`, or callback returning action / `{ action, ...messageEdit }` | `"disable"` |
| Send options | `content`, `flags`, `method`, `embeds`, `files`, `allowedMentions`, `deleteAfter`, etc. | Inferred via [dynaSend](dyna-send.md) |

## Result

`PromptMessageResult` always includes `status` and `message`, plus `interaction` and `user` when a button was clicked (and `customId` when `status === "custom"`):

| `status` | Meaning |
| --- | --- |
| `"confirmed"` | Confirm button clicked |
| `"rejected"` | Reject button clicked |
| `"custom"` | An extra button was clicked (`result.customId` identifies it) |
| `"timeout"` | Ended without a click (including manual/external collector stop) |

- [Participant rules](collector.md#participants) apply: guild channels, message edits, and replies to bots require explicit `participants`.
- Fast `onResolve` callbacks update the message in a single `interaction.update()`; slower async callbacks auto-defer before Discord's 3-second deadline and edit afterward. If the message was deleted or the client was destroyed, `onResolve` still runs and the edit is skipped.

## Global appearance

Configure under `client` option `ux.prompt`:

| Setting | Default |
| --- | --- |
| `prompt.defaultTitle` | `"Confirmation Required"` |
| `prompt.defaultDescription` | `"Please confirm or reject this action."` |
| `prompt.buttons.confirm` / `.reject` | Green `"Confirm"` / Red `"Reject"` buttons |
| `prompt.highlightSelectedButton` | `false` (when `true`, dims unchosen decision buttons on `"disable"` cleanup; a chosen gray confirm turns green and a chosen gray reject turns red) |

Use [BetterModal](modal.md) when you need text input or select menus.
