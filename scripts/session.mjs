import { DEFAULT_FRAME, LOG, MODULE_ID } from "./const.mjs";
import { loadImage, originalSize, withCacheBuster } from "./image-loader.mjs";
import { BUFFER_SOURCES, copyToCanvas, createCanvas, isPristine } from "./picture.mjs";
import { canvasToFile, uploadToStorage } from "./storage.mjs";

/**
 * The work in progress, kept per actor in the flag `session`, with one draft file per edited buffer.
 *
 * Positions are pixels at the resolution the session was saved with (`resolution`); `loadSession` converts them when
 * the user's Token Resolution is a different one. Sessions from before 14.8.0 (flags `lastState` and `drafts`) are
 * converted by `fromLegacy` and removed with the next save.
 */

const SESSION_VERSION = 2;

const LAYERS = ["art", "frame", "background", "portrait"];

const DEFAULT_TOOLS = {
    eraserMode: "remove", eraserSize: 50,
    breakOutMode: "add", breakOutSize: 50,
    paintMode: "add", paintSize: 20, paintColor: "#ff0000",
    chromaColor: "#00ff00", chromaTolerance: 50
};

const transforms = t => ({ x: t?.x || 0, y: t?.y || 0, scale: t?.scale || 1, rotation: t?.rotation || 0 });
const effects = fx => ({ shadowBlur: fx?.shadowBlur || 0, shadowColor: fx?.shadowColor || "#000000", fill: fx?.fill || null });

/**
 * Convert a session saved before 14.8.0.
 * @param {object} old  The flag `lastState`.
 * @returns {object}
 */
function fromLegacy(old) {
    const { token = {}, avatar = {}, drafts } = old;
    const oldFx = fx => effects({ ...fx, fill: fx?.backgroundColor });
    const session = {
        portrait: old.portrait ?? old.sourcePath ?? null,
        padding: old.dynamicRingScale,
        useFoundryRing: old.useFoundryRing,
        portraitRatio: old.avatarAspectRatio,
        hasBreakOut: old.hasPopOutContent,
        layers: {
            art: { ...transforms(token.transforms), path: old.sourcePath ?? null },
            background: { ...transforms(token.background?.transforms), path: token.background?.path ?? null },
            portrait: transforms(avatar.transforms)
        },
        fx: { token: oldFx(token.fx), portrait: oldFx(avatar.fx) },
        tools: {
            eraserMode: old.eraserMode, eraserSize: old.eraserSize,
            breakOutMode: old.popOutMode, breakOutSize: old.popOutSize,
            paintMode: old.paintMode, paintSize: old.paintSize, paintColor: old.paintColor,
            chromaColor: old.chromaColor, chromaTolerance: old.chromaTolerance
        },
        drafts: { art: drafts?.token, frame: drafts?.frame, background: drafts?.background, breakOut: drafts?.popout, paint: drafts?.paint }
    };
    if (token.frame && ("path" in token.frame)) session.layers.frame = { ...transforms(token.frame.transforms), path: token.frame.path };
    // Dropped art that was never uploaded: its draft is the only copy
    if (!session.layers.art.path && session.drafts.art) {
        session.layers.art.path = session.drafts.art;
        session.drafts.art = null;
    }
    return session;
}

/**
 * Read an actor's session, filling gaps with the frame, ring mode and padding this user used last.
 * @param {Actor} actor
 * @param {number} resolution  The user's Token Resolution.
 * @returns {{state: object, tools: object, drafts: object, layers: object, isNew: boolean, isLegacy: boolean}}
 *   `state` is the picture's state and `layers` the image path (and original width) of each layer. `isNew` means
 *   the actor has no session.
 */
