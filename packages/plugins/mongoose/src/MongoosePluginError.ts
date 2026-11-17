import { PluginError } from "vimcord";

/** Thrown for plugin misuse and failures, such as a missing connection; `DocumentNotFoundError` extends it. */
export class MongoosePluginError extends PluginError {
    constructor(message: string) {
        super(message);
        this.name = "MongoosePluginError";
    }
}
