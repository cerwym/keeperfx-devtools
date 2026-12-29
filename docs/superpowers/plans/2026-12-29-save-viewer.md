# Save Viewer, Editor and Code Links: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A VS Code editor for KeeperFX saves that testers can read, that edits values safely, and that links save fields to the game's source both ways.

**Architecture:** The TypeScript decoder of the October plan (`src/kfxs/`) reads a save with the schema stored in it. A summary builder and a patch writer sit on that decoder. `src/codeLink/` reads the game's save tables from the open workspace. A custom editor and a React webview present all of it.

**Tech Stack:** TypeScript (strict), `node:test`, `node:zlib`, React 18 webview built with esbuild, VS Code custom editor API (`^1.108.1`).

**Spec:** `docs/superpowers/specs/2026-12-29-save-viewer-code-linking-design.md`, which builds on `2026-10-19-kfxs-save-viewer-design.md`. Read both.

**Base plan:** `2026-10-23-kfxs-save-viewer.md`, called "October" below. It holds the full code for the decoder.

## Global Constraints

- VS Code `^1.108.1`; CI runs Node 20 on Linux, Windows and macOS. No native dependencies.
- Nothing in `src/kfxs/` or in `src/codeLink/saveTables.ts` and `declarations.ts` imports `vscode`. The webview imports from them with `import type` only.
- Extension version 0.1.0. Format major 1; a newer major is refused.
- Four-space indentation; `tsc --strict` and `eslint src` clean, no warnings.
- Stage files by name, never `git add -A`. Commit messages do not mention an AI tool.
- Tester view text: plain words only, no struct names, chunk ids or raw indices.
- Game source means a workspace folder containing `src/kfx/save/core/schema/`.

## Review Focus

1. The game overwrites a save that is open with unsaved edits. Expected: saving refuses to overwrite and offers to reload. [Task 7]
2. A value typed as empty, text, a fraction, or out of range. Expected: refused with the allowed range, file untouched. [Task 6]
3. A save from another game version lacks a field the tester view reads. Expected: "not available" in that place only. [Task 3]
4. A creature whose control index points outside the list. Expected: its row shows level "not available"; other rows are unaffected. [Task 3]
5. A save table entry that is commented out, or a macro the parser does not know. Expected: no link, never a wrong line. [Task 8]

## Differences from the design

Found while checking the game source (branch `bugfix/save-sprite-names`):

- **Tester view edits gold and creature health only.** The design also listed level, but `set_creature_level` (`thing_creature.c`) also updates size, health, learned abilities and score, which the extension cannot reproduce. Level stays editable in the developer view. The design's "choose a config index by name" therefore applies to the developer view only.
- **Gold is two fields.** `total_money_owned` includes `offmap_money_owned` and the treasure room gold (`recalculate_total_gold`, `player_utils.c`). Editing changes both by the same amount, so gold cannot go below what is in treasure rooms.
- **Only `SAVE` files are editable.** Other kinds open read-only.

---

### Task 1: Decoder (October Tasks 1 to 7)

**Files:** as listed in October Tasks 1 to 7.

**Interfaces:** as October. Later tasks use `parseContainer`, `unpackChunk`, `crc32`, `parseSchema`, `RecordReader`, `parseNames`, `makeNameResolver`, `SaveDocumentModel`, `ViewModel`, `fixture`, `makeFile`, `makeSchema`.

- [ ] **Step 1:** Execute October Tasks 1 to 7 as written, with these overrides: stay on the current branch (skip `git switch`), and ignore the note about an uncommitted `.vscodeignore` if the tree does not have one.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: all pass.

### Task 2: Format changes since October

**Files:**
- Modify: `src/kfxs/chunks.ts`, `src/kfxs/model.ts`
- Test: `src/test/kfxs/format2.test.ts`

**Interfaces:**
- Produces: `parseSprites(data: Uint8Array): SpriteTable[]`, `interface SpriteTable { table: number; entries: { name: string; first: number; fpFirst: number; frames: number }[] }`; `ViewModel.sprites?: SpriteTable[]`; `ViewModel.campaignData?: LuaInfo` (from `CILD`); `ViewModel.editedOutside: boolean` (an `EDIT` chunk is present).
- Format of `SPRN` (game `FORMAT.txt` section 16): `u16` table count; per table `u16` id (1 animation, 2 icon), `u32` count; per entry string name, `u32 first`, `u32 fp_first`, `u32 frames`.

