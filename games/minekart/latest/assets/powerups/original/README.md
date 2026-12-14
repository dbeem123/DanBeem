# Original power-up icons

These nine 32x32 sprites are original MineKart art. `tools/powerup-icons/generate.py` draws every pixel; no third-party textures, tiles or game assets are used. To change an icon, edit that script and run it again. Do not edit the PNGs by hand.

| File | Item (code id) | Effect it signals |
|---|---|---|
| swiftness-potion.png | `mushroom` | One speed boost (the chevrons point forward) |
| golden-apple.png | `golden_mushroom` | Repeated boosts |
| enchanted-arrow.png | `red_shell` | Homing shot. Points to the top right; the 3D mesh rotates it flat |
| enchanted-crystal.png | `star` | Invincibility |
| slime-ball.png | `green_shell` | Straight shot. A round goo ball, deliberately not a cube |
| ghast-fireball.png | `blue_shell` | Chases the leader (the crosshair in the core) |
| thunder-rune.png | `lightning` | Hits everyone ahead |
| ice-block.png | `banana` | Dropped hazard. Used for the HUD icon only; the in-world block keeps its procedural faces |
| tnt-block.png | `bob_omb` | Thrown explosive. A hazard crate with no lettering. Used for the HUD icon only |

Shared style: a chunky silhouette, a 1-pixel dark outline, light from the top left, and one strong hue per item so each icon can be told apart at a glance and in grayscale.

License: these icons are original work contributed to MineKart under the project's terms.
