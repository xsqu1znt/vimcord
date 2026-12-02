import { VimcordError } from "./VimcordError.js";

/** Reports a plugin lifecycle failure. */
export class PluginError extends VimcordError {
    constructor(message: string, options?: ErrorOptions) {
        super(message, "PLUGIN_ERROR", options);
        this.name = "PluginError";
    }
}