- [ ] **Step 1: Write failing tests** on files built with `makeFile`:
  - `SPRN` with one animation `IMP_MOD`, 16384, 16400, 8 gives exactly that entry.
  - a truncated `SPRN` marks that chunk's `problem`, and the other chunks still decode.
  - `CILD` bytes `hello` appear as `campaignData` text.
  - a `CONT` file with `SCHM` + `ILVL` (no `RECS`) gives a tree for `IntralevelData`; one with `RECS` still gives the table.
  - a file with an `EDIT` chunk has `editedOutside === true`, without it `false`.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: the new tests fail.
- [ ] **Step 3:** Implement in `chunks.ts` and `model.ts`.
- [ ] **Step 4:** Run `npm run test:kfxs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: read sprite names, campaign data and campaign progress chunks`.

### Task 3: Tester summary

**Files:**
- Create: `src/kfxs/summary.ts`
- Modify: `src/kfxs/record.ts`, `src/kfxs/model.ts`
- Test: `src/test/kfxs/summary.test.ts`

**Interfaces:**
- Produces in `record.ts`: `RecordReader.number(path: PathSeg[]): number | undefined` and `text(path): string | undefined`; both return undefined for a missing field or bad path, and never throw.
- Produces in `summary.ts`:
  - `type Maybe<T> = T | null` (null is shown as "not available").
  - `interface Keeper { index: number; label: string; gold: Maybe<number>; creatures: Maybe<number>; rooms: Maybe<number>; traps: Maybe<number>; doors: Maybe<number> }`
  - `interface CreatureRow { thing: number; kind: string; owner: string; level: Maybe<number>; health: Maybe<number>; maxHealth: Maybe<number>; x: Maybe<number>; y: Maybe<number> }`
  - `interface Summary { saveName, campaign, playerName: Maybe<string>; level, gameTurns: Maybe<number>; keepers: Keeper[]; creatures: CreatureRow[] }`
  - `friendlyName(code: string): string`; `buildSummary(game: RecordReader | undefined, meta: MetaRow[], names: NameTable[]): Summary`
  - `copyText(summary: Summary, options: { includePlayer: boolean; editedOutside: boolean }): string`
- `ViewModel.summary?: Summary`.

Game facts to use:
- Creature: `Game.things_data[i]` with `alloc_flags & 0x01` and `class_id === 5`. Kind: name domain 1 at `model`. Position: `mappos.x.val` / 256, same for y.
- Level: `Game.cctrl_data[ccontrol_idx].exp_level + 1`. Max health: `cctrl_data[ccontrol_idx].max_health`. `ccontrol_idx` 0 or out of range gives null.
- Keeper `i`: `Game.dungeon[i]`: `total_money_owned`, `num_active_creatrs`, `total_rooms`, `total_doors`. Traps: existing things with `class_id === 8` and that `owner`. List a keeper when gold, creatures or rooms is above 0.
- Labels by index: `Red`, `Blue`, `Green`, `Yellow`, `Heroes`, `Neutral`, then `Player 7` to `Player 9`.
- `META` fields: `textname`, `campaign_name`, `level_num`, `player_name`. Time: `Game.play_gameturn`.

- [ ] **Step 1: Write failing tests:**
  - `friendlyName('BILE_DEMON') === 'Bile Demon'`.
  - fixture `save-heroes-journey.sav`: `level === 1`, `campaign` contains `Heroes`, some keeper has `gold === 3000`, every creature row has a non-empty `kind` and `level` from 1 to 10.
  - synthetic `Game` (`makeSchema`) without `total_money_owned`: `gold === null`, `creatures` still a number.
  - synthetic creature with `ccontrol_idx` past the list: `level === null`; a second creature is complete.
  - `copyText` with `includePlayer: false` does not contain the player name; with `editedOutside: true` it contains `edited outside the game`.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: FAIL.
