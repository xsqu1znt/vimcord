import type {
    ApplicationCommandOptionChoiceData,
    AutocompleteFocusedOption,
    AutocompleteInteraction,
    ChatInputCommandInteraction,
    ContextMenuCommandBuilder,
    GuildResolvable,
    Message,
    MessageContextMenuCommandInteraction,
    SlashCommandBuilder,
    SlashCommandOptionsOnlyBuilder,
    SlashCommandSubcommandsOnlyBuilder,
    User,
    UserContextMenuCommandInteraction
} from "discord.js";
import type { Vimcord } from "@/client/Vimcord.js";
import type { CommandRestrictions, PermissionTestResult } from "@/commands/commandPermissions.js";
import type {
    ModuleBlock,
    ModuleContext,
    ModuleHookContext,
    ModuleHooks,
    ModuleMetadata,
    ModuleOptions
} from "../AbstractModule.js";
import type { AbstractCommandModule } from "./AbstractCommandModule.js";

/** Command module kinds supported by Vimcord. */
export enum CommandModuleType {
    Slash = "Slash",
    Prefix = "Prefix",
    MessageContext = "MessageContext",
    UserContext = "UserContext"
}

export type SlashCommandBuilderResolvable =
    SlashCommandBuilder | SlashCommandOptionsOnlyBuilder | SlashCommandSubcommandsOnlyBuilder;

/** Context passed to a slash command autocomplete handler. */
export interface SlashCommandAutocompleteContext {
    /** Ready Vimcord client. */
    client: Vimcord<true>;
    /** Incoming autocomplete interaction. */
    interaction: AutocompleteInteraction;
    /** Option the user is currently typing in. */
    focused: AutocompleteFocusedOption;
}

/** Returns autocomplete choices to respond with, or responds directly and returns nothing. */
export type SlashCommandAutocompleteHandler = (
    ctx: SlashCommandAutocompleteContext
) => Promise<ApplicationCommandOptionChoiceData[] | void> | ApplicationCommandOptionChoiceData[] | void;

interface CommandTypeMap {
    // Slash Command
    [CommandModuleType.Slash]: {
        args: [interaction: ChatInputCommandInteraction];
        contextExtras: {
            /** Incoming slash command interaction. */
            interaction: ChatInputCommandInteraction;
            /** Matched `subcommands` key, or `null` when the parent handler runs. */
            subcommand: string | null;
        };
        guildExtras: {
            /** Incoming guild slash command interaction. */
            interaction: ChatInputCommandInteraction<"raw" | "cached">;
        };
    };

    // Prefix Command
    [CommandModuleType.Prefix]: {
        args: [message: Message, prefix: string, trigger: string];
        contextExtras: {
            /** Message that triggered the command. */
            message: Message;
            /** Prefix matched at the start of the message. */
            prefix: string;
            /** Command name or alias matched in the message. */
            trigger: string;
            /** Matched canonical subcommand name, or `null` when using the parent handler. */
            subcommand: string | null;
            /** Message text after the command and any subcommand. */
            content: string;
            /** `content` split on whitespace (lazily computed). */
            readonly args: string[];
            /** Lowercase `args` (lazily computed). */
            readonly lowerArgs: string[];
        };
        guildExtras: {
            /** Guild message that triggered the command. */
            message: Message<true>;
        };
    };

    // TODO: Verify internally if the correct context type is set on the builder

    // Message Context Menu Command
    [CommandModuleType.MessageContext]: {
        args: [interaction: MessageContextMenuCommandInteraction];
        contextExtras: {
            /** Incoming message context menu interaction. */
            interaction: MessageContextMenuCommandInteraction;
        };
        guildExtras: {
            /** Incoming guild message context menu interaction. */
            interaction: MessageContextMenuCommandInteraction<"raw" | "cached">;
        };
    };

    // User Context Menu Command
    [CommandModuleType.UserContext]: {
        args: [interaction: UserContextMenuCommandInteraction];
        contextExtras: {
            /** Incoming user context menu interaction. */
            interaction: UserContextMenuCommandInteraction;
        };
        guildExtras: {
            /** Incoming guild user context menu interaction. */
            interaction: UserContextMenuCommandInteraction<"raw" | "cached">;
        };
    };
}

export type CommandModuleArgs<T extends CommandModuleType> = CommandTypeMap[T]["args"];

// --- Contexts ---
/** Invocation data for the selected command kind. */
export type CommandModuleContext<T extends CommandModuleType> = ModuleContext & {
    /** The user who invoked the command. */
    user: User;
} & CommandTypeMap[T]["contextExtras"];

/** The context a handler receives when `guildOnly: true` guarantees a guild. */
export type GuildCommandModuleContext<T extends CommandModuleType> = Omit<
    CommandModuleContext<T>,
    keyof CommandTypeMap[T]["guildExtras"]
> &
    CommandTypeMap[T]["guildExtras"];

