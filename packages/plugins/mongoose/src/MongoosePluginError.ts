import { PluginError } from "vimcord";

/** Error thrown for Mongoose plugin failures, such as a missing connection. */
export class MongoosePluginError extends PluginError {
    constructor(message: string) {
        super(message);
        this.name = "MongoosePluginError";
    }
}
