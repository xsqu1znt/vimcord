import type {
    APICollapsibleItem,
    APIContainerComponent,
    APIMenuActionItemComponent,
    APIOverflowMenuComponent,
    APIThumbnailComponent,
    ButtonComponentData,
    ColorResolvable,
    InteractionMenuActionItemComponentData,
    LinkMenuActionItemComponentData,
    MenuActionItemBuilder,
    Message,
    MessageActionRowComponentBuilder,
    OverflowMenuComponentData,
    OverflowMenuGroupBuilder,
    ThumbnailSize
} from "discord.js";
import type { BetterEmbedDescriptionLine } from "./betterEmbed.js";
import type {
    DynaSendOptions,
    InteractionBasedSendHandler,
    MessageReturningSendOptions,
    MessageSendHandler,
    RequiredDynaSendOptions,
    SendHandler,
    SentMessage,
    TriggeredMessage
} from "./dynaSend.js";

import {
    ButtonBuilder,
    ButtonStyle,
    CollapsibleBuilder,
    CollapsibleItemBuilder,
    ComponentType,
    ContainerBuilder,
    MessageFlags,
    OverflowMenuBuilder,
    resolveColor,
    ThumbnailBuilder
} from "discord.js";
import { addMessageFlag, chunkIntoRows, dynaSend, toSendableComponents } from "./dynaSend.js";
import { joinLines } from "./shared.js";
import { resolveEmbedColor, resolveUxColor } from "./uxConfig.js";

/** Initial appearance of a Components V2 container. */
export interface BetterContainerOptions {
    /** Accent color, random pool, or null for no accent. @default UX config's environment embed color */
    color?: ColorResolvable | ColorResolvable[] | null;
}

/** Media URLs with optional description and spoiler display. */
export interface BetterContainerMediaItem {
    /** Media URL or URLs to add. */
    url: string | string[];
    /** Marks the media as a spoiler. @default false */
    spoiler?: boolean;
    /** Media description. */
    description?: string;
}

/** Thumbnail options for a section accessory. */
export interface BetterContainerThumbnailOptions {
    /** Thumbnail image or attachment URL. */
    url: string;
    /** Alt text description for the thumbnail. */
    description?: string | null;
    /** Marks the thumbnail as a spoiler. @default false */
    spoiler?: boolean;
    /** Display size of the thumbnail. @default ThumbnailSize.LargeResponsive */
    size?: ThumbnailSize;
}

/** Menu action item accepted inside an overflow menu group. */
export type BetterContainerOverflowMenuItem =
    | MenuActionItemBuilder
    | (Omit<InteractionMenuActionItemComponentData, "type"> & { type?: ComponentType.MenuActionItem })
    | (Omit<LinkMenuActionItemComponentData, "type"> & { type?: ComponentType.MenuActionItem })
    | APIMenuActionItemComponent;

/** Group of action items inside an overflow menu. */
export interface BetterContainerOverflowMenuGroup {
    /** Optional heading shown above the group's items. */
    label?: string;
    /** Action items displayed in this group. */
    components: readonly BetterContainerOverflowMenuItem[];
}

/** Overflow menu builder or plain data object accepted as a section accessory. */
export type BetterContainerOverflowMenuResolvable =
    | OverflowMenuBuilder
    | { groups: readonly (OverflowMenuGroupBuilder | BetterContainerOverflowMenuGroup)[] }
    | Partial<OverflowMenuComponentData | APIOverflowMenuComponent>;

/** Section text and its required button, thumbnail, or overflow menu accessory. */
export type BetterContainerSectionOptions = {
    /** Text content or lines for the section body. */
    text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[];
} & (
    | {
          /** Button accessory as a builder or data object. */
          button: ButtonBuilder | Partial<ButtonComponentData>;
          thumbnail?: never;
          overflowMenu?: never;
      }
    | {
          /** Thumbnail accessory as a URL, builder, options object, or API data. */
          thumbnail: string | ThumbnailBuilder | BetterContainerThumbnailOptions | Partial<APIThumbnailComponent>;
          button?: never;
          overflowMenu?: never;
      }
    | {
          /** Overflow menu accessory as a builder or data object. */
          overflowMenu: BetterContainerOverflowMenuResolvable;
          button?: never;
          thumbnail?: never;
      }
);

/** Separator visibility and vertical spacing. */
export interface BetterContainerSeparatorOptions {
    /** Displays a visible separator line. @default true */
    divider?: boolean;
    /** Vertical spacing around the separator. @default 1 */
    spacing?: number;
}