- [ ] **Step 3:** Implement. Set `summary` in `SaveDocumentModel` when `GAME` decodes.
- [ ] **Step 4:** Run `npm run test:kfxs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: plain-language summary of a save`.

### Task 4: Editor and webview (replaces October Task 8)

**Files:**
- Create: the files of October Task 8, plus `src/webview/saveViewer/TesterView.tsx`

**Interfaces:**
- Consumes: `SaveDocumentModel`, `Summary`, `copyText`.
- Produces: the October Task 8 interfaces; `ViewMessage` also has `copySummary { includePlayer }` and `setDeveloperView { on }`; `HostMessage` `model` also has `developerView: boolean`.

- [ ] **Step 1:** Build October Task 8's files as written.
- [ ] **Step 2:** Add `TesterView.tsx`: pages Summary, Keepers, Creatures (sortable columns, one search box). It is the default; a "Developer view" switch in the top right shows October's tabs plus Sprites and Campaign data. Remember the switch in `context.globalState`.
- [ ] **Step 3:** Summary page wording: health "This save looks intact" or one sentence per damaged chunk naming its subject (for example "The campaign progress part of this save is damaged; the rest can be read"); "Edited outside the game" when `editedOutside`; old saves "This save is from before the new save format".
- [ ] **Step 4:** "Copy for bug report" with an "include player name" box, unticked. "Show all fields" on a keeper or creature switches to the developer view at `dungeon[i]` or `things_data[i]`.
- [ ] **Step 5:** Run `npm run check-types && npm run lint`. Expected: clean.
- [ ] **Step 6:** Commit: `feat: save viewer with tester and developer views`.

### Task 5: Register and build

**Files:** `esbuild.js`, `package.json`, `src/extension.ts`

- [ ] **Step 1:** Do October Task 9, changing the default file patterns to `**/fx1g*.sav`, `**/fx1lastf.sav`, `**/*.cid`, `**/scr_*.dat`, `**/*.fxpkt`, `**/*.pck` (no `fxconfig.net`).
- [ ] **Step 2:** Run `npm run compile`. Expected: exit 0, and `dist/saveViewer.js` and `dist/saveViewer.css` exist.
- [ ] **Step 3:** Open the four fixtures in the Extension Development Host (F5). Expected: each opens, with no errors in the webview console.
- [ ] **Step 4:** Commit: `feat: register the save viewer`.

### Task 6: Patch writer

**Files:**
- Create: `src/kfxs/edit.ts`
- Modify: `src/kfxs/record.ts`
- Test: `src/test/kfxs/edit.test.ts`

**Interfaces:**
- Produces in `record.ts`: `locate(path): { offset: number; type: number; size: number } | undefined` for scalar and string leaves.
- Produces in `edit.ts`:
  - `interface Edit { chunk: 'GAME' | 'ILVL'; path: PathSeg[]; value: string }`
  - `checkValue(type: number, size: number, text: string): { bytes?: Uint8Array; problem?: string }`
  - `editable(model: SaveDocumentModel): { ok: boolean; reason?: string }`
  - `applyEdits(file: Uint8Array, edits: Edit[]): { file?: Uint8Array; problem?: string }`
  - `goldEdits(keeper: number, total: number, offmap: number, wanted: number): { edits?: Edit[]; problem?: string }`
  - `healthEdit(thing: number, maxHealth: number, wanted: number): { edits?: Edit[]; problem?: string }`

Rules: only chunks with an edit are rebuilt (zlib level 1, kept only when smaller; new CRC and lengths); all other bytes are copied. An `EDIT` chunk (flags 0, body `01 00`) is appended once. Not editable: kind other than `SAVE`, any damaged chunk or header, newer major. Config index fields must be below the size of their name table. Strings keep their capacity, end in a zero byte, and are ASCII only.

- [ ] **Step 1: Write failing tests:**
  - `checkValue` for `U8` refuses `''`, `'abc'`, `'1.5'`, `'256'`, `'-1'`, and the message contains `0 to 255`; `I32` accepts `-5`.
  - a 4-capacity string refuses `'abcd'` and `'é'`.
  - editing `dungeon[0].total_money_owned` in the fixture: reading the result gives the new value; every chunk other than `GAME` is byte for byte the same; one `EDIT` chunk exists; all CRCs pass.
  - applying a second edit does not add a second `EDIT` chunk.
  - `goldEdits(0, 3000, 1000, 5000)` sets total 5000 and offmap 3000; `wanted = 1999` is refused, naming 2000.
  - `healthEdit` refuses 0 and `maxHealth + 1`.
  - a file with a flipped byte, and a `CONT` file, are not editable.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm run test:kfxs`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: write edited values back into a save`.