/** The context a slash command handler receives. */
export type SlashCommandContext = CommandModuleContext<CommandModuleType.Slash>;
/** The context a prefix command handler receives. */
export type PrefixCommandContext = CommandModuleContext<CommandModuleType.Prefix>;
/** The context a message context menu command handler receives. */
export type MessageContextCommandContext = CommandModuleContext<CommandModuleType.MessageContext>;
/** The context a user context menu command handler receives. */
export type UserContextCommandContext = CommandModuleContext<CommandModuleType.UserContext>;
/** The context a slash command handler receives when `guildOnly: true` guarantees a guild. */
export type GuildSlashCommandContext = GuildCommandModuleContext<CommandModuleType.Slash>;
/** The context a prefix command handler receives when `guildOnly: true` guarantees a guild. */
export type GuildPrefixCommandContext = GuildCommandModuleContext<CommandModuleType.Prefix>;
/** The context a message context menu command handler receives when `guildOnly: true` guarantees a guild. */
export type GuildMessageContextCommandContext = GuildCommandModuleContext<CommandModuleType.MessageContext>;
/** The context a user context menu command handler receives when `guildOnly: true` guarantees a guild. */
export type GuildUserContextCommandContext = GuildCommandModuleContext<CommandModuleType.UserContext>;

type ScopedContext<T extends CommandModuleType, InGuild extends boolean> = InGuild extends true
    ? GuildCommandModuleContext<T>
    : CommandModuleContext<T>;

/** Hook context for a command of kind `T`, including its typed `module`. */
export type CommandModuleHookContext<T extends CommandModuleType> = CommandModuleContext<T> &
    ModuleHookContext<CommandModuleArgs<T>, true, AbstractCommandModule<T>>;

/** Hook context for any command kind; narrow with `"interaction" in ctx` or `"message" in ctx`. */
export type AnyCommandHookContext = { [K in CommandModuleType]: CommandModuleHookContext<K> }[CommandModuleType];

// --- Hooks ---
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Why a command invocation stopped before reaching its handler. */
export type CommandBlock =
    | ModuleBlock
    | ({
          kind: "permission";
      } & DistributiveOmit<Extract<PermissionTestResult, { passed: false }>, "passed">)
    | {
          kind: "unknownRoute";
          /** Unmatched subcommand path, or empty string when a prefix command received no subcommand token. */
          path: string;
      };

/** Lifecycle hooks for a command of kind `T`. */
export type CommandModuleHooks<T extends CommandModuleType> = ModuleHooks<
    CommandModuleArgs<T>,
    CommandModuleHookContext<T>,
    CommandBlock
>;

/** Lifecycle hooks shared across every command kind. */
export type AnyCommandModuleHooks = ModuleHooks<CommandModuleArgs<CommandModuleType>, AnyCommandHookContext, CommandBlock>;

// --- Command Module Options ---
/** Base options shared by all command modules. */
export type CommandModuleBaseOptions<T extends CommandModuleType> = Omit<
    ModuleOptions<CommandModuleArgs<T>, CommandModuleContext<T>, CommandModuleHookContext<T>, CommandModuleHooks<T>>,
    "singleInvocation" | "execute"
> &
    Omit<CommandRestrictions, "guildOnly"> & {
        /** Project-defined display and categorization metadata. */
        metadata?: CommandModuleMetadata;
        /** Command lifecycle hooks. */
        hooks?: CommandModuleHooks<T>;
        /** Skip overlapping invocations sharing the same key (`true` keys by command + user). @default false */
        singleInvocation?:
            | boolean
            | {
                  /** Returns the key used to deduplicate concurrent invocations. */
                  key(ctx: CommandModuleHookContext<T>): string;
              };
    };

/** Splits command options on `guildOnly` to narrow handler context when a guild is guaranteed. */
export type GuildOnlyOptions<InGuild, Anywhere> =
    | ({
          /** Require invocation in a guild; slash and context builders also default to guild-only contexts. @default false */
          guildOnly: true;
      } & InGuild)
    | ({
          /** Require invocation in a guild; slash and context builders also default to guild-only contexts. @default false */
          guildOnly?: false;
      } & Anywhere);

/** Command presentation metadata and project-defined fields. */
export interface CommandModuleMetadata extends ModuleMetadata {
    /** Command emoji. */
    emoji?: string;
    /** Command usage examples. */
    examples?: string[];
    /** Hide this command from help/listing output. @default false */
    hidden?: boolean;
}

// --- Subcommands ---
type ScopedSubcommand<T extends CommandModuleType, Fields, InGuild extends boolean> = Omit<
    CommandRestrictions,
    "guildOnly"
> &
    Fields &
    (InGuild extends true
        ? {
              /** Ignored when the parent command is already `guildOnly`. */
              guildOnly?: boolean;
              /** Subcommand handler. */
              execute(ctx: GuildCommandModuleContext<T>): Promise<unknown> | unknown;
          }
        : | {
                /** Require invocation in a guild. @default false */
                guildOnly: true;
                /** Subcommand handler. */
                execute(ctx: GuildCommandModuleContext<T>): Promise<unknown> | unknown;
            }
          | {
                /** Require invocation in a guild. @default false */
                guildOnly?: false;
                /** Subcommand handler. */
                execute(ctx: CommandModuleContext<T>): Promise<unknown> | unknown;
            });

