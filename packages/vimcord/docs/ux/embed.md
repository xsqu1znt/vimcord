# Embeds

`BetterEmbed` builds Discord embeds with conditional description lines, random color pools, and [dynaSend](dyna-send.md) helpers.

```ts
import { BetterEmbed } from "vimcord";

const embed = new BetterEmbed({
    title: "Account",
    description: ["Your account is ready.", isStaff && "Staff access enabled.", "", "Use /help to begin."],
    author: { text: user.username, icon: user.displayAvatarURL() },
    color: ["Blue", "Purple"],
    timestamp: true
});

await embed.send(interaction, { withResponse: true });
```

| Field | Value | Default |
| --- | --- | --- |
| `author` | `string`, `{ text, icon?, hyperlink? }`, or `null` | `null` |
| `title` | `string`, `{ text, hyperlink? }`, or `null` | `null` |
| `description` | `string`, `(string \| false \| 0 \| 0n \| null \| undefined)[]`, or `null` | `null` |
| `thumbnailUrl` / `imageUrl` | Image URL or `null` | `null` |
| `footer` | `string`, `{ text, icon? }`, or `null` | `null` |
| `fields` | `(APIEmbedField \| null \| undefined)[]` (nullish entries skipped) | `[]` |
| `color` | `ColorResolvable`, random pool array, or `null` | `ux.embedColor` / `embedColorDev` |
| `timestamp` | `Date`, ms number, `true` (serialization time), or `null` | `null` |

- Description arrays join strings with `\n`; falsey values are omitted while `""` keeps a blank line. All text is literal (no token substitution).
- Chainable setters mirror every field (`setAuthor`, `setTitle`, `setDescription`, `setThumbnail`, `setImage`, `setFooter`, `setColor`, `setTimestamp`), plus `addFields(...fields)`, `setFields(...fields)`, and `spliceFields(index, deleteCount, ...fields)`. Exceeding 25 fields throws in `toJSON()`.
- Color pools and `timestamp: true` resolve once per `toJSON()` call.
- `clone(overrides?)` copies the embed; `send(target, options?, overrides?)` clones with one-off overrides before sending. `.send()`, `.followUp()`, and `.edit()` follow [dynaSend](dyna-send.md) return rules.

## Global colors

```ts
const client = new Vimcord({
    intents,
    ux: { embedColor: "Blue", embedColorDev: "Orange", defaultIdle: 60_000 }
});
```

Both colors default to `null`; `embedColorDev` falls back to `embedColor` when `null`. The client's `ux` option deep-merges plain objects over built-in defaults (arrays and builders are replaced whole) and tracks `client.devMode`. Default command replies live under `ux.command` (see [Default replies](../commands.md#default-replies)).
