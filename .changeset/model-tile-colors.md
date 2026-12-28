---
"fiestaboard": minor
---

On a white board, the page editor now shows white and black the way the board does: its colour tiles, the Colors and Formatting pickers, and the drawing swatches all match the preview. Picking black on a white board still stores `{{white}}`, because that is what makes the board show black. How a display draws its colours now comes from its device model (FiestaUI's `appearance.tileColors`), so the Vestaboard and FiestaPanel output plugins say it themselves.
