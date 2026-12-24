import { BUFFER_SOURCES, createCanvas } from "./picture.mjs";
import { layerMatrix } from "./renderer.mjs";

/**
 * Drawing with the brushes. Every mouse move adds the area the round brush covers on its way from the last position,
 * so fast strokes have no gaps and a click without moving leaves a dot.
 */

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {{x: number, y: number}} from
 * @param {{x: number, y: number}} to
 * @param {number} radius
 */
function strokePath(ctx, from, to, radius) {
    const angle = Math.atan2(to.y - from.y, to.x - from.x);
    ctx.beginPath();
    ctx.arc(from.x, from.y, radius, angle + (Math.PI / 2), angle + (Math.PI * 1.5));
    ctx.arc(to.x, to.y, radius, angle - (Math.PI / 2), angle + (Math.PI / 2));
    ctx.closePath();
}

/**
 * Add one piece of a stroke.
 * @param {import("./picture.mjs").History} history
 * @param {object} stroke
 * @param {string} stroke.buffer                 The buffer to paint on
 * @param {boolean} stroke.remove                Take away instead of adding
 * @param {string} [stroke.color="#ffffff"]      Color to add on the paint and Break Out layers
 * @param {number} stroke.size                   Brush diameter in canvas pixels
 * @param {{x: number, y: number}} stroke.from   Canvas pixels
 * @param {{x: number, y: number}} stroke.to
 */
export function paintStroke(history, { buffer: key, remove, color = "#ffffff", size, from, to }) {
    const { picture } = history;
    const buffer = history.edit(key);
    if (!buffer) return;
    let radius = size / 2;
    const source = BUFFER_SOURCES[key];
    if (source) {
        const toBuffer = layerMatrix(picture, key).inverse();
        from = toBuffer.transformPoint(from);
        to = toBuffer.transformPoint(to);
        radius *= Math.hypot(toBuffer.a, toBuffer.b);
    }

    const ctx = buffer.getContext("2d");
    ctx.save();
    strokePath(ctx, from, to, radius);
    if (remove) {
        ctx.globalCompositeOperation = "destination-out";
        ctx.fill();
    }
    else if (source) {
        // Bring back the original
        ctx.clip();
        ctx.drawImage(picture.sources[source].image, 0, 0, buffer.width, buffer.height);
    }
    else {
        ctx.fillStyle = color;
        ctx.fill();
    }
    ctx.restore();
    if (source && !remove) limitToOriginal(buffer, picture.sources[source].image, from, to, radius);
}

/**
 * Drawing the original over itself again and again makes half-transparent areas more and more solid. Put the original
 * pixels back wherever a stroke got more solid than they are.
 * @param {HTMLCanvasElement} buffer
 * @param {HTMLImageElement|HTMLCanvasElement} original
 * @param {{x: number, y: number}} from  Buffer pixels
 * @param {{x: number, y: number}} to
 * @param {number} radius
 */
function limitToOriginal(buffer, original, from, to, radius) {
    const left = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius) - 1);
    const top = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius) - 1);
    const width = Math.min(buffer.width, Math.ceil(Math.max(from.x, to.x) + radius) + 1) - left;
    const height = Math.min(buffer.height, Math.ceil(Math.max(from.y, to.y) + radius) + 1) - top;
    if ((width <= 0) || (height <= 0)) return;

    const scratch = createCanvas(width, height).getContext("2d", { willReadFrequently: true });
    scratch.drawImage(original, -left, -top, buffer.width, buffer.height);
    const wanted = scratch.getImageData(0, 0, width, height).data;
    const ctx = buffer.getContext("2d");
    const image = ctx.getImageData(left, top, width, height);
    const { data } = image;
    let changed = false;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] <= wanted[i + 3]) continue;
        for (let c = 0; c < 4; c++) data[i + c] = wanted[i + c];
        changed = true;
    }
    if (changed) ctx.putImageData(image, left, top);
}

/**
 * The color of a layer's image at a point of the canvas, without fill, shadow or other layers.
 * @param {import("./picture.mjs").Picture} picture
 * @param {string} key                       A layer with a source image
 * @param {{x: number, y: number}} point     Canvas pixels
 * @returns {string|null} "#rrggbb", or null where the layer is transparent or doesn't reach.
 */
export function colorAt(picture, key, point) {
    const { x, y } = layerMatrix(picture, key).inverse().transformPoint(point);
    const [r, g, b, a] = picture.buffers[key].getContext("2d").getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    return a ? `#${[r, g, b].map(v => v.toString(16).padStart(2, "0")).join("")}` : null;
}

/**
 * Make every pixel close to a color transparent. A tolerance of 0 takes only the exact color.
 * @param {HTMLCanvasElement} buffer
 * @param {string} color      "#rrggbb"
 * @param {number} tolerance  How far a color may be away (0 to 441)
 */
export function removeColor(buffer, color, tolerance) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
    const ctx = buffer.getContext("2d");
    const image = ctx.getImageData(0, 0, buffer.width, buffer.height);
    const { data } = image;
    const limit = tolerance * tolerance; // Compared squared, no square root per pixel
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const dr = data[i] - r;
        const dg = data[i + 1] - g;
        const db = data[i + 2] - b;
        if (((dr * dr) + (dg * dg) + (db * db)) <= limit) data[i + 3] = 0;
    }
    ctx.putImageData(image, 0, 0);
}
