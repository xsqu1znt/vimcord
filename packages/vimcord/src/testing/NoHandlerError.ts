/** Rejects a message turn's `done` when no command or event module handled the message. */
export class NoHandlerError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "NoHandlerError";
    }
}
