import { getActiveCLI } from "./clientState.js";
import { VimcordCLI } from "./VimcordCLI.js";

/** Initializes the one process-wide, promptless Vimcord CLI. */
export function setupCLI(): VimcordCLI {
    if (getActiveCLI()) throw new Error("The Vimcord CLI has already been initialized");

    const cli = new VimcordCLI();
    try {
        return cli.start();
    } catch (error) {
        cli.stop();
        throw error;
    }
}

/** Returns the active process CLI, when `setupCLI()` has initialized one. */
export function getCLI(): VimcordCLI | undefined {
    return getActiveCLI();
}
