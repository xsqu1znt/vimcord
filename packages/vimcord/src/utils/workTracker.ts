/** How one piece of tracked work ended. */
export interface WorkOutcome {
    /** The error the work threw, even when a hook such as `onError` already handled it. */
    error?: Error;
}

/** `handler` work counts as handling its trigger; `routing` work only resolves which handler runs. */
export type WorkKind = "handler" | "routing";

type WorkReporter = (trigger: object, work: Promise<WorkOutcome>, kind: WorkKind) => void;

let reporter: WorkReporter | undefined;

/**
 * Installs the observer that `vimcord/testing` uses to know when a message or interaction's handlers finish.
 * Pass `undefined` to remove it. Production never installs one, so every report is a no-op there.
 */
export function setWorkReporter(next: WorkReporter | undefined): void {
    reporter = next;
}

/** Whether a reporter is installed, so callers can skip building a report nobody reads. */
export function isTrackingWork(): boolean {
    return reporter !== undefined;
}

/** Reports work started by `trigger` (the message or interaction that caused it). */
export function reportWork(trigger: unknown, work: Promise<WorkOutcome>, kind: WorkKind = "handler"): void {
    if (!reporter || typeof trigger !== "object" || trigger === null) return;
    reporter(trigger, work, kind);
}

/** Reports an error a handler caught and only logged, so its trigger's work still fails. */
export function reportCaughtError(trigger: unknown, error: unknown): void {
    if (!reporter) return;
    reportWork(trigger, Promise.resolve({ error: error instanceof Error ? error : new Error(String(error)) }));
}
