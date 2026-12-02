# Paginators

`Paginator` sends chapter-based pages with button/select navigation. All API indexes are zero-based; the Jump modal displays one-based page numbers.

```ts
import { BetterEmbed, Paginator } from "vimcord";

const paginator = new Paginator({ nav: "long", jump: true }).addChapter({
    label: "Guide",
    value: "guide",
    pages: [
        new BetterEmbed({ title: "Getting started", description: "Run /help." }),
        new BetterEmbed({ title: "Commands", description: "Run /notes list." })
    ]
});

await paginator.send(interaction);
```

| Option | Meaning | Default |
| --- | --- | --- |
| `pages` | Shorthand pages added as a `"Default"` chapter | `[]` |
| `chapters` | Initial chapters in select menu order | `[]` |
| `nav` | `"short"` (`<`, `>`) or `"long"` (`<<`, `<`, `>`, `>>`) | `"short"` |
| `jump` | Add a Jump button and modal | `false` |
| `idle` | End after this many ms without an accepted click | Global `defaultIdle` (`60_000`) |
| `timeout` | Absolute duration in ms (mutually exclusive with `idle`) | None |
| `onResolve` | Cleanup action or callback receiving `{ message, reason }` | `ux.paginator.onResolve` (`"disable"`) |
| `chapterSelectPosition` | `"beforeComponents"` or `"afterComponents"` relative to extra send components | `"afterComponents"` |
| `onLoading` | Placeholder page shown during slow lazy loads (>150ms) | None |

Pass `participants` and other [dynaSend](dyna-send.md) fields to `paginator.send(target, options?)`. [Participant rules](collector.md#participants) apply: targets without a trigger (guild channels, edits, replies to bots) require explicit `participants`.

## Chapters and pages

`addChapter(chapter)` takes a `PaginatorChapterInput` (Discord select option fields `label`, optional `description`/`emoji`/`default`, optional unique `value`, plus one source). Up to 25 chapters are allowed.

| Source | Fields | Behavior |
| --- | --- | --- |
| Static | `pages: PageResolvable[]` | In memory |
| Chapter loader | `load: () => Chapter \| Promise<Chapter>` | Loads once on first visit; cached until `reloadChapter()` |
| Page loader | `pageCount: number`, `page: (index, { setPageCount }) => PageResolvable` | Loads on every visit |

A `PageResolvable` is a `string`, embed, `BetterEmbed`, `AttachmentBuilder`, `BetterContainer`/`ContainerBuilder`, embed array, `{ content?, embeds?, files? }`, or `{ containers, files? }`. Keep one format (ordinary or Components V2) across all pages and `onLoading` placeholders in a paginator.

```ts
import { Paginator } from "vimcord";

const paginator = new Paginator({ onLoading: () => ({ content: "Loading..." }) })
    .addChapter({ label: "Users", value: "users", load: async () => loadUsers() })
    .addChapter({
        label: "Records",
        value: "records",
        pageCount: 20,
        page: async (index, { setPageCount }) => {
            const result = await loadRecordPage(index);
            setPageCount(Math.max(1, result.pageCount));
            return { content: result.text };
        }
    });
```

- `setPageCount(count)` requires a positive integer; if the current page is now out of range, the new last page loads automatically.
- `reloadChapter(index?)` clears a chapter loader's cache and re-renders if currently open (failed reloads keep the previous cache).
- `replaceChapters(staticChapters)` swaps all chapters and re-renders, preserving selection by `value` (or index if omitted) and clamping the page index.

## Components V2 example

```ts
import { BetterContainer, Paginator } from "vimcord";

const paginator = new Paginator({
    onLoading: () => ({ containers: [new BetterContainer().addText("Loading users...")] })
}).addChapter({
    label: "Users",
    pageCount: 20,
    page: async index => ({ containers: [new BetterContainer().addText(await loadUserPageText(index))] })
});
```

## Events and controls

```ts
import { ButtonBuilder, ButtonStyle } from "discord.js";

paginator.on("paginate", ({ previous, destination, action, page }) => {
    console.log(previous.nested, destination.nested, action, page);
});
paginator.insertButtonAt(
    1,
    new ButtonBuilder().setCustomId("guide:feedback").setLabel("Feedback").setStyle(ButtonStyle.Secondary)
);
paginator.onComponent("guide:feedback", async i => {
    await i.reply({ content: "Thanks!", flags: "Ephemeral" });
});
```

| Method / Event | Purpose |
| --- | --- |
| `on(event, fn)` / `once(event, fn)` | Listen to `paginate`, `collect`, `preTimeout`, or `postTimeout` |
| `onComponent(customId, fn, { deferUpdate? })` | Handle a custom button/select (`deferUpdate` defaults to `false`; keep `false` if opening a modal) |
| `insertButtonAt(index, button)` / `removeButtonAt(...indexes)` | Add or remove custom buttons in the nav row by insertion index |
| `setNav("short" \| "long")` | Change nav layout |
| `setPage(chapter?, page?)` | Jump to a zero-based chapter/page |
| `refresh()` | Re-render current page without reloading or emitting `paginate` |
| `spliceChapters(index, count)` | Remove chapters and clamp the current index |
| `stop(reason = "manual")` | Stop collection and run `onResolve` |

`paginate` fires only after a navigation edit that changes the page (not on initial send, unchanged page, `refresh()`, loading placeholders, or cleanup).

## Global appearance and status messages

Configure under `client` option `ux.paginator`:

| Setting | Default |
| --- | --- |
| `paginator.notAParticipantMessage` | Inherits `collector.notAParticipantMessage` |
| `paginator.messages.loadFailed` / `.expired` / `.chapterChanged` | `null` (acknowledge silently; string sends ephemeral reply) |
| `paginator.jumpModal.title` | `"Jump to Page"` |
| `paginator.jumpModal.label` / `.placeholder` | `"Page number"` |
| `paginator.jumpModal.description` / `.invalidPageMessage` | `"Enter a page number between 1 and $MAX_PAGE."` |
| `paginator.jumpModal.timeout` | Inherits `modal.timeout` |
| `paginator.buttons` | `{ first: "<<", back: "<", jump: "Jump", next: ">", last: ">>" }` (`label` and/or `emoji`) |

Jump modal strings support `$CURRENT_PAGE` and `$MAX_PAGE`.
