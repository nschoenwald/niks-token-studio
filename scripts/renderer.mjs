import { originalSize } from "./image-loader.mjs";
import { createCanvas } from "./picture.mjs";

/** Opacity of the hidden art shown while the Break Out brush is on. */
const BREAK_OUT_GUIDE_ALPHA = 0.35;

/**
 * Where a layer's buffer pixels end up on its canvas. Drawing uses it, and the eraser uses its inverse.
 * @param {import("./picture.mjs").Picture} picture
 * @param {"art"|"portrait"|"frame"|"background"} key
 * @returns {DOMMatrix}
 */
export function layerMatrix(picture, key) {
    const buffer = picture.buffers[key];
    const { x, y, scale, rotation } = picture.state.layers[key];
    const canvas = (key === "portrait") ? picture.portraitSize : { width: picture.tokenSize, height: picture.tokenSize };
    // The frame always covers one grid square, everything else keeps its original size
    const drawn = (key === "frame") ? { width: picture.resolution, height: picture.resolution } : originalSize(buffer);
    return new DOMMatrix()
        .translate((canvas.width / 2) + x, (canvas.height / 2) + y)
        .rotate(rotation)
        .scale((scale * drawn.width) / buffer.width, (scale * drawn.height) / buffer.height)
        .translate(-buffer.width / 2, -buffer.height / 2);
}

/**
 * Draws a picture. The preview and the saved files use the same code: what only the preview shows has to be asked
 * for with `guides`, so tool settings can't end up in a saved token.
 */
export class Renderer {
    #scratch = {};
    #artCache = null;

    /** @param {import("./picture.mjs").Picture} picture */
    constructor(picture) {
        this.picture = picture;
    }

