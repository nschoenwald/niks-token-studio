export const MODULE_ID = "niks-token-studio";
export const LOG = "Nik's Token Studio |";

/** Frames that ship with the module. */
export const BUILTIN_FRAMES = [
    `modules/${MODULE_ID}/assets/frames/friendly.svg`,
    `modules/${MODULE_ID}/assets/frames/hostile.svg`,
    `modules/${MODULE_ID}/assets/frames/neutral.svg`
];

export const DEFAULT_FRAME = BUILTIN_FRAMES[0];

/** Shorthand for this module's localization keys. */
export const loc = (key, data) => data ? game.i18n.format(`${MODULE_ID}.${key}`, data) : game.i18n.localize(`${MODULE_ID}.${key}`);