### Task 7: Editing in VS Code

**Files:**
- Modify: `src/saveViewer/SaveViewerProvider.ts`, `src/saveViewer/messages.ts`, `src/webview/saveViewer/TreeView.tsx`, `TesterView.tsx`, `package.json`
- Create: `src/kfxs/history.ts`
- Test: `src/test/kfxs/history.test.ts`

**Interfaces:**
- Produces in `history.ts`: `class EditHistory(original: Uint8Array)` with `apply(edits: Edit[]): { problem?: string }`, `undo()`, `redo()`, `current(): Uint8Array`, `dirty: boolean`, `markSaved()`, `changedOnDisk(disk: Uint8Array): boolean`.
- The provider becomes a `CustomEditorProvider` (save, save as, revert, backup). Setting `keeperfx.saveViewer.backup`, default true.

- [ ] **Step 1: Write failing tests:** apply then undo gives the original bytes; redo gives the edited bytes; a refused edit leaves `dirty` false; `changedOnDisk` is false for the last saved bytes and true for any other.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: FAIL.
- [ ] **Step 3:** Implement `history.ts`, then the provider. On save: if `changedOnDisk`, do not write; offer "Reload" (drops edits) or "Save as". Before the first overwrite, write `<file>.bak` unless one exists, so the game's original is kept.
- [ ] **Step 4:** Tester view: edit gold and health in place. Developer view: edit any leaf; config indices pick from a list of names. Read-only files show why. The first edit of a session warns "The game may reject or crash on values it does not expect".
- [ ] **Step 5:** Run `npm run test:kfxs && npm run compile`. Expected: exit 0.
- [ ] **Step 6:** By hand: edit gold, save, load the save in the game, check the gold shown. Expected: the new amount.
- [ ] **Step 7:** Commit: `feat: edit saves with undo and backup`.

### Task 8: Read the save tables and declarations

**Files:**
- Create: `src/codeLink/saveTables.ts`, `src/codeLink/declarations.ts`
- Test: `src/test/kfxs/codeLink.test.ts`, excerpts in `src/test/fixtures/codeLink/`

**Interfaces:**
- `parseSaveTables(files: { path: string; text: string }[]): TableIndex`
  - `interface TableField { name: string; aliases: string[]; nameDomain?: string; path: string; line: number }`
  - `interface TableStruct { name: string; cType: string; fields: TableField[]; path: string; line: number }`
  - `type TableIndex = Map<string, TableStruct>`
- `findField(index, struct, field): TableField | undefined` (name, then alias)
- `findDeclarations(files, cType, field): { path: string; line: number }[]`

Table macros (game `save_schema.h`): `SAVE_STRUCT(Name, struct X, ...)`; every field macro takes `(struct X, field, ...)`; `SAVE_UNION` takes its label as the third argument; aliases come from `.aliases`, which names a NULL-terminated string array in the same file. Lines are 1-based.

- [ ] **Step 1: Write failing tests** on excerpts copied from the game: a plain field gives its line; an alias resolves; `union:valuable` resolves to the `SAVE_UNION` line; `x.val` is found and its declaration is `x`'s line; `.name_domain = SND_Spell` gives `nameDomain === 'SND_Spell'`; a commented-out entry and an unknown macro give no field; a `typedef struct` body is found; two `#if` definitions give two declarations.
- [ ] **Step 2:** Add one test, skipped unless `KEEPERFX_SRC` is set: at least 95% of the fixture save's fields match. Expected on the October fixture: 1,256 of 1,284.
- [ ] **Step 3:** Run `npm run test:kfxs`. Expected: FAIL.
- [ ] **Step 4:** Implement. Strip comments while keeping line numbers, then match braces.
- [ ] **Step 5:** Run `npm run test:kfxs`, then again with `KEEPERFX_SRC` set to a game checkout. Expected: PASS.
- [ ] **Step 6:** Commit: `feat: index the game's save tables`.

