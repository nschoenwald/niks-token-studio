import { BUILTIN_FRAMES, MODULE_ID } from "./const.mjs";
import { defaultFrame } from "./session.mjs";

/**
 * The frame list, remembered per user: the frames that ship with the module and the default frame, plus the ones the
 * user added, minus the ones they took off. Only these changes are stored, so new built-in frames still show up.
 */

/** @returns {{added: string[], removed: string[]}} */
function changes() {
    const { added = [], removed = [] } = game.settings.get(MODULE_ID, "frameList") ?? {};
    return { added, removed };
}

/** @returns {string[]} Frame paths. */
export function listFrames() {
    const { added, removed } = changes();
    return [...new Set([...BUILTIN_FRAMES, defaultFrame(), ...added])].filter(path => !removed.includes(path));
}

/**
 * Add a frame, or bring back one that was taken off.
 * @param {string} path
 */
export async function addFrame(path) {
    if (listFrames().includes(path)) return;
    const { added, removed } = changes();
    const isDefault = BUILTIN_FRAMES.includes(path) || (path === defaultFrame());
    await game.settings.set(MODULE_ID, "frameList", {
        added: (isDefault || added.includes(path)) ? added : [...added, path],
        removed: removed.filter(p => p !== path)
    });
}

/**
 * Take a frame off the list. The file stays.
 * @param {string} path
 */
export async function removeFrame(path) {
    const { added, removed } = changes();
    const isDefault = BUILTIN_FRAMES.includes(path) || (path === defaultFrame());
    await game.settings.set(MODULE_ID, "frameList", {
        added: added.filter(p => p !== path),
        removed: (isDefault && !removed.includes(path)) ? [...removed, path] : removed
    });
}
