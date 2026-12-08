# Clicky Clippy

A visual MIDI pattern library for Universal Audio LUNA, by EventField Audio. Built with `@uaudio/luna-builder-sdk`.

Click a pattern to hear it at your song's tempo through the selected track's own sound, then place it. No more guessing what a groove sounds like from its file name.

## For beta testers

### Install

1. Quit LUNA if it's running.
2. Double-click `Clicky Clippy.lunaaddon`. LUNA installs it and it appears under the Add Ons menu.
3. Restart LUNA, then open Clicky Clippy from Add Ons.

To update to a newer build, quit LUNA, double-click the new `.lunaaddon`, and restart. If the window looks stale after an update, close and reopen it from the Add Ons menu.

### Using it

- **Audition:** select an instrument track, pick a kit in the toolbar, and click any pattern. It plays at your session tempo through whatever instrument is on that track, looping by default.
- **Place:** the Place button drops the pattern as a MIDI clip on the selected track at the playhead (snapped to the bar).
- **Kit and Key:** the Kit selector remaps drum patterns across General MIDI, Superior Drummer 3, GGD and Addictive Drums 2. Key transposes the bass and synth patterns.
- **Favourites:** star any pattern to keep it in the pinned Favourites group.
- **Arrangement:** click the + on a pattern to add it to the Arrangement tray, set repeats, drag to reorder, then Place arrangement to drop the whole sequence as consecutive clips.
- **Your own MIDI:** drag a folder of `.mid` files (or the files themselves) onto "+ Add MIDI folder" in the sidebar. Clicky Clippy parses them, groups them by subfolder, and caches them on your machine so they persist. Drum files keep their own notes so they trigger correctly on the kit they were made for.
- **Settings:** the gear icon holds your defaults (kit, key, loop, snap-to-bar), a manager to rename or remove your added libraries, and a guide to where the main drum products keep their MIDI.

### Built-in packs

- **Patterns:** kick, hi-hat, full grooves, bass and synth/arp starters.
- **Tension & Space:** atmospheric and odd-metre drum grooves.
- **Broken Light:** breakbeat, jungle and drum & bass.
- **Collapse:** post-metal and post-rock swells, builds and transitions.
- **Neon Mirage:** synthwave and retro-electronic.

### A note on third-party libraries

LUNA only lets the add-on read MIDI you drag in, so your own libraries are read and cached locally and never leave your machine or get bundled into the add-on. Superior Drummer, EZX, Addictive Drums and similar commercial MIDI are licensed to you for your own productions, not for redistribution, so keep those in your personal use only. The packs that ship with Clicky Clippy are original EventField Audio content.

### Reporting bugs

Please include your LUNA version, what track and pattern you used, and what you expected versus what happened. The status line at the bottom of the window shows what Clicky Clippy last did, so a snap of that helps, especially for audition, placement or import issues.

### Known limits

- Requires LUNA 3.1.1 or newer.
- Audition is scheduled from the browser, so timing is good but not sample-accurate.
- Odd-metre patterns place their notes at the right ticks but don't change the session's time signature.
- Each clip in an arrangement is its own undo step.

## Project layout

| File | Purpose |
|---|---|
| `manifest.json` | id `com.eventfieldaudio.clickyclippy.luna`, window size, entry page. |
| `index.html` | The UI: toolbar, library rail, pattern list, arrangement tray, settings. |
| `logic.js` | Pure pattern library, drum mapping, event and grid models. No DOM, no LUNA. |
| `importer.js` | Standard MIDI File parser and the drag-in import pipeline (IndexedDB cache). |
| `main.js` | LUNA wiring: audition via `SendMidi`, placement via `createNotes`, UI. |
| `packs-ts.js` | The Tension & Space pack (compiled from MIDI). |
| `packs-generated.js` | The Broken Light, Collapse and Neon Mirage packs. |
| `vendor/luna.global.js` | The LUNA Builder SDK as a script-tag bundle. |

## Licence

Clicky Clippy is by EventField Audio. `vendor/luna.global.js` is the LUNA Builder SDK from Universal Audio, under the Apache License 2.0.