export function loadSession(actor, resolution) {
    const legacy = actor.getFlag(MODULE_ID, "lastState");
    const current = actor.getFlag(MODULE_ID, "session");
    const isLegacy = !current && !!legacy;
    const saved = current ? foundry.utils.deepClone(current) : legacy ? fromLegacy(foundry.utils.deepClone(legacy)) : {};
    const last = game.settings.get(MODULE_ID, "lastTokenShape") ?? {};

    const layers = { ...saved.layers };
    const drafts = { ...saved.drafts };
    if (!layers.frame) {
        layers.frame = { ...transforms(last.frame?.transforms), path: (last.frame && ("path" in last.frame)) ? last.frame.path : defaultFrame() };
        rescale(layers.frame, resolution / (last.resolution || resolution), { keepScale: true });
    }

    // The portrait was changed outside the studio: start from the new one, without what was erased on the old art.
    // Position, zoom and everything else stay.
    if (saved.portrait && (saved.portrait !== actor.img)) {
        if (layers.art) delete layers.art.path;
        drafts.art = drafts.portrait = null;
    }

    const state = {
        layers: Object.fromEntries(LAYERS.map(key => [key, transforms(layers[key])])),
        fx: { token: effects(saved.fx?.token), portrait: effects(saved.fx?.portrait) },
        padding: saved.padding || last.dynamicRingScale || 1,
        useFoundryRing: saved.useFoundryRing ?? last.useFoundryRing ?? false,
        portraitRatio: saved.portraitRatio || 1,
        hasBreakOut: !!saved.hasBreakOut
    };
    const tools = Object.fromEntries(Object.entries(DEFAULT_TOOLS).map(([key, value]) => [key, saved.tools?.[key] ?? value]));

    const ratio = resolution / (saved.resolution || resolution);
    if (ratio !== 1) {
        for (const key of LAYERS) {
            if ((key !== "frame") || saved.layers?.frame) rescale(state.layers[key], ratio, { keepScale: key === "frame" });
        }
        for (const fx of Object.values(state.fx)) fx.shadowBlur *= ratio;
        for (const key of ["eraserSize", "breakOutSize", "paintSize"]) tools[key] = Math.max(1, Math.round(tools[key] * ratio));
    }

    return {
        state, tools, drafts, isLegacy, isNew: !saved.layers,
        layers: Object.fromEntries(["art", "frame", "background"].map(key => [key, {
            path: layers[key]?.path ?? null, width: layers[key]?.width ?? null
        }]))
    };
}

/** Convert a layer to another resolution. The frame's scale is relative to a grid square already. */
function rescale(layer, ratio, { keepScale }) {
    layer.x *= ratio;
    layer.y *= ratio;
    if (!keepScale) layer.scale *= ratio;
}

/** @returns {string} */
export function defaultFrame() {
    return game.settings.get(MODULE_ID, "defaultFrame") || DEFAULT_FRAME;
}

/**
 * @param {import("./picture.mjs").Picture} picture
 * @param {object} options
 * @param {object} options.tools
 * @param {object} options.drafts    Draft path per buffer
 * @param {string} options.portrait  The actor's portrait this session belongs to
 * @returns {object} The data for the `session` flag.
 */
export function serializeSession(picture, { tools, drafts, portrait }) {
    const { state, sources, resolution } = picture;
    const layers = foundry.utils.deepClone(state.layers);
    for (const [key, source] of Object.entries(sources)) {
        layers[key].path = source?.path ?? null;
        // The stored file can be smaller than the original (very large art); the layer's scale refers to the original
        layers[key].width = source?.image ? originalSize(source.image).width : (source?.width ?? null);
    }
    return {
        version: SESSION_VERSION, resolution, portrait, ...foundry.utils.deepClone(state), layers,
        tools: Object.fromEntries(Object.keys(DEFAULT_TOOLS).map(key => [key, tools[key]])), drafts
    };
}

/**
 * Remember the frame or ring and the padding for this user, for actors that don't have their own yet.
 * @param {import("./picture.mjs").Picture} picture
 */
export async function rememberTokenShape({ state, sources, resolution }) {
    const shape = {
        frame: { path: sources.frame?.path ?? null, transforms: { ...state.layers.frame } },
        useFoundryRing: state.useFoundryRing,
        dynamicRingScale: state.padding,
        resolution
    };
    const previous = game.settings.get(MODULE_ID, "lastTokenShape");
    if (JSON.stringify(previous) !== JSON.stringify(shape)) await game.settings.set(MODULE_ID, "lastTokenShape", shape);
}

/* ------------------------------------------- */
/*  Drafts                                     */
/* ------------------------------------------- */

