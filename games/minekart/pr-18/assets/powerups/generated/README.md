# Image-generated power-up icons (active set)

These nine icons were made on Danny's own local setup with **SDXL (Juggernaut XL)** running in ComfyUI on 2026-12-14. No third-party art was used as input. Steps:

1. Each icon was rendered at 1024 × 1024 from the prompt below.
2. The background was removed with an edge flood-fill.
3. The image was cropped to the object, squared and resized to 32 px (`name.png`) and 64 px (`name@2x.png`).

The arrow was rotated 180° so it points to the top right, as the 3D relief mesh expects. On the TNT icon, the leftover cast shadow was removed.

The game loads the 32 px files. The 64 px files are there in case the HUD is later shown larger. If a file fails to load, the game uses the hand-drawn set in `../original/`.

Licensing: Juggernaut XL is built on SDXL, whose CreativeML Open RAIL++-M licence permits commercial use of generated images. Please confirm this meets the project's asset rules before release.

Every prompt ended with this shared suffix:

> game power-up item icon, chunky voxel pixel art sprite, bold dark outline, simple cel shading, bright saturated colors, single object centered, isolated on a plain flat solid magenta background, no text, no letters, no border, no frame, no shadow

| File | Item id | Prompt subject |
|---|---|---|
| swiftness-potion | mushroom | a square glass potion bottle with a cork, filled with glowing sky-blue liquid, two white forward chevron arrows on the bottle |
| golden-apple | golden_mushroom | a shiny golden apple with a small green leaf and sparkles |
| enchanted-arrow | red_shell | a single magic arrow pointing diagonally up to the right, glowing violet crystal arrowhead, purple feathers, wooden shaft, sparkling enchantment glints |
| enchanted-crystal | star | a tall faceted violet magic crystal gem with rainbow sparkles |
| slime-ball | green_shell | a round glossy green goo ball with bubbles inside and small drips |
| ghast-fireball | blue_shell | a big blazing fireball with orange and yellow flames and a white-hot core |
| thunder-rune | lightning | a square grey stone rune tablet carved with a glowing yellow lightning bolt |
| ice-block | banana | a single isometric cube of clear blue ice with frost cracks and white glints |
| tnt-block | bob_omb | a single isometric red explosive crate with yellow and black hazard stripes and a lit fuse sparking on top |

The model did not follow every detail. For example, the potion came out pink rather than sky-blue, and the slime has a smiling face. These were kept as rendered.
