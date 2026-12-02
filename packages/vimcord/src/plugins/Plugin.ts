import type { HealthProbe } from "@/cli/types.js";
import type { Vimcord } from "@/client/Vimcord.js";

/** Context passed to a plugin during install; registered health probes are removed on uninstall. */
export interface VimcordPluginContext {
    /** Client installing the plugin. */
    client: Vimcord;
    /** Registers client-scoped health probes shown in the CLI `/ping` command. */
    health: {
        /** Registers a health probe for this plugin. */
        register(probe: HealthProbe): void;
    };
}

/** Base class for plugins managed by the client lifecycle. */
export abstract class VimcordPlugin {
    /** Unique plugin name shown in logs and startup output. */
    abstract name: string;
    /** Short description of the plugin. */
    description?: string;
    /** Plugin version string. */
    version?: string;

    /** Names of plugins that must be installed before this one. @default [] */
    dependencies?: string[];

    /** Installs the plugin and registers any client contributions. */
    abstract install(context: VimcordPluginContext): Promise<void> | void;
    /** Runs during `login()` after every plugin is installed, before modules load and the gateway connects. */
    onPluginsInstalled?(context: VimcordPluginContext): Promise<void> | void;
    /**
     * Runs during `login()` once the client is ready (`client.user` is set), before commands start routing.
     * A failure aborts the login and disconnects the client.
     */
    onReady?(context: VimcordPluginContext): Promise<void> | void;
    /** Releases plugin resources on destroy or failed login. */
    uninstall?(): Promise<void> | void;
}
