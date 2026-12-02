import type {
    APIContainerComponent,
    APIThumbnailComponent,
    ButtonComponentData,
    ColorResolvable,
    Message,
    MessageActionRowComponentBuilder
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
    ComponentType,
    ContainerBuilder,
    MessageFlags,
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

/** Section text and its required button or thumbnail accessory. */
export type BetterContainerSectionOptions = {
    /** Text content or lines for the section body. */
    text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[];
} & (
    | {
          /** Button accessory as a builder or data object. */
          button: ButtonBuilder | Partial<ButtonComponentData>;
          thumbnail?: never;
      }
    | {
          /** Thumbnail accessory as a URL or thumbnail data. */
          thumbnail: string | Partial<APIThumbnailComponent>;
          button?: never;
      }
);

/** Separator visibility and vertical spacing. */
export interface BetterContainerSeparatorOptions {
    /** Displays a visible separator line. @default true */
    divider?: boolean;
    /** Vertical spacing around the separator. @default 1 */
    spacing?: number;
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
        this.container.addSeparatorComponents(separator => {
            if (options.divider !== undefined) separator.setDivider(options.divider);
            if (options.spacing !== undefined) separator.setSpacing(options.spacing);
            return separator;
        });

        return this;
    }

    /** Adds a text display component, skipping empty or falsey-only input. */
    addText(text: BetterEmbedDescriptionLine | BetterEmbedDescriptionLine[]): this {
        const content = joinLines(text);
        if (content) this.container.addTextDisplayComponents(display => display.setContent(content));
        return this;
    }

    /** Adds a media gallery component. */
    addMedia(...media: BetterContainerMediaItem[]): this {
        if (!media.length) return this;
        this.container.addMediaGalleryComponents(gallery => {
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

        return this;
    }

    /** Adds a section with text and a button or thumbnail accessory. */
    addSection(options: BetterContainerSectionOptions): this {
        this.container.addSectionComponents(section => {
            // --- Text ---
            const text = joinLines(options.text);
            if (text) section.addTextDisplayComponents(display => display.setContent(text));

            // --- Accessory ---
            const { thumbnail, button } = options;
            if (thumbnail) {
                section.setThumbnailAccessory(
                    new ThumbnailBuilder(typeof thumbnail === "string" ? { media: { url: thumbnail } } : thumbnail)
                );
            }
            if (button) {
                section.setButtonAccessory(
                    button instanceof ButtonBuilder
                        ? button
                        : new ButtonBuilder({ style: ButtonStyle.Secondary, ...button } as ButtonComponentData)
                );
            }

            return section;
        });

        return this;
    }

    /** Adds an action row of buttons (split into rows of 5) or a single select menu. */
    addRow(...components: MessageActionRowComponentBuilder[]): this {
        const buttons = components.filter(c => c.data.type === ComponentType.Button).length;
        if (buttons && buttons < components.length) {
            throw new Error("[BetterContainer] A row cannot mix buttons and select menus");
        }
        if (!buttons && components.length > 1) throw new Error("[BetterContainer] A row can only hold one select menu");

        this.container.addActionRowComponents(chunkIntoRows(components));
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
