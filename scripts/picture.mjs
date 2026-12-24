import { originalSize, setSourceScale, sourceScale } from "./image-loader.mjs";

/**
 * The picture being edited: layer positions and effects (`state`), the editable image buffers and the images they
 * came from (`sources`), plus the undo history. No DOM and no saving in here.
 *
 * Lengths in `state` are pixels of the token canvas at the picture's resolution (one grid square). Sessions remember
 * that resolution and convert when it changed (see session.mjs).
 *
 * @typedef {object} LayerTransforms
 * @property {number} x
 * @property {number} y
 * @property {number} scale     Relative to the original image size (the frame: relative to one grid square)
 * @property {number} rotation  Degrees
 *
 * @typedef {object} LayerSource  Shared by reference between undo steps, so an upload counts for all of them.
 * @property {string|null} path   Where the image is stored; null for a dropped or pasted image not uploaded yet
 * @property {HTMLImageElement|HTMLCanvasElement|null} image  Null when the stored image couldn't be loaded
 */

/** Which source image each buffer is made from. `breakOut` and `paint` are only painted. */
export const BUFFER_SOURCES = {
    art: "art", portrait: "art", frame: "frame", background: "background", breakOut: null, paint: null
};

/** Smallest layer scale (wheel zoom and sliders). Low enough for large art fitted into the frame. */
const MIN_LAYER_SCALE = 0.01;

/** Undo keeps at most this many steps, and drops the oldest when the copied images pass the memory budget. */
const UNDO_MAX_STEPS = 100;
const UNDO_BYTE_BUDGET = 512 * 1024 * 1024;

/** Buffers that still match their source image, or are still empty: they need no draft. */
const PRISTINE = new WeakSet();

/**
 * @param {number} width
 * @param {number} height
 * @returns {HTMLCanvasElement}
 */
export function createCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

/**
 * @param {HTMLImageElement|HTMLCanvasElement} source
 * @returns {HTMLCanvasElement} An editable copy with the same pixels.
 */
export function copyToCanvas(source) {
    const copy = createCanvas(source.width, source.height);
    copy.getContext("2d", { willReadFrequently: true }).drawImage(source, 0, 0);
    setSourceScale(copy, sourceScale(source));
    return copy;
}

/** @returns {HTMLCanvasElement} */
function pristine(canvas) {
    PRISTINE.add(canvas);
    return canvas;
}

/** @returns {boolean} */
export const isPristine = buffer => PRISTINE.has(buffer);

export class Picture {
    /**
     * @param {object} state       See `loadSession`.
     * @param {number} resolution  Pixels per grid square.
     */
    constructor(state, resolution) {
        this.state = state;
        this.resolution = resolution;
        /** @type {{art: LayerSource|null, frame: LayerSource|null, background: LayerSource|null}} */
        this.sources = { art: null, frame: null, background: null };
        /** @type {Record<string, HTMLCanvasElement|null>} */
        this.buffers = { art: null, portrait: null, frame: null, background: null, breakOut: null, paint: null };
        for (const key of ["breakOut", "paint"]) this.buffers[key] = pristine(createCanvas(this.tokenSize, this.tokenSize));
        /** Counts in-place changes per buffer, so caches notice them. */
        this.versions = {};
    }

    /** @returns {number} Width and height of the token canvas: one grid square plus the padding. */
    get tokenSize() {
        return Math.round(this.resolution * this.state.padding);
    }

    /** @returns {{width: number, height: number}} */
    get portraitSize() {
        return { width: this.resolution, height: Math.round(this.resolution * this.state.portraitRatio) };
    }

    /**
     * The picture as it is now, for saving while editing goes on. Only valid between undo steps: later changes swap
     * in new buffers. Sources are shared, so an upload counts for the picture as well.
     * @returns {{state: object, buffers: object, sources: object, resolution: number}}
     */
    snapshot() {
        return {
            state: foundry.utils.deepClone(this.state), buffers: { ...this.buffers }, sources: { ...this.sources },
            resolution: this.resolution
        };
    }

    get minScale() {
        return MIN_LAYER_SCALE;
    }

    /** @returns {number} Art keeps its original pixel size, so larger tokens need a larger scale. */
    get maxScale() {
        return 5 * Math.max(1, this.resolution / 512);
    }

    /**
     * Give a layer a new image. The art also starts the portrait over.
     * @param {"art"|"frame"|"background"} key
     * @param {LayerSource|null} source
     */
    setSource(key, source) {
        this.sources[key] = source;
        for (const [buffer, from] of Object.entries(BUFFER_SOURCES)) {
            if (from === key) this.buffers[buffer] = source?.image ? pristine(copyToCanvas(source.image)) : null;
        }
    }

    /**
     * Change the padding, keeping what was painted centred.
     * @param {number} padding
     */
    setPadding(padding) {
        this.state.padding = padding;
        const size = this.tokenSize;
        for (const key of ["breakOut", "paint"]) {
            const old = this.buffers[key];
            const resized = createCanvas(size, size);
            const offset = (size - old.width) / 2;
            resized.getContext("2d").drawImage(old, offset, offset);
            this.buffers[key] = isPristine(old) ? pristine(resized) : resized;
        }
    }

