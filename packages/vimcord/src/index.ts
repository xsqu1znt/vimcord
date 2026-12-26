export { AbstractModule } from "./abstracts/AbstractModule.js";
export type { ModuleEnvironment, ModuleMetadata, ModuleBlock, ModuleRunResult } from "./abstracts/AbstractModule.js";
export { AbstractCommandModule } from "./abstracts/commands/AbstractCommandModule.js";
export { CommandModuleType } from "./abstracts/commands/CommandModuleTypeKit.js";
export type {
    SlashCommandAutocompleteContext,
    CommandModuleContext,
    GuildCommandModuleContext,
    SlashCommandContext,
    PrefixCommandContext,
    MessageContextCommandContext,
    UserContextCommandContext,
    GuildSlashCommandContext,
    GuildPrefixCommandContext,
    GuildMessageContextCommandContext,
    GuildUserContextCommandContext,
    CommandModuleHookContext,
    AnyCommandHookContext,
    CommandBlock,
    CommandModuleHooks,
    CommandModuleMetadata,
    PrefixCommandModuleSubcommand,
    SlashCommandModuleSubcommand,
    PrefixCommandModuleOptions,
    SlashCommandModuleOptions,
    ContextCommandModuleOptions
} from "./abstracts/commands/CommandModuleTypeKit.js";
export { Vimcord } from "./client/Vimcord.js";
export type { VimcordClientOptions } from "./client/Vimcord.js";
export type { StaffOptions } from "./client/globals.js";
export type { CommandFilter } from "./client/managers/BaseCommandManager.js";
export type { CommandPrefix } from "./client/managers/CommandManager.js";
export type { AppModules, AppModuleImports, AppModuleImportOptions } from "./client/managers/ModuleManager.js";
export type { VimcordStatusActivity, VimcordStatusProfile, VimcordStatusConfig } from "./client/StatusManager.js";
export type { CLITableColumn, CLITableRow } from "./cli/CLILogger.js";
/** CLI output API supplied to custom commands. */
export type CLILogger = import("./cli/CLILogger.js").CLILogger;
export { hasCLIFlag, getCLIFlagValues, getCLIFlagValue } from "./cli/parser.js";
export { setupCLI, getCLI } from "./cli/setupCLI.js";
export type { CLICommandContext, CLICommand, HealthProbeResult, HealthProbeContext, HealthProbe } from "./cli/types.js";
/** Process-wide CLI returned by setupCLI and getCLI. */
export type VimcordCLI = import("./cli/VimcordCLI.js").VimcordCLI;
export type { GlobalCommandHooks } from "./commands/commandHooks.js";
export { testCommandPermissions, MissingPermissionReason } from "./commands/commandPermissions.js";
export type { CommandAccess, CommandRestrictions, PermissionTestResult } from "./commands/commandPermissions.js";
export { ModuleError } from "./errors/ModuleError.js";
export { PluginError } from "./errors/PluginError.js";
export { VimcordError } from "./errors/VimcordError.js";
export { EventModule } from "./modules/EventModule.js";
export type { EventModuleOptions, EventContext, VimcordClientEvents } from "./modules/EventModule.js";
export { MessageContextCommandModule } from "./modules/commands/MessageContextCommandModule.js";
export { PrefixCommandModule } from "./modules/commands/PrefixCommandModule.js";
export { SlashCommandModule } from "./modules/commands/SlashCommandModule.js";
export { UserContextCommandModule } from "./modules/commands/UserContextCommandModule.js";
export { VimcordPlugin } from "./plugins/Plugin.js";
export type { VimcordPluginContext } from "./plugins/Plugin.js";
export { BetterCollector } from "./ux/betterCollector.js";
export type { CollectorResolveContext, BetterCollectorOptions } from "./ux/betterCollector.js";
export { BetterContainer } from "./ux/BetterContainer.js";
export type {
    BetterContainerOptions,
    BetterContainerSectionOptions,
    BetterContainerMediaItem,
    BetterContainerThumbnailOptions,
    BetterContainerOverflowMenuItem,
    BetterContainerOverflowMenuGroup,
    BetterContainerOverflowMenuResolvable,
    BetterContainerCollapsibleBody,
    BetterContainerCollapsibleItem,
    BetterContainerSeparatorOptions
} from "./ux/BetterContainer.js";
export { BetterEmbed } from "./ux/betterEmbed.js";
export type {
    BetterEmbedData,
    BetterEmbedAuthor,
    BetterEmbedTitle,
    BetterEmbedFooter,
    BetterEmbedDescriptionLine
} from "./ux/betterEmbed.js";
export { BetterModal } from "./ux/betterModal.js";
export type {
    BetterModalOptions,
    BetterModalSubmitResult,
    AwaitModalSubmitOptions,
    ModalShowableInteraction
} from "./ux/betterModal.js";
export { dynaSend } from "./ux/dynaSend.js";
export type { SendHandler, TriggeredMessage, SentMessage, DynaSendOptions } from "./ux/dynaSend.js";
export { Paginator } from "./ux/paginator.js";
export type {
    PageResolvable,
    PageIndex,
    PaginatorChapterInput,
    PaginateEvent,
    PaginatorResolveContext,
    PaginatorOptions,
    PaginatorNav,
    PaginatorPageLoaderContext
} from "./ux/paginator.js";
export { promptMessage } from "./ux/prompt.js";
export type {
    PromptStatus,
    PromptMessageOptions,
    PromptMessageResult,
    PromptResolveContext,
    PromptButtonResolvable
} from "./ux/prompt.js";
export type {
    Participant,
    ParticipantsOption,
    TimingOptions,
    ResolveAction,
    ResolvePayload,
    OnResolve
} from "./ux/shared.js";
export type { UxConfig } from "./ux/uxConfig.js";
export { stripAnsi, DEFAULT_COLORS, Logger } from "./utils/Logger.js";
export type { LoggerOptions, LoaderOptions, LoaderHandle } from "./utils/Logger.js";
export { fetchRole, fetchMember } from "./utils/clientUtils.js";
export { getPackageVersion } from "./utils/packageVersion.js";
export { getDevMode } from "./utils/process.js";
