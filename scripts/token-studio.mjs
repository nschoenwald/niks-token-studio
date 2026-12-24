import { colorAt, paintStroke, removeColor } from "./brush.mjs";
import { LOG, MODULE_ID, loc } from "./const.mjs";
import { addFrame, listFrames, removeFrame } from "./frames.mjs";
import { loadImage, setSourceScale } from "./image-loader.mjs";
import { History, Picture, isPristine } from "./picture.mjs";
import { Renderer } from "./renderer.mjs";
import { renderRing, ringToCanvasRatio } from "./ring-preview.mjs";
import { applyToken, tokenSource, writeToken } from "./save.mjs";
import { DraftStore, defaultFrame, loadSession, rememberTokenShape, serializeSession } from "./session.mjs";
import { canvasToFile, uploadToStorage } from "./storage.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * Loaded images are downscaled so their longer side is at most this many times the token resolution: twice the
 * largest image Token Studio saves (a token with 200 % padding is 2 × the resolution), so zooming in by 2× still
 * uses real pixels. At the default 512 px that's 2048 px.
 */
const MAX_IMAGE_SIDE_FACTOR = 4;

/** The layers of the token view, top to bottom. */
const TOKEN_LAYERS = {
    frame: { icon: "fa-solid fa-circle-notch", label: "FrameTop", short: "LayerFrame" },
    art: { icon: "fa-solid fa-user", label: "PortraitMiddle", short: "LayerChar" },
    background: { icon: "fa-solid fa-image", label: "BackgroundBottom", short: "LayerBG" }
};

/** The brushes. `tokenOnly` ones paint on their own layer of the token. */
const BRUSHES = {
    eraser: {
        icon: "fa-solid fa-eraser", label: "Eraser",
        modes: { remove: ["fa-solid fa-minus", "EraseMode"], add: ["fa-solid fa-plus", "RestoreMode"] }
    },
    breakOut: {
        icon: "fa-solid fa-wand-magic", label: "PopOut", clear: "ClearAll", tokenOnly: true,
        modes: { add: ["fa-solid fa-plus", "RevealMode"], remove: ["fa-solid fa-minus", "HideMode"] }
    },
    paint: {
        icon: "fa-solid fa-paintbrush", label: "Paint", clear: "ClearPaint", tokenOnly: true,
        modes: { add: ["fa-solid fa-paintbrush", "PaintMode"], remove: ["fa-solid fa-eraser", "PaintEraseMode"] }
    }
};

const BREAK_OUT_PRESETS = {
    top: { icon: "fa-solid fa-arrow-up", label: "PresetTop", hint: "PresetTopHint" },
    bottom: { icon: "fa-solid fa-arrow-down", label: "PresetBottom", hint: "PresetBottomHint" },
    all: { icon: "fa-solid fa-expand", label: "PresetAll", hint: "PresetAllHint" }
};

const TRANSFORM_SETTINGS = ["scale", "x", "y", "rotation"];
const FX_SETTINGS = ["shadowBlur", "shadowColor", "fill"];

/** Settings that change the picture and get an undo step (the others are tool settings). */
const PICTURE_SETTINGS = new Set([...TRANSFORM_SETTINGS, ...FX_SETTINGS]);

/** Drag data type for frames, so the trash can doesn't take anything else. */
const FRAME_DRAG_TYPE = `application/x-${MODULE_ID}-frame`;

/** Changes are saved this long after they're made (milliseconds), together with the ones made in the meantime. */
const AUTOSAVE_DELAY = 30000;

const key = name => `${MODULE_ID}.${name}`;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/**
 * The editor window. It holds what's selected (view, layer, brush) and connects the controls to the picture:
 * - `picture.mjs`   the edited picture and its undo history
 * - `renderer.mjs`  drawing, for the preview and the saved files
 * - `session.mjs`   the work in progress stored on the actor
 * - `save.mjs`      writing finished tokens and putting them on the actor
 */
export class QuickTokenStudio extends HandlebarsApplicationMixin(ApplicationV2) {

    static DEFAULT_OPTIONS = {
        // The editor has its own fixed dark palette, so it stays dark under the light Core Apps theme as well
        classes: [MODULE_ID, "themed", "theme-dark"],
        window: {
            icon: "fa-solid fa-user-pen",
            resizable: true
        },
        position: {
            width: 1200,
            height: 750
        },
        actions: {
            undo: QuickTokenStudio.#onUndo,
            redo: QuickTokenStudio.#onRedo,
            savePortrait: QuickTokenStudio.#onSavePortrait,
            saveToken: QuickTokenStudio.#onSaveToken,
            setView: QuickTokenStudio.#onSetView,
            setTab: QuickTokenStudio.#onSetTab,
            setLayer: QuickTokenStudio.#onSetLayer,
            autoFit: QuickTokenStudio.#onAutoFit,
            pickArt: QuickTokenStudio.#onPickArt,
            pickBackground: QuickTokenStudio.#onPickBackground,
            removeBackground: QuickTokenStudio.#onRemoveBackground,
            pickFrame: QuickTokenStudio.#onPickFrame,
            selectFrame: QuickTokenStudio.#onSelectFrame,
            removeFrame: QuickTokenStudio.#onRemoveFrame,
            toggleTool: QuickTokenStudio.#onToggleTool,
            setToolMode: QuickTokenStudio.#onSetToolMode,
            breakOutPreset: QuickTokenStudio.#onBreakOutPreset,
            clearLayer: QuickTokenStudio.#onClearLayer,
            pickColor: QuickTokenStudio.#onPickColor,
            removeColor: QuickTokenStudio.#onRemoveColor,
            removeFill: QuickTokenStudio.#onRemoveFill
        }
    };

    static PARTS = {
        header: { template: `modules/${MODULE_ID}/templates/header.hbs` },
        stage: { template: `modules/${MODULE_ID}/templates/stage.hbs` },
        controls: { template: `modules/${MODULE_ID}/templates/controls.hbs`, scrollable: [".tab-content", ".frame-selector"] }
    };

    /**
     * @param {Actor} actor
     * @returns {string} The window id, one per actor.
     */
    static idFor(actor) {
        return `${MODULE_ID}-${actor.uuid.replaceAll(".", "-")}`;
    }