/** Builder for the child components of a collapsible item. */
export interface BetterContainerCollapsibleBody {
    /** Adds a separator component with optional divider and spacing. */
    addSeparator(options?: BetterContainerSeparatorOptions): this;
    /** Adds a text display component, skipping empty or falsey-only input. */
    addText(text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[]): this;
    /** Adds a media gallery component. */
    addMedia(...media: BetterContainerMediaItem[]): this;
    /** Adds a section with text and a button, thumbnail, or overflow menu accessory. */
    addSection(options: BetterContainerSectionOptions): this;
    /** Adds an action row of buttons/overflow menus (split into rows of 5) or a single select menu. */
    addRow(...components: MessageActionRowComponentBuilder[]): this;
}

/** A single expandable item in a collapsible component. */
export interface BetterContainerCollapsibleItem {
    /** Heading shown on the collapsible item (1-100 characters). */
    label: string;
    /** Optional subtext shown below the label (max 100 characters). */
    description?: string;
    /** Whether the item starts expanded when displayed. @default false */
    expanded?: boolean;
    /** Populates the item's child components. */
    content: (body: BetterContainerCollapsibleBody) => unknown;
}

type ContentTarget = ContainerBuilder | CollapsibleItemBuilder;

function resolveThumbnail(
    thumbnail: string | ThumbnailBuilder | BetterContainerThumbnailOptions | Partial<APIThumbnailComponent>
): ThumbnailBuilder {
    if (typeof thumbnail === "string") return new ThumbnailBuilder({ media: { url: thumbnail } });
    if (thumbnail instanceof ThumbnailBuilder) return thumbnail;
    if ("url" in thumbnail && typeof thumbnail.url === "string") {
        const { url, ...rest } = thumbnail;
        return new ThumbnailBuilder({ ...rest, media: { url } });
    }
    return new ThumbnailBuilder(thumbnail);
}

function resolveOverflowMenu(menu: BetterContainerOverflowMenuResolvable): OverflowMenuBuilder {
    if (menu instanceof OverflowMenuBuilder) return menu;
    return new OverflowMenuBuilder(menu as Partial<OverflowMenuComponentData | APIOverflowMenuComponent>);
}

function appendSeparator(target: ContentTarget, options: BetterContainerSeparatorOptions = {}): void {
    target.addSeparatorComponents(separator => {
        if (options.divider !== undefined) separator.setDivider(options.divider);
        if (options.spacing !== undefined) separator.setSpacing(options.spacing);
        return separator;
    });
}

function appendText(target: ContentTarget, text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[]): void {
    const content = joinLines(text);
    if (content) target.addTextDisplayComponents(display => display.setContent(content));
}

function appendMedia(target: ContentTarget, media: BetterContainerMediaItem[]): void {
    if (!media.length) return;
    target.addMediaGalleryComponents(gallery => {
        for (const item of media) {
            const urls = Array.isArray(item.url) ? item.url : [item.url];

            for (const url of urls) {
                gallery.addItems(mediaItem => {
                    mediaItem.setURL(url);
                    if (item.spoiler) mediaItem.setSpoiler(true);
                    if (item.description) mediaItem.setDescription(item.description);
                    return mediaItem;
                });
            }
        }

        return gallery;
    });
}

function appendSection(target: ContentTarget, options: BetterContainerSectionOptions): void {
    target.addSectionComponents(section => {
        // --- Text ---
        const text = joinLines(options.text);
        if (text) section.addTextDisplayComponents(display => display.setContent(text));

        // --- Accessory ---
        const { thumbnail, button, overflowMenu } = options;
        if (thumbnail) section.setThumbnailAccessory(resolveThumbnail(thumbnail));
        if (button) {
            section.setButtonAccessory(
                button instanceof ButtonBuilder
                    ? button
                    : new ButtonBuilder({ style: ButtonStyle.Secondary, ...button } as ButtonComponentData)
            );
        }
        if (overflowMenu) section.setOverflowMenuAccessory(resolveOverflowMenu(overflowMenu));

        return section;
    });
}

function appendRow(target: ContentTarget, components: MessageActionRowComponentBuilder[]): void {
    const shareable = components.filter(
        c => c.data.type === ComponentType.Button || c.data.type === ComponentType.OverflowMenu
    ).length;
    if (shareable && shareable < components.length) {
        throw new Error("[BetterContainer] A row cannot mix buttons or overflow menus with select menus");
    }
    if (!shareable && components.length > 1) {
        throw new Error("[BetterContainer] A row can only hold one select menu");
    }

    target.addActionRowComponents(chunkIntoRows(components));
}

function createCollapsibleBody(item: CollapsibleItemBuilder): BetterContainerCollapsibleBody {
    const body: BetterContainerCollapsibleBody = {
        addSeparator(options) {
            appendSeparator(item, options);
            return body;
        },
        addText(text) {
            appendText(item, text);
            return body;
        },
        addMedia(...media) {
            appendMedia(item, media);
            return body;
        },
        addSection(options) {
            appendSection(item, options);
            return body;
        },
        addRow(...components) {
            appendRow(item, components);
            return body;
        }
    };
    return body;
}

