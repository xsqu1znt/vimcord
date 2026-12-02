import { MongoosePluginError } from "./MongoosePluginError.js";

/** Thrown by `fetch(filter, { required: true })` when no document matches. */
export class DocumentNotFoundError extends MongoosePluginError {
    /** The collection that was searched. */
    readonly collection: string;
    /** The filter that matched nothing. */
    readonly filter: unknown;

    constructor(collection: string, filter: unknown) {
        super(`No document in ${collection} matches the filter`);
        this.name = "DocumentNotFoundError";
        this.collection = collection;
        this.filter = filter;
    }
}
