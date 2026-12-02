---
"vimcord": patch
---

Fix `vimcord/testing` crashing with circular JSON when bot messages mention guild members (clone raw payloads before passing to discord.js gateway handlers), and yield one macrotask in `MessageQueue.next()` when a reply was queued before `reply()` was called so collectors attach before immediate clicks.