    /**
     * Place the art so its longer side spans 90 % of the frame (or of the ring in Dynamic Token Ring mode).
     * @param {"art"|"portrait"} layer  The portrait ignores the frame.
     */
    fitArt(layer) {
        const buffer = this.buffers[layer];
        if (!buffer) return;
        const { width, height } = originalSize(buffer);
        const { frame } = this.state.layers;
        const frameScale = ((layer === "art") && !this.state.useFoundryRing) ? (frame.scale || 1) : 1;
        const scale = (this.resolution / Math.max(width, height)) * 0.9 * frameScale;
        Object.assign(this.state.layers[layer], { x: 0, y: 0, scale: this.#roundScale(scale) });
    }

    /** Place the background so it covers the whole circle inside the frame. */
    fitBackground() {
        if (!this.buffers.background) return;
        const { width, height } = originalSize(this.buffers.background);
        const { frame, background } = this.state.layers;
        const scale = (this.resolution / Math.min(width, height)) * (frame.scale || 1);
        // Rounded up, so no gap shows at the edge
        Object.assign(background, { x: frame.x, y: frame.y, scale: Math.max(Math.ceil(scale * 100) / 100, MIN_LAYER_SCALE) });
    }

    #roundScale(scale) {
        return Math.max(Math.round(scale * 100) / 100, MIN_LAYER_SCALE);
    }
}

/**
 * Undo and redo for a picture. Steps are snapshots taken before a change: a copy of the state and references to the
 * buffers. Buffers are never drawn into while a snapshot holds them, `edit` swaps in a copy first.
 */
export class History {
    #undo = [];
    #redo = [];
    #open = null;

    /**
     * @param {Picture} picture
     * @param {Function} [onChange]  Called when steps were added or removed.
     */
    constructor(picture, onChange = () => {}) {
        this.picture = picture;
        this.onChange = onChange;
    }

    get canUndo() {
        return this.#undo.length > 0;
    }

    /** @returns {boolean} Whether a step is in progress (a stroke, a drag, a slider being moved). */
    get isOpen() {
        return !!this.#open;
    }

    get canRedo() {
        return this.#redo.length > 0;
    }

    #capture() {
        return { ...this.picture.snapshot(), bytes: 0 };
    }

    /** The memory only this snapshot keeps alive: buffers that differ from the current ones. */
    #measure(snapshot) {
        snapshot.bytes = 0;
        for (const [key, buffer] of Object.entries(snapshot.buffers)) {
            if (buffer && (buffer !== this.picture.buffers[key])) snapshot.bytes += buffer.width * buffer.height * 4;
        }
    }

    #differs({ state, buffers, sources }) {
        const now = this.picture;
        return Object.keys(buffers).some(k => buffers[k] !== now.buffers[k])
            || Object.keys(sources).some(k => sources[k] !== now.sources[k])
            || (JSON.stringify(state) !== JSON.stringify(now.state));
    }

    #push(stack, snapshot) {
        this.#measure(snapshot);
        stack.push(snapshot);
        let bytes = stack.reduce((sum, step) => sum + step.bytes, 0);
        while ((stack.length > UNDO_MAX_STEPS) || ((bytes > UNDO_BYTE_BUDGET) && (stack.length > 1))) {
            bytes -= stack.shift().bytes;
        }
    }

    /** Start a step, remembering the picture as it is now. Calls while a step is open join it. */
    begin() {
        this.#open ??= { snapshot: this.#capture(), copied: new Set() };
    }

    /** Close the open step. It's kept only if the picture actually changed. */
    commit() {
        const open = this.#open;
        this.#open = null;
        if (!open || !this.#differs(open.snapshot)) return;
        this.#push(this.#undo, open.snapshot);
        this.#redo.length = 0;
        this.onChange();
    }

    /**
     * Run a synchronous change as one step of its own.
     * @param {Function} change
     */
    record(change) {
        this.commit();
        this.begin();
        try {
            change();
        } finally {
            this.commit();
        }
    }

    /**
     * A buffer to draw into, as part of the open step. The first call per step swaps in a copy.
     * @param {string} key
     * @returns {HTMLCanvasElement|null}
     */
    edit(key) {
        const { buffers, versions } = this.picture;
        if (!buffers[key]) return null;
        this.begin();
        if (!this.#open.copied.has(key)) {
            buffers[key] = copyToCanvas(buffers[key]);
            this.#open.copied.add(key);
        }
        versions[key] = (versions[key] ?? 0) + 1;
        return buffers[key];
    }

    undo() {
        return this.#step(this.#undo, this.#redo);
    }

    redo() {
        return this.#step(this.#redo, this.#undo);
    }

    #step(from, to) {
        this.commit();
        const snapshot = from.pop();
        if (!snapshot) return false;
        const current = this.#capture();
        Object.assign(this.picture, { state: snapshot.state, buffers: snapshot.buffers, sources: snapshot.sources });
        this.#push(to, current);
        this.onChange();
        return true;
    }
}