    /**
     * A reusable token-sized canvas, so redraws don't allocate new ones.
     * @param {string} name
     * @returns {CanvasRenderingContext2D} Cleared.
     */
    #layer(name) {
        const size = this.picture.tokenSize;
        const canvas = this.#scratch[name] ??= createCanvas(size, size);
        const ctx = canvas.getContext("2d");
        if (canvas.width !== size) canvas.width = canvas.height = size;
        else ctx.clearRect(0, 0, size, size);
        return ctx;
    }

    /**
     * @param {CanvasRenderingContext2D} ctx
     * @param {string} key
     */
    #drawBuffer(ctx, key) {
        const { a, b, c, d, e, f } = layerMatrix(this.picture, key);
        ctx.save();
        // The browser's default skips pixels when a large image is drawn much smaller, which looks jagged
        ctx.imageSmoothingQuality = "high";
        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(this.picture.buffers[key], 0, 0);
        ctx.restore();
    }

    /** Set the shadow for everything drawn next. */
    #setShadow(ctx, { shadowBlur, shadowColor }) {
        if (!(shadowBlur > 0)) return;
        ctx.shadowColor = shadowColor;
        ctx.shadowBlur = shadowBlur;
    }

    /**
     * The art with its shadow and transforms on a token-sized canvas. It's the most expensive part of a redraw, so
     * it's kept until the art, its transforms or its shadow change.
     * @returns {HTMLCanvasElement}
     */
    #art() {
        const { buffers, versions, state, tokenSize } = this.picture;
        const { x, y, scale, rotation } = state.layers.art;
        const { shadowBlur, shadowColor } = state.fx.token;
        const key = [tokenSize, versions.art ?? 0, x, y, scale, rotation, shadowBlur, shadowColor].join("|");
        if ((this.#artCache?.key !== key) || (this.#artCache.buffer !== buffers.art)) {
            const ctx = this.#layer("art");
            ctx.save();
            this.#setShadow(ctx, state.fx.token);
            this.#drawBuffer(ctx, "art");
            ctx.restore();
            this.#artCache = { key, buffer: buffers.art, canvas: ctx.canvas };
        }
        return this.#artCache.canvas;
    }

    /**
     * Draw the token. Bottom to top: fill, background, paint, art inside the circle, frame, art that breaks out.
     * @param {CanvasRenderingContext2D} ctx  Of a `tokenSize` canvas.
     * @param {object} [guides]               Only for the preview:
     * @param {boolean} [guides.hideFill]     Leave out the fill, so erased areas show
     * @param {boolean} [guides.ringCircle]   Mark where the Dynamic Token Ring goes (when its preview isn't available)
     * @param {boolean} [guides.breakOut]     Show the hidden art and the Break Out area
     */
    drawToken(ctx, { hideFill = false, ringCircle = false, breakOut = false } = {}) {
        const { state, buffers, resolution, tokenSize: size } = this.picture;
        const frame = state.layers.frame;
        const showFrame = !!buffers.frame && !state.useFoundryRing;
        const hasBreakOut = state.hasBreakOut && !!buffers.art;
        const circle = c => {
            c.beginPath();
            c.arc((size / 2) + frame.x, (size / 2) + frame.y, Math.max(0, (resolution / 2) * frame.scale), 0, Math.PI * 2);
        };
        ctx.clearRect(0, 0, size, size);

        // Inside the circle
        ctx.save();
        circle(ctx);
        ctx.clip();
        if (state.fx.token.fill && !hideFill) {
            ctx.fillStyle = state.fx.token.fill;
            ctx.fill();
        }
        if (buffers.background) this.#drawBuffer(ctx, "background");
        ctx.drawImage(buffers.paint, 0, 0);
        if (hasBreakOut) {
            // Leave out the Break Out areas: they're drawn over the frame below, and drawing them twice would darken
            // soft edges and the shadow
            const inside = this.#layer("inside");
            inside.drawImage(this.#art(), 0, 0);
            inside.globalCompositeOperation = "destination-out";
            inside.drawImage(buffers.breakOut, 0, 0);
            inside.globalCompositeOperation = "source-over";
            ctx.drawImage(inside.canvas, 0, 0);
        }
        else if (buffers.art) ctx.drawImage(this.#art(), 0, 0);
        ctx.restore();

        if (showFrame) this.#drawBuffer(ctx, "frame");
        if (ringCircle && state.useFoundryRing) this.#drawRingCircle(ctx);

        if (breakOut && buffers.art) {
            // The art that's hidden under the frame or outside the circle, faintly
            const visible = this.#layer("visible");
            circle(visible);
            visible.fill();
            if (showFrame) {
                visible.globalCompositeOperation = "destination-out";
                this.#drawBuffer(visible, "frame");
                visible.globalCompositeOperation = "source-over";
            }
            const hidden = this.#layer("hidden");
            hidden.drawImage(this.#art(), 0, 0);
            hidden.globalCompositeOperation = "destination-out";
            hidden.drawImage(visible.canvas, 0, 0);
            if (hasBreakOut) hidden.drawImage(buffers.breakOut, 0, 0);
            hidden.globalCompositeOperation = "source-over";
            ctx.save();
            ctx.globalAlpha = BREAK_OUT_GUIDE_ALPHA;
            ctx.drawImage(hidden.canvas, 0, 0);
            ctx.restore();
        }

        if (hasBreakOut) {
            const outside = this.#layer("outside");
            outside.drawImage(this.#art(), 0, 0);
            outside.globalCompositeOperation = "destination-in";
            outside.drawImage(buffers.breakOut, 0, 0);
            outside.globalCompositeOperation = "source-over";
            ctx.drawImage(outside.canvas, 0, 0);
        }

        if (breakOut) {
            ctx.save();
            ctx.globalAlpha = 0.3;
            ctx.drawImage(buffers.breakOut, 0, 0);
            ctx.restore();
        }
    }

    /** A dashed circle where the ring goes. */
    #drawRingCircle(ctx) {
        const size = this.picture.tokenSize;
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, (this.picture.resolution / 2) - 2, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0, 0, 0, 0.5)";
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.stroke();
        ctx.restore();
    }

    /**
     * Draw the portrait: fill and art with its shadow.
     * @param {CanvasRenderingContext2D} ctx  Of a `portraitSize` canvas.
     */
    drawPortrait(ctx) {
        const { state, buffers, portraitSize: { width, height } } = this.picture;
        const fx = state.fx.portrait;
        ctx.clearRect(0, 0, width, height);
        if (fx.fill) {
            ctx.fillStyle = fx.fill;
            ctx.fillRect(0, 0, width, height);
        }
        if (!buffers.portrait) return;
        ctx.save();
        this.#setShadow(ctx, fx);
        this.#drawBuffer(ctx, "portrait");
        ctx.restore();
    }

    /** @returns {HTMLCanvasElement} The token as it's saved. */
    renderToken() {
        const canvas = createCanvas(this.picture.tokenSize, this.picture.tokenSize);
        this.drawToken(canvas.getContext("2d"));
        return canvas;
    }

    /** @returns {HTMLCanvasElement} The portrait as it's saved. */
    renderPortrait() {
        const { width, height } = this.picture.portraitSize;
        const canvas = createCanvas(width, height);
        this.drawPortrait(canvas.getContext("2d"));
        return canvas;
    }
}
