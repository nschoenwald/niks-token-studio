# Nik's Token Studio

[![Latest Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-token-studio/latest/module.zip?label=latest%20downloads)](https://github.com/nschoenwald/niks-token-studio/releases/latest)
[![Total Downloads](https://img.shields.io/github/downloads/nschoenwald/niks-token-studio/module.zip?label=total%20downloads)](https://github.com/nschoenwald/niks-token-studio/releases)

A [Foundry VTT](https://foundryvtt.com/) module for D&D 5e that turns any portrait into a framed token or a cropped portrait without leaving Foundry. Position and scale the art, pick a frame, erase backgrounds, let parts of the art break out of the frame, and save the result straight to the actor.

> A fork of [Phil's Token Studio](https://github.com/PhilsModules/phils-token-studio) by **Phil**, maintained for Foundry VTT V14 and D&D 5e 6.1.

---

## Installation

In Foundry's **Install Module** dialog, paste this manifest URL:

```
https://github.com/nschoenwald/niks-token-studio/releases/latest/download/module.json
```

## Compatibility

- **Foundry VTT:** V14, build 14.371 or newer
- **Game System:** D&D 5e 6.1.2 or newer (6.1.x)

## Opening Token Studio

Open an actor's sheet, click the **⋮** button in the window header and choose **Token Studio**. The entry appears for users who own the actor and are allowed to browse and upload files, because Token Studio saves the finished images to the server. Each actor has one Token Studio window; opening it again brings it to the front.

## Features

### Token

- **Three layers:** the frame on top, the art in the middle and an optional background image at the bottom. Pick a layer and set its size, position and rotation with the sliders, drag it on the preview, or zoom it with the mouse wheel, by scrolling on a trackpad or by pinching. Zooming keeps the spot under the mouse in place. **Fit Image** fits the selected layer: the art into the frame, a background so it covers the whole circle.
- **Frames:** three frames come with the module (friendly, hostile and neutral). Add your own image from your files, or choose **No Frame**. To take a frame off the list, drag it onto the trash can. Your list is remembered for all actors (per user). To get a removed frame back, add its file again; the included ones are in `modules/niks-token-studio/assets/frames`. To always start with a certain frame, set it as **Default Frame** in the module settings.
- **Fill:** a solid color behind the art, inside the frame.
- **Padding:** makes the saved image larger than one grid square (up to 200 %), so art that breaks out of the frame isn't cut off. A thin border in the preview marks where the saved image (with its padding) ends; anything outside it is cut off.
- **Dynamic Token Ring:** saves the token without a frame and turns on Foundry's Dynamic Token Ring for it. The preview shows the actual ring: the style chosen in Foundry's settings, the ring for the token's size, and the token's ring and background colors (animations aren't shown).
- **Save Token** updates the actor's prototype token and its tokens on the scene you're viewing, and shows the file the token was saved to. Opened from an unlinked token, it only updates that token. If the actor used random token images, that option is turned off.
- **Where tokens are saved:** next to the actor's portrait, named after it with a running number: a portrait `Goblin Boss.webp` gets `Goblin Boss-token-1.webp`, then `Goblin Boss-token-2.webp`. When a token of that portrait is already there, Token Studio asks whether to overwrite it (the file the actor's token uses, otherwise the newest one) or save the next number. This works for portraits in your user data and on S3. When the portrait's folder can't be used (Foundry's own icons, a system or module folder, another website, a pasted image), the token goes into the storage folder instead, named after the actor. You can also always save to the storage folder with the **Token Location** setting.

### Portrait

- Crop the art as a square (1:1) or upright (2:3) portrait.
- **Eraser**, **Remove a Color**, **Fill** and **Shadow** work on the portrait while you're in this view, separately from the token.
- **Save Portrait** sets it as the actor's image.

### Brushes and Effects

One brush is on at a time. Click for a dot or drag for a stroke.

- **Eraser:** erases parts of the selected layer, or brings erased parts back.
- **Break Out:** paint over parts of the art (a sword, a wing, a hat) to draw them on top of the frame. Presets fill the area in one click: **Top** (everything above the middle of the frame), **Bottom** or **Everything**; refine it with the brush afterwards. While the brush is on, the art hidden under or outside the frame shows faintly, so you can see what to paint over.
- **Paint:** paints color inside the frame.
- **Remove a Color:** removes one color from the selected layer, for green-screen art or plain backgrounds. Choose the color, or click the eyedropper and then a spot on the image to pick it (Escape cancels). **Tolerance** sets how close a color has to be.
- **Shadow:** a colored, softened shadow behind the art.
- **Brush preview:** while a brush is on, a ring under the mouse shows where and how big it paints (dashed when it takes something away).
- **Undo and Redo** step through your changes to the picture (layer positions, sliders, brush strokes, frames, fills, loaded images). Shortcuts: Ctrl+Z to undo, Ctrl+Shift+Z or Ctrl+Y to redo (Cmd on Mac), while Token Studio is the active window.

### Images

- Drop an image onto the window, paste one from the clipboard, or browse your files. The actor's current image is loaded when you open Token Studio.
- New art starts fitted inside the frame (its longer side spans 90 % of it, like **Auto-Fit**), so you zoom in on large images instead of out of them.
- Very large images are scaled down when they're loaded, to at most 4 times the token resolution on the longer side (2048 px at the default 512 px). That's twice the largest token Token Studio saves, so the editor stays fast while zooming in still looks sharp.
- Images from S3 or another file host work as long as that host allows cross-origin (CORS) requests from your Foundry server. If it doesn't, Token Studio tells you which host refused the image.
- Your work in progress is saved while you edit (about 30 seconds after a change) and when you close Token Studio. It's kept per actor and comes back the next time you open Token Studio for that actor: positions and zoom, erased, painted and Break Out areas, frame, background, effects, padding, portrait shape and brush settings. Dropped and pasted images are stored with it. It fits any **Token Resolution**, so you can change the setting later. Your frame (or Dynamic Token Ring mode) and padding also carry over to actors you haven't used Token Studio on yet: they start with the ones you used last. Actors with their own keep theirs. If the actor's portrait was changed outside Token Studio in the meantime, Token Studio loads the new portrait and keeps everything else; only the areas erased on the old art are dropped.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| **Token Location** | Next to the actor's portrait | Where finished tokens are saved: next to the portrait, or always in the storage folder |
| **Storage Folder** | `assets/niks-token-studio` | Folder for portraits, uploaded art, work in progress, and tokens that can't be saved next to the portrait. Pick it with the folder browser (user data or S3). Token Studio creates it when needed; for players, a GM has to have been logged in once |
| **Token Resolution** | 512 px | Width and height of saved tokens for one grid square (per user) |
| **Default Frame** | Friendly frame | Frame that Token Studio starts with for actors you haven't edited yet |

## Languages

🇬🇧 English · 🇩🇪 Deutsch

Translations into other languages by native speakers are welcome as an issue or pull request.

## Credits

Nik's Token Studio is based on [Phil's Token Studio](https://github.com/PhilsModules/phils-token-studio) by **Phil** (version 1.6.3), licensed under GPL-3.0. Thank you for the original module!

Changes in this fork: renamed module, new frames, opened from the actor sheet's header menu, Foundry V14 and D&D 5e 6.1 support, and a fix for images loaded from S3 and other file hosts. See [CHANGELOG.md](CHANGELOG.md) for details.

## License

GNU General Public License v3.0. See [LICENSE](LICENSE).

- Copyright © Phil (original code)
- Copyright © 2026 nikolai.sw (changes in this fork, frames)

The frames in `assets/frames/` were made for this fork and are licensed under GPL-3.0 as well. The frame images, portrait image and texts of the original module are not included.

---

## Modules by Nik

All modules by Nik, with what they do: **[nschoenwald.github.io](https://nschoenwald.github.io/)**
