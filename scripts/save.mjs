import { LOG, MODULE_ID, loc } from "./const.mjs";
import { DEFAULT_SUBJECT_THICKNESS } from "./ring-preview.mjs";
import {
    canvasToFile, ensureFolder, fileName, parseLocation, sameFolder, storageFolder, tokenBaseName, tokenFiles,
    tokenNumber, uploadTo, withVersion
} from "./storage.mjs";

/**
 * Writing finished tokens and putting them on the actor.
 */

/**
 * The document whose token image the studio replaces: the token itself for unlinked tokens, else the prototype.
 * @param {Actor} actor
 */
export const tokenSource = actor => actor.isToken ? actor.token : actor.prototypeToken;

/**
 * Save the token as `<portrait name>-token-<number>.webp`, next to the actor's portrait when the "Token Location"
 * setting asks for it and that folder can be used, otherwise in the storage folder. When the folder already has
 * tokens of this portrait, asks whether to overwrite one or save a new number.
 * @param {Actor} actor
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<{path: string, fallback: boolean}|null>} The stored path, and whether it went to the storage
 *                                                            folder although the setting asked for the portrait's
 *                                                            folder. Null when the user cancelled.
 */
export async function writeToken(actor, canvas) {
    const base = tokenBaseName(actor.img, actor.name.slugify({ strict: true }));
    const wantsPortraitFolder = game.settings.get(MODULE_ID, "tokenLocation") === "portrait";
    const targets = [{ target: storageFolder(), create: true }];
    const nextToPortrait = wantsPortraitFolder ? parseLocation(actor.img) : null;
    if (nextToPortrait) targets.unshift({ target: nextToPortrait, create: false });

    let lastError;
    for (const { target, create } of targets) {
        let existing;
        try {
            if (create) await ensureFolder(target);
            existing = await tokenFiles(target, base);
        } catch (err) {
            lastError = err;
            console.warn(`${LOG} Could not save the token in ${target.source}:${target.path || "/"}, trying the next folder.`, err);
            continue;
        }

        let number = Math.max(0, ...existing.keys()) + 1;
        let overwrite = false;
        const replaceable = replaceableToken(actor, existing, base, target);
        if (replaceable) {
            const choice = await askOverwrite(existing.get(replaceable), `${base}-token-${number}.webp`);
            if (!choice) return null;
            if (choice === "overwrite") {
                number = replaceable;
                overwrite = true;
            }
        }

        // Upload errors aren't caught here: after the user chose a file, quietly saving elsewhere would surprise
        const path = await uploadTo(target, await canvasToFile(canvas, `${base}-token-${number}.webp`, 0.9));
        return { path: overwrite ? withVersion(path) : path, fallback: wantsPortraitFolder && create };
    }
    throw lastError;
}

/**
 * The token file a save could overwrite: the one the actor uses when it is one of `existing`, otherwise the highest
 * number. Only WebP files, since the new token is saved as WebP under the same name.
 * @param {Actor} actor
 * @param {Map<number, string>} existing  From `tokenFiles`.
 * @param {string} base
 * @param {object} target                 The folder `existing` is in.
 * @returns {number|null}
 */
function replaceableToken(actor, existing, base, target) {
    const isWebp = n => /\.webp$/i.test(existing.get(n) ?? "");
    const current = tokenSource(actor)?.texture?.src;
    const currentNumber = current ? tokenNumber(fileName(current), base) : null;
    if (currentNumber && isWebp(currentNumber) && sameFolder(parseLocation(current), target)) return currentNumber;
    const numbers = [...existing.keys()].filter(isWebp);
    return numbers.length ? Math.max(...numbers) : null;
}

/**
 * @param {string} existingName  The file that would be overwritten.
 * @param {string} newName       The file a new save would create.
 * @returns {Promise<"overwrite"|"new"|null>}  Null when the dialog was closed.
 */
function askOverwrite(existingName, newName) {
    const esc = foundry.utils.escapeHTML;
    return foundry.applications.api.DialogV2.wait({
        window: { title: loc("TokenExistsTitle"), icon: "fa-solid fa-floppy-disk" },
        content: `<p>${loc("TokenExistsContent", {
            existing: `<strong>${esc(existingName)}</strong>`,
            next: `<strong>${esc(newName)}</strong>`
        })}</p>`,
        buttons: [
            { action: "overwrite", label: loc("TokenOverwrite"), icon: "fa-solid fa-file-pen" },
            { action: "new", label: loc("TokenSaveNew"), icon: "fa-solid fa-file-circle-plus", default: true }
        ],
        rejectClose: false,
        modal: true
    });
}

/**
 * The token data for a saved image. With the Dynamic Token Ring, the ring covers exactly one grid square and the
 * image shows at padding × 2/3 of it, which is what the preview draws (`ringToCanvasRatio`).
 * @param {string} path
 * @param {{padding: number, useFoundryRing: boolean}} state
 * @returns {Record<string, any>} Changes relative to the token or prototype token.
 */
function tokenChanges(path, { padding, useFoundryRing }) {
    const scale = useFoundryRing ? padding * DEFAULT_SUBJECT_THICKNESS : padding;
    const changes = {
        "texture.src": path, "texture.scaleX": scale, "texture.scaleY": scale, "ring.enabled": useFoundryRing
    };
    if (useFoundryRing) Object.assign(changes, { "ring.subject.scale": scale, "ring.subject.texture": path });
    return changes;
}

/**
 * Use a saved image for the actor's prototype token and its tokens on the viewed scene, or only for the token itself
 * when the actor belongs to an unlinked token.
 * @param {Actor} actor
 * @param {string} path
 * @param {object} state           The picture's state.
 * @param {object} actorChanges    More changes to the actor, saved with the same update.
 */
export async function applyToken(actor, path, state, actorChanges) {
    const changes = tokenChanges(path, state);
    if (actor.isToken) {
        await actor.token.update(changes);
        if (!foundry.utils.isEmpty(actorChanges)) await actor.update(actorChanges);
        return;
    }
    const prototype = Object.fromEntries(Object.entries(changes).map(([key, value]) => [`prototypeToken.${key}`, value]));
    // A random image would treat the path as a search pattern, which doesn't match a path with a version
    if (actor.prototypeToken.randomImg) prototype["prototypeToken.randomImg"] = false;
    await actor.update({ ...prototype, ...actorChanges });
    const tokens = actor.getActiveTokens(false, true);
    if (tokens.length) await canvas.scene.updateEmbeddedDocuments("Token", tokens.map(t => ({ _id: t.id, ...changes })));
}
