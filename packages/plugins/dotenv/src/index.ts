import type { DotenvConfigOptions } from "dotenv";
import type { VimcordPluginContext } from "vimcord";

import { configDotenv } from "dotenv";
import { getPackageVersion, VimcordPlugin } from "vimcord";

/** Stable name used to register the dotenv plugin. */
export const PLUGIN_NAME = "dotenv";
/** Description of the dotenv plugin. */
export const PLUGIN_DESCRIPTION = "Configures dotEnv to inject environment variables.";
/** Installed version of the dotenv plugin. */
export const PLUGIN_VERSION = getPackageVersion("@vimcord/plugin-dotenv", "packages/plugins/dotenv") ?? "unknown";

/** Loads environment variables from `.env` before later plugins and login run. */
export class DotEnvPlugin extends VimcordPlugin {
    override name = PLUGIN_NAME;
    override description = PLUGIN_DESCRIPTION;
    override version = PLUGIN_VERSION;

    constructor(private config?: DotenvConfigOptions) {
        super();
    }

    /** Loads environment variables into `process.env`. */
    override install({ client }: VimcordPluginContext): void {
        configDotenv({ quiet: true, ...this.config });
        client.logger.plugin.success("dotenv", "Environment variables injected");
    }
}
