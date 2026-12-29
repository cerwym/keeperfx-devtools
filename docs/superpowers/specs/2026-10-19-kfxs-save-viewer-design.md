# KFXS save viewer and editor: design

Date: 2026-10-19
Status: draft for review

## 1. Goal

Open KeeperFX save files (KFXS format) in VS Code with a readable front end, and later edit them. The format is the one in the game repo PR dkfans/keeperfx#5424 (`src/kfx/save/core`, spec in `docs/ai/save-format-spec.md`).

Milestones:
- **M1 (this spec's build target):** read-only viewer.
- **M2 (designed here, built and planned separately):** safe edits to fixed-width values.

## 2. Decisions

| Decision | Choice | Why |
|---|---|---|
| How to read files | Decoder written in TypeScript inside the extension | The file embeds its own schema (`SCHM`), so a generic decoder reads files from any build. No native binary, no per-OS packaging, no WASM |
| Rejected: shell out to `kfx-savetool` | | Native dependency to ship; the tool lacks the needed commands; it only understands its own build's schema |
| Rejected: C++ codec as WASM | | Still tied to one build's tables; heavy toolchain for no gain |
| Scope of v1 | Viewer first, edits in M2 | Agreed with the owner |
| Repo | `keeperfx-devtools`, same extension, version 0.1.0 | |

## 3. The format (what the decoder implements)

All integers little-endian. Source of truth: `src/kfx/save/core/save_codec.{h,cpp}`, `save_schema_file.cpp`, `save_decode.cpp` in the game repo.

**File header, 20 bytes**
- bytes 0-7: magic `4B 46 58 53 00 FF 1A 0A` (`KFXS`, then `00 FF 1A 0A`)
- 8-9: format major (reader supports 1)
- 10-11: format minor
- 12-15: file kind, four characters: `SAVE`, `CONT`, `REPL`, `HSCR`, `NCFG`, `RSYN`
- 16-19: CRC32 of bytes 0-15

**Chunk, repeated to end of file**
- 20-byte header: `id` (four characters), `flags`, `stored_len`, `raw_len`, `crc32` (of the raw bytes), then `stored_len` bytes of body
- flags: `0x01` zlib, `0x02` required, `0x04` reserved, `0x08` raw bytes of the writer's machine, `0x10` with `0x08`: writer was big endian
- zlib body inflates to exactly `raw_len`; CRC32 is of the inflated bytes
- limits: `stored_len` no more than the bytes left in the file; `raw_len` no more than 256 MB
- an unknown chunk with the required flag means "made by a newer build"

**Chunk ids:** `META`, `SCHM`, `NAMS`, `GAME`, `CONF`, `ILVL`, `LUA `, `RECS`, `PHDR`, `TURN`. In a `REPL` file everything after `TURN` is raw packet data, not chunks.

**Schema (`SCHM`)**
- `u32 struct_count`, then per struct: `string name`, `u16 field_count`, then per field: `string name`, `u8 stored_type`, `u8 flags`, `u8 dim_count`, `u32 dims[dim_count]`, `string sub_type`
- a union field (`stored_type` 14) is followed by `u16 member_count` and per member `string name`, `string sub_type` (empty for raw bytes), `u32 raw_size`
- a string is `u16 length` plus bytes
- stored types: 1 U8, 2 I8, 3 U16, 4 I16, 5 U32, 6 I32, 7 U64, 8 I64, 9 F32, 10 F64, 11 BOOL8, 12 STR, 13 STRUCT, 14 UNION. Sizes 1, 1, 2, 2, 4, 4, 8, 8, 4, 8, 1, 1
- a STR field's last dimension is the string's capacity

**Record encoding:** fields in schema order, each with all its elements (last dimension fastest). Scalars and strings are raw little-endian. A struct field is its fields in turn. A union is `u8 code` (0 none, otherwise the 1-based member): a raw member is `raw_size` bytes in the writer's byte order, a struct member is its fields, then `u16 tail_length` and, when that is not 0, `u16 tail_offset` plus `tail_length` bytes.

**Chunk to struct (by convention, not stored in the file):** `META` is `CatalogueEntry`, `GAME` is `Game`, `ILVL` is `IntralevelData`, `PHDR` is `PacketSaveHead`. `RECS` is records of the file kind's type back to back until the chunk ends (there is no stored count; a record's own decoded length gives the start of the next) (`HSCR`: `HighScore`, `NCFG`: `ConfigInfo`, `CONT`: `ContinueData` for the link file `fx1lastf.sav`, `IntralevelData` for campaign progress `*.cid`; the decoder picks whichever of the two the file's `SCHM` contains). The formats of `NAMS` and `CONF` are in `save_names.cpp` and `save_config_overlay.cpp`; the plan reads them from there.

Old-format files (a `u32` chunk length first, then `INFO`) are not KFXS. They only get the old-save panel (section 6).

## 4. Architecture

```
src/kfxs/                 no import of "vscode"; plain TypeScript
  container.ts            header, chunk table, CRC32, inflate (node:zlib), damage reporting
  schema.ts               SCHM parser, struct/field/union descriptions, size computation
  record.ts               lazy generic decoder: node by path, children on demand, arrays paged
  chunks.ts               META, NAMS, CONF, LUA, RECS, PHDR parsers; chunk-to-struct table
  names.ts                resolves a field's NAMS domain to display names
  legacy.ts               old INFO-format catalogue entry (read-only)
src/saveViewer/
  SaveViewerProvider.ts   custom editor provider (M1: read-only document)
  messages.ts             typed host <-> webview protocol
src/webview/saveViewer/   React UI (uses the existing esbuild webview build)
test/kfxs/                node:test suites and fixtures
```

- **The host owns the decoded file.** The webview requests nodes by path (`Game.dungeon[1].total_money`) and receives only the visible children with their values, types and display names. A raw `Game` is about 53 MB and is never sent whole.
- **Laziness:** the decoder keeps the inflated chunk buffer and computes a struct's byte offset by walking the schema. Structs with no union have a fixed byte size, so an array element's offset is `base + index * size`. Arrays of structs that contain unions are indexed once with a pre-pass that records element start offsets. Results are cached per path.
- **Damage tolerance:** a bad header or a failed chunk CRC does not stop the file opening. The failing chunk is marked and the readable chunks stay available. A truncated file shows the chunks before the break. A decode error inside one chunk is shown in that chunk's tab and does not affect the others.
- **No exceptions across the protocol:** every decoder entry point returns a result with an error list.

### 4a. Name domains

The `NAMS` chunk lists the code names of each config table (creature models, rooms, traps, doors, objects, spells, powers, shots, effects, effect elements, effect generators, instances), but the schema does not say which fields are indices into which table. The extension keeps a table of the tagged fields, taken from the game's schema tables (`name_domain` entries): `UserState.chosen_power_kind`, `CastedSpellData.spkind`, `CreatureControl.instance_id`, `active_instance_id`, `summon_spl_idx`, `active_disease_spell`, `active_teleport_spell`, `active_timebomb_spell`, `Room.kind`, and two fields whose table depends on a sibling: `Thing.model` (by `Thing.class_id`) and `Dungeon.manufacture_kind` (by `Dungeon.manufacture_class`). A field not in the table just shows its number. The table can go stale when the game adds tagged fields; a test checks it against the domain ids in the file's `NAMS` chunk only for consistency, not completeness.

## 5. User interface (M1)

Tabs:
- **Overview:** file kind, format major.minor, size, the `META` fields (save name, level, campaign name and file, player name, flags, game version), and the chunk table: id, stored and raw size, flags, CRC status.
- **State:** a searchable tree of `Game` (in a savegame) and `IntralevelData`. Each row shows name, type, dimensions and value. Indices that name a config entry show the name beside the number: the file's schema does not say which fields those are, so the extension carries a small table of them (section 4a). A path box jumps to a path. Arrays are paged.
- **Config:** the config overlay entries (path, type, value).
- **Names:** the name tables, one section per domain.
- **Lua:** the serialised Lua state as text when it is printable, otherwise hex.
- **Schema:** the structs and fields in the file.
- **Records:** for `HSCR`, `NCFG` and `CONT` files, the records as tables (the `State` and `Config` tabs are hidden when the file has no such chunks).
- **Replays (`REPL`):** header (`PHDR`) only; packet data is not decoded.

## 6. File association

`customEditors` entry `keeperfx.saveViewer`.

Default priority for these patterns: `**/fx1g*.sav`, `**/fx1lastf.sav`, `**/*.cid`, `**/fxconfig.net`, `**/scr_*.dat`, `**/*.fxpkt`.

Any other `.sav`: priority `option`, available under "Reopen With". `*.dat` stays with the sprite viewer (`option`); `scr_*.dat` is more specific and wins.

VS Code selects editors by file name, never by content, so the editor checks the magic itself:
- not KFXS but starts with an old chunk header and `INFO`: shows the old-save panel (catalogue fields it can read, a note that it was made before the save format changed) with a button that reopens the file in VS Code's default text/hex view;
- neither: a plain "not a KeeperFX save" message with the same button.

The editor activates on `onCustomEditor:keeperfx.saveViewer` like the existing editors.

## 7. Testing

- Runner: `node:test`, no extension host. Decoder code has no `vscode` imports so it runs directly.
- Fixtures copied from real files: a new-format save (`fx1g0000.sav`, 271 KB), a continue file, a `.cid`, a high score table, a net config, and an old-format save cut after its first chunk.
- Value-independent checks: every chunk CRC passes; each record chunk is consumed exactly (the schema walk ends at the chunk's raw length); the lazy tree and a full eager walk agree.
- Known values: level number, campaign name, player name and 3000 gold from the fixture saves.
- Damage cases (flipped byte, truncation, unknown required chunk, zero-length chunk, oversized `raw_len`) each give a marked error, never an exception.
- Later: compare per-field CRCs with `kfx-savetool digest` once that command exists in the game repo. Not a v1 blocker.
- UI: a smoke test that the webview bundle builds; no automated UI tests in M1.

## 8. Packaging

- Same extension, version 0.1.0. No native dependencies; zlib is from node.
- `package.json`: new `customEditors` entry and activation event. Existing esbuild, `.vscodeignore` and `.vsix` flow are unchanged.
- README and CHANGELOG get a save viewer section, including the format version range the viewer supports (major 1) and what it shows for newer files.

## 9. M2: editing (design only)

- **Editable:** fixed-width leaf values only: integers, floats, booleans, fixed-size strings. No array resizing, no layout changes. The Lua blob and the config overlay stay read-only.
- **Validation:** value range-checked against the stored type; fields that hold a name-table index are checked against that table's size. Edits to protected fields (the `META` identity and anything the schema marks derived) are refused.
- **Write path:** the decoder is offset-based, so an edit patches bytes in the inflated chunk. On save only the touched chunk is rebuilt: recompress (zlib level 1, kept only when smaller, as the game does), recompute the chunk CRC, update the length fields. Every other chunk is copied byte for byte; the file header is untouched.
- **VS Code integration:** a custom document with undo and redo, dirty marker and hot-exit backup. Saving offers a `.bak` copy first, on by default.
- **Limit:** the extension can verify the file is well formed, not that the game accepts the edited state.
- M2 gets its own plan after M1 ships.

## 10. Out of scope

- Decoding replay packet data (`TURN`).
- Editing the Lua state or the config overlay.
- Writing new saves from scratch.
- Converting old-format saves.
- Diffing two saves (possible later on top of the decoder).

## 11. Risks

- **Format drift:** a later format major breaks the decoder. Mitigation: refuse with a clear message for a major above 1; the schema-driven design covers minor changes.
- **Raw byte unions (`SCF_RawBytes`):** union members stored as raw memory use the writer's byte order. The viewer shows them as hex and does not interpret them, whatever the writer's endianness.
- **Large arrays:** `Game` has big arrays (things, map). Paging and lazy offsets are required from the start; an eager full decode is only used by tests.
