# stts

stts is a voice window for coding agents: an MCP server (`stts-mcp`, tools `stt` and `tts`) talks to a small local daemon on `127.0.0.1:15986`, which opens an app window in your default browser. With the local speech parts installed (`node scripts/install.mjs`) it listens and speaks on your own PC; without them it uses Chrome's built-in speech recognition and the browser's voice. Nothing is downloaded unless you run that script. It ships as the Claude Code plugin `stts` from the `stts-marketplace` and also runs over stdio behind an MCP gateway. Data lives in `%LOCALAPPDATA%\stts\`. MIT licence, see `LICENSE`.

## Install

1. `/plugin marketplace add fernquay/stts`
2. `/plugin install stts@stts-marketplace`
3. Run `/stts` to start a voice conversation.

Needs Node 20+ and a Chromium browser (Chrome, Brave, Edge). Two ways to be heard:

- **On your own PC, any of those browsers:** run `node scripts/install.mjs` once. It puts Piper (the voice, Python 3 needed) and sherpa-onnx with one English model (hearing, about 660 MB) under `%LOCALAPPDATA%\stts`. Hearing uses about one processor core while the window is open, no graphics card, and sends no audio out.
- **Nothing installed:** only Chrome works, because its speech recognition uses Google's service, which other browsers do not have. The voice is then the best English one the browser offers, changeable in settings.

No `npm install` or build happens on install: the bundled `dist/` (self-contained `dist/mcp.js` and `dist/daemon.js`, plus the page) is committed to the repository. After changing `src/`, `web/` or `public/`, run `npm run build` and commit `dist/` with the change; the push check fails on a stale `dist/`.

Gateway (MCPJungle, every agent): register a stdio server with command `node <repo>/dist/mcp.js` (no build needed, `dist/` is committed) and env `STTS_WHO=agent`, so a helper agent cannot close the session's window. Our own machines register it from the ops repo (spec 010).

For development: `npm ci`, then `npm run build`.

## Checks

`lefthook.yml` runs them: Betterleaks (secrets), Biome, the typecheck, the build with a stale-`dist/` check, and the floor tests in `test/floors.test.ts` (mute, loopback only, no private paths). Turn them on in a new clone with `lefthook install`. No GitHub Actions.

## Design decisions

Each choice, the option rejected and why. A new one is added here in the change that makes it.

- Listening uses sherpa-onnx with NVIDIA's streaming Nemotron 0.6B when installed, Chrome's `SpeechRecognition` otherwise. Rejected: Chrome only, because the window has to work in the system's default browser and only Chrome has Google's service behind it; Brave's on-device recognition, because its words came 14 to 28 s late on a laptop processor (2026-12-26) (spec 014).
- The window opens in the default browser, found by the `open` package. Rejected: a fixed browser path (spec 003).
- Speaking uses local Piper when installed, the browser voice otherwise. Rejected: the Microsoft Online voice as the default (network lag before each clip). Piper starts with the daemon, so the first clip is warm (spec 014).
- One daemon holds one request at a time with a 240 s budget. Rejected: a window per call and long blocking calls, which MCP gateways drop near 300 s (spec 003).
- `dist/` is committed and the commit is the version. Rejected: building on install, which fails for a user without the build tools; the push check fails a stale `dist/` (spec 009).
- Tools speak MCP over stdio, the same `dist/mcp.js` behind a gateway. Rejected: an HTTP-only server, which not every agent CLI can call (specs 008, 010).
- A new version hands over from the running daemon between turns. Rejected: asking for a restart, which loses the conversation (spec 013).
- Checks run locally through lefthook. Rejected: hosted CI, which sat red on main for six commits because nobody ran it before pushing.

## Changes that remove or rename something

- A removed or renamed tool, argument, sentinel or setting is listed under this heading in the same commit, with what replaces it; installs update on their own, so this is where users find out.
- Wording an agent reads lives in `src/protocol.ts`; a change updates the callbot in the same session (spec 001).
- A renamed setting or moved data folder is migrated in place on the first start of the new version, so a user's settings and profile survive (spec 009, public repo rule 6).
- Nothing listed yet.

## Specs

- [001 Protocol and sentinels](specs/001-protocol-and-sentinels/spec.md)
- [002 Turns](specs/002-turns/spec.md)
- [003 Daemon slot and budget](specs/003-daemon-slot-and-budget/spec.md)
- [004 File read-aloud in parts](specs/004-read-aloud/spec.md)
- [005 Page machine and mute](specs/005-page-machine-and-mute/spec.md)
- [006 Screen](specs/006-screen/spec.md)
- [007 Plugin shell and hooks](specs/007-plugin-shell-and-hooks/spec.md)
- [008 MCP server and client](specs/008-mcp-server-and-client/spec.md)
- [009 Install and upgrade](specs/009-install-and-upgrade/spec.md)
- [010 Gateway and callbot sharing](specs/010-gateway-and-callbot-sharing/spec.md)
- [012 Logging](specs/012-logging/spec.md)
