# @vimcord/plugin-dotenv

## 1.0.0

### Major Changes

- [#53](https://github.com/xsqu1znt/vimcord/pull/53) [`8bf21c0`](https://github.com/xsqu1znt/vimcord/commit/8bf21c042bfc8944acfee37102eac42c84d10bae) Thanks [@xsqu1znt](https://github.com/xsqu1znt)! - Release `@vimcord/plugin-dotenv` v1 for Vimcord v5.
  
  - **Packaging & requirements**: ship ESM-only builds with explicit `exports` and fixed `.d.ts` types entry, require Node.js `>=20.19.0`, and require `vimcord` `^5.0.0` as a peer dependency.
  - **Dependencies**: upgrade `dotenv` to `^18.0.10`.

## 0.1.12

### Patch Changes

- f836146: Allow vimcord v4 as a peer dependency while preserving v3 compatibility.

## 0.1.11

### Patch Changes

- 11426a7: Publish the plugins with vimcord as a peer dependency so consumers use one vimcord version.

## 0.1.10

### Patch Changes

- Updated dependencies [753c288]
    - vimcord@3.1.0

## 0.1.9

### Patch Changes

- c4f56fc: ### Fixed

    - The plugin reports its real package version instead of a hardcoded `0.1.0`.

    ### Changed
    - Now depends on `vimcord` instead of `@vimcord/core`, which is merged into it.

- Updated dependencies [c4f56fc]
    - vimcord@3.0.0
