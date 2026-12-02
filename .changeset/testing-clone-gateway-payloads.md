---
"vimcord": patch
---

Clone raw message, interaction, channel, and member payloads before passing them to discord.js gateway handlers in `vimcord/testing`, preventing circular references when clicking and editing messages that mention guild members.
