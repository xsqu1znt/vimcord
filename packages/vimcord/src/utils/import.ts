import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ModuleError } from "@/errors/ModuleError.js";

/** A dynamically imported module and its source path. */
export interface ImportedModule<T> {
    module: T;
    path: string;
}

/** Returns the directory containing the process entrypoint. */
export function getProcessDir(): string {
    const mainPath = process.argv[1];
    if (!mainPath) return "";
    return path.dirname(mainPath);
}

/** Checks whether a filename is a TypeScript or JavaScript module matching a suffix. `null` matches every module. */
export function isTSOrJS(filename: string, suffix: string | string[] | null = null): boolean {
    // Declaration files sit next to compiled modules but have nothing to import.
    if (filename.endsWith(".d.ts")) return false;
    if (suffix === null) return filename.endsWith(".ts") || filename.endsWith(".js");
    const suffixes = typeof suffix === "string" ? [suffix] : suffix;
    return suffixes.some(s => filename.endsWith(`${s}.ts`) || filename.endsWith(`${s}.js`));
}

function walkFiles(dir: string, base = ""): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const relativePath = base ? path.join(base, entry.name) : entry.name;
        if (entry.isDirectory()) return walkFiles(path.join(dir, entry.name), relativePath);
        return entry.isFile() ? [relativePath] : [];
    });
}

/** Resolves and validates a module directory relative to the entry file, returning its recursive file list. */
export function walkModuleDir(dir: string): { root: string; files: string[] } {
    const root = path.resolve(getProcessDir(), dir);
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
        throw new ModuleError(`Module directory '${dir}' does not exist (resolved to '${root}')`);
    }
    return { root, files: walkFiles(root) };
}

/** Formats a module path for messages, marking relative paths with `./`. */
function displayPath(dir: string, filename: string): string {
    const joined = path.join(dir, filename);
    return path.isAbsolute(joined) ? joined : `./${joined}`;
}

/** Imports a list of relative file paths under `root` in parallel, reporting every failure. */
export async function importModuleFiles<T>(dir: string, root: string, files: string[]): Promise<ImportedModule<T>[]> {
    if (!files.length) return [];

    const results = await Promise.allSettled(
        files.map(async filename => {
            const moduleUrl = pathToFileURL(path.join(root, filename));
            return { module: (await import(moduleUrl.href)) as T, path: displayPath(dir, filename) };
        })
    );

    const failures = results.flatMap((result, i) =>
        result.status === "rejected" ? [{ i, error: result.reason as unknown }] : []
    );
    if (failures.length) {
        const details = failures.map(({ i, error }) => {
            const message = error instanceof Error ? error.message : String(error);
            return `'${displayPath(dir, files[i]!)}': ${message}`;
        });
        throw new ModuleError(`Failed to import ${details.join("\n")}`, { cause: failures[0]!.error });
    }

    return results.map(result => (result as PromiseFulfilledResult<ImportedModule<T>>).value);
}

/**
 * Recursively imports matching modules from a directory relative to the entry file. Throws naming the directory when it is missing or has no matches, and naming every file that fails to import.
 * @param dir Directory to search
 * @param suffix Filename suffixes to import; `null` imports every module
 * @param allowEmpty Returns nothing instead of throwing when no file matches
 */
export async function importModulesFromDir<T>(
    dir: string,
    suffix: string | string[] | null,
    allowEmpty = false
): Promise<ImportedModule<T>[]> {
    const { root, files } = walkModuleDir(dir);
    const matched = files.filter(filename => isTSOrJS(filename, suffix));
    if (!matched.length) {
        if (allowEmpty) return [];
        throw new ModuleError(`Module directory '${dir}' has no modules matching suffix ${JSON.stringify(suffix)}`);
    }

    return importModuleFiles<T>(dir, root, matched);
}
