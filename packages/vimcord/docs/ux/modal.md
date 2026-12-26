# Modals

`BetterModal` builds Discord modals where every chained `add*` call adds a typed key to `result.fields`. Show it from a command or component interaction before deferring or replying.

```ts
import { BetterModal } from "vimcord";

const modal = new BetterModal({ title: "Edit profile" })
    .addTextInput({ customId: "bio", label: "Bio", maxLength: 200 })
    .addStringSelect({
        customId: "theme",
        label: "Theme",
        options: [
            { label: "Light", value: "light" },
            { label: "Dark", value: "dark" }
        ]
    });

const result = await modal.showAndAwait(interaction);
if (result) {
    await result.reply({
        content: `${result.fields.bio} (${result.fields.theme.join(", ")})`,
        flags: "Ephemeral"
    });
}
```

## Inputs

Every input method takes its Discord.js component fields plus `label`, optional `description`, and a unique camelCase `customId`. Discord allows at most 5 top-level components per modal.

| Method | Field type in `result.fields` | Notes |
| --- | --- | --- |
| `addTextInput` | `string` | Defaults to `TextInputStyle.Short`, `required: false` |
| `addStringSelect` | `readonly string[]` | Empty array if nothing selected |
| `addCheckbox` | `boolean` | |
| `addCheckboxGroup` | `readonly string[]` | Empty array if nothing selected |
| `addRadioGroup` | `string \| null` | `null` if nothing selected |
| `addColorPicker` | `number` (`number \| null` when `required: false`) | 24-bit RGB integer (`0`–`0xFFFFFF`); `required` defaults to `true` |
| `addUserSelect` | `Collection<Snowflake, User>` | Empty collection if nothing selected |
| `addRoleSelect` | `Collection<Snowflake, Role \| APIRole>` | Empty collection if nothing selected |
| `addChannelSelect` | `Collection<Snowflake, ...>` | Empty collection if nothing selected |
| `addMentionableSelect` | `{ users, members, roles }` collections | Empty collections if nothing selected |
| `addFileUpload` | `Collection<Snowflake, Attachment>` | Empty collection if nothing uploaded |
| `addTextDisplay` | None | Static display text (`{ content }`) |

- Chain `add*` calls (or capture the returned builder) so TypeScript tracks the accumulated `Fields` type.
- Constructor takes `{ customId?, title? }` (`customId` defaults to a random ID; `title` is required before showing).
- `setTitle(title)` updates the title; `clone({ customId?, title? })` copies inputs with a fresh `customId` by default so concurrent users do not collide; `toJSON()` returns Discord API modal JSON.

## Showing and awaiting

- `show(interaction, options?)`: shows the modal without waiting.
- `showAndAwait(interaction, options?)`: shows the modal and awaits submission.
- `awaitSubmit(interaction, options?)`: awaits submission after a separate `show()`.

Await options: `{ timeout?: number, deferUpdate?: boolean }` (`timeout` defaults to `ux.modal.timeout`, `60_000`ms; `deferUpdate` defaults to `false`).

`showAndAwait` and `awaitSubmit` return `null` on timeout (other errors propagate). A submission result provides `{ interaction, fields, reply, followUp }`, where `reply` and `followUp` use [dynaSend](dyna-send.md) semantics.