/** Builds Components V2 containers and sends them through Discord targets. */
export class BetterContainer {
    private readonly container = new ContainerBuilder();

    constructor(options: BetterContainerOptions = {}) {
        this.setColor(options.color === undefined ? resolveEmbedColor() : options.color);
    }

    /** Serializes the container to Discord API JSON. */
    toJSON(): APIContainerComponent {
        return this.container.toJSON();
    }

    /** Sets the accent color (choosing once from an array), or clears it with `null`. */
    setColor(color: ColorResolvable | ColorResolvable[] | null): this {
        const resolved = resolveUxColor(color);
        if (resolved === null) this.container.clearAccentColor();
        else this.container.setAccentColor(resolveColor(resolved));
        return this;
    }

    /** Clears the container accent color. */
    clearColor(): this {
        return this.setColor(null);
    }

    /** Adds a separator component with optional divider and spacing. */
    addSeparator(options: BetterContainerSeparatorOptions = {}): this {
        appendSeparator(this.container, options);
        return this;
    }

    /** Adds a text display component, skipping empty or falsey-only input. */
    addText(text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[]): this {
        appendText(this.container, text);
        return this;
    }

    /** Adds a media gallery component. */
    addMedia(...media: BetterContainerMediaItem[]): this {
        appendMedia(this.container, media);
        return this;
    }

    /** Adds a section with text and a button, thumbnail, or overflow menu accessory. */
    addSection(options: BetterContainerSectionOptions): this {
        appendSection(this.container, options);
        return this;
    }

    /** Adds an action row of buttons/overflow menus (split into rows of 5) or a single select menu. */
    addRow(...components: MessageActionRowComponentBuilder[]): this {
        appendRow(this.container, components);
        return this;
    }

    /** Adds one or more `CollapsibleBuilder` components directly. */
    addCollapsible(...collapsibles: CollapsibleBuilder[]): this;
    /** Adds a collapsible component built from 1-10 items. */
    addCollapsible(...items: (BetterContainerCollapsibleItem | CollapsibleItemBuilder | APICollapsibleItem)[]): this;
    addCollapsible(
        ...entries: (CollapsibleBuilder | BetterContainerCollapsibleItem | CollapsibleItemBuilder | APICollapsibleItem)[]
    ): this {
        if (!entries.length) return this;
        if (entries[0] instanceof CollapsibleBuilder) {
            this.container.addCollapsibleComponents(...(entries as CollapsibleBuilder[]));
            return this;
        }

        this.container.addCollapsibleComponents(collapsible => {
            for (const entry of entries as (
                BetterContainerCollapsibleItem | CollapsibleItemBuilder | APICollapsibleItem
            )[]) {
                if (entry instanceof CollapsibleItemBuilder || "components" in entry) {
                    collapsible.addItems(entry);
                    continue;
                }

                const item = new CollapsibleItemBuilder().setLabel(entry.label);
                if (entry.description) item.setDescription(entry.description);
                if (entry.expanded !== undefined) item.setExpanded(entry.expanded);
                entry.content(createCollapsibleBody(item));
                collapsible.addItems(item);
            }

            return collapsible;
        });

        return this;
    }

    private toSendOptions(options: DynaSendOptions): RequiredDynaSendOptions {
        return {
            ...options,
            components: [this, ...toSendableComponents(options.components)],
            flags: addMessageFlag(options.flags, MessageFlags.IsComponentsV2)
        };
    }

    /** Sends this container via `dynaSend`; fresh interaction replies return `null` unless `withResponse: true`. */
    send(
        handler: Message,
        options: DynaSendOptions & {
            method: "edit";
        }
    ): Promise<Message>;
    send<T extends MessageSendHandler>(handler: T, options?: DynaSendOptions): Promise<SentMessage<T>>;
    send<T extends SendHandler>(handler: T, options: DynaSendOptions & MessageReturningSendOptions): Promise<SentMessage<T>>;
    send<T extends SendHandler>(handler: T, options?: DynaSendOptions): Promise<SentMessage<T> | null>;
    send(handler: SendHandler, options: DynaSendOptions = {}): Promise<Message | null> {
        return dynaSend(handler, this.toSendOptions(options));
    }

    /** Sends this container as a follow-up to an interaction. */
    followUp(interaction: InteractionBasedSendHandler, options: DynaSendOptions = {}): Promise<TriggeredMessage> {
        return dynaSend(interaction, { ...this.toSendOptions(options), method: "followUp" });
    }

    /** Edits a message or interaction reply to display this container. */
    edit(target: InteractionBasedSendHandler | Message, options: DynaSendOptions = {}): Promise<Message> {
        return dynaSend(target, { ...this.toSendOptions(options), method: "edit" });
    }
}
