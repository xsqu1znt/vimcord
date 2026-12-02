---
"vimcord": patch
---

Fix `user.displayAvatarURL()` crashing on readable non-numeric user IDs in `vimcord/testing` by giving non-numeric test users a default synthetic avatar, and add DM channel emulation (`POST /users/@me/channels`) so `user.send()` works in tests.
