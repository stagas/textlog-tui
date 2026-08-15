# textlog TUI

A quiet, keyboard-first terminal client for [textlog.cc](https://textlog.cc), built with Bun, React, and Ink.

## Run and build

```sh
bun install
bun run dev
bun run build
./dist/textlog
```

`bun run build:release` cross-compiles supported Linux, macOS, and Windows targets and writes checksums to `dist/SHA256SUMS`.

## Controls

Use arrows or `j`/`k` to move and Enter or `l` to open. `h`, Escape, or `q` goes back; `g`/`G` jumps to the first/last note. When signed in, the tabs are `1` for you, `2` to me, `3` hot, `4` latest, and `5` live; as a guest they are `1` hot, `2` latest, and `3` live. Other global shortcuts are `0` your profile, `/` search, `w` write, `a` account, and `?` help. Within a note, Tab and Shift+Tab cycle forward and backward through URLs, hashtags, and mentions; Enter opens the selected target. Use `r` to reply, `u` for the author, `t` for its first tag, `o` for the browser, `f`/`F` to follow/unfollow, `b`/`B` to block/unblock, `e` to edit, `d` to delete, and `!` to report.

Multiline editors use Enter for a newline and Ctrl+Enter to preview or submit. Ctrl+S is a fallback for terminals that cannot distinguish Ctrl+Enter from Enter.

## Configuration

The default instance is `https://textlog.cc`. Options are `--url`, `--theme auto|light|dark`, `--help`, and `--version`. Environment overrides are `TEXTLOG_URL`, `TEXTLOG_TOKEN`, `TEXTLOG_THEME`, and `NO_COLOR`.

Settings and the API session token are stored in the platform user configuration directory (`$XDG_CONFIG_HOME/textlog/config.json`, macOS Application Support, or Windows AppData) with owner-only permissions where supported. Sign-in uses the API email-code flow; account creation opens the web app.

## Public API boundary

The TUI implements all interactive JSON and firehose endpoints in Textlog API v1.1, including personalized feeds, profile followers and followed users/tags, account blocks, and tag followers. RSS and Atom are linked through the API rather than duplicated as TUI feeds.

## Checks

```sh
bun run check
bun run build
```

## License

This project is licensed under the AGPLv3 license. See the [LICENSE](LICENSE) file for details.