/** Stored subcommand definition after module construction. */
export type ResolvedSubcommand<T extends CommandModuleType, Fields> = CommandRestrictions &
    Fields & { execute(ctx: CommandModuleContext<T>): Promise<unknown> | unknown };

interface PrefixSubcommandFields {
    /** Additional lowercase names that route to this subcommand. @default [] */
    aliases?: string[];
    /** Short description of the subcommand. */
    description?: string;
}

interface SlashSubcommandFields {
    /** Defer before the handler runs (`"ephemeral"` defers privately). @default false */
    deferReply?: CommandDeferReply;
    /** Autocomplete handler for this subcommand's options. */
    autocomplete?: SlashCommandAutocompleteHandler;
}

/** Prefix subcommand definition; restrictions run after the parent command's pass. */
export type PrefixCommandModuleSubcommand<InGuild extends boolean = false> = ScopedSubcommand<
    CommandModuleType.Prefix,
    PrefixSubcommandFields,
    InGuild
>;
export type ResolvedPrefixSubcommand = ResolvedSubcommand<CommandModuleType.Prefix, PrefixSubcommandFields>;

/** Slash subcommand definition; restrictions run after the parent command's pass. */
export type SlashCommandModuleSubcommand<InGuild extends boolean = false> = ScopedSubcommand<
    CommandModuleType.Slash,
    SlashSubcommandFields,
    InGuild
>;
export type ResolvedSlashSubcommand = ResolvedSubcommand<CommandModuleType.Slash, SlashSubcommandFields>;

type RoutedHandlers<T extends CommandModuleType, Subcommand, InGuild extends boolean> = {
    /** Fallback handler on prefix commands, or sole handler on slash commands when `subcommands` is omitted. */
    execute?(ctx: ScopedContext<T, InGuild>): unknown;
    /** Subcommand handlers keyed by name (or `group:subcommand` for grouped slash subcommands). */
    subcommands?: Record<string, Subcommand>;
};

// --- App Command Module Types ---
export type CommandDeferReply = boolean | "ephemeral";

/** Registration scopes for an application command. */
export interface AppCommandRegistrationRules {
    /** Guilds to register this command in during sync. */
    guilds?: GuildResolvable[];
    /** Register this command globally. @default true, or false when `guilds` is set */
    global?: boolean;
}

/** Resolved registration scopes with `global` decided. */
export type ResolvedAppCommandRegistration = AppCommandRegistrationRules & {
    /** Whether this command is registered globally. */
    global: boolean;
};

/** Options shared by slash and context menu commands. */
export type AppCommandModuleBaseOptions<T extends CommandModuleType> = Omit<
    CommandModuleBaseOptions<T>,
    "name" | "description"
> & {
    /** Defer before the handler runs (`"ephemeral"` defers privately). @default false */
    deferReply?: CommandDeferReply;
    /** Guild and global registration scopes. */
    registration?: AppCommandRegistrationRules;
};

// --- Concrete Module Options ---
/** Options for creating a `PrefixCommandModule`. */
export type PrefixCommandModuleOptions = CommandModuleBaseOptions<CommandModuleType.Prefix> & {
    /** Additional lowercase triggers for the command. @default [] */
    aliases?: string[];
} & GuildOnlyOptions<
        RoutedHandlers<CommandModuleType.Prefix, PrefixCommandModuleSubcommand<true>, true>,
        RoutedHandlers<CommandModuleType.Prefix, PrefixCommandModuleSubcommand, false>
    >;

/** Options for creating a `SlashCommandModule`. */
export type SlashCommandModuleOptions = AppCommandModuleBaseOptions<CommandModuleType.Slash> & {
    /** Discord.js `SlashCommandBuilder` instance or builder callback. */
    builder: SlashCommandBuilderResolvable | ((builder: SlashCommandBuilder) => SlashCommandBuilderResolvable);
    /** Autocomplete handler for this command's options. */
    autocomplete?: SlashCommandAutocompleteHandler;
} & GuildOnlyOptions<
        RoutedHandlers<CommandModuleType.Slash, SlashCommandModuleSubcommand<true>, true>,
        RoutedHandlers<CommandModuleType.Slash, SlashCommandModuleSubcommand, false>
    >;

/** Options for creating a message or user context menu command module. */
export type ContextCommandModuleOptions<T extends CommandModuleType.MessageContext | CommandModuleType.UserContext> =
    AppCommandModuleBaseOptions<T> & {
        /** Discord.js `ContextMenuCommandBuilder` instance or builder callback. */
        builder: ContextMenuCommandBuilder | ((builder: ContextMenuCommandBuilder) => ContextMenuCommandBuilder);
    } & GuildOnlyOptions<
            {
                /** Command handler. */
                execute(ctx: GuildCommandModuleContext<T>): unknown;
            },
            {
                /** Command handler. */
                execute(ctx: CommandModuleContext<T>): unknown;
            }
        >;
