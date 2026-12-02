import type { Vimcord } from "@/client/Vimcord.js";
import type { VimcordCLI } from "./VimcordCLI.js";

let activeCLI: VimcordCLI | undefined;

/** Returns the active process CLI, when one has been initialized. */
export function getActiveCLI(): VimcordCLI | undefined {
    return activeCLI;
}

/** Installs the one process-wide CLI instance. */
export function activateCLIController(cli: VimcordCLI): void {
    if (activeCLI && activeCLI !== cli) throw new Error("The Vimcord CLI has already been initialized");
    activeCLI = cli;
}

/** Releases the CLI instance when its runtime stops. */
export function deactivateCLIController(cli: VimcordCLI): void {
    if (activeCLI === cli) activeCLI = undefined;
}

/** Returns whether a client is currently attached to the running CLI. */
export function isCLIEnabledFor(client: Vimcord): boolean {
    return activeCLI?.hasClient(client) === true;
}
