---
"fiestaboard": patch
---

The wrapped-line caret layout test waits for the editor's focus to settle before pressing keys, so a key can't land inside ProseMirror's 20 ms focus check and be undone under a loaded CI runner.