/**
 * The draft files of a session. Erasing only changes how transparent an image is, so for image layers the draft is
 * a mask that is applied to the original again: small, and the image never loses quality. The paint and Break Out
 * layers are stored as they are.
 */
export class DraftStore {
    /**
     * @param {Actor} actor
     * @param {Record<string, string|null>} paths  Saved draft paths by buffer.
     */
    constructor(actor, paths) {
        // Every window writes files of its own and only overwrites those. Copied actors, unlinked tokens and copied
        // worlds point at the same files as the original, so changing existing ones would change their work, too.
        this.suffix = `${actor.isToken ? actor.uuid.replaceAll(".", "-") : actor.id}_${foundry.utils.randomID()}`;
        /** @type {Record<string, {path: string|null, buffer?: HTMLCanvasElement, unread?: boolean, source?: object}>} */
        this.entries = Object.fromEntries(Object.keys(BUFFER_SOURCES).map(key => [key, { path: paths?.[key] ?? null }]));
    }

    /**
     * Put the saved drafts into the picture's buffers. Drafts that can't be read right now are kept for later.
     * @param {import("./picture.mjs").Picture} picture
     */
    async restore(picture) {
        await Promise.all(Object.entries(this.entries).map(async ([key, entry]) => {
            if (!entry.path) return;
            entry.source = picture.sources[BUFFER_SOURCES[key]];
            entry.unread = true;
            if (!picture.buffers[key]) return;
            try {
                const image = await loadImage(withCacheBuster(entry.path)); // Drafts are overwritten in place
                const buffer = copyToCanvas(picture.buffers[key]);
                if (BUFFER_SOURCES[key]) applyMask(buffer, image);
                else buffer.getContext("2d").drawImage(image, 0, 0, buffer.width, buffer.height);
                picture.buffers[key] = entry.buffer = buffer;
                entry.unread = false;
            } catch (err) {
                console.error(`${LOG} Failed to load draft:`, entry.path, err);
            }
        }));
    }

    /**
     * Upload the drafts that changed.
     * @param {import("./picture.mjs").Picture} picture
     * @returns {Promise<{paths: Record<string, string|null>, error: Error|null}>}
     */
    async save(picture) {
        let error = null;
        await Promise.all(Object.entries(this.entries).map(async ([key, entry]) => {
            const buffer = picture.buffers[key];
            const source = picture.sources[BUFFER_SOURCES[key]];
            if (!buffer || isPristine(buffer)) {
                const waiting = entry.unread && (entry.source === source);
                if (!waiting) this.entries[key] = { path: null };
                return;
            }
            if (entry.path && (entry.buffer === buffer)) return; // Unchanged
            try {
                const isMask = !!BUFFER_SOURCES[key];
                const file = await canvasToFile(isMask ? toMask(buffer) : buffer, `${isMask ? "mask" : "draft"}_${key}_${this.suffix}.png`);
                this.entries[key] = { path: await uploadToStorage(file), buffer, source };
            } catch (err) {
                error = err;
                // The previous draft is better than none, unless it belongs to another image
                if (entry.source !== source) this.entries[key] = { path: null };
            }
        }));
        return { paths: Object.fromEntries(Object.entries(this.entries).map(([key, { path }]) => [key, path])), error };
    }
}

/** @returns {HTMLCanvasElement} White, as transparent as `buffer`. */
function toMask(buffer) {
    const mask = createCanvas(buffer.width, buffer.height);
    const ctx = mask.getContext("2d");
    ctx.drawImage(buffer, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, mask.width, mask.height);
    return mask;
}

/**
 * Make `buffer` as transparent as `mask` (stretched to the same size). Drafts from before 14.8.0 are whole images;
 * only their transparency is used, too.
 */
function applyMask(buffer, mask) {
    const { width, height } = buffer;
    const scaled = createCanvas(width, height).getContext("2d", { willReadFrequently: true });
    scaled.drawImage(mask, 0, 0, width, height);
    const alpha = scaled.getImageData(0, 0, width, height).data;
    const ctx = buffer.getContext("2d");
    const image = ctx.getImageData(0, 0, width, height);
    for (let i = 3; i < alpha.length; i += 4) image.data[i] = Math.min(image.data[i], alpha[i]);
    ctx.putImageData(image, 0, 0);
}