    /**
     * Open the actor's window, or bring the open one to the front. One that is still saving and closing finishes
     * first, so the new window starts from what it saved.
     * @param {Actor} actor
     */
    static async open(actor) {
        const find = () => foundry.applications.instances.get(QuickTokenStudio.idFor(actor));
        const previous = find();
        if (previous?.#closing) await previous.#closing;
        const open = find();
        const studio = (open && !open.#closing) ? open : new QuickTokenStudio({ actor });
        await studio.render({ force: true });
    }

    /** @param {{actor: Actor}} options */
    constructor(options) {
        super({ ...options, id: QuickTokenStudio.idFor(options.actor) });
        this.actor = options.actor;
        this.resolution = game.settings.get(MODULE_ID, "outputResolution") || 512;

        const session = loadSession(this.actor, this.resolution);
        this.session = session;
        /** The portrait this session belongs to. */
        this.portrait = this.actor.img ?? null;
        this.picture = new Picture(session.state, this.resolution);
        this.history = new History(this.picture, () => {
            this._syncHeader();
            this.#scheduleAutosave();
        });
        this.renderer = new Renderer(this.picture);
        this.drafts = new DraftStore(this.actor, session.drafts);

        this.view = "token";    // "token" | "portrait"
        this.layer = "art";     // The layer selected in the token view
        this.tab = "layers";    // "layers" | "effects"
        /** The brush in use (a key of BRUSHES) and the settings of all brushes. */
        this.tools = { active: null, ...session.tools };
        /** The next click on the preview picks the color for "Remove a Color". */
        this.picking = false;

        /** True once the saved session is loaded, until the window closes. Nothing can be changed or saved outside. */
        this.ready = false;
    }

    /** Newest load per layer; older ones that finish later are ignored. */
    #loads = {};

    /** A drag or brush stroke in progress. */
    #pointer = null;

    #saving = null;
    #autosaving = null;
    #autosaveTimer = null;
    #uploadsFailed = false;
    #closing = null;
    #drawFrame = null;
    #syncAfterDraw = false;
    #wheelTimer = null;
    #savedJSON = null;

    /**
     * Set when the session's art couldn't be loaded and the portrait is shown instead: the saved art, and what it
     * was replaced with. See `#keepsMissingArt`.
     */
    #missingArt = null;

    #ring = { key: null, canvas: null };
    #resizeObserver = null;
    #window = null;

    get title() {
        return loc("WindowTitle", { name: this.actor.name });
    }

    /** @returns {"art"|"frame"|"background"|"portrait"} The layer that sliders, brushes and Auto-Fit change. */
    get currentLayer() {
        return (this.view === "portrait") ? "portrait" : this.layer;
    }

    /** @returns {string[]} The user's frame list, plus the frame in use when it isn't on it. */
    get frames() {
        const frames = listFrames();
        const current = this.picture.sources.frame?.path;
        return (!current || frames.includes(current)) ? frames : [...frames, current];
    }

    /* ------------------------------------------- */
    /*  Opening and closing                        */
    /* ------------------------------------------- */

    /** @inheritDoc */
    async _onFirstRender(context, options) {
        await super._onFirstRender(context, options);
        const el = this.element;
        el.addEventListener("input", this.#onInput.bind(this));
        el.addEventListener("change", this.#onChange.bind(this));
        el.addEventListener("keydown", event => {
            if ((event.key === "Enter") && event.target.matches(".val-input")) event.target.blur();
        });
        el.addEventListener("mousedown", this.#onPointerDown.bind(this));
        el.addEventListener("mousemove", this.#updateBrushCursor.bind(this));
        el.addEventListener("mouseleave", () => this.#hideBrushCursor());
        el.addEventListener("wheel", this.#onWheel.bind(this), { passive: false });
        el.addEventListener("dragstart", event => {
            const path = event.target.closest?.(".frame-item[data-path]")?.dataset.path;
            if (path) event.dataTransfer.setData(FRAME_DRAG_TYPE, path);
        });
        el.addEventListener("dragover", event => {
            event.preventDefault();
            const trash = event.target.closest?.(".trash-can");
            el.querySelector(".trash-can")?.classList.toggle("drag-hover", !!trash && event.dataTransfer.types.includes(FRAME_DRAG_TYPE));
        });
        el.addEventListener("drop", this.#onDrop.bind(this));
        this.#bindWindow(el.ownerDocument.defaultView);
        this.#restore();
    }

    /** @inheritDoc */
    async _onRender(context, options) {
        await super._onRender(context, options);
        this._syncHeader();
        if (!options.parts.includes("stage")) return;

        // Keep the ring on the token canvas when the window or canvas resizes. The container is watched too: when
        // only one side of the window changes, the canvas often keeps its size and just moves.
        this.#resizeObserver?.disconnect();
        this.#resizeObserver = new ResizeObserver(() => this.#layoutRing());
        const canvas = this.#canvas("token");
        this.#resizeObserver.observe(canvas);
        this.#resizeObserver.observe(canvas.parentElement);
        this.#syncStage();
        this.draw();
        this.#updateRing();
    }

    /**
     * Listen for shortcuts and pasted images in the browser window the studio is in.
     * @param {Window|null} win
     */
    #bindWindow(win) {
        this.#window?.removeEventListener("paste", this.#onPaste);
        this.#window?.removeEventListener("keydown", this.#onKeyDown, { capture: true });
        this.#window = win;
        win?.addEventListener("paste", this.#onPaste);
        // Capture phase, so Ctrl+Z reaches the studio before Foundry's own Undo keybinding
        win?.addEventListener("keydown", this.#onKeyDown, { capture: true });
    }

    /** @inheritDoc */
    _onDetach(from, to) {
        super._onDetach?.(from, to);
        this.#bindWindow(to.defaultView);
    }

    /** @inheritDoc */
    _onAttach(from, to) {
        super._onAttach?.(from, to);
        this.#bindWindow(to.defaultView);
    }

    /** @returns {boolean} Whether shortcuts and pasted images are meant for this window. */
    get #isActive() {
        return this.ready && ((this.#window !== window) || (ui.activeWindow === this));
    }

    /**
     * Load the session's images and drafts, once. Everything is put in place together at the end, so nothing can
     * replace what was restored.
     */
    async #restore() {
        const { picture, session } = this;
        const load = async (path, width) => {
            if (!path) return null;
            try {
                const image = await loadImage(path, { maxSide: this.#maxImageSide });
                if (width) setSourceScale(image, image.width / width);
                // Images used to be stored inside the actor; they're uploaded with the next save
                return { path: path.startsWith("data:") ? null : path, image };
            } catch (err) {
                console.error(`${LOG} Failed to load ${path}:`, err);
                this.#notifyLoadError(err);
                return { path, image: null, width }; // Kept, it may only be unavailable right now
            }
        };
        const { portrait } = this;
        const loadArt = async () => {
            const { path, width } = session.layers.art;
            if (!path) return { art: await load(portrait), fit: session.isNew };
            const art = await load(path, width);
            if (art.image || !portrait || (path === portrait)) return { art, fit: false };
            return { art: await load(portrait), fit: true, missing: { path, width } }; // Start from the portrait
        };
        const [{ art, fit, missing }, frame, background] = await Promise.all([
            loadArt(),
            load(session.layers.frame.path, session.layers.frame.width),
            load(session.layers.background.path, session.layers.background.width)
        ]);
        picture.setSource("art", art);
        picture.setSource("frame", frame);
        picture.setSource("background", background);
        const artLayers = () => foundry.utils.deepClone({ art: picture.state.layers.art, portrait: picture.state.layers.portrait });
        const savedLayers = artLayers();
        if (fit) picture.fitArt("art");
        if (missing) {
            const { entries } = this.drafts;
            this.#missingArt = {
                source: art, shown: JSON.stringify(artLayers()),
                layers: { art: { ...savedLayers.art, ...missing }, portrait: savedLayers.portrait },
                drafts: { art: entries.art.path, portrait: entries.portrait.path }
            };
            // The erased areas belong to the missing art, not to the portrait
            for (const layer of ["art", "portrait"]) entries[layer] = { path: null };
        }
        await this.drafts.restore(picture);
        if (this.#closing) return;

        this.ready = true;
        // Closing without changes then skips the actor update. Old sessions are saved once in the new format.
        const paths = Object.fromEntries(Object.entries(this.drafts.entries).map(([k, { path }]) => [k, path]));
        if (!session.isLegacy) this.#savedJSON = JSON.stringify(this.#serialize(paths));
        this.refresh();
        this.#syncStage();
    }

    /**
     * Save the work in progress, then close.
     * @inheritDoc
     */
    async close(options) {
        return this.#closing ??= (async () => {
            clearTimeout(this.#autosaveTimer);
            await this.#saving;
            await this.#autosaving;
            // Closed before the session was loaded: there is nothing to save, and saving would drop the drafts
            if (this.ready) {
                this.#endPointer();
                this.history.commit();
                this.ready = false;
                try {
                    const changes = await this.#sessionChanges();
                    if (changes) await this.actor.update(changes, { render: false });
                    await rememberTokenShape(this.picture);
                } catch (err) {
                    console.error(`${LOG} Failed to save the work in progress:`, err);
                    ui.notifications.error(loc("SessionSaveFailed"));
                }
            }
            return super.close(options);
        })();
    }

    /** @inheritDoc */
    _tearDown(options) {
        super._tearDown(options);
        this.#bindWindow(null);
        this.#endPointer();
        this.#resizeObserver?.disconnect();
        clearTimeout(this.#wheelTimer);
        clearTimeout(this.#autosaveTimer);
        cancelAnimationFrame(this.#drawFrame);
    }

    /* ------------------------------------------- */
    /*  Saving                                     */
    /* ------------------------------------------- */

    #serialize(drafts, picture = this.picture) {
        const session = serializeSession(picture, { tools: this.tools, drafts, portrait: this.portrait });
        if (this.#keepsMissingArt(picture)) {
            const { layers, drafts: missingDrafts } = foundry.utils.deepClone({ layers: this.#missingArt.layers, drafts: this.#missingArt.drafts });
            Object.assign(session.layers, layers);
            session.drafts = { ...session.drafts, ...missingDrafts };
        }
        return session;
    }

    /**
     * Art that couldn't be loaded may only be unavailable right now. The session keeps it, with its position and
     * erased areas, until the user works on the art or portrait layer or chooses another image.
     */
    #keepsMissingArt({ sources, buffers, state }) {
        const missing = this.#missingArt;
        return !!missing && (sources.art === missing.source)
            && [buffers.art, buffers.portrait].every(buffer => !buffer || isPristine(buffer))
            && (JSON.stringify({ art: state.layers.art, portrait: state.layers.portrait }) === missing.shown);
    }

    /**
     * Upload everything the session needs (dropped images, changed drafts) and return the actor changes that store
     * it. A failed upload is reported and doesn't stop the rest from being saved.
     * @returns {Promise<object|null>} Null when nothing changed since the last save.
     */
    async #sessionChanges() {
        // Editing can go on during the uploads: images, drafts and positions have to be from the same moment. A stroke
        // in progress is split into two undo steps here, because its buffer would change after the snapshot.
        this.history.commit();
        const picture = this.picture.snapshot();
        let error = null;
        for (const [layer, source] of Object.entries(picture.sources)) {
            if (!source?.image || source.path) continue;
            try {
                const canvas = this.#toCanvas(source.image);
                source.path = await uploadToStorage(await canvasToFile(canvas, `source_${layer}_${this.actor.id}_${Date.now()}.webp`, 0.92));
            } catch (err) {
                error = err;
            }
        }
        const drafts = await this.drafts.save(picture);
        error ??= drafts.error;
        if (error) {
            console.error(`${LOG} Failed to upload the work in progress:`, error);
            // Autosave keeps trying: say it once, and again when closing
            if (!this.#uploadsFailed || !this.ready) ui.notifications.error(loc(game.user.hasRole("ASSISTANT") ? "SessionSaveFailed" : "SessionSaveFailedPlayer"));
        }
        this.#uploadsFailed = !!error;

        // An old session may hold the only copy of an image: leave it alone until everything is uploaded
        if (error && this.session.isLegacy && !this.#savedJSON) return null;

        const session = this.#serialize(drafts.paths, picture);
        const json = JSON.stringify(session);
        if (json === this.#savedJSON) return null;
        this.#savedJSON = json;
        const changes = { [`flags.${MODULE_ID}.session`]: session };
        // The format used before 14.8.0
        if (!this.actor.isToken) {
            for (const old of ["lastState", "drafts"]) {
                if (this.actor.getFlag(MODULE_ID, old) !== undefined) changes[`flags.${MODULE_ID}.${old}`] = globalThis._del;
            }
        }
        return changes;
    }

    /** Save the work in progress a while after a change, so a reload or crash loses little. */
    #scheduleAutosave() {
        if (!this.ready) return;
        this.#autosaveTimer ??= setTimeout(() => {
            this.#autosaveTimer = null;
            // Not in the middle of a stroke, a drag or another save
            if (this.#pointer || this.history.isOpen || this.#saving || this.#autosaving) return this.#scheduleAutosave();
            this.#autosaving = this.#autosave().finally(() => this.#autosaving = null);
        }, AUTOSAVE_DELAY);
    }

    async #autosave() {
        if (!this.ready) return;
        try {
            const changes = await this.#sessionChanges();
            // Without rendering: nothing on the sheet changes, and it would interrupt everyone who has it open
            if (changes) await this.actor.update(changes, { render: false });
        } catch (err) {
            this.#savedJSON = null;
            console.error(`${LOG} Autosave failed:`, err);
        }
    }

    /** @returns {HTMLCanvasElement} */
    #toCanvas(image) {
        if (image instanceof HTMLCanvasElement) return image;
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d").drawImage(image, 0, 0);
        return canvas;
    }

    /**
     * Run a save. Clicks while one is running are ignored.
     * @param {() => Promise<void>} save
     * @param {string} failed  Localization key of the error message.
     */
    async #save(save, failed) {
        if (!this.ready || this.#saving) return;
        this.history.commit();
        this.#saving = (async () => {
            try {
                await this.#autosaving;
                await save();
            } catch (err) {
                this.#savedJSON = null; // Don't rely on an update that may not have happened
                console.error(`${LOG} Save failed:`, err);
                ui.notifications.error(loc(failed));
            }
        })();
        this._syncHeader();
        await this.#saving;
        this.#saving = null;
        this._syncHeader();
    }

    /** @this {QuickTokenStudio} */
    static #onSaveToken() {
        return this.#save(async () => {
            // Size and ring mode have to be the ones of this image, also when they're changed during the upload
            const state = foundry.utils.deepClone(this.picture.state);
            const saved = await writeToken(this.actor, this.renderer.renderToken());
            if (!saved) return; // Cancelled in the overwrite dialog
            await applyToken(this.actor, saved.path, state, await this.#sessionChanges() ?? {});
            let path = saved.path.split("?")[0];
            try { path = decodeURIComponent(path); } catch { /* keep as stored */ }
            ui.notifications.info(loc(saved.fallback ? "TokenSavedFallback" : "TokenSaved", { path }));
        }, "TokenSaveFailed");
    }

    /** @this {QuickTokenStudio} */
    static #onSavePortrait() {
        return this.#save(async () => {
            const file = await canvasToFile(this.renderer.renderPortrait(), `avatar_${this.actor.id}_${Date.now()}.webp`, 0.9);
            const img = await uploadToStorage(file);
            const previous = this.portrait;
            this.portrait = img; // Changed by the studio itself: the session keeps its art
            try {
                await this.actor.update({ img, ...await this.#sessionChanges() });
            } catch (err) {
                this.portrait = previous;
                throw err;
            }
        }, "AvatarSaveFailed");
    }

    /* ------------------------------------------- */
    /*  Loading images                             */
    /* ------------------------------------------- */

    /** @returns {number} The longest side, in pixels, that loaded images keep. */
    get #maxImageSide() {
        return MAX_IMAGE_SIDE_FACTOR * this.resolution;
    }

    /**
     * Load an image into a layer as one undo step. The picture only changes once the image is there, so a failed
     * load leaves everything as it was, and of several loads for a layer the last one started wins.
     * @param {"art"|"frame"|"background"} layer
     * @param {string|File} from  A path or a dropped or pasted file.
     * @returns {Promise<boolean>} Whether the image is in place.
     */
    async #loadLayer(layer, from) {
        if (!this.ready) return false;
        const load = this.#loads[layer] = {};
        const isFile = from instanceof Blob;
        const url = isFile ? URL.createObjectURL(from) : from;
        let image;
        try {
            image = await loadImage(url, { maxSide: this.#maxImageSide });
        } catch (err) {
            console.error(`${LOG} Failed to load image:`, err);
            if (this.#loads[layer] === load) this.#notifyLoadError(err);
            return false;
        } finally {
            if (isFile) URL.revokeObjectURL(url);
        }
        if (!this.ready || (this.#loads[layer] !== load)) return false;
        this.history.record(() => {
            this.picture.setSource(layer, { path: isFile ? null : from, image });
            // New art starts fitted inside the frame, so large images are zoomed in on rather than out of
            if (layer === "art") this.picture.fitArt("art");
        });
        this.refresh();
        return true;
    }

    /**
     * Empty a layer, including an image that is still loading.
     * @param {"frame"|"background"} layer
     */
    #clearLayer(layer) {
        this.#loads[layer] = null;
        this.history.record(() => this.picture.setSource(layer, null));
        this.refresh();
    }

    /**
     * Put a dropped or pasted file into the background when that layer is selected, otherwise use it as the art.
     * @param {File} file
     */
    #loadFile(file) {
        if (!file.type.startsWith("image/")) return void ui.notifications.warn(loc("NotImageFile"));
        this.#loadLayer((this.currentLayer === "background") ? "background" : "art", file);
    }

    /** Tell the user why an image didn't load. Images on another host (S3, a CDN) need CORS. */
    #notifyLoadError(err) {
        if (err?.corsBlocked) ui.notifications.error(loc("ImageCorsBlocked", { host: err.host }));
        else ui.notifications.error(loc("FailedLoadImage"));
    }

    /** @param {"art"|"frame"|"background"} layer */
    #pick(layer) {
        if (!this.ready) return;
        new foundry.applications.apps.FilePicker.implementation({
            type: "image",
            callback: async path => {
                // Only frames picked here go onto the list. One that is just in use may have been taken off on purpose.
                if (await this.#loadLayer(layer, path) && (layer === "frame")) await addFrame(path);
            }
        }).browse();
    }

    /** @this {QuickTokenStudio} */
    static #onPickArt() {
        this.#pick("art");
    }

    /** @this {QuickTokenStudio} */
    static #onPickBackground() {
        this.#pick("background");
    }

    /** @this {QuickTokenStudio} */
    static #onPickFrame() {
        this.#pick("frame");
    }

    /** @this {QuickTokenStudio} */
    static #onSelectFrame(event, target) {
        this.#loadLayer("frame", target.dataset.path);
    }

    /** @this {QuickTokenStudio} */
    static #onRemoveFrame() {
        if (this.ready) this.#clearLayer("frame");
    }

    /** @this {QuickTokenStudio} */
    static #onRemoveBackground() {
        if (this.ready) this.#clearLayer("background");
    }

    #onPaste = event => {
        if (!this.#isActive) return;
        if (event.target.closest?.("input:not([type=range], [type=color], [type=radio], [type=checkbox]), textarea, [contenteditable]")) return;
        const file = Array.from(event.clipboardData?.files ?? []).find(f => f.type.startsWith("image/"));
        if (!file) return;
        event.preventDefault();
        this.#loadFile(file);
    };

    /** @param {DragEvent} event */
    #onDrop(event) {
        event.preventDefault();
        this.element.querySelector(".trash-can")?.classList.remove("drag-hover");
        const frame = event.dataTransfer.getData(FRAME_DRAG_TYPE);
        if (frame) {
            if (event.target.closest(".trash-can")) this.#discardFrame(frame);
            return;
        }
        const [file] = event.dataTransfer.files;
        if (file) this.#loadFile(file);
    }

