# Save viewer with code linking: design

Date: 2026-12-29
Status: draft for review

Builds on `2026-10-19-kfxs-save-viewer-design.md` (the "October design"). That design and its plan were never built. It still applies except where this document says otherwise.

## Intent

Open a KeeperFX save in VS Code, browse what is in it, and move between a saved value and the game code behind it, mainly to debug save and load problems. The extension has not kept up with the game's new save system.

## Who it is for

- **Testers**, who do not program: they need to see what was in a game and pass that on in a bug report, without the game's source.
- **Developers**, who need every field and the way to the code.

One viewer serves both: friendly by default, everything one switch away.

## Goals

- The read-only viewer of the October design.
- A tester can answer "what was going on in this game?" without knowing any field or struct names.
- From a field in the save, open its declaration, its save table line, or its uses.
- From a saved field in the source, show it in an open save with its value.
- Links follow whatever is checked out in the open workspace.
- Edit values in a save and write it back safely.

## Non-goals

- Adding or removing creatures, rooms or other things; editing the Lua state or the config overlay.
- Comparing two saves, decoding replay packets, converting old saves.
- General C/C++ code intelligence.

## Anti-goals

- A link that goes to the wrong place. When a field can't be matched, say so.
- A viewer that needs the game repo, a compiler or a C/C++ extension just to open a save.

## Tester view

This is what opens by default. It uses plain words only: no struct names, chunk ids or raw indices.

| Page | Shows |
|---|---|
| Summary | Save name, campaign, level, player, game version, time played in game turns, and whether the file is intact |
| Keepers | One card per keeper: gold, number of creatures, rooms, traps and doors |
| Creatures | A table of the creatures: kind, owner, level, health, position. Sort, filter and search |

- **Friendly names:** code names from the save are made readable (`BILE_DEMON` shows as "Bile Demon"). Real in-game translations are not looked up.
- **Damage:** explained in a sentence, for example "The campaign progress part of this save is damaged; the rest can be read", never a checksum error alone.
- **Copy for bug report:** a button that copies the summary and keeper totals as plain text. It includes the player name only if the tester ticks it.
- **Old saves:** say that the save is from before the new format, and show what can be read.

**Developer view** is a switch in the corner, remembered between sessions. It adds the State, Schema, Config, Names, Lua and chunk tabs and the code links. A creature or keeper has "Show all fields", which switches to the developer view at that record.

The tester view reads fields by name. If a game version renames or removes one, that column or figure shows "not available" and the rest works. New fields do not appear in the tester view without an extension update; they always appear in the developer view.

## Editing

In scope for this work; section 9 of the October design says what can be edited and how the file is written (only the touched chunk is rebuilt, undo and redo, `.bak` copy on by default).

