# Changelog

## 14.8.0

This version needs Foundry 14.371 and D&D 5e 6.1.2 or newer.

**New**

- **Pick a color from the image:** click the new eyedropper under **Remove a Color**, then a spot on the image, instead of guessing the color.
- **Your frame list is remembered:** frames you add stay in the list for all actors, and frames you take off stay off.
- **Autosave:** your work is saved about 30 seconds after a change, so reloading the browser no longer loses everything since you opened Token Studio.

**No more lost work**

- Images you drop or paste are kept when you close Token Studio. Before, they were only stored by **Save Token**.
- Erased parts of the portrait are kept, too.
- Erased parts of a background or frame no longer come back by themselves the next time you open Token Studio.
- Closing the window right after opening it no longer drops your saved work.
- If an image can't be loaded, the current one stays. If it can't be loaded the next time, Token Studio shows the actor's portrait instead of an empty window, and keeps your art until you start working on the portrait.
- Changing the **Token Resolution** no longer shifts or shrinks what you already set up.
- Copied actors, unlinked tokens and copied worlds no longer share their erased areas with the original.
- Token Studio tells you when your work couldn't be saved.

**Correct tokens**

- Saving a token while the Eraser is on no longer leaves out the fill color.
- Saved tokens look smoother: large art was scaled down with jagged edges.
- Saving a token turns off random token images for that actor, so new tokens always show the saved one.
- Saving from an unlinked token's sheet updates just that token.

**Better tools**

- Only one brush is on at a time. Before, Paint could stay on while you used the Eraser.
- Fast brush strokes have no gaps, and a single click leaves a dot.
- **Fit Image** and **Remove a Color** work on the layer you selected. A background is fitted so it fills the circle.
- Fill and shadow in the Portrait view change the portrait instead of the token.
- Pasting an image only reaches Token Studio while it's the active window.
- Clicking through frames quickly always ends on the last one you clicked.
- Bringing erased parts back no longer makes half-transparent areas solid.
- **Remove a Color** with a tolerance of 0 removes exactly that color. Before, it did nothing.
- Position fields take values beyond 500.
- Each actor has one Token Studio window, and the Effects tab keeps its scroll position.

**Performance**

- Dropped backgrounds are saved as files instead of inside the actor, which made some actors many megabytes large. Actors that have this are cleaned up the next time you open and close Token Studio for them.
- Smoother switching between tools and layers, and saving a token updates the actor only once.

**For players:** Token Studio now also needs the permission to browse files, and a GM's client creates the storage folder for them.

## 14.7.0

- **Overwrite or save a new file:** when a token of the portrait is already saved, **Save Token** asks whether to overwrite it or save a new file with the next number (for example `Goblin Boss-token-2.webp` after `Goblin Boss-token-1.webp`). Overwrite replaces the file the actor's token uses, or the newest one, and every player sees the new image right away. Closing the dialog saves nothing.

## 14.6.2

- Verified with Foundry 14.371. Nothing else changes.

## 14.6.1

- **Ring preview stays in place when resizing:** in Dynamic Token Ring mode, making the Token Studio window wider or narrower could leave the ring preview behind, so the art looked shifted inside the ring. The ring now follows the preview. The saved token was never affected.
- **Dragging follows the mouse:** dragging the art, frame or background now moves it exactly as far as the mouse. Before, it lagged behind whenever the preview was shown smaller than the token, which is most of the time (about half as far at the default window size).

## 14.6.0

- **Frame and padding carry over:** Token Studio remembers the frame (or Dynamic Token Ring mode), its size and position, and the padding you used last. Actors you haven't opened in Token Studio yet start with them. Actors you set up before keep their own. This is remembered per user.
- **Browsed frames stay in the list:** a frame you picked from your files now shows in the frame list again when you reopen Token Studio.
- **No frame stays no frame:** an actor you removed the frame from no longer gets the default frame back the next time.

## 14.5.1

- **Performance:** the glowing pop-out button no longer repaints on every frame. It looks the same.

## 14.5.0

- **Token edge in the preview:** a thin, sharp border now marks where the saved token image ends, including the padding. Anything outside it is cut off, so you can see at a glance whether art that breaks out still fits. The border shows on light and dark art and over the Dynamic Token Ring preview, and isn't saved with the token.

## 14.4.0

- **New art fits the frame:** a newly loaded image now starts sized to fit inside the frame, like **Auto-Fit**, so you zoom in on large images instead of zooming out first. Reopening Token Studio keeps the zoom you left it at. Zooming and the Scale slider now go down to 0.01 for very large images.
- **Your settings stay when the portrait changes:** if an actor's portrait was changed outside Token Studio, opening Token Studio again loads the new portrait but keeps the art's position and zoom, the Break Out area, paint, frame, background and effects. Only the areas erased on the old art are dropped.
- **More is remembered between opens:** brush sizes and modes, the paint color, the Remove a Color settings, the portrait shape and the portrait's fill and shadow now come back too.

## 14.3.0

- **See what to break out:** while the Break Out brush is on, the parts of the art hidden under the frame or outside it show faintly, so you can see what to paint over. The faint parts are only a guide and aren't saved with the token.

## 14.2.1