    /**
     * Take a frame off the list, after asking. If it was in use, the default frame replaces it.
     * @param {string} path
     */
    async #discardFrame(path) {
        const confirmed = await foundry.applications.api.DialogV2.confirm({
            window: { title: loc("RemoveFrameTitle") },
            content: `<p>${loc("RemoveFrameConfirm")}</p><small>${foundry.utils.escapeHTML(path)}</small>`,
            rejectClose: false,
            modal: true
        });
        if (!confirmed || !this.ready) return;
        if (this.picture.sources.frame?.path === path) {
            const fallback = defaultFrame();
            if (fallback === path) this.#clearLayer("frame");
            else await this.#loadLayer("frame", fallback);
        }
        await removeFrame(path);
        this.refresh();
        ui.notifications.info(loc("FrameRemoved"));
    }

    /* ------------------------------------------- */
    /*  Showing the picture                        */
    /* ------------------------------------------- */

    /** @returns {HTMLCanvasElement|null} */
    #canvas(view) {
        return this.element?.querySelector(`.nts-canvas[data-view="${view}"]`) ?? null;
    }

    /** Redraw and bring all controls up to date. */
    refresh() {
        if (!this.rendered) return;
        this.draw();
        this.#syncStage();
        this.render({ parts: ["controls"] });
    }

    /** Draw the visible view. */
    draw() {
        const canvas = this.#canvas(this.view);
        if (!canvas) return;
        const { tokenSize, portraitSize } = this.picture;
        const { width, height } = (this.view === "token") ? { width: tokenSize, height: tokenSize } : portraitSize;
        if ((canvas.width !== width) || (canvas.height !== height)) Object.assign(canvas, { width, height });
        const ctx = canvas.getContext("2d");
        if (this.view === "portrait") return this.renderer.drawPortrait(ctx);
        this.renderer.drawToken(ctx, {
            hideFill: this.tools.active === "eraser",
            breakOut: this.tools.active === "breakOut",
            ringCircle: !this.#ring.canvas
        });
    }

    /**
     * Redraw on the next animation frame. Mouse moves, wheel events and slider input can fire far more often than
     * the screen refreshes.
     * @param {object} [options]
     * @param {boolean} [options.sync=false]  Also update the sliders and number fields.
     */
    #requestDraw({ sync = false } = {}) {
        this.#syncAfterDraw ||= sync;
        this.#drawFrame ??= requestAnimationFrame(() => {
            this.#drawFrame = null;
            this.draw();
            if (this.#syncAfterDraw) this.#syncSettings();
            this.#syncAfterDraw = false;
        });
    }

    /** Buttons in the header that depend on the history or a running save. */
    _syncHeader() {
        const set = (action, enabled) => {
            const button = this.element?.querySelector(`.nts-app-header [data-action="${action}"]`);
            if (button) button.disabled = !enabled;
        };
        set("undo", this.history.canUndo);
        set("redo", this.history.canRedo);
        for (const action of ["saveToken", "savePortrait"]) set(action, this.ready && !this.#saving);
    }

    /** The stage isn't rendered again, so its few changing parts are updated here. */
    #syncStage() {
        const stage = this.element?.querySelector(".preview-stage");
        if (!stage) return;
        const { state, buffers } = this.picture;
        stage.querySelector(".empty-state").hidden = !this.ready || !!buffers.art;
        stage.classList.toggle("nts-picking", this.picking);
        for (const el of stage.querySelectorAll("[data-for-view]")) el.classList.toggle("hidden", el.dataset.forView !== this.view);
        for (const el of stage.querySelectorAll("button[data-view]")) el.classList.toggle("active", el.dataset.view === this.view);
        for (const el of stage.querySelectorAll("[data-option]")) {
            if (el.type === "checkbox") el.checked = state[el.dataset.option];
            else el.value = String(state[el.dataset.option]);
        }
        this._syncHeader();
        this.#updateRing();
    }

    /** @inheritDoc */
    async _prepareContext() {
        const { tools, currentLayer } = this;
        const { state, resolution, sources, minScale, maxScale } = this.picture;
        const values = this.#settingValues();
        const slider = (name, min, max, { step = 1, label = "" } = {}) =>
            ({ name, min, max, step, label: label && key(label), value: values[name] });
        // Positions and brushes are in token pixels, so larger tokens need longer sliders
        const reach = Math.max(500, resolution);
        const brush = Math.max(100, Math.round((resolution / 512) * 100));
        const transforms = [
            slider("scale", minScale, maxScale, { step: 0.01, label: "Scale" }),
            slider("x", -reach, reach, { label: "XPosition" }),
            slider("y", -reach, reach, { label: "YPosition" })
        ];
        if (currentLayer !== "portrait") transforms.push(slider("rotation", -180, 180, { label: "Rotation" }));
        return {
            tab: this.tab,
            isToken: this.view === "token",
            isPicking: this.picking,
            transforms,
            tools,
            layers: Object.entries(TOKEN_LAYERS).map(([id, { icon, label, short }]) => ({
                id, icon, label: key(label), short: key(short),
                active: this.layer === id,
                disabled: (id === "frame") && state.useFoundryRing
            })),
            frames: this.frames.map(path => ({ path, name: path.split("/").pop(), active: path === sources.frame?.path })),
            brushes: Object.entries(BRUSHES).map(([id, { icon, label, clear, modes }]) => ({
                id, icon, label: key(label), clear: clear && key(clear),
                active: tools.active === id,
                modes: Object.entries(modes).map(([mode, [modeIcon, modeLabel]]) => ({
                    id: mode, icon: modeIcon, label: key(modeLabel), active: tools[`${id}Mode`] === mode
                })),
                size: slider(`${id}Size`, 5, brush)
            })),
            presets: Object.entries(BREAK_OUT_PRESETS).map(([id, { icon, label, hint }]) => ({ id, icon, label: key(label), hint: key(hint) })),
            tolerance: slider("chromaTolerance", 0, 200),
            fx: { shadowColor: values.shadowColor, fill: values.fill },
            shadowBlur: slider("shadowBlur", 0, Math.max(50, Math.round((resolution / 512) * 50)))
        };
    }

    /* ------------------------------------------- */
    /*  Dynamic Token Ring preview                 */
    /* ------------------------------------------- */

    /** Render the ring for the token's size and ring colors (when they changed), then place it. */
    async #updateRing() {
        if (!this.picture.state.useFoundryRing) return this.#layoutRing();
        const token = tokenSource(this.actor);
        const options = {
            gridSize: Math.min(token?.width ?? 1, token?.height ?? 1),
            ringColor: token?.ring?.colors?.ring ?? null,
            backgroundColor: token?.ring?.colors?.background ?? null
        };
        const ringKey = JSON.stringify([CONFIG.Token.ring.spritesheet, options.gridSize,
            String(options.ringColor ?? ""), String(options.backgroundColor ?? "")]);
        if (this.#ring.key !== ringKey) {
            const ring = this.#ring = { key: ringKey, canvas: null };
            try {
                ring.canvas = (await renderRing(options)).canvas;
            } catch (err) {
                console.warn(`${LOG} Could not render the Dynamic Token Ring preview, showing a guide circle instead.`, err);
            }
            if (this.#ring !== ring) return; // A newer request took over
            this.draw(); // The guide circle is only drawn without a preview
        }
        this.#layoutRing();
    }

    /**
     * Size and center the ring behind the token canvas. The canvas is made smaller in ring mode so the whole ring
     * fits in the preview.
     */
    #layoutRing() {
        const canvas = this.#canvas("token");
        const container = canvas?.parentElement;
        const overlay = container?.querySelector(".nts-ring-preview");
        if (!overlay) return;
        const ring = this.picture.state.useFoundryRing ? this.#ring.canvas : null;
        container.classList.toggle("ring-mode", !!ring);
        if (!ring) {
            overlay.hidden = true;
            canvas.style.maxWidth = canvas.style.maxHeight = "";
            return;
        }

        const ratio = ringToCanvasRatio(this.picture.state.padding);
        canvas.style.maxWidth = canvas.style.maxHeight = `${100 / Math.max(1, ratio)}%`;
        if (overlay._ringSource !== ring) {
            overlay.width = ring.width;
            overlay.height = ring.height;
            overlay.getContext("2d").drawImage(ring, 0, 0);
            overlay._ringSource = ring;
        }
        if (!canvas.offsetWidth) return; // Hidden (portrait view); the resize observer calls again when shown
        overlay.style.width = overlay.style.height = `${canvas.offsetWidth * ratio}px`;
        overlay.style.left = `${canvas.offsetLeft + (canvas.offsetWidth / 2)}px`;
        overlay.style.top = `${canvas.offsetTop + (canvas.offsetHeight / 2)}px`;
        overlay.hidden = false;
    }

    /* ------------------------------------------- */
    /*  Settings: sliders, number fields, colors   */
    /* ------------------------------------------- */

    /** @returns {Record<string, number|string>} The value of every `data-setting`, rounded for display. */
    #settingValues() {
        const { state } = this.picture;
        const { x, y, scale, rotation } = state.layers[this.currentLayer];
        const fx = state.fx[this.view];
        return {
            ...this.tools,
            x: Math.round(x), y: Math.round(y), scale: Math.round(scale * 100) / 100, rotation: Math.round(rotation),
            shadowBlur: Math.round(fx.shadowBlur), shadowColor: fx.shadowColor, fill: fx.fill ?? "#000000"
        };
    }

    /**
     * Show the current values in the sliders and fields.
     * @param {HTMLElement} [except]  The field being used right now.
     */
    #syncSettings(except) {
        const values = this.#settingValues();
        for (const el of this.element?.querySelectorAll("[data-setting]") ?? []) {
            if (el !== except) el.value = values[el.dataset.setting];
        }
    }

    /**
     * @param {string} name          A `data-setting` name.
     * @param {number|string} value
     */
    #applySetting(name, value) {
        const { state, minScale, maxScale } = this.picture;
        if (TRANSFORM_SETTINGS.includes(name)) {
            state.layers[this.currentLayer][name] = (name === "scale") ? clamp(value, minScale, maxScale) : value;
        }
        else if (FX_SETTINGS.includes(name)) {
            state.fx[this.view][name] = (name === "shadowBlur") ? Math.max(0, value) : value;
        }
        else if (name.endsWith("Size")) this.tools[name] = Math.max(1, value);
        else if (name === "chromaTolerance") this.tools[name] = Math.max(0, value);
        else this.tools[name] = value;
    }

    /** Sliders and color fields apply while they move and are one undo step until they're released. */
    #onInput(event) {
        const input = event.target;
        const name = input.dataset.setting;
        if (!name || !this.ready || (input.type === "number")) return;
        if (PICTURE_SETTINGS.has(name)) this.history.begin();
        this.#applySetting(name, (input.type === "range") ? Number(input.value) : input.value);
        this.#syncSettings(input);
        if (PICTURE_SETTINGS.has(name)) this.#requestDraw();
    }

    #onChange(event) {
        const input = event.target;
        if (!this.ready) return;
        if (input.dataset.option) return this.#onChangeOption(input);
        if (input.name === "layer") return this.#setLayer(input.value);
        const name = input.dataset.setting;
        if (!name) return;
        if (input.type !== "number") return PICTURE_SETTINGS.has(name) ? this.history.commit() : undefined;
        // Typed values apply when the field is left
        const value = parseFloat(input.value);
        if (Number.isFinite(value) && (value !== this.#settingValues()[name])) {
            if (PICTURE_SETTINGS.has(name)) this.history.record(() => this.#applySetting(name, value));
            else this.#applySetting(name, value);
            this.#requestDraw();
        }
        this.#syncSettings();
    }

    /** The selects and the checkbox above the preview. */
    #onChangeOption(input) {
        const { picture } = this;
        const { option } = input.dataset;
        this.history.record(() => {
            if (option === "padding") picture.setPadding(parseFloat(input.value));
            else if (option === "portraitRatio") picture.state.portraitRatio = parseFloat(input.value);
            else if (option === "useFoundryRing") {
                picture.state.useFoundryRing = input.checked;
                // The ring always sits in the middle at full size, so the art's circle has to as well
                if (input.checked) Object.assign(picture.state.layers.frame, { x: 0, y: 0, scale: 1, rotation: 0 });
            }
        });
        if (picture.state.useFoundryRing && (this.layer === "frame")) this.layer = "art";
        this.refresh();
    }

    #setLayer(layer) {
        this.layer = layer;
        this.refresh();
    }

    #setView(view) {
        this.view = view;
        // Break Out and Paint only exist on the token
        if ((view === "portrait") && BRUSHES[this.tools.active]?.tokenOnly) this.tools.active = null;
        this.refresh();
    }

    /** @this {QuickTokenStudio} */
    static #onSetView(event, target) {
        if (this.view !== target.dataset.view) this.#setView(target.dataset.view);
    }

    /** @this {QuickTokenStudio} */
    static #onSetLayer(event, target) {
        this.#setLayer(target.dataset.layer);
    }

    /** @this {QuickTokenStudio} */
    static #onSetTab(event, target) {
        this.tab = target.dataset.tabId;
        this.render({ parts: ["controls"] });
    }

    /** @this {QuickTokenStudio} */
    static #onAutoFit() {
        if (!this.ready) return;
        const { picture, currentLayer } = this;
        this.history.record(() => {
            if (currentLayer === "frame") Object.assign(picture.state.layers.frame, { x: 0, y: 0, scale: 1 });
            else if (currentLayer === "background") picture.fitBackground();
            else picture.fitArt(currentLayer);
        });
        this.#requestDraw({ sync: true });
    }

    /** @this {QuickTokenStudio} */
    static #onRemoveFill() {
        if (!this.ready) return;
        this.history.record(() => this.#applySetting("fill", null));
        this.#requestDraw({ sync: true });
    }

    /* ------------------------------------------- */
    /*  Undo and redo                              */
    /* ------------------------------------------- */

    /** @this {QuickTokenStudio} */
    static #onUndo() {
        this.#stepHistory("undo");
    }

    /** @this {QuickTokenStudio} */
    static #onRedo() {
        this.#stepHistory("redo");
    }

    /** @param {"undo"|"redo"} direction */
    #stepHistory(direction) {
        if (!this.ready) return;
        if (!this.history[direction]()) {
            ui.notifications.info(loc((direction === "undo") ? "NothingToUndo" : "NothingToRedo"));
            return;
        }
        // Ring mode may be back on
        if (this.picture.state.useFoundryRing && (this.layer === "frame")) this.layer = "art";
        this.refresh();
    }

    /**
     * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z and Ctrl/Cmd+Y redo, while the studio is the active window and no text
     * field has focus.
     * @param {KeyboardEvent} event
     */
    #onKeyDown = event => {
        if (this.picking && (event.key === "Escape") && this.#isActive) {
            event.preventDefault();
            event.stopImmediatePropagation(); // Otherwise Escape closes the window
            this.picking = false;
            return this.refresh();
        }
        if (!this.#isActive || !(event.ctrlKey || event.metaKey) || event.altKey) return;
        const target = event.target;
        const textInput = target.isContentEditable || (target.tagName === "TEXTAREA")
            || ((target.tagName === "INPUT") && !["range", "checkbox", "radio", "color", "button"].includes(target.type));
        if (textInput) return;
        const pressed = event.key.toLowerCase();
        if (!["z", "y"].includes(pressed)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#stepHistory(((pressed === "y") || event.shiftKey) ? "redo" : "undo");
    };

    /* ------------------------------------------- */
    /*  Brushes                                    */
    /* ------------------------------------------- */

    /** @this {QuickTokenStudio} */
    static #onToggleTool(event, target) {
        const { tool } = target.dataset;
        this.tools.active = (this.tools.active === tool) ? null : tool;
        if (BRUSHES[this.tools.active]?.tokenOnly && (this.view !== "token")) this.view = "token";
        this.refresh();
    }

    /** @this {QuickTokenStudio} */
    static #onSetToolMode(event, target) {
        this.tools[`${target.dataset.tool}Mode`] = target.dataset.mode;
        this.render({ parts: ["controls"] });
    }

    /**
     * Fill the Break Out area with a preset, replacing what was painted.
     * @this {QuickTokenStudio}
     */
    static #onBreakOutPreset(event, target) {
        if (!this.ready) return;
        const { picture, history } = this;
        history.record(() => {
            const size = picture.tokenSize;
            const middle = clamp(Math.round((size / 2) + picture.state.layers.frame.y), 0, size);
            const [top, bottom] = { top: [0, middle], bottom: [middle, size], all: [0, size] }[target.dataset.preset];
            const ctx = history.edit("breakOut").getContext("2d");
            ctx.clearRect(0, 0, size, size);
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, top, size, bottom - top);
            picture.state.hasBreakOut = true;
        });
        this.#requestDraw();
    }

    /**
     * Clear the paint or Break Out layer.
     * @this {QuickTokenStudio}
     */
    static #onClearLayer(event, target) {
        if (!this.ready) return;
        const layer = target.dataset.buffer;
        this.history.record(() => {
            const buffer = this.history.edit(layer);
            buffer.getContext("2d").clearRect(0, 0, buffer.width, buffer.height);
            if (layer === "breakOut") this.picture.state.hasBreakOut = false;
        });
        this.#requestDraw();
    }

    /** @this {QuickTokenStudio} */
    static #onPickColor() {
        if (!this.ready) return;
        if (!this.picture.buffers[this.currentLayer]) return void ui.notifications.warn(loc("NoImageForLayer"));
        this.picking = !this.picking;
        this.refresh();
    }

    /**
     * Take the color under the mouse from the current layer. Clicks on transparent spots are ignored.
     * @param {{x: number, y: number}} point  Canvas pixels.
     */
    #pickColorAt(point) {
        const color = this.picture.buffers[this.currentLayer] ? colorAt(this.picture, this.currentLayer, point) : null;
        if (!color) return;
        this.tools.chromaColor = color;
        this.picking = false;
        this.refresh();
    }

    /** @this {QuickTokenStudio} */
    static #onRemoveColor() {
        if (!this.ready) return;
        if (!this.picture.buffers[this.currentLayer]) return void ui.notifications.warn(loc("NoImageForLayer"));
        this.history.record(() => {
            removeColor(this.history.edit(this.currentLayer), this.tools.chromaColor, this.tools.chromaTolerance);
        });
        this.#requestDraw();
    }

    /**
     * Show a ring the size of the brush under the mouse.
     * @param {MouseEvent} event
     */
    #updateBrushCursor(event) {
        const canvas = event.target.closest?.(".nts-canvas");
        const { active } = this.tools;
        if (!canvas || !active || this.picking || !this.ready) return this.#hideBrushCursor();
        const ring = this.element.querySelector(".nts-brush-cursor");
        const rect = canvas.getBoundingClientRect();
        const stage = ring.parentElement.getBoundingClientRect();
        ring.style.width = ring.style.height = `${this.tools[`${active}Size`] * (rect.width / canvas.width)}px`;
        ring.style.left = `${event.clientX - stage.left}px`;
        ring.style.top = `${event.clientY - stage.top}px`;
        ring.classList.toggle("remove", this.tools[`${active}Mode`] === "remove");
        ring.hidden = false;
        canvas.classList.add("brush-active");
    }

    #hideBrushCursor() {
        const ring = this.element?.querySelector(".nts-brush-cursor");
        if (!ring || ring.hidden) return;
        ring.hidden = true;
        this.element.querySelectorAll(".brush-active").forEach(c => c.classList.remove("brush-active"));
    }

    /* ------------------------------------------- */
    /*  Mouse                                      */
    /* ------------------------------------------- */

    /** @returns {{x: number, y: number}} The mouse position in canvas pixels. */
    #canvasPoint(event, canvas) {
        const rect = canvas.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left) * (canvas.width / rect.width),
            y: (event.clientY - rect.top) * (canvas.height / rect.height)
        };
    }

    /** Start a brush stroke, or drag the layer when no brush is on. Until the mouse is released it's one undo step. */
    #onPointerDown(event) {
        const canvas = event.target.closest(".nts-canvas");
        if (!canvas || (event.button !== 0) || !this.ready) return;
        event.preventDefault();
        event.target.ownerDocument.activeElement?.blur(); // Applies a number field that's being edited
        if (this.picking) return this.#pickColorAt(this.#canvasPoint(event, canvas));
        const { active } = this.tools;
        const layer = this.currentLayer;
        const buffer = BRUSHES[active]?.tokenOnly ? active : layer;
        if (active && !this.picture.buffers[buffer]) return void ui.notifications.warn(loc("NoImageForLayer"));

        this.#endPointer();
        this.history.commit();
        this.history.begin();
        const win = canvas.ownerDocument.defaultView;
        const stop = new AbortController();
        const { x, y } = this.picture.state.layers[layer];
        const start = this.#canvasPoint(event, canvas);
        this.#pointer = { canvas, stop, start, last: start, origin: { x, y }, layer, brush: active, buffer };
        // On the browser window, so the stroke or drag goes on outside the canvas
        win.addEventListener("mousemove", this.#onPointerMove.bind(this), { signal: stop.signal });
        win.addEventListener("mouseup", () => this.#endPointer(), { signal: stop.signal });
        if (active) this.#paint(start);
    }

    #onPointerMove(event) {
        if (!(event.buttons & 1)) return this.#endPointer(); // Released outside the browser window
        event.preventDefault();
        const { canvas, start, origin, layer, brush } = this.#pointer;
        const point = this.#canvasPoint(event, canvas);
        if (brush) return this.#paint(point);
        this.history.begin();
        Object.assign(this.picture.state.layers[layer], { x: origin.x + (point.x - start.x), y: origin.y + (point.y - start.y) });
        this.#requestDraw({ sync: true });
    }

    #endPointer() {
        if (!this.#pointer) return;
        this.#pointer.stop.abort();
        this.#pointer = null;
        this.history.commit();
    }

    /** @param {{x: number, y: number}} to  Canvas pixels. */
    #paint(to) {
        const { brush, buffer, last } = this.#pointer;
        const remove = this.tools[`${brush}Mode`] === "remove";
        paintStroke(this.history, {
            buffer, remove, size: this.tools[`${brush}Size`], from: last, to,
            color: (brush === "paint") ? this.tools.paintColor : undefined
        });
        if ((brush === "breakOut") && !remove) this.picture.state.hasBreakOut = true;
        this.#pointer.last = to;
        this.#requestDraw();
    }

    /**
     * Zoom the current layer with the mouse wheel or the trackpad. The change follows the size of the gesture
     * (trackpads send many small events, a mouse wheel few large ones), so it feels the same on both. Pinching
     * arrives as ctrl+wheel with small deltas and zooms faster per pixel.
     * @param {WheelEvent} event
     */
    #onWheel(event) {
        if (!event.target.closest(".canvas-container")) return;
        event.preventDefault();
        if (!this.ready || this.#pointer) return;
        // One undo step per burst of wheel events
        this.history.begin();
        clearTimeout(this.#wheelTimer);
        this.#wheelTimer = setTimeout(() => {
            if (!this.#pointer) this.history.commit();
        }, 400);

        let delta = event.deltaY;
        if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) delta *= 16;
        else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) delta *= 400;
        delta = clamp(delta, -200, 200); // One very large event shouldn't jump
        const perPixel = event.ctrlKey ? 0.01 : 0.001; // About 10 % per mouse wheel notch
        this.#zoom(Math.exp(-delta * perPixel), event);
    }

    /**
     * Scale the current layer, keeping the point under the mouse in place (the frame always scales around its
     * centre).
     * @param {number} factor
     * @param {MouseEvent} event
     */
    #zoom(factor, event) {
        const layer = this.picture.state.layers[this.currentLayer];
        const scale = clamp(layer.scale * factor, this.picture.minScale, this.picture.maxScale);
        const applied = scale / layer.scale;
        if (applied === 1) return;
        const canvas = this.#canvas(this.view);
        const rect = canvas.getBoundingClientRect();
        const inside = (event.clientX >= rect.left) && (event.clientX <= rect.right) && (event.clientY >= rect.top) && (event.clientY <= rect.bottom);
        if (inside && (this.currentLayer !== "frame")) {
            const mouse = this.#canvasPoint(event, canvas);
            const fromCentre = { x: mouse.x - (canvas.width / 2), y: mouse.y - (canvas.height / 2) };
            layer.x = fromCentre.x - ((fromCentre.x - layer.x) * applied);
            layer.y = fromCentre.y - ((fromCentre.y - layer.y) * applied);
        }
        layer.scale = scale;
        this.#requestDraw({ sync: true });
    }
}
