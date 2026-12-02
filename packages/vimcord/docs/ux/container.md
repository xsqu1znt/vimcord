# Containers

`BetterContainer` builds Discord Components V2 containers. It implements `toJSON()`, so Discord.js accepts it directly in `components`.

```ts
import { ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import { BetterContainer } from "vimcord";

const container = new BetterContainer({ color: "Blue" })
    .addText(["## Account", isStaff && "Staff access enabled."])
    .addSeparator()
    .addSection({
        text: "Read the guide",
        button: new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Guide").setURL("https://discord.js.org/")
    })
    .addRow(new ButtonBuilder().setCustomId("account:refresh").setLabel("Refresh").setStyle(ButtonStyle.Secondary));

await interaction.reply({ components: [container], flags: MessageFlags.IsComponentsV2 });
```

| Method | Purpose | Defaults / Notes |
| --- | --- | --- |
| `new BetterContainer({ color? })` | Create container with accent color, color pool, or `null` | `ux.embedColor` / `embedColorDev` |
| `setColor(color)` / `clearColor()` | Set or clear accent color | Color pools roll once here, not on `toJSON()` |
| `addText(text)` | Add text or conditional lines (same rules as [BetterEmbed](embed.md)) | Empty result adds nothing |
| `addSeparator({ divider?, spacing? })` | Add separator | `divider: true`, `spacing: 1` |
| `addMedia(...items)` | Add media gallery (`{ url: string \| string[], spoiler?, description? }`) | `spoiler: false` |
| `addSection({ text?, button \| thumbnail })` | Add section with a button (`ButtonBuilder` or data) or thumbnail (URL or data) | Raw button defaults to `ButtonStyle.Secondary` |
| `addRow(...components)` | Add buttons (auto-chunked into rows of 5) or a single select menu | Mixing buttons and selects or >1 select throws |

- `send(target, options?)`, `followUp(interaction, options?)`, and `edit(target, options?)` automatically add `MessageFlags.IsComponentsV2` and follow [dynaSend](dyna-send.md) return rules.
- When passing a container directly to Discord.js `reply()`/`send()`, include `flags: MessageFlags.IsComponentsV2` and omit `content` and `embeds`.
- Use [BetterCollector](collector.md) to handle clicks on custom buttons and selects.
