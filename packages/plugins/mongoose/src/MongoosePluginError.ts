import { PluginError } from "vimcord";

/** Error thrown for Mongoose plugin failures, such as a missing connection. */
export class MongoosePluginError extends PluginError {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = "MongoosePluginError";
    }
}