- **Smoother editing:** brush strokes (Eraser, Break Out, Paint), dragging layers, zooming and slider changes are 2 to 3 times faster, most of all on large tokens and with a shadow. The picture is exactly the same as before.
- **Faster closing:** closing Token Studio without changes no longer uploads anything or updates the actor. After changes, only the layers you changed are saved, at the same time instead of one after another, and the actor is updated once.
- **Faster Remove a Color and ring preview** on large images.

## 14.2.0

- **Break Out presets:** three buttons in the Break Out tool fill the Break Out area in one click: **Top** (everything above the middle of the frame breaks out: heads, hats, horns), **Bottom** (feet, tails) and **Everything** (the whole figure sits over the frame). A preset replaces what you painted; refine it with the brush afterwards. Works best with cut-out art. Each preset can be undone.
- **Cleaner Break Out edges:** areas that break out were drawn twice inside the frame, which made soft edges and the shadow darker there. They're drawn once now.
- **Header icons are back with Carolingian UI:** the Undo, Redo, Save Portrait and Save Token buttons lost their icons when the Carolingian UI module was active.

## 14.1.1

- **Dynamic Token Ring preview fixed for worlds using the "Grid" fit mode:** the preview showed the art too small, with an empty gap inside the ring. Saved tokens were never affected; the preview now matches them.

## 14.1.0

- **Undo works now.** Undo steps back through every change to the picture: moving, scaling and rotating layers, slider changes, brush strokes, removed colors, frames, fills and loaded images. Before, it often seemed to do nothing. Brush sizes, tool switches and other settings aren't undo steps.
- **Redo:** a new button next to Undo brings back what you undid.
- **Keyboard shortcuts:** Ctrl+Z (Cmd+Z on Mac) undoes and Ctrl+Shift+Z or Ctrl+Y redoes while Token Studio is the active window. They no longer reach Foundry's own Undo.
- **The Undo button looks right again.** It's no longer squeezed into a thin bar, and Undo and Redo are greyed out when there's nothing to undo or redo.
- **Large images load faster and use far less memory.** Art, backgrounds and frames larger than needed are scaled down when they're loaded, to at most 4 times the token resolution on the longer side (2048 px at the default 512 px). That's twice the largest token Token Studio saves, so zooming in still looks sharp. Smaller images are never enlarged, and nothing changes in size or position on screen, also for work saved earlier. Art you drop or paste is saved at the reduced size.
- **Dynamic Token Ring preview:** with **Dynamic Token Ring** ticked, the preview now shows the real ring around the token instead of a dashed circle: the ring style from Foundry's settings (Steel, Bronze or a ring added by a module), the right ring for the token's size, the token's ring and background colors, and the art at the size Foundry will show it inside the ring. Parts painted with Break Out show on top of the ring, like on the canvas. Animated ring effects aren't shown.
- **Easier zooming on a trackpad:** scrolling and pinching now zoom smoothly instead of racing, and a mouse wheel changes the size by about 10 % per notch. Zooming keeps the spot under the mouse in place (the frame still zooms around its centre) and works anywhere in the preview, not only over the image.
- **Brush preview:** while the eraser, Break Out or Paint brush is on, a ring under the mouse shows exactly where and how big you'll paint. The ring is dashed when the brush takes something away.
- **Token saved message:** after saving a token, a message shows the file it was saved to, and says so when it went to the storage folder because the portrait's folder couldn't be used.
- **A changed portrait is picked up.** If an actor's portrait was changed outside Token Studio, opening Token Studio again starts from the new portrait. The frame, background, fill and shadow you chose are kept. Saving a portrait from inside Token Studio still keeps your art as it was.
- **Fixes:** the eraser now works on the portrait view, Fit Image no longer stops halfway, and a dropped image is loaded only once.

## 14.0.0

First release of Nik's Token Studio, a fork of Phil's Token Studio 1.6.3.

- **Foundry V14 and D&D 5e 6.1.** Token Studio now works with the current Foundry and D&D 5e versions.
- **New place to open it:** Token Studio is now an entry in the **⋮** menu in the actor sheet's header. It shows up for users who own the actor and may upload files.
- **New frames:** three new frames (friendly, hostile and neutral) replace the old ones.
- **Tokens are saved next to the portrait** and named after it with a running number, for example `Goblin Boss-token-1.webp`, also on S3. If the portrait's folder can't be used, tokens go into the storage folder. The new **Token Location** setting can always use the storage folder instead, and the storage folder can now be picked with the folder browser.
- **Images from S3 and other file hosts load reliably.** Before, an actor's image stored on S3 often failed to load into Token Studio, especially after the actor's sheet had been open. If a file host doesn't allow cross-origin requests at all, Token Studio now says which host refused the image.
- **No upload messages:** saving tokens, portraits and work in progress no longer shows an upload notification for each file.
- **Always dark:** the editor keeps its dark look when Foundry uses the light theme, so text and controls stay readable.
- **Fixes:** the **Browse Files** button on the empty preview works again, the token and portrait options sit in a compact row, and changing the padding no longer distorts areas painted with the Break Out brush.
- **Texts:** reworded labels in English and German, and the settings are now translated.
