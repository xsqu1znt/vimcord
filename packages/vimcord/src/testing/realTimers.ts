// Captured when `vimcord/testing` is imported, so runner fake timers (`vi.useFakeTimers`, `t.mock.timers`) control
// vimcord's collector and timeout timers without freezing the toolkit's own waits.
const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const realSetImmediate = globalThis.setImmediate.bind(globalThis);

/** Resolves on the next macrotask, after every pending microtask has run. */
export function nextMacrotask(): Promise<void> {
    return new Promise(resolve => realSetImmediate(resolve));
}

/** Runs `fn` after `ms` of real time and returns a canceller. */
export function afterRealTime(ms: number, fn: () => void): () => void {
    const timer = realSetTimeout(fn, ms);
    return () => realClearTimeout(timer);
}