### Task 9: Links from save to code

**Files:**
- Create: `src/codeLink/linkProvider.ts`
- Modify: `src/kfxs/names.ts`, `src/kfxs/model.ts`, `src/saveViewer/messages.ts`, `SaveViewerProvider.ts`, `TreeView.tsx`, `App.tsx`
- Test: `src/test/kfxs/names.test.ts`

**Interfaces:**
- `class CodeLinks` with `index(): Promise<TableIndex | undefined>`, `open(struct, field, target: 'declaration' | 'table' | 'uses')`, `status(struct, field): 'ok' | 'noSource' | 'notInTables' | 'noDeclaration'`.
- `ViewMessage` `openCode { struct, field, target }`; each struct-field `TreeNode` gains `owner: string` (its struct name).
- `makeNameResolver(tables, tagged?)`: `tagged` maps `Struct.field` to a domain, built from `nameDomain` in the index; without it the built-in list applies.

- [ ] **Step 1: Write a failing test:** with `tagged` naming a synthetic field, the resolver returns its config name; without it, undefined.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: FAIL. Implement; expected: PASS.
- [ ] **Step 3:** Implement `CodeLinks`: find the source folder, build on first use, rebuild on changes to `src/**/*.{c,h}`. Open beside the viewer. Several declarations give a pick list. "uses" calls `vscode.executeReferenceProvider`, and with no result runs `workbench.action.findInFiles` with the field name as a whole word.
- [ ] **Step 4:** In the State and Schema tabs: field name opens the declaration, with *save table* and *uses* beside it. Disabled links state the reason.
- [ ] **Step 5:** By hand, with the game repo and a save open: follow all three links from `Dungeon.total_money_owned`. Then with no game folder: the save still opens and the links are disabled.
- [ ] **Step 6:** Commit: `feat: link save fields to the game source`.

### Task 10: Links from code to save

**Files:**
- Create: `src/kfxs/locate.ts`
- Modify: `src/codeLink/linkProvider.ts`, `SaveViewerProvider.ts`, `App.tsx`, `package.json`, `src/extension.ts`
- Test: `src/test/kfxs/locate.test.ts`

**Interfaces:**
- `pathsTo(schema, roots: string[], struct: string, field: string): PathSeg[][]`; an array step is written as index 0 and the viewer substitutes the element last viewed.
- `SaveViewerProvider.reveal(path): Promise<void>`; command `keeperfx.showInSave`.

- [ ] **Step 1: Write failing tests:** in the fixture, `pathsTo(..., 'Dungeon', 'total_money_owned')` is `[['dungeon', 0, 'total_money_owned']]` from root `Game`; a field the schema lacks gives `[]`.
- [ ] **Step 2:** Run `npm run test:kfxs`. Expected: FAIL. Implement; expected: PASS.
- [ ] **Step 3:** Register the hover link and the right-click command for C/C++ lines that the index knows (declaration or table entry). Use the last active viewer, else ask for a save. Several paths give a pick list; none says the save has no such field. The hover shows the value when a save is open. No CodeLens.
- [ ] **Step 4:** By hand: "Show in save" on `total_money_owned` in `dungeon_data.h`. Expected: the viewer opens the developer view at that field.
- [ ] **Step 5:** Commit: `feat: show a source field in the open save`.

### Task 11: Documentation and release check

**Files:** `README.md`, `CHANGELOG.md`

- [ ] **Step 1:** Do October Task 10, and add sections for testers (install the `.vsix`, open a save, copy for a bug report), editing (backup, the `EDIT` mark, the warning) and code links.
- [ ] **Step 2:** Run `npm run test:kfxs && npm run package`. Expected: exit 0.
- [ ] **Step 3:** Ask the owner for a current save made with mod sprites loaded, and check the Sprites tab against it.
- [ ] **Step 4:** Ask someone who does not program to answer from the tester view: which level, how much gold, how many creatures. Record what confused them.
- [ ] **Step 5:** Commit: `docs: save viewer, editing and code links`.
