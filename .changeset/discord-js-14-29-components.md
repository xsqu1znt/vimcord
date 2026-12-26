---
"vimcord": minor
---

Upgraded `discord.js` peer and dev dependencies to `^14.29.0` and added typed support for the new Discord Components V2 and modal components:

- `BetterModal.addColorPicker()` adds a `ColorPicker` inside a `Label`, returning `number` in `result.fields` when required (the default) and `number | null` when `required: false`.
- `BetterContainer.addSection()` now accepts `overflowMenu` accessories (`OverflowMenuBuilder` or plain data) and sized thumbnails (`ThumbnailBuilder`, `{ url, size?, description?, spoiler? }`, or `APIThumbnailComponent` with `ThumbnailSize`).
- `BetterContainer.addRow()` now allows `OverflowMenuBuilder` alongside `ButtonBuilder` (chunked into rows of 5) while continuing to reject mixing them with select menus.
- `BetterContainer.addCollapsible()` adds `Collapsible` components from ergonomic `{ label, description?, expanded?, content }` items, `CollapsibleItemBuilder` / `APICollapsibleItem`, or `CollapsibleBuilder`s directly.
- Collector resolution (`disable` and `clear`) now recursively handles `OverflowMenu` (`MenuActionItem` items) and `Collapsible` trees, and `vimcord/testing` supports clicking `MenuActionItem`s and submitting `ColorPicker` modal fields.