- **Tester view:** gold, and a creature's level and health, edited in place with plain limits. A config index is chosen by name from a list.
- **Developer view:** any fixed-width value.
- A damaged save opens read-only.
- A save from a newer format major is not editable.
- The first edit of a session says plainly that the game may reject or crash on values it does not expect.
- **Marking edited saves:** an edited file gets a small optional chunk, `EDIT`, which the game skips. The viewer shows "edited outside the game" and "Copy for bug report" says so, to keep doctored saves from being mistaken for real bugs. The mark is gone once the game saves again.
- A figure that the game keeps in more than one place (a keeper's total gold, for instance) must be checked against the game code before the tester view offers it for editing, so that an edit does not leave the save inconsistent.

## Name domains from the source

Replaces the fixed list of section 4a of the October design when game source is open: the `.name_domain` entries of the save tables say which fields are config indices. The built-in list is used otherwise. A new kind of config table still needs an update.

## Approaches to linking

| | How a field is found | Trade-off |
|---|---|---|
| **A. Read the save tables as text** (chosen) | Parse `SAVE_STRUCT` entries in the workspace's `src/kfx/save/core/schema/*.c`, then find the struct body they name | No setup, follows the checkout, exact table line. Depends on the macros keeping their shape |
| B. Ask a C/C++ language server | Workspace symbol and definition providers | Understands C properly, but needs an extension and a configured build, and still does not give the save table line |
| C. Ship a generated index with the extension | Built from one game commit | Simple at run time, but line numbers are wrong on any other checkout |

A is chosen because the save tables already name every saved struct and field. It was my call; the owner approved the behaviour it gives.

Tested on 2026-12-29: of the 1,284 fields in the schema of the October fixture save (an older build), 1,256 matched a table entry in the current source (branch `bugfix/save-sprite-names`). `ConfigInfo` no longer has a table; the other misses are in `Game` and `PlayerInfo`. Struct bodies were found for 1,251 of the 1,273 matched-struct fields.

## Linking behaviour

**Matching.** A save field `Struct.field` matches the entry for `field` in the `SAVE_STRUCT(Struct, <C type>, ...)` table. An entry's earlier names (`.aliases`) count. A union field is stored under its label (for example `union:valuable`) and matches the `SAVE_UNION` line. A union member's fields match that member's struct table. The declaration is the field inside the body of `<C type>`; for a dotted name (`x.val`) it is the first part.

**Save to code.** In the viewer's State and Schema tabs each field row has:
- the field name: opens the declaration;
- *save table*: opens the table entry;
- *uses*: runs VS Code's reference search from the declaration; without a C/C++ extension it opens a whole-word text search for the field name.

Code opens beside the viewer. A link with no target is shown disabled, with the reason: no game source in the workspace, not in the save tables, or declaration not found. If there are several declarations (conditional compilation), a pick list shows them.

**Code to save.** On a saved field, in its declaration or its table entry, a hover link and a right-click command "Show in save":
- use the last active save viewer; if none is open, ask for a save file;
- go to the field. When the struct occurs at several paths, offer them; for an array, the element last viewed, else the first;
- say so when the save has no such field.

The hover shows the value when a save is already open. There are no CodeLens annotations: with about 1,700 saved fields they would crowd the source.

**Finding the source.** The workspace folder that contains `src/kfx/save/core/schema/`. With several, the one holding the file last linked to, else the first. The index is built on first use and rebuilt when a table or header file changes.

## Changes to the October design

The format has moved on (game repo `src/kfx/save/FORMAT.txt`, the source of truth):

| October design | Now |
|---|---|
| Chunks `META SCHM NAMS GAME CONF ILVL LUA RECS PHDR TURN` | Also `SPRN` (names of mod animations and icons) and `CILD` (script-defined campaign data, opaque) |
| Kinds include `NCFG` | `NCFG` is gone; drop the `fxconfig.net` association |
| Campaign progress (`*.cid`) is records | It is an `ILVL` chunk; older files use `RECS`. Read both |
| Replays are `*.fxpkt` | `*.fxpkt` and `*.pck` |

- `SPRN` gets its own tab: table (animation or icon), name, first frame, first first-person frame, frame count. It is on `bugfix/save-sprite-names`, not yet in `master`, so the viewer must work with or without it.
- `CILD` is shown like the Lua tab: text when printable, otherwise hex.
- The name-domain list of section 4a is unchanged.

## Structure

The October layout stands, plus:

- `src/kfxs/summary.ts`: builds the tester view's figures from the decoded save. No `vscode` import.
- `src/codeLink/saveTables.ts`: parses the table files into struct, field, aliases, file and line. No `vscode` import.
- `src/codeLink/declarations.ts`: finds struct bodies and field lines. No `vscode` import.
- `src/codeLink/linkProvider.ts`: the VS Code side (open, hover, command, file watching).

The webview asks the host to follow a link by struct and field name; it never handles file paths.

## Constraints

As in the October design and its plan: TypeScript, no native dependencies, Node 20 in CI, `node:test` for code without `vscode` imports, same extension at version 0.1.0.

## Testing

- Table and declaration parsing: unit tests on small excerpts of the game's source kept as fixtures, including aliases, unions, dotted names, typedef and conditional definitions.
- A check, skipped when no game checkout is given, that reports the match rate of a fixture save against it.
- The tester view's figures are tested against known values of the fixture saves; a missing field gives "not available", not a failure.
- Editing: an edited file reads back with the new value and every other chunk byte for byte the same, apart from the added `EDIT` chunk. Loading an edited save in the game is checked by hand.
- Someone who does not program tries the tester view before release.
- The October fixtures predate `SPRN`, `CILD` and `.cid` as `ILVL`. A current save with mod sprites is wanted as a fixture; synthetic files cover these until then.
- Hover, commands and navigation are checked by hand in VS Code.

## Left to the builder

The parsing method, the wording of messages, the look of the link buttons, and how paths to a struct are listed.

## Delivery order

Viewer with the tester view first, then the developer view's links from save to code, then code to save, so each step is usable. Editing comes after the tester view and before the code links. The October plan is to be revised for the format changes and extended with the linking.
