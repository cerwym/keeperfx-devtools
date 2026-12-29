# KFXS Save Viewer (M1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only VS Code custom editor that opens KeeperFX save files (KFXS format) and shows their header, chunks, game state, config overlay, name tables, Lua state and schema.

**Architecture:** A TypeScript decoder in `src/kfxs/` (no `vscode` import) reads the container and the schema stored in each file, then decodes records lazily by path, so the 18 MB game state is never turned into objects all at once. A custom editor provider owns the decoded file; a React webview asks it for tree nodes a page at a time.

**Tech Stack:** TypeScript (strict, Node16 modules, ES2022), `node:test` for the decoder, React 18 webview built with esbuild, VS Code custom editor API (`^1.108.1`).

**Spec:** `docs/superpowers/specs/2026-10-19-kfxs-save-viewer-design.md`

## How this plan was checked

Every source and test file below was written and run in a scratch copy of this repository before it went into the plan: `tsc --strict` is clean, `eslint src` with this repository's config is clean, all 61 tests pass on Node 24 against the fixtures in this plan, and both esbuild bundles (extension host and webview) build. The code has not been run inside VS Code; Task 10 is a manual check for that.

## Differences from the spec

Found while building; the plan follows these, not the spec text:
- `RECS` has no stored count. Records run back to back until the chunk ends (the spec was corrected in commit a678cf6).
- Two editor registrations share one provider: `keeperfx.saveViewer` (default priority, the game's own file names) and `keeperfx.saveViewerAny` (option priority, any `.sav`). A single `customEditors` entry cannot have two priorities.
- A request for children returns at most 1,000 nodes, whatever the webview asks for.
- The fixtures are copies of real files with nothing personal in them (checked); the old-format fixture has its player name zeroed.
- There is no new-format `.cid` or `.fxpkt` fixture, because none exists on the machine this was written on. Those two file types are covered by the same code paths as the others and are untested against real files.

## Global Constraints

- VS Code engine `^1.108.1`; CI runs Node 20.x on Linux, Windows and macOS, so nothing may need Node 22 or later. The test runner lists test files itself because `node --test` reads its arguments differently in Node 20 and Node 22+.
- No native dependencies. Decompression is `node:zlib`; the CRC32 is written out in `container.ts`.
- Nothing under `src/kfxs/` may import `vscode`. Only `src/saveViewer/SaveViewerProvider.ts` does. The webview imports `src/kfxs/*` and `src/saveViewer/messages.ts` as types only (`import type`), so no Node code ends up in the webview bundle.
- Format: header is 20 bytes (magic `4B 46 58 53 00 FF 1A 0A`, major `u16`, minor `u16`, kind four characters, CRC32 of the first 16 bytes). Chunk header is 20 bytes (`id`, `flags`, `stored_len`, `raw_len`, `crc32`). `raw_len` is at most 256 MB. Supported format major is 1; anything above is refused with "made by a newer build".
- Lint rules of this repository: `curly`, `eqeqeq`, `semi`, `no-throw-literal` (warnings, but keep them at zero). Four-space indentation, as in `UIEditorProvider.ts`.
- Comments are short and say why. No commit message mentions an AI tool.
- Stage files by name. The working tree has an uncommitted change in `.vscodeignore` that is not part of this work; never `git add -A` or `git commit -a`.

## Review Focus

Inputs and failures the spec implies that a person using the extension is likely to meet. Each has a test in the task named in brackets.
1. A `.sav` file that is not a save: empty, plain text, or the old format (Reopen With on any `.sav`). Expected: a short message and an "Open as text or hex" button, never an exception. [Task 7: "an empty file is not a save", "a file that is not a save"; Task 6: legacy]
2. A damaged save: flipped byte in a compressed chunk, truncation, a bad schema. Expected: the file opens, the bad chunk is marked, the other chunks stay readable. [Task 2 and Task 7]
3. A chunk that lies about its size, or compressed data that inflates to more than it claims. Expected: refused with a message, no huge allocation. [Task 2: "claims a huge size", "inflates to more than it claims"]
4. A save from a newer format. Expected: "made by a newer build (save format N)", no chunks decoded. [Task 2]
5. A viewer request for a million nodes, or a negative start. Expected: capped at 1,000 nodes, clamped to zero. [Task 7: "limited to a page"]
6. Unions whose member is raw bytes or carries a tail, which the real fixtures do not contain. Expected: the right size and a hex preview. [Task 3: synthetic tests]

Known limitation: the "Go to path" box cannot address a field whose name contains a dot (a few `x.val` style fields). It is noted in the README (Task 10).

---

### Task 1: Branch, fixtures and test runner

**Files:**
- Create: `scripts/test-kfxs.js`
- Modify: `package.json` (scripts), `.vscode-test.mjs`, `.github/workflows/ci.yml`
- Move: `docs/superpowers/plans/2026-10-23-kfxs-save-viewer-fixtures/*` to `src/test/fixtures/kfxs/`

**Interfaces:**
- Produces: `npm run test:kfxs` (compiles with `tsc` into `out/`, then runs `out/test/kfxs/*.test.js` with `node --test`); the four fixture files every later test reads through `fixture(name)`.

- [ ] **Step 1: Make the branch**

```bash
git switch -c feature/save-viewer
git status --short
```
Expected: `M .vscodeignore` only (not yours to commit here).

- [ ] **Step 2: Move the fixtures into place**

```bash
mkdir -p src/test/fixtures/kfxs
git mv docs/superpowers/plans/2026-10-23-kfxs-save-viewer-fixtures/continue-link.sav src/test/fixtures/kfxs/
git mv docs/superpowers/plans/2026-10-23-kfxs-save-viewer-fixtures/highscores.dat src/test/fixtures/kfxs/
git mv docs/superpowers/plans/2026-10-23-kfxs-save-viewer-fixtures/legacy-info-only.sav src/test/fixtures/kfxs/
git mv docs/superpowers/plans/2026-10-23-kfxs-save-viewer-fixtures/save-heroes-journey.sav src/test/fixtures/kfxs/
ls -l src/test/fixtures/kfxs
```
Expected sizes in bytes: `continue-link.sav` 122, `highscores.dat` 3367, `legacy-info-only.sav` 424, `save-heroes-journey.sav` 329912.

What they are: `save-heroes-journey.sav` is a real save (level 1 of Heroes' Journey, game 1.4.0.0). `continue-link.sav` is the continue file pointing at `fx1g0000.sav`. `highscores.dat` is a campaign high score table (9,999 records). `legacy-info-only.sav` is the first 424 bytes of an old-format save (chunk header plus catalogue entry) with the player name zeroed.

- [ ] **Step 3: Create the test runner**

`scripts/test-kfxs.js`:

```js
// Runs the save viewer's tests (compiled to out/test/kfxs) with node's test runner. The files are listed
// by hand because node 20 and node 22 and later read their arguments differently.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'out', 'test', 'kfxs');
const files = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(name => name.endsWith('.test.js')).map(name => path.join(dir, name))
    : [];
if (files.length === 0) {
    console.log('No save viewer tests yet.');
    process.exit(0);
}
const result = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(result.status === null ? 1 : result.status);
```

- [ ] **Step 4: Add the npm script**

In `package.json`, in `"scripts"`, add after `"test": "vscode-test",`:

```json
    "test:kfxs": "tsc -p . --outDir out && node scripts/test-kfxs.js",
```

- [ ] **Step 5: Keep the extension-host runner away from the decoder tests**

`.vscode-test.mjs` runs everything under `out/test/` in an Electron host with mocha. The decoder tests use `node:test` and run separately. Change it to:

```js
import { defineConfig } from '@vscode/test-cli';

export default defineConfig({
	files: 'out/test/*.test.js',
});
```

- [ ] **Step 6: Run the decoder tests in CI**

In `.github/workflows/ci.yml`, after the `Build extension` step and before `Run tests`, add:

```yaml
    - name: Run save viewer tests
      run: npm run test:kfxs

```

- [ ] **Step 7: Check the runner**

Run: `npm run test:kfxs`
Expected: compiles with no errors and prints `No save viewer tests yet.`, exit code 0.

- [ ] **Step 8: Commit**

```bash
git add scripts/test-kfxs.js package.json .vscode-test.mjs .github/workflows/ci.yml src/test/fixtures docs/superpowers/plans
git commit -m "test: runner and fixtures for the save viewer"
```

---

### Task 2: Byte reader and container

**Files:**
- Create: `src/kfxs/bytes.ts`, `src/kfxs/container.ts`, `src/test/kfxs/helpers.ts`, `src/test/kfxs/container.test.ts`

**Interfaces:**
- Produces `bytes.ts`: `class ShortRead extends Error`; `class ByteReader` (`data`, `pos`, `left()`, `u8()`, `u16()`, `u32()`, `take(count)`, `str()`); `latin1(bytes): string`; `cString(bytes): string`.
- Produces `container.ts`: `MAGIC`, `HEADER_SIZE`, `CHUNK_HEADER_SIZE`, `MAX_RAW_LEN`, `SUPPORTED_MAJOR`, `ChunkFlag` (`Zlib`, `Required`, `RawBytes`, `RawBigEndian`), `crc32(data)`, `hasMagic(file)`, `parseContainer(file): Container` (`{ header?, chunks, problems }`, never throws), `unpackChunk(file, chunk): { data?, problem? }`; interfaces `FileHeader`, `ChunkInfo`, `Container`, `Unpacked`.
- Produces `helpers.ts`: `fixture(name)`, `makeFile(kind, chunks, major?)`, `withByte(data, offset, value)`.

- [ ] **Step 1: Write the test helpers**

`src/test/kfxs/helpers.ts` (Task 3 appends to it):

```ts
import * as fs from 'node:fs';
import * as path from 'node:path';
import { crc32, MAGIC } from '../../kfxs/container';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'kfxs');

/** The bytes of a fixture file. */
export function fixture(name: string): Uint8Array {
    return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

function u32(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function ascii(text: string): number[] {
    return Array.from(text).map(char => char.charCodeAt(0));
}

export interface TestChunk {
    id: string;
    flags: number;
    body: Uint8Array;
    /** The raw length to claim; the body's length when not given. */
    rawLen?: number;
}

/** A KFXS file made from parts, for the cases the real fixtures don't have. */
export function makeFile(kind: string, chunks: TestChunk[], major = 1): Uint8Array {
    const head = [...MAGIC, major & 0xff, major >> 8, 0, 0, ...ascii(kind)];
    const bytes: number[] = [...head, ...u32(crc32(Uint8Array.from(head)))];
    for (const chunk of chunks) {
        bytes.push(...ascii(chunk.id), ...u32(chunk.flags), ...u32(chunk.body.length),
            ...u32(chunk.rawLen ?? chunk.body.length), ...u32(crc32(chunk.body)), ...chunk.body);
    }
    return Uint8Array.from(bytes);
}

/** A copy of data with one byte changed. */
export function withByte(data: Uint8Array, offset: number, value: number): Uint8Array {
    const copy = data.slice();
    copy[offset] = value;
    return copy;
}
```

- [ ] **Step 2: Write the container tests**

`src/test/kfxs/container.test.ts`:

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { crc32, hasMagic, parseContainer, unpackChunk } from '../../kfxs/container';
import { fixture, makeFile, withByte } from './helpers';

test('crc32 of a known string', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('a save has the chunks the game writes, in order, and every one unpacks', () => {
    const file = fixture('save-heroes-journey.sav');
    assert.ok(hasMagic(file));
    const container = parseContainer(file);
    assert.deepEqual(container.problems, []);
    assert.deepEqual(container.header, { major: 1, minor: 0, kind: 'SAVE' });
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META', 'SCHM', 'NAMS', 'CONF', 'GAME', 'ILVL', 'LUA ']);
    assert.deepEqual(container.chunks.map(chunk => chunk.rawLen), [412, 32047, 29843, 19776, 18580778, 67617, 21207]);
    for (const chunk of container.chunks) {
        const unpacked = unpackChunk(file, chunk);
        assert.equal(unpacked.problem, undefined, chunk.id);
        assert.equal(unpacked.data?.length, chunk.rawLen, chunk.id);
    }
});

test('record files are read as their kinds', () => {
    assert.equal(parseContainer(fixture('continue-link.sav')).header?.kind, 'CONT');
    assert.equal(parseContainer(fixture('highscores.dat')).header?.kind, 'HSCR');
});

test('a file without the magic is not KFXS', () => {
    const container = parseContainer(fixture('legacy-info-only.sav'));
    assert.equal(container.header, undefined);
    assert.deepEqual(container.problems, ['not a KFXS file']);
    assert.equal(hasMagic(new Uint8Array(3)), false);
});

test('a damaged header is reported and the chunks are still listed', () => {
    const container = parseContainer(withByte(fixture('save-heroes-journey.sav'), 12, 0x58));
    assert.ok(container.problems.some(problem => problem.includes('header is damaged')));
    assert.equal(container.chunks.length, 7);
});

test('a newer format major is refused with its chunks left out', () => {
    const container = parseContainer(makeFile('SAVE', [{ id: 'META', flags: 2, body: Uint8Array.of(1) }], 2));
    assert.ok(container.problems.some(problem => problem.includes('newer build')));
    assert.equal(container.chunks.length, 0);
});

test('a chunk whose checksum fails still gives its bytes, with the problem', () => {
    const file = fixture('save-heroes-journey.sav');
    const meta = parseContainer(file).chunks[0];
    const damaged = withByte(file, meta.bodyOffset + 5, file[meta.bodyOffset + 5] ^ 0x40);
    const unpacked = unpackChunk(damaged, parseContainer(damaged).chunks[0]);
    assert.equal(unpacked.data?.length, 412);
    assert.ok(unpacked.problem?.includes('checksum'));
});

test('damage inside a compressed chunk leaves the other chunks readable', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const damaged = withByte(file, game.bodyOffset + 100, file[game.bodyOffset + 100] ^ 0xff);
    const container = parseContainer(damaged);
    const results = new Map(container.chunks.map(chunk => [chunk.id, unpackChunk(damaged, chunk)]));
    assert.notEqual(results.get('GAME')?.problem, undefined);
    assert.equal(results.get('ILVL')?.problem, undefined);
    assert.equal(results.get('META')?.problem, undefined);
});

test('a truncated file lists the chunks before the break', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const container = parseContainer(file.subarray(0, game.bodyOffset + 1000));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META', 'SCHM', 'NAMS', 'CONF', 'GAME']);
    assert.equal(container.chunks[4].problem, 'the chunk is longer than the file');
    assert.equal(unpackChunk(file.subarray(0, game.bodyOffset + 1000), container.chunks[4]).data, undefined);
});

test('a file that ends inside a chunk header says so', () => {
    const file = makeFile('SAVE', [
        { id: 'META', flags: 2, body: Uint8Array.of(1, 2, 3) },
        { id: 'LUA ', flags: 0, body: Uint8Array.of(4) },
    ]);
    const container = parseContainer(file.subarray(0, 20 + 20 + 3 + 7));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META']);
    assert.ok(container.problems.includes('the file ends inside a chunk header'));
});

test('an unknown chunk is skipped, an unknown required chunk is a problem', () => {
    const container = parseContainer(makeFile('SAVE', [
        { id: 'ZZZZ', flags: 0, body: Uint8Array.of(1) },
        { id: 'YYYY', flags: 2, body: Uint8Array.of(1) },
    ]));
    assert.equal(container.chunks[0].problem, undefined);
    assert.ok(container.chunks[1].problem?.includes('newer build'));
});

test('an empty chunk is fine', () => {
    const file = makeFile('SAVE', [{ id: 'LUA ', flags: 0, body: new Uint8Array(0) }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.problem, undefined);
    assert.equal(unpacked.data?.length, 0);
});

test('a chunk that claims a huge size is refused, not allocated', () => {
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.of(1, 2, 3), rawLen: 0x7fffffff }]);
    const chunk = parseContainer(file).chunks[0];
    assert.equal(chunk.problem, 'the chunk is too large');
    assert.equal(unpackChunk(file, chunk).data, undefined);
});

test('a stored chunk whose lengths disagree is refused', () => {
    const file = makeFile('SAVE', [{ id: 'META', flags: 0, body: Uint8Array.of(1, 2, 3), rawLen: 9 }]);
    assert.equal(parseContainer(file).chunks[0].problem, 'the chunk has inconsistent lengths');
});

test('a replay stops listing chunks at its turn data', () => {
    const container = parseContainer(makeFile('REPL', [
        { id: 'PHDR', flags: 2, body: Uint8Array.of(1) },
        { id: 'TURN', flags: 2, body: new Uint8Array(0) },
        { id: 'ZZZZ', flags: 0, body: Uint8Array.of(9, 9, 9, 9) },
    ]));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['PHDR', 'TURN']);
});

test('a compressed chunk that inflates to more than it claims is refused', () => {
    const body = zlib.deflateSync(Buffer.alloc(100));
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.from(body), rawLen: 3 }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.data, undefined);
    assert.equal(unpacked.problem, 'the chunk can not be decompressed');
});

test('a compressed chunk that inflates to less than it claims is refused', () => {
    const body = zlib.deflateSync(Buffer.alloc(10));
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.from(body), rawLen: 50 }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.data, undefined);
    assert.equal(unpacked.problem, 'the chunk decompresses to the wrong length');
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/container'`.

- [ ] **Step 4: Write the byte reader**

`src/kfxs/bytes.ts`:

```ts
/** Little-endian reads over a byte array. Reading past the end throws ShortRead. */
export class ShortRead extends Error {
    constructor(what: string) {
        super(`file ends inside ${what}`);
    }
}

export class ByteReader {
    readonly data: Uint8Array;
    pos: number;
    private readonly view: DataView;

    constructor(data: Uint8Array, pos = 0) {
        this.data = data;
        this.pos = pos;
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    }

    left(): number {
        return this.data.length - this.pos;
    }

    private need(count: number, what: string): number {
        if (count > this.left()) {
            throw new ShortRead(what);
        }
        const at = this.pos;
        this.pos += count;
        return at;
    }

    u8(what = 'a value'): number {
        return this.view.getUint8(this.need(1, what));
    }

    u16(what = 'a value'): number {
        return this.view.getUint16(this.need(2, what), true);
    }

    u32(what = 'a value'): number {
        return this.view.getUint32(this.need(4, what), true);
    }

    take(count: number, what = 'a value'): Uint8Array {
        const at = this.need(count, what);
        return this.data.subarray(at, at + count);
    }

    /** A string stored as u16 length plus bytes. */
    str(what = 'a string'): string {
        const length = this.u16(what);
        return latin1(this.take(length, what));
    }
}

export function latin1(bytes: Uint8Array): string {
    let text = '';
    for (let i = 0; i < bytes.length; i++) {
        text += String.fromCharCode(bytes[i]);
    }
    return text;
}

/** The text of a fixed-size char array: up to the first zero byte. */
export function cString(bytes: Uint8Array): string {
    const end = bytes.indexOf(0);
    return latin1(end < 0 ? bytes : bytes.subarray(0, end));
}
```

- [ ] **Step 5: Write the container reader**

`src/kfxs/container.ts`:

```ts
import * as zlib from 'node:zlib';
import { latin1 } from './bytes';

export const MAGIC = Uint8Array.from([0x4b, 0x46, 0x58, 0x53, 0x00, 0xff, 0x1a, 0x0a]);
export const HEADER_SIZE = 20;
export const CHUNK_HEADER_SIZE = 20;
export const MAX_RAW_LEN = 256 * 1024 * 1024;
export const SUPPORTED_MAJOR = 1;

export const ChunkFlag = {
    Zlib: 0x01,
    Required: 0x02,
    RawBytes: 0x08,
    RawBigEndian: 0x10,
} as const;

const KNOWN_CHUNKS = new Set(['META', 'SCHM', 'NAMS', 'GAME', 'CONF', 'ILVL', 'LUA ', 'RECS', 'PHDR', 'TURN']);

const CRC_TABLE: Uint32Array = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
})();

export function crc32(data: Uint8Array): number {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
        c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

export interface FileHeader {
    major: number;
    minor: number;
    kind: string;
}

export interface ChunkInfo {
    id: string;
    flags: number;
    storedLen: number;
    rawLen: number;
    crc: number;
    bodyOffset: number;
    /** Set when the chunk can't be used; the text says why. */
    problem?: string;
}

export interface Container {
    header?: FileHeader;
    chunks: ChunkInfo[];
    /** Problems with the file as a whole. */
    problems: string[];
}

export function hasMagic(file: Uint8Array): boolean {
    if (file.length < MAGIC.length) {
        return false;
    }
    return MAGIC.every((byte, index) => file[index] === byte);
}

/** Reads the header and chunk table. Never throws: a damaged file gives what could be read, plus problems. */
export function parseContainer(file: Uint8Array): Container {
    const result: Container = { chunks: [], problems: [] };
    if (!hasMagic(file) || file.length < HEADER_SIZE) {
        result.problems.push('not a KFXS file');
        return result;
    }
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    result.header = {
        major: view.getUint16(8, true),
        minor: view.getUint16(10, true),
        kind: latin1(file.subarray(12, 16)),
    };
    if (view.getUint32(16, true) !== crc32(file.subarray(0, 16))) {
        result.problems.push('the file header is damaged (checksum)');
    }
    if (result.header.major > SUPPORTED_MAJOR) {
        result.problems.push(`made by a newer build (save format ${result.header.major})`);
        return result;
    }
    let pos = HEADER_SIZE;
    while (pos < file.length) {
        if (file.length - pos < CHUNK_HEADER_SIZE) {
            result.problems.push('the file ends inside a chunk header');
            break;
        }
        const chunk: ChunkInfo = {
            id: latin1(file.subarray(pos, pos + 4)),
            flags: view.getUint32(pos + 4, true),
            storedLen: view.getUint32(pos + 8, true),
            rawLen: view.getUint32(pos + 12, true),
            crc: view.getUint32(pos + 16, true),
            bodyOffset: pos + CHUNK_HEADER_SIZE,
        };
        result.chunks.push(chunk);
        const after = file.length - chunk.bodyOffset;
        if (chunk.storedLen > after) {
            chunk.problem = 'the chunk is longer than the file';
            break;
        }
        if (chunk.rawLen > MAX_RAW_LEN) {
            chunk.problem = 'the chunk is too large';
        } else if (!(chunk.flags & ChunkFlag.Zlib) && chunk.rawLen !== chunk.storedLen) {
            chunk.problem = 'the chunk has inconsistent lengths';
        } else if ((chunk.flags & ChunkFlag.Required) && !KNOWN_CHUNKS.has(chunk.id)) {
            chunk.problem = 'made by a newer build (unknown required chunk)';
        }
        pos = chunk.bodyOffset + chunk.storedLen;
        if (result.header.kind === 'REPL' && chunk.id === 'TURN') {
            break; // the rest of a replay is raw packet data
        }
    }
    return result;
}

export interface Unpacked {
    data?: Uint8Array;
    problem?: string;
}

/** Inflates a chunk and checks its CRC. The bytes are returned even when the CRC fails, with the problem. */
export function unpackChunk(file: Uint8Array, chunk: ChunkInfo): Unpacked {
    if (chunk.problem) {
        return { problem: chunk.problem };
    }
    const body = file.subarray(chunk.bodyOffset, chunk.bodyOffset + chunk.storedLen);
    let raw: Uint8Array;
    if (chunk.flags & ChunkFlag.Zlib) {
        try {
            raw = zlib.inflateSync(body, { maxOutputLength: chunk.rawLen });
        } catch {
            return { problem: 'the chunk can not be decompressed' };
        }
        if (raw.length !== chunk.rawLen) {
            return { problem: 'the chunk decompresses to the wrong length' };
        }
    } else {
        raw = body;
    }
    if (crc32(raw) !== chunk.crc) {
        return { data: raw, problem: 'the chunk failed its checksum' };
    }
    return { data: raw };
}
```

- [ ] **Step 6: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 17`, `pass 17`, `fail 0`.

- [ ] **Step 7: Lint and commit**

```bash
npm run lint
git add src/kfxs/bytes.ts src/kfxs/container.ts src/test/kfxs/helpers.ts src/test/kfxs/container.test.ts
git commit -m "feat(save viewer): read the KFXS container"
```
Expected: lint prints nothing.

---

### Task 3: Schema and record decoder

**Files:**
- Create: `src/kfxs/schema.ts`, `src/kfxs/record.ts`, `src/test/kfxs/record.test.ts`, `src/test/kfxs/synthetic.test.ts`
- Modify: `src/test/kfxs/helpers.ts` (append)

**Interfaces:**
- Consumes: `ByteReader`, `ShortRead`, `cString` from `bytes.ts`.
- Produces `schema.ts`: `StoredType` (`U8` 1 ... `Struct` 13, `Union` 14), `TYPE_SIZE`, `TYPE_NAMES`, `parseSchema(data): { schema?, problem? }`; interfaces `UnionMember`, `FieldDef`, `StructDef`, `Schema` (`structs: Map`, `order: string[]`), `SchemaResult`.
- Produces `record.ts`: `class RecordReader(schema, data, rootName, resolver?)` with `size(): number` (bytes the record occupies; throws `RangeError` when the data ends inside it), `rootNode(): TreeNode`, `children(path, start, limit): Children` (throws on a bad path); types `PathSeg = string | number`, `NodeKind`, `TreeNode` (`path`, `name`, `type`, `kind`, `value?`, `childCount?`, `note?`), `Children` (`nodes`, `total`), `NameResolver`.
- Path rule: a union's members are read through the child path `[...unionPath, '\0member']`; this segment appears in the paths of those nodes and the viewer treats paths as opaque.

- [ ] **Step 1: Append the schema helper to the test helpers**

Add to the end of `src/test/kfxs/helpers.ts`:

```ts
export interface TestField {
    name: string;
    type: number;
    dims?: number[];
    sub?: string;
    members?: { name: string; sub: string; raw: number }[];
}

function str(text: string): number[] {
    return [text.length & 0xff, text.length >> 8, ...ascii(text)];
}

/** The bytes of a SCHM chunk for the given structs. */
export function makeSchema(structs: { name: string; fields: TestField[] }[]): Uint8Array {
    const bytes: number[] = [...u32(structs.length)];
    for (const struct of structs) {
        bytes.push(...str(struct.name), struct.fields.length & 0xff, struct.fields.length >> 8);
        for (const field of struct.fields) {
            const dims = field.dims ?? [];
            bytes.push(...str(field.name), field.type, 3, dims.length);
            for (const dim of dims) {
                bytes.push(...u32(dim));
            }
            bytes.push(...str(field.sub ?? ''));
            if (field.members) {
                bytes.push(field.members.length & 0xff, field.members.length >> 8);
                for (const member of field.members) {
                    bytes.push(...str(member.name), ...str(member.sub), ...u32(member.raw));
                }
            }
        }
    }
    return Uint8Array.from(bytes);
}
```

- [ ] **Step 2: Write the record tests**

`src/test/kfxs/record.test.ts` (reads the real fixture):

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { RecordReader } from '../../kfxs/record';
import type { PathSeg } from '../../kfxs/record';
import { parseSchema, StoredType } from '../../kfxs/schema';
import type { Schema } from '../../kfxs/schema';
import { fixture } from './helpers';

function open(name: string): { schema: Schema; chunk: (id: string) => Uint8Array } {
    const file = fixture(name);
    const container = parseContainer(file);
    const chunk = (id: string): Uint8Array => {
        const info = container.chunks.find(candidate => candidate.id === id);
        const data = info ? unpackChunk(file, info).data : undefined;
        assert.ok(data, `${id} chunk`);
        return data;
    };
    const parsed = parseSchema(chunk('SCHM'));
    assert.equal(parsed.problem, undefined);
    assert.ok(parsed.schema);
    return { schema: parsed.schema, chunk };
}

/** Reads every node under a path. Returns how many there were. */
function walk(reader: RecordReader, path: PathSeg[]): number {
    let count = 0;
    const first = reader.children(path, 0, 1);
    for (let start = 0; start < first.total; start += 500) {
        for (const node of reader.children(path, start, 500).nodes) {
            count++;
            if (node.kind === 'struct' || node.kind === 'array' || (node.kind === 'union' && (node.childCount ?? 0) > 0)) {
                count += walk(reader, node.path);
            }
        }
    }
    return count;
}

test('the schema lists the structs of the file', () => {
    const { schema } = open('save-heroes-journey.sav');
    assert.equal(schema.structs.size, 101);
    assert.ok(schema.structs.has('Game'));
    assert.ok(schema.structs.has('CatalogueEntry'));
    const things = schema.structs.get('Game')?.fields.find(field => field.name === 'things_data');
    assert.equal(things?.type, StoredType.Struct);
    assert.equal(things?.subType, 'Thing');
    assert.deepEqual(things?.dims, [12288]);
});

test('each record chunk is used up exactly by its struct', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    assert.equal(new RecordReader(schema, chunk('META'), 'CatalogueEntry').size(), 412);
    assert.equal(new RecordReader(schema, chunk('GAME'), 'Game').size(), 18580778);
    assert.equal(new RecordReader(schema, chunk('ILVL'), 'IntralevelData').size(), 67617);
});

test('a struct the schema lacks is refused', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    assert.throws(() => new RecordReader(schema, chunk('META'), 'NoSuchStruct'));
});

test('a record that ends early throws, and does not read past its bytes', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    assert.throws(() => new RecordReader(schema, chunk('GAME').subarray(0, 1000), 'Game').size(), RangeError);
    assert.throws(() => new RecordReader(schema, chunk('META').subarray(0, 100), 'CatalogueEntry').size(), RangeError);
});

test('the top of the game state reads as the game wrote it', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('GAME'), 'Game');
    const top = reader.children([], 0, 1000);
    assert.equal(top.total, 134);
    assert.equal(top.nodes[0].name, 'continue_level_number');
    assert.equal(top.nodes.find(node => node.name === 'loaded_level_number')?.value, '1');
    const things = top.nodes.find(node => node.name === 'things_data');
    assert.equal(things?.kind, 'array');
    assert.equal(things?.type, 'Thing[12288]');
    assert.equal(things?.childCount, 12288);
});

test('an array is read a page at a time, and its elements open', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('GAME'), 'Game');
    const page = reader.children(['things_data'], 10, 3);
    assert.equal(page.total, 12288);
    assert.deepEqual(page.nodes.map(node => node.name), ['[10]', '[11]', '[12]']);
    assert.deepEqual(page.nodes[0].path, ['things_data', 10]);
    const thing = reader.children(['things_data', 1], 0, 4);
    assert.deepEqual(thing.nodes.map(node => node.name), ['alloc_flags', 'state_flags', 'next_on_mapblk', 'prev_on_mapblk']);
    assert.equal(thing.nodes[0].kind, 'scalar');
    assert.equal(reader.children(['things_data'], 12287, 10).nodes.length, 1);
});

test('a path that is not in the record throws', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('GAME'), 'Game');
    assert.throws(() => reader.children(['no_such_field'], 0, 1));
    assert.throws(() => reader.children(['things_data', 99999], 0, 1));
    assert.throws(() => reader.children(['continue_level_number'], 0, 1));
});

test('a walk over every node of the campaign progress finds no errors', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('ILVL'), 'IntralevelData');
    assert.ok(walk(reader, []) > 100);
});

test('a string field reads up to its first zero byte', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('META'), 'CatalogueEntry');
    const nodes = reader.children([], 0, 20).nodes;
    assert.equal(nodes.find(node => node.name === 'textname')?.value, '"herojourney"');
    assert.equal(nodes.find(node => node.name === 'textname')?.type, 'char[30]');
    assert.equal(nodes.find(node => node.name === 'level_num')?.value, '1');
});

test('a union with a struct member opens in the real game state', () => {
    const { schema, chunk } = open('save-heroes-journey.sav');
    const reader = new RecordReader(schema, chunk('GAME'), 'Game');
    const union = reader.children(['things_data', 1], 0, 100).nodes.find(node => node.kind === 'union');
    assert.equal(union?.name, 'union:valuable');
    assert.equal(union?.value, 'roomflag');
    assert.equal(union?.childCount, 3);
    assert.equal(reader.children(union?.path ?? [], 0, 10).nodes.length, 3);
});
```

`src/test/kfxs/synthetic.test.ts` (a schema and records made by hand, for the union cases the fixtures lack):

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { RecordReader } from '../../kfxs/record';
import { parseSchema, StoredType } from '../../kfxs/schema';
import { makeSchema } from './helpers';

// Cases the real fixtures don't have, with a schema and records written by hand: a union whose member is raw
// bytes, a union whose struct member carries a tail, and a string array.
const schemaBytes = makeSchema([
    { name: 'Sub', fields: [{ name: 'x', type: StoredType.I32 }] },
    {
        name: 'Root',
        fields: [
            { name: 'a', type: StoredType.U16 },
            {
                name: 'u',
                type: StoredType.Union,
                members: [{ name: 'raw', sub: '', raw: 4 }, { name: 'sub', sub: 'Sub', raw: 0 }],
            },
            { name: 's', type: StoredType.Str, dims: [2, 8] },
            { name: 'arr', type: StoredType.U8, dims: [3, 2] },
            { name: 'b', type: StoredType.Bool8 },
        ],
    },
]);

const text = (value: string): number[] => [...Array.from(value).map(char => char.charCodeAt(0)), ...new Array<number>(8 - value.length).fill(0)];
const tail = [...text('ab'), ...text('cd'), 1, 2, 3, 4, 5, 6, 1];

const rawRecord = Uint8Array.from([0x34, 0x12, 1, 0xde, 0xad, 0xbe, 0xef, ...tail]);
const structRecord = Uint8Array.from([0x34, 0x12, 2, 0xfb, 0xff, 0xff, 0xff, 2, 0, 0, 0, 0xaa, 0xbb, ...tail]);
const emptyRecord = Uint8Array.from([0x34, 0x12, 0, ...tail]);

function reader(data: Uint8Array): RecordReader {
    const parsed = parseSchema(schemaBytes);
    assert.equal(parsed.problem, undefined);
    assert.ok(parsed.schema);
    return new RecordReader(parsed.schema, data, 'Root');
}

test('the hand-made schema parses', () => {
    const parsed = parseSchema(schemaBytes);
    assert.deepEqual(parsed.schema?.order, ['Sub', 'Root']);
    assert.equal(parsed.schema?.structs.get('Root')?.fields[1].members.length, 2);
});

test('a union of raw bytes is shown as hex and takes its raw size', () => {
    const view = reader(rawRecord);
    assert.equal(view.size(), 30);
    const nodes = view.children([], 0, 10).nodes;
    assert.equal(nodes[0].value, '4660');
    assert.equal(nodes[1].kind, 'raw');
    assert.equal(nodes[1].value, 'raw: 4 bytes de ad be ef');
});

test('a union with a struct member opens, and its tail is stepped over', () => {
    const view = reader(structRecord);
    assert.equal(view.size(), 36);
    const union = view.children([], 0, 10).nodes[1];
    assert.equal(union.kind, 'union');
    assert.equal(union.value, 'sub');
    assert.equal(union.childCount, 1);
    const member = view.children(['u'], 0, 10);
    assert.equal(member.nodes[0].name, 'x');
    assert.equal(member.nodes[0].value, '-5');
    assert.equal(view.children([], 0, 10).nodes[4].value, 'true');
});

test('a union with nothing in it has no children', () => {
    const view = reader(emptyRecord);
    assert.equal(view.size(), 26);
    const union = view.children([], 0, 10).nodes[1];
    assert.equal(union.value, '(none)');
    assert.deepEqual(view.children(['u'], 0, 10), { nodes: [], total: 0 });
});

test('a string array and a two-dimensional number array read in order', () => {
    const view = reader(rawRecord);
    const nodes = view.children([], 0, 10).nodes;
    assert.equal(nodes[2].type, 'char[8][2]');
    assert.equal(nodes[2].childCount, 2);
    assert.deepEqual(view.children(['s'], 0, 10).nodes.map(node => node.value), ['"ab"', '"cd"']);
    assert.equal(nodes[3].type, 'U8[3][2]');
    assert.deepEqual(view.children(['arr'], 0, 10).nodes.map(node => node.value), ['1', '2', '3', '4', '5', '6']);
});

test('a union that is cut short is refused', () => {
    assert.throws(() => reader(structRecord.subarray(0, 11)).size(), RangeError);
    assert.throws(() => reader(rawRecord.subarray(0, 5)).size(), RangeError);
    assert.throws(() => reader(Uint8Array.from([0x34, 0x12, 9, 0, 0, 0, 0, ...tail])).size(), RangeError);
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/record'`.

- [ ] **Step 4: Write the schema parser**

`src/kfxs/schema.ts`:

```ts
import { ByteReader, ShortRead } from './bytes';

export const StoredType = {
    U8: 1, I8: 2, U16: 3, I16: 4, U32: 5, I32: 6, U64: 7, I64: 8,
    F32: 9, F64: 10, Bool8: 11, Str: 12, Struct: 13, Union: 14,
} as const;

/** Bytes of one stored element; 0 for struct and union. */
export const TYPE_SIZE: readonly number[] = [0, 1, 1, 2, 2, 4, 4, 8, 8, 4, 8, 1, 1, 0, 0];

export const TYPE_NAMES: readonly string[] = [
    '?', 'U8', 'I8', 'U16', 'I16', 'U32', 'I32', 'U64', 'I64', 'F32', 'F64', 'BOOL8', 'STR', 'STRUCT', 'UNION',
];

export interface UnionMember {
    name: string;
    /** Empty for a member that is raw bytes. */
    subType: string;
    rawSize: number;
}

export interface FieldDef {
    name: string;
    type: number;
    flags: number;
    dims: number[];
    subType: string;
    members: UnionMember[];
}

export interface StructDef {
    name: string;
    fields: FieldDef[];
}

export interface Schema {
    structs: Map<string, StructDef>;
    order: string[];
}

export interface SchemaResult {
    schema?: Schema;
    problem?: string;
}

const MAX_DIMS = 3;

function readField(reader: ByteReader): FieldDef {
    const name = reader.str('a field name');
    const type = reader.u8();
    const flags = reader.u8();
    const dimCount = reader.u8();
    if (type < StoredType.U8 || type > StoredType.Union || dimCount > MAX_DIMS) {
        throw new Error(`field ${name} is not valid`);
    }
    const dims: number[] = [];
    for (let i = 0; i < dimCount; i++) {
        dims.push(reader.u32());
    }
    const subType = reader.str('a type name');
    const members: UnionMember[] = [];
    if (type === StoredType.Union) {
        if (dimCount !== 0) {
            throw new Error(`union ${name} has dimensions`);
        }
        const count = reader.u16();
        for (let i = 0; i < count; i++) {
            members.push({ name: reader.str(), subType: reader.str(), rawSize: reader.u32() });
        }
    }
    return { name, type, flags, dims, subType, members };
}

export function parseSchema(data: Uint8Array): SchemaResult {
    try {
        const reader = new ByteReader(data);
        const count = reader.u32();
        const schema: Schema = { structs: new Map(), order: [] };
        for (let i = 0; i < count; i++) {
            const name = reader.str('a struct name');
            const fieldCount = reader.u16();
            const fields: FieldDef[] = [];
            for (let f = 0; f < fieldCount; f++) {
                fields.push(readField(reader));
            }
            schema.structs.set(name, { name, fields });
            schema.order.push(name);
        }
        if (reader.left() !== 0) {
            return { problem: 'the schema has extra bytes at its end' };
        }
        return { schema };
    } catch (error) {
        const reason = (error instanceof ShortRead || error instanceof Error) ? error.message : 'unreadable';
        return { problem: `the schema is damaged: ${reason}` };
    }
}
```

- [ ] **Step 5: Write the record decoder**

`src/kfxs/record.ts`:

```ts
import { cString } from './bytes';
import { StoredType, TYPE_NAMES, TYPE_SIZE } from './schema';
import type { FieldDef, Schema, StructDef } from './schema';

export type PathSeg = string | number;
export type NodeKind = 'struct' | 'array' | 'scalar' | 'string' | 'union' | 'raw';

export interface TreeNode {
    path: PathSeg[];
    /** The field name, or [index] for an array element. */
    name: string;
    /** The stored type, or the struct name, with dimensions. */
    type: string;
    kind: NodeKind;
    /** The text of a leaf, or the member of a union. */
    value?: string;
    /** The number of children of a struct, array or union. */
    childCount?: number;
    /** What the value means, for example the config name an index points at. */
    note?: string;
}

export interface Children {
    nodes: TreeNode[];
    total: number;
}

/** Gives the name an index field points at, or undefined. sibling reads a number field of the same struct. */
export type NameResolver = (structName: string, fieldName: string, value: number,
    sibling: (name: string) => number | undefined) => string | undefined;

interface StructCtx { kind: 'struct'; def: StructDef; offset: number }
interface ArrayCtx { kind: 'array'; field: FieldDef; offset: number; count: number }
interface UnionCtx { kind: 'union'; field: FieldDef; offset: number }
type Ctx = StructCtx | ArrayCtx | UnionCtx;

const MAX_DEPTH = 64;
const MAX_TEXT = 200;
const RAW_PREVIEW = 32;

/** Reads one record of a struct out of a chunk's bytes, node by node, using the schema stored in the file. */
export class RecordReader {
    private readonly schema: Schema;
    private readonly data: Uint8Array;
    private readonly view: DataView;
    private readonly rootName: string;
    private readonly resolver?: NameResolver;
    private readonly fixedCache = new Map<string, number | null>();
    private readonly offsetCache = new Map<string, number[]>();
    private readonly elementCache = new Map<string, number[]>();

    constructor(schema: Schema, data: Uint8Array, rootName: string, resolver?: NameResolver) {
        this.schema = schema;
        this.data = data;
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        this.rootName = rootName;
        this.resolver = resolver;
        if (!schema.structs.has(rootName)) {
            throw new Error(`the schema has no struct ${rootName}`);
        }
    }

    /** The bytes the whole record occupies. Throws RangeError when the data ends inside it. */
    size(): number {
        return this.structSpan(this.rootName, 0, 0);
    }

    rootNode(): TreeNode {
        const def = this.struct(this.rootName);
        return { path: [], name: this.rootName, type: this.rootName, kind: 'struct', childCount: def.fields.length };
    }

    children(path: PathSeg[], start: number, limit: number): Children {
        const ctx = this.resolve(path);
        if (ctx.kind === 'struct') {
            const offsets = this.fieldOffsets(ctx.def, ctx.offset);
            const nodes: TreeNode[] = [];
            const end = Math.min(ctx.def.fields.length, start + limit);
            for (let i = start; i < end; i++) {
                nodes.push(this.fieldNode(ctx, path, i, offsets[i]));
            }
            return { nodes, total: ctx.def.fields.length };
        }
        if (ctx.kind === 'array') {
            return this.arrayChildren(ctx, path, start, limit);
        }
        const member = this.unionMember(ctx);
        if (member?.struct) {
            return this.children([...path, '\0member'], start, limit);
        }
        return { nodes: [], total: 0 };
    }

    // ---- sizes -----------------------------------------------------------------------------------------

    private struct(name: string): StructDef {
        const def = this.schema.structs.get(name);
        if (!def) {
            throw new Error(`the schema has no struct ${name}`);
        }
        return def;
    }

    /** The number of elements of a field: the product of its dimensions, not counting a string's length. */
    private count(field: FieldDef): number {
        const dims = field.type === StoredType.Str ? field.dims.slice(0, -1) : field.dims;
        return dims.reduce((total, dim) => total * dim, 1);
    }

    private elemBytes(field: FieldDef): number {
        if (field.type === StoredType.Str) {
            return field.dims.length > 0 ? field.dims[field.dims.length - 1] : 1;
        }
        return TYPE_SIZE[field.type];
    }

    /** The size of a struct if every instance has the same size, otherwise null (it holds a union). */
    private fixedSize(name: string, depth = 0): number | null {
        const cached = this.fixedCache.get(name);
        if (cached !== undefined) {
            return cached;
        }
        if (depth > MAX_DEPTH) {
            throw new Error('the schema nests too deeply');
        }
        let total: number | null = 0;
        for (const field of this.struct(name).fields) {
            if (field.type === StoredType.Union) {
                total = null;
            } else if (field.type === StoredType.Struct) {
                const inner = this.fixedSize(field.subType, depth + 1);
                total = (total === null || inner === null) ? null : total + inner * this.count(field);
            } else if (total !== null) {
                total += this.count(field) * this.elemBytes(field);
            }
            if (total === null) {
                break;
            }
        }
        this.fixedCache.set(name, total);
        return total;
    }

    private structSpan(name: string, offset: number, depth: number): number {
        const fixed = this.fixedSize(name);
        if (fixed !== null) {
            this.check(offset, fixed, name);
            return fixed;
        }
        let at = offset;
        for (const field of this.struct(name).fields) {
            at += this.fieldSpan(field, at, depth + 1);
        }
        return at - offset;
    }

    private fieldSpan(field: FieldDef, offset: number, depth: number): number {
        if (depth > MAX_DEPTH) {
            throw new Error('the schema nests too deeply');
        }
        if (field.type === StoredType.Union) {
            return this.unionSpan(field, offset, depth);
        }
        if (field.type === StoredType.Struct) {
            const fixed = this.fixedSize(field.subType);
            if (fixed !== null) {
                const bytes = fixed * this.count(field);
                this.check(offset, bytes, field.name);
                return bytes;
            }
            let at = offset;
            for (let i = 0, count = this.count(field); i < count; i++) {
                at += this.structSpan(field.subType, at, depth + 1);
            }
            return at - offset;
        }
        const bytes = this.count(field) * this.elemBytes(field);
        this.check(offset, bytes, field.name);
        return bytes;
    }

    private unionSpan(field: FieldDef, offset: number, depth: number): number {
        this.check(offset, 1, field.name);
        const code = this.data[offset];
        if (code === 0) {
            return 1;
        }
        if (code > field.members.length) {
            throw new RangeError(`${field.name}: union member out of range`);
        }
        const member = field.members[code - 1];
        if (member.subType === '') {
            this.check(offset + 1, member.rawSize, field.name);
            return 1 + member.rawSize;
        }
        let at = offset + 1 + this.structSpan(member.subType, offset + 1, depth + 1);
        this.check(at, 2, field.name);
        const tail = this.view.getUint16(at, true);
        at += 2;
        if (tail > 0) {
            this.check(at, 2 + tail, field.name);
            at += 2 + tail;
        }
        return at - offset;
    }

    private check(offset: number, bytes: number, what: string): void {
        if (offset + bytes > this.data.length) {
            throw new RangeError(`the record ends inside ${what}`);
        }
    }

    // ---- locating nodes --------------------------------------------------------------------------------

    private fieldOffsets(def: StructDef, offset: number): number[] {
        const key = `${def.name}@${offset}`;
        const cached = this.offsetCache.get(key);
        if (cached) {
            return cached;
        }
        const offsets: number[] = [];
        let at = offset;
        for (const field of def.fields) {
            offsets.push(at);
            at += this.fieldSpan(field, at, 0);
        }
        this.offsetCache.set(key, offsets);
        return offsets;
    }

    private elementOffsets(field: FieldDef, offset: number): number[] {
        const key = `${field.name}@${offset}`;
        const cached = this.elementCache.get(key);
        if (cached) {
            return cached;
        }
        const offsets: number[] = [];
        let at = offset;
        for (let i = 0, count = this.count(field); i < count; i++) {
            offsets.push(at);
            at += this.structSpan(field.subType, at, 0);
        }
        this.elementCache.set(key, offsets);
        return offsets;
    }

    private elementOffset(field: FieldDef, offset: number, index: number): number {
        const fixed = this.fixedSize(field.subType);
        if (fixed !== null) {
            return offset + index * fixed;
        }
        return this.elementOffsets(field, offset)[index];
    }

    private contextForField(field: FieldDef, offset: number): Ctx | undefined {
        if (field.type === StoredType.Union) {
            return { kind: 'union', field, offset };
        }
        if (field.type === StoredType.Struct && field.dims.length === 0) {
            return { kind: 'struct', def: this.struct(field.subType), offset };
        }
        const isLeaf = field.dims.length === 0 || (field.type === StoredType.Str && field.dims.length === 1);
        if (isLeaf) {
            return undefined;
        }
        return { kind: 'array', field, offset, count: this.count(field) };
    }

    private unionMember(ctx: UnionCtx): { name: string; struct?: StructDef; rawSize: number; offset: number } | undefined {
        const code = this.data[ctx.offset];
        if (code === 0 || code > ctx.field.members.length) {
            return undefined;
        }
        const member = ctx.field.members[code - 1];
        return {
            name: member.name,
            struct: member.subType === '' ? undefined : this.struct(member.subType),
            rawSize: member.rawSize,
            offset: ctx.offset + 1,
        };
    }

    private resolve(path: PathSeg[]): Ctx {
        let ctx: Ctx = { kind: 'struct', def: this.struct(this.rootName), offset: 0 };
        for (const segment of path) {
            ctx = this.step(ctx, segment);
        }
        return ctx;
    }

    private step(ctx: Ctx, segment: PathSeg): Ctx {
        if (ctx.kind === 'struct') {
            const index = ctx.def.fields.findIndex(field => field.name === segment);
            if (index < 0) {
                throw new Error(`${ctx.def.name} has no field ${String(segment)}`);
            }
            const next = this.contextForField(ctx.def.fields[index], this.fieldOffsets(ctx.def, ctx.offset)[index]);
            if (!next) {
                throw new Error(`${String(segment)} has no children`);
            }
            return next;
        }
        if (ctx.kind === 'array') {
            if (typeof segment !== 'number' || segment < 0 || segment >= ctx.count || ctx.field.type !== StoredType.Struct) {
                throw new Error('not an element with children');
            }
            return { kind: 'struct', def: this.struct(ctx.field.subType), offset: this.elementOffset(ctx.field, ctx.offset, segment) };
        }
        const member = this.unionMember(ctx);
        if (segment !== '\0member' || !member?.struct) {
            throw new Error('the union has no members with children');
        }
        return { kind: 'struct', def: member.struct, offset: member.offset };
    }

    // ---- nodes -----------------------------------------------------------------------------------------

    private typeLabel(field: FieldDef): string {
        if (field.type === StoredType.Str) {
            const rows = field.dims.slice(0, -1);
            return `char[${this.elemBytes(field)}]${rows.map(dim => `[${dim}]`).join('')}`;
        }
        const base = field.type === StoredType.Struct ? field.subType : TYPE_NAMES[field.type];
        return base + field.dims.map(dim => `[${dim}]`).join('');
    }

    private fieldNode(ctx: StructCtx, path: PathSeg[], index: number, offset: number): TreeNode {
        const field = ctx.def.fields[index];
        const base = { path: [...path, field.name], name: field.name, type: this.typeLabel(field) };
        if (field.type === StoredType.Union) {
            return this.unionNode(base, { kind: 'union', field, offset });
        }
        const next = this.contextForField(field, offset);
        if (next?.kind === 'struct') {
            return { ...base, kind: 'struct', childCount: next.def.fields.length };
        }
        if (next?.kind === 'array') {
            return { ...base, kind: 'array', childCount: next.count };
        }
        if (field.type === StoredType.Str) {
            return { ...base, kind: 'string', value: this.stringValue(offset, this.elemBytes(field)) };
        }
        const raw = this.readScalar(field.type, offset);
        const node: TreeNode = { ...base, kind: 'scalar', value: this.formatScalar(field.type, raw) };
        if (this.resolver && typeof raw === 'number') {
            const sibling = (name: string): number | undefined => {
                const at = ctx.def.fields.findIndex(candidate => candidate.name === name);
                if (at < 0 || ctx.def.fields[at].dims.length > 0 || TYPE_SIZE[ctx.def.fields[at].type] === 0) {
                    return undefined;
                }
                const value = this.readScalar(ctx.def.fields[at].type, this.fieldOffsets(ctx.def, ctx.offset)[at]);
                return typeof value === 'number' ? value : undefined;
            };
            node.note = this.resolver(ctx.def.name, field.name, raw, sibling);
        }
        return node;
    }

    private unionNode(base: { path: PathSeg[]; name: string; type: string }, ctx: UnionCtx): TreeNode {
        const member = this.unionMember(ctx);
        if (!member) {
            return { ...base, kind: 'union', value: '(none)', childCount: 0 };
        }
        if (member.struct) {
            return { ...base, kind: 'union', value: member.name, childCount: member.struct.fields.length };
        }
        const preview = Array.from(this.data.subarray(member.offset, member.offset + Math.min(member.rawSize, RAW_PREVIEW)))
            .map(byte => byte.toString(16).padStart(2, '0')).join(' ');
        const more = member.rawSize > RAW_PREVIEW ? ' ...' : '';
        return { ...base, kind: 'raw', value: `${member.name}: ${member.rawSize} bytes ${preview}${more}`, childCount: 0 };
    }

    private arrayChildren(ctx: ArrayCtx, path: PathSeg[], start: number, limit: number): Children {
        const nodes: TreeNode[] = [];
        const end = Math.min(ctx.count, start + limit);
        const field = ctx.field;
        for (let i = start; i < end; i++) {
            const base = { path: [...path, i], name: `[${i}]` };
            if (field.type === StoredType.Struct) {
                const def = this.struct(field.subType);
                nodes.push({ ...base, type: def.name, kind: 'struct', childCount: def.fields.length });
            } else if (field.type === StoredType.Str) {
                const capacity = this.elemBytes(field);
                nodes.push({ ...base, type: `char[${capacity}]`, kind: 'string', value: this.stringValue(ctx.offset + i * capacity, capacity) });
            } else {
                const size = TYPE_SIZE[field.type];
                const raw = this.readScalar(field.type, ctx.offset + i * size);
                nodes.push({ ...base, type: TYPE_NAMES[field.type], kind: 'scalar', value: this.formatScalar(field.type, raw) });
            }
        }
        return { nodes, total: ctx.count };
    }

    private stringValue(offset: number, capacity: number): string {
        const text = cString(this.data.subarray(offset, offset + capacity));
        const shown = text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text;
        return JSON.stringify(shown);
    }

    private readScalar(type: number, offset: number): number | bigint {
        switch (type) {
            case StoredType.U8: case StoredType.Bool8: return this.view.getUint8(offset);
            case StoredType.I8: return this.view.getInt8(offset);
            case StoredType.U16: return this.view.getUint16(offset, true);
            case StoredType.I16: return this.view.getInt16(offset, true);
            case StoredType.U32: return this.view.getUint32(offset, true);
            case StoredType.I32: return this.view.getInt32(offset, true);
            case StoredType.U64: return this.view.getBigUint64(offset, true);
            case StoredType.I64: return this.view.getBigInt64(offset, true);
            case StoredType.F32: return this.view.getFloat32(offset, true);
            case StoredType.F64: return this.view.getFloat64(offset, true);
            default: throw new Error(`type ${type} is not a number`);
        }
    }

    private formatScalar(type: number, value: number | bigint): string {
        if (type === StoredType.Bool8 && (value === 0 || value === 1)) {
            return value === 1 ? 'true' : 'false';
        }
        if (type === StoredType.F32) {
            return String(Number(Number(value).toPrecision(7)));
        }
        return String(value);
    }
}
```

How it reads, for the person maintaining it:
- A record is its fields in schema order. `structSpan` adds up field sizes without caching; `fieldOffsets` and `elementOffsets` cache offsets only for nodes the viewer opens.
- A struct with no union inside has a fixed size (`fixedSize`), so an array element's offset is a multiplication. An array of structs that contain unions is indexed once by walking it.
- Multi-dimensional arrays are flattened (last dimension fastest) and shown as one list of `[i]`.
- A string field's last dimension is its capacity; the dimensions before it are an array of strings.

- [ ] **Step 6: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 33`, `pass 33`, `fail 0`. The "each record chunk is used up exactly" test is the important one: the 18,580,778-byte game state must be consumed to its last byte. It takes well under a second.

- [ ] **Step 7: Lint and commit**

```bash
npm run lint
git add src/kfxs/schema.ts src/kfxs/record.ts src/test/kfxs/helpers.ts src/test/kfxs/record.test.ts src/test/kfxs/synthetic.test.ts
git commit -m "feat(save viewer): decode records from the schema stored in the file"
```

---

### Task 4: Chunk parsers

**Files:**
- Create: `src/kfxs/chunks.ts`, `src/test/kfxs/chunks.test.ts`

**Interfaces:**
- Consumes: `ByteReader`, `cString` (bytes); `RecordReader` (record); `Schema`, `StoredType`, `TYPE_NAMES`, `TYPE_SIZE` (schema).
- Produces: `CHUNK_STRUCT` (`META` to `CatalogueEntry`, `GAME` to `Game`, `ILVL` to `IntralevelData`, `PHDR` to `PacketSaveHead`), `recordStructFor(kind, schema)`, `parseNames(data): NameTable[]` (`{ domain, names }`), `parseConfigOverlay(data): ConfigEntry[]` (`{ path, type, value }`), `splitRecords(schema, data, struct): RecordSet` (`{ struct, spans: { offset, length }[] }`), `recordString(...)`.
- Formats: `NAMS` is `u16 table count`, then per table `u16 domain`, `u32 count`, `count` strings. `CONF` is `u32 entry count`, then per entry a string path, a `u8` stored type, and the value (a string for `STR`, otherwise the type's bytes).

- [ ] **Step 1: Write the tests**

`src/test/kfxs/chunks.test.ts`:

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseConfigOverlay, parseNames, recordStructFor, splitRecords } from '../../kfxs/chunks';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { RecordReader } from '../../kfxs/record';
import { parseSchema } from '../../kfxs/schema';
import { fixture } from './helpers';

function chunkOf(name: string, id: string): Uint8Array {
    const file = fixture(name);
    const info = parseContainer(file).chunks.find(candidate => candidate.id === id);
    const data = info ? unpackChunk(file, info).data : undefined;
    assert.ok(data, `${name} ${id}`);
    return data;
}

test('the name tables list every config table with its code names', () => {
    const tables = parseNames(chunkOf('save-heroes-journey.sav', 'NAMS'));
    assert.equal(tables.length, 12);
    assert.deepEqual(tables.map(table => table.domain), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.deepEqual(tables[0].names.slice(0, 4), ['NOCREATURE', 'WIZARD', 'BARBARIAN', 'ARCHER']);
});

test('damaged name tables are refused', () => {
    const names = chunkOf('save-heroes-journey.sav', 'NAMS');
    assert.throws(() => parseNames(names.subarray(0, 100)));
    assert.throws(() => parseNames(Uint8Array.of(1, 0, 1, 0, 0xff, 0xff, 0xff, 0xff)));
});

test('the config overlay lists what the level changed', () => {
    const entries = parseConfigOverlay(chunkOf('save-heroes-journey.sav', 'CONF'));
    assert.equal(entries.length, 652);
    assert.deepEqual(entries[0], { path: 'column_conf.cols[0].use', type: 'I16', value: '2700' });
});

test('a damaged config overlay is refused', () => {
    const conf = chunkOf('save-heroes-journey.sav', 'CONF');
    assert.throws(() => parseConfigOverlay(conf.subarray(0, 200)));
    assert.throws(() => parseConfigOverlay(Uint8Array.of(1, 0, 0, 0, 1, 0, 0x61, 99, 0)));
});

test('high scores are records back to back, with no count', () => {
    const schema = parseSchema(chunkOf('highscores.dat', 'SCHM')).schema;
    assert.ok(schema);
    assert.equal(recordStructFor('HSCR', schema), 'HighScore');
    const records = chunkOf('highscores.dat', 'RECS');
    const set = splitRecords(schema, records, 'HighScore');
    assert.equal(set.spans.length, 9999);
    assert.equal(set.spans[0].length, 72);
    const first = new RecordReader(schema, records.subarray(0, 72), 'HighScore').children([], 0, 10).nodes;
    assert.deepEqual(first.map(node => [node.name, node.value]), [['score', '1000'], ['name', '"Bullfrog"'], ['lvnum', '10']]);
});

test('the continue link holds the name of the save it points at', () => {
    const schema = parseSchema(chunkOf('continue-link.sav', 'SCHM')).schema;
    assert.ok(schema);
    assert.equal(recordStructFor('CONT', schema), 'ContinueData');
    const records = chunkOf('continue-link.sav', 'RECS');
    assert.equal(splitRecords(schema, records, 'ContinueData').spans.length, 1);
    const link = new RecordReader(schema, records, 'ContinueData').children([], 0, 10).nodes[0];
    assert.equal(link.name, 'link_fname');
    assert.equal(link.value, '"fx1g0000.sav"');
});

test('records cut short are refused', () => {
    const schema = parseSchema(chunkOf('highscores.dat', 'SCHM')).schema;
    assert.ok(schema);
    assert.throws(() => splitRecords(schema, chunkOf('highscores.dat', 'RECS').subarray(0, 100), 'HighScore'), RangeError);
});

test('an unknown record file kind has no record struct', () => {
    const schema = parseSchema(chunkOf('highscores.dat', 'SCHM')).schema;
    assert.ok(schema);
    assert.equal(recordStructFor('SAVE', schema), undefined);
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/chunks'`.

- [ ] **Step 3: Write the parsers**

`src/kfxs/chunks.ts`:

```ts
import { ByteReader, cString } from './bytes';
import { RecordReader } from './record';
import type { Schema } from './schema';
import { StoredType, TYPE_NAMES, TYPE_SIZE } from './schema';

/** The struct each single-record chunk holds. The file does not say; it is fixed by the format. */
export const CHUNK_STRUCT: Readonly<Record<string, string>> = {
    META: 'CatalogueEntry',
    GAME: 'Game',
    ILVL: 'IntralevelData',
    PHDR: 'PacketSaveHead',
};

/** The struct a records chunk (RECS) holds, by file kind. */
export function recordStructFor(kind: string, schema: Schema): string | undefined {
    switch (kind) {
        case 'HSCR': return 'HighScore';
        case 'NCFG': return 'ConfigInfo';
        case 'CONT': return schema.structs.has('ContinueData') ? 'ContinueData' : 'IntralevelData';
        default: return undefined;
    }
}

export interface NameTable {
    domain: number;
    names: string[];
}

/** NAMS: u16 table count, then per table u16 domain id, u32 count, and count strings. */
export function parseNames(data: Uint8Array): NameTable[] {
    const reader = new ByteReader(data);
    const tables: NameTable[] = [];
    const tableCount = reader.u16();
    for (let i = 0; i < tableCount; i++) {
        const domain = reader.u16();
        const count = reader.u32();
        if (count > reader.left() / 2) {
            throw new RangeError('the name table is damaged');
        }
        const names: string[] = [];
        for (let n = 0; n < count; n++) {
            names.push(reader.str());
        }
        tables.push({ domain, names });
    }
    return tables;
}

export interface ConfigEntry {
    path: string;
    type: string;
    value: string;
}

/** CONF: u32 entry count, then per entry a string path, u8 stored type, and the value (a string, or the type's bytes). */
export function parseConfigOverlay(data: Uint8Array): ConfigEntry[] {
    const reader = new ByteReader(data);
    const count = reader.u32();
    const entries: ConfigEntry[] = [];
    for (let i = 0; i < count; i++) {
        const path = reader.str('a config path');
        const type = reader.u8();
        if (type === StoredType.Str) {
            entries.push({ path, type: 'STR', value: JSON.stringify(reader.str()) });
            continue;
        }
        const size = TYPE_SIZE[type];
        if (type < StoredType.U8 || type > StoredType.Bool8 || size === 0) {
            throw new RangeError(`${path}: type ${type} is not a plain value`);
        }
        const bytes = reader.take(size, path);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        entries.push({ path, type: TYPE_NAMES[type], value: String(readNumber(view, type)) });
    }
    if (reader.left() !== 0) {
        throw new RangeError('the config overlay has extra bytes at its end');
    }
    return entries;
}

function readNumber(view: DataView, type: number): number | bigint | boolean {
    switch (type) {
        case StoredType.U8: return view.getUint8(0);
        case StoredType.I8: return view.getInt8(0);
        case StoredType.U16: return view.getUint16(0, true);
        case StoredType.I16: return view.getInt16(0, true);
        case StoredType.U32: return view.getUint32(0, true);
        case StoredType.I32: return view.getInt32(0, true);
        case StoredType.U64: return view.getBigUint64(0, true);
        case StoredType.I64: return view.getBigInt64(0, true);
        case StoredType.F32: return Number(view.getFloat32(0, true).toPrecision(7));
        case StoredType.F64: return view.getFloat64(0, true);
        default: return view.getUint8(0) !== 0;
    }
}

export interface RecordSet {
    struct: string;
    /** Where each record starts in the chunk, and how long it is. */
    spans: { offset: number; length: number }[];
}

/** RECS: records of one struct back to back until the chunk ends; no count is stored. */
export function splitRecords(schema: Schema, data: Uint8Array, struct: string): RecordSet {
    const spans: { offset: number; length: number }[] = [];
    let pos = 0;
    while (pos < data.length) {
        const length = new RecordReader(schema, data.subarray(pos), struct).size();
        if (length === 0) {
            throw new RangeError('a record is empty');
        }
        spans.push({ offset: pos, length });
        pos += length;
    }
    return { struct, spans };
}

/** The text of one char-array field of a record, for the overview. */
export function recordString(schema: Schema, data: Uint8Array, struct: string, field: string): string | undefined {
    const node = new RecordReader(schema, data, struct).children([], 0, 1000).nodes.find(n => n.name === field);
    return node?.value === undefined ? undefined : cString(new TextEncoder().encode(JSON.parse(node.value)));
}
```

- [ ] **Step 4: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 41`, `pass 41`, `fail 0`.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add src/kfxs/chunks.ts src/test/kfxs/chunks.test.ts
git commit -m "feat(save viewer): parse names, config overlay and record chunks"
```

---

### Task 5: Config name resolver

**Files:**
- Create: `src/kfxs/names.ts`, `src/test/kfxs/names.test.ts`

**Interfaces:**
- Consumes: `NameTable` (chunks), `NameResolver` (record).
- Produces: `NameDomain` (`CreatureModel` 1 ... `Instance` 12), `DOMAIN_LABELS`, `makeNameResolver(tables): NameResolver`.
- The file's schema does not say which fields are config indices; `TAGGED_FIELDS` is copied from the game's `name_domain` entries in `src/kfx/save/core/schema/*.c`. `Thing.model` and `Dungeon.manufacture_kind` depend on a sibling field (`class_id`, `manufacture_class`) holding a game `ThingClassIndex`.

- [ ] **Step 1: Write the tests**

`src/test/kfxs/names.test.ts`:

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseNames } from '../../kfxs/chunks';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { makeNameResolver, NameDomain } from '../../kfxs/names';
import { fixture } from './helpers';

const tables = [
    { domain: NameDomain.CreatureModel, names: ['NOCREATURE', 'WIZARD', 'BARBARIAN'] },
    { domain: NameDomain.Trap, names: ['NONE', 'BOULDER'] },
    { domain: NameDomain.Spell, names: ['NONE', 'FIREBALL'] },
];
const resolve = makeNameResolver(tables);
const noSibling = (): number | undefined => undefined;

test('a field tagged with one table is named from it', () => {
    assert.equal(resolve('CastedSpellData', 'spkind', 1, noSibling), 'FIREBALL');
    assert.equal(resolve('CreatureControl', 'summon_spl_idx', 1, noSibling), 'FIREBALL');
});

test('a value outside the table has no name', () => {
    assert.equal(resolve('CastedSpellData', 'spkind', 7, noSibling), undefined);
    assert.equal(resolve('CastedSpellData', 'spkind', -1, noSibling), undefined);
});

test('a field that is not tagged has no name', () => {
    assert.equal(resolve('Thing', 'health', 1, noSibling), undefined);
});

test('Thing.model is named from the table its class says', () => {
    assert.equal(resolve('Thing', 'model', 2, name => (name === 'class_id' ? 5 : undefined)), 'BARBARIAN');
    assert.equal(resolve('Thing', 'model', 1, name => (name === 'class_id' ? 8 : undefined)), 'BOULDER');
    assert.equal(resolve('Thing', 'model', 1, name => (name === 'class_id' ? 12 : undefined)), undefined);
    assert.equal(resolve('Thing', 'model', 1, noSibling), undefined);
});

test('Dungeon.manufacture_kind is named from the table its class says', () => {
    assert.equal(resolve('Dungeon', 'manufacture_kind', 1, name => (name === 'manufacture_class' ? 8 : undefined)), 'BOULDER');
    assert.equal(resolve('Dungeon', 'manufacture_kind', 1, name => (name === 'manufacture_class' ? 5 : undefined)), undefined);
});

test('the domains in a real file are the ones the extension knows', () => {
    const file = fixture('save-heroes-journey.sav');
    const info = parseContainer(file).chunks.find(chunk => chunk.id === 'NAMS');
    assert.ok(info);
    const data = unpackChunk(file, info).data;
    assert.ok(data);
    const known = new Set<number>(Object.values(NameDomain));
    for (const table of parseNames(data)) {
        assert.ok(known.has(table.domain), `domain ${table.domain}`);
    }
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/names'`.

- [ ] **Step 3: Write the resolver**

`src/kfxs/names.ts`:

```ts
import type { NameTable } from './chunks';
import type { NameResolver } from './record';

/** The config tables a NAMS chunk holds names for. The numbers are the game's SaveNameDomain values. */
export const NameDomain = {
    CreatureModel: 1,
    RoomKind: 2,
    Trap: 3,
    Door: 4,
    Object: 5,
    Spell: 6,
    Power: 7,
    Shot: 8,
    Effect: 9,
    EffectElement: 10,
    EffectGenerator: 11,
    Instance: 12,
} as const;

export const DOMAIN_LABELS: Readonly<Record<number, string>> = {
    1: 'Creature models',
    2: 'Room kinds',
    3: 'Traps',
    4: 'Doors',
    5: 'Objects',
    6: 'Spells',
    7: 'Powers',
    8: 'Shots',
    9: 'Effects',
    10: 'Effect elements',
    11: 'Effect generators',
    12: 'Instances',
};

/** Fields that are an index into one config table. The file's schema does not say; this is copied from the game's
 *  field tables (the name_domain entries in src/kfx/save/core/schema). */
const TAGGED_FIELDS: Readonly<Record<string, number>> = {
    'UserState.chosen_power_kind': NameDomain.Power,
    'CastedSpellData.spkind': NameDomain.Spell,
    'CreatureControl.instance_id': NameDomain.Instance,
    'CreatureControl.active_instance_id': NameDomain.Instance,
    'CreatureControl.summon_spl_idx': NameDomain.Spell,
    'CreatureControl.active_disease_spell': NameDomain.Spell,
    'CreatureControl.active_teleport_spell': NameDomain.Spell,
    'CreatureControl.active_timebomb_spell': NameDomain.Spell,
    'Room.kind': NameDomain.RoomKind,
};

/** ThingClass values (the game's ThingClassIndex) to the table Thing.model indexes. */
const THING_MODEL_DOMAIN: Readonly<Record<number, number>> = {
    1: NameDomain.Object,
    2: NameDomain.Shot,
    3: NameDomain.EffectElement,
    4: NameDomain.CreatureModel,
    5: NameDomain.CreatureModel,
    6: NameDomain.Effect,
    7: NameDomain.EffectGenerator,
    8: NameDomain.Trap,
    9: NameDomain.Door,
};

/** The manufacture class (a ThingClassIndex) to the table Dungeon.manufacture_kind indexes. */
const MANUFACTURE_DOMAIN: Readonly<Record<number, number>> = {
    8: NameDomain.Trap,
    9: NameDomain.Door,
};

export function makeNameResolver(tables: NameTable[]): NameResolver {
    const byDomain = new Map<number, string[]>();
    for (const table of tables) {
        byDomain.set(table.domain, table.names);
    }
    return (structName, fieldName, value, sibling) => {
        const key = `${structName}.${fieldName}`;
        let domain: number | undefined = TAGGED_FIELDS[key];
        if (key === 'Thing.model') {
            domain = THING_MODEL_DOMAIN[sibling('class_id') ?? -1];
        } else if (key === 'Dungeon.manufacture_kind') {
            domain = MANUFACTURE_DOMAIN[sibling('manufacture_class') ?? -1];
        }
        const names = domain === undefined ? undefined : byDomain.get(domain);
        const name = names?.[value];
        return name ? name : undefined;
    };
}
```

- [ ] **Step 4: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 47`, `pass 47`, `fail 0`.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add src/kfxs/names.ts src/test/kfxs/names.test.ts
git commit -m "feat(save viewer): show config names beside index fields"
```

---

### Task 6: Old-format saves

**Files:**
- Create: `src/kfxs/legacy.ts`, `src/test/kfxs/legacy.test.ts`

**Interfaces:**
- Produces: `parseLegacySave(file): LegacyInfo | undefined` (`textname`, `levelNumber`, `campaignName`, `campaignFname`, `playerName`, `version`). It returns undefined unless the file starts with a chunk header whose length is 412 and id is `INFO`.

- [ ] **Step 1: Write the tests**

`src/test/kfxs/legacy.test.ts`:

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseLegacySave } from '../../kfxs/legacy';
import { fixture } from './helpers';

test('a legacy save gives its catalogue entry', () => {
    assert.deepEqual(parseLegacySave(fixture('legacy-info-only.sav')), {
        textname: 'saph1',
        levelNumber: 2,
        campaignName: 'Sapphire Realms',
        campaignFname: 'sapphire_realms.cfg',
        playerName: '',
        version: '1.3.2.0',
    });
});

test('only a legacy save is read as one', () => {
    assert.equal(parseLegacySave(fixture('save-heroes-journey.sav')), undefined);
    assert.equal(parseLegacySave(new TextEncoder().encode('this is not a save, just some text. '.repeat(40))), undefined);
    assert.equal(parseLegacySave(fixture('legacy-info-only.sav').subarray(0, 300)), undefined);
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/legacy'`.

- [ ] **Step 3: Write the reader**

`src/kfxs/legacy.ts`:

```ts
import { cString, latin1 } from './bytes';

/** What the catalogue entry of a save made before the KFXS format holds. */
export interface LegacyInfo {
    textname: string;
    levelNumber: number;
    campaignName: string;
    campaignFname: string;
    playerName: string;
    version: string;
}

// An old save starts with a chunk header (u32 length, u32 id "INFO", u32 version) and then the packed
// CatalogueEntry: u16 flags, char[30] name, i32 level, char[160] campaign, char[144] campaign file,
// char[64] player, four u16 version numbers.
const ENTRY_SIZE = 412;
const HEADER_SIZE = 12;

export function parseLegacySave(file: Uint8Array): LegacyInfo | undefined {
    if (file.length < HEADER_SIZE + ENTRY_SIZE) {
        return undefined;
    }
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    if (view.getUint32(0, true) !== ENTRY_SIZE || latin1(file.subarray(4, 8)) !== 'INFO') {
        return undefined;
    }
    const entry = file.subarray(HEADER_SIZE, HEADER_SIZE + ENTRY_SIZE);
    const at = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
    return {
        textname: cString(entry.subarray(2, 32)),
        levelNumber: at.getInt32(32, true),
        campaignName: cString(entry.subarray(36, 196)),
        campaignFname: cString(entry.subarray(196, 340)),
        playerName: cString(entry.subarray(340, 404)),
        version: [404, 406, 408, 410].map(offset => at.getUint16(offset, true)).join('.'),
    };
}
```

- [ ] **Step 4: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 49`, `pass 49`, `fail 0`.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add src/kfxs/legacy.ts src/test/kfxs/legacy.test.ts
git commit -m "feat(save viewer): read the catalogue entry of an old-format save"
```

---

### Task 7: View model

**Files:**
- Create: `src/kfxs/model.ts`, `src/test/kfxs/model.test.ts`

**Interfaces:**
- Consumes everything above.
- Produces: `class SaveDocumentModel(fileName, file)` with `view: ViewModel` and `children(treeId, path, start, limit): Children` (never throws; at most `MAX_PAGE` nodes; a negative start is 0); `MAX_PAGE` (1000), `MAX_RECORD_ROWS` (200); types `ViewModel`, `ChunkRow`, `TreeRoot`, `RecordTable`, `NameSection`, `LuaInfo`, `SchemaStruct`, `MetaRow`.
- `ViewModel.kind` is `'kfxs'`, `'legacy'` or `'unknown'`. A damaged chunk gives a `ChunkRow.problem` and leaves out whatever depended on it; the rest of the file is still described.

- [ ] **Step 1: Write the tests**

`src/test/kfxs/model.test.ts`:

```ts
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseContainer } from '../../kfxs/container';
import { MAX_PAGE, MAX_RECORD_ROWS, SaveDocumentModel } from '../../kfxs/model';
import { fixture, withByte } from './helpers';

test('a save is described for the viewer', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    const view = model.view;
    assert.equal(view.kind, 'kfxs');
    assert.deepEqual(view.problems, []);
    assert.deepEqual(view.header, { major: 1, minor: 0, kind: 'SAVE' });
    assert.equal(view.fileSize, 329912);
    assert.deepEqual(view.chunks.map(chunk => [chunk.id, chunk.problem]), [
        ['META', undefined], ['SCHM', undefined], ['NAMS', undefined], ['CONF', undefined],
        ['GAME', undefined], ['ILVL', undefined], ['LUA ', undefined],
    ]);
    assert.equal(view.chunks[4].flags, 'zlib, required, raw bytes');
    assert.deepEqual(view.meta, [
        { label: 'Flags', value: '1' },
        { label: 'Save name', value: 'herojourney' },
        { label: 'Level', value: '1' },
        { label: 'Campaign', value: "Heroes' Journey" },
        { label: 'Campaign file', value: 'campgns/heroes_journey.cfg' },
        { label: 'Player', value: '' },
        { label: 'Game version', value: '1.4.0.0' },
    ]);
    assert.deepEqual(view.trees.map(tree => [tree.id, tree.label]), [['GAME', 'Game state'], ['ILVL', 'Campaign progress']]);
    assert.equal(view.names?.length, 12);
    assert.equal(view.names?.[0].label, 'Creature models');
    assert.equal(view.config?.length, 652);
    assert.equal(view.lua?.size, 21207);
    assert.ok(view.lua?.strings.some(text => text.includes('DefaultRoamingEnemy')));
    assert.equal(view.schema?.length, 101);
    assert.ok(view.schema?.find(struct => struct.name === 'CatalogueEntry')?.fields.includes('level_num: I32'));
});

test('tree nodes are read on request', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    const top = model.children('GAME', [], 0, 5);
    assert.equal(top.nodes[0].name, 'continue_level_number');
    assert.equal(top.total, 134);
    assert.equal(model.children('NOSUCH', [], 0, 5).total, 0);
    assert.equal(model.children('GAME', ['no_such_field'], 0, 5).total, 0);
});

test('high scores are a table', () => {
    const view = new SaveDocumentModel('scr_dkpr.dat', fixture('highscores.dat')).view;
    assert.equal(view.kind, 'kfxs');
    assert.equal(view.header?.kind, 'HSCR');
    assert.equal(view.records?.struct, 'HighScore');
    assert.equal(view.records?.total, 9999);
    assert.equal(view.records?.rows.length, MAX_RECORD_ROWS);
    assert.deepEqual(view.records?.columns, ['score', 'name', 'lvnum']);
    assert.deepEqual(view.records?.rows[0], ['1000', 'Bullfrog', '10']);
    assert.equal(view.trees.length, 0);
});

test('the continue link is a table of one', () => {
    const view = new SaveDocumentModel('fx1lastf.sav', fixture('continue-link.sav')).view;
    assert.equal(view.records?.struct, 'ContinueData');
    assert.deepEqual(view.records?.rows, [['fx1g0000.sav']]);
});

test('a legacy save gets the legacy panel', () => {
    const view = new SaveDocumentModel('fx1g0001.sav', fixture('legacy-info-only.sav')).view;
    assert.equal(view.kind, 'legacy');
    assert.equal(view.legacy?.campaignName, 'Sapphire Realms');
    assert.equal(view.chunks.length, 0);
});

test('a file that is not a save is said not to be', () => {
    const view = new SaveDocumentModel('notes.sav', new TextEncoder().encode('just some text')).view;
    assert.equal(view.kind, 'unknown');
    assert.deepEqual(view.problems, ['This is not a KeeperFX save in the KFXS format. It may be older, or not a save at all.']);
});

test('damage to one chunk leaves the rest of the save viewable', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const damaged = withByte(file, game.bodyOffset + 100, file[game.bodyOffset + 100] ^ 0xff);
    const view = new SaveDocumentModel('damaged.sav', damaged).view;
    assert.notEqual(view.chunks.find(chunk => chunk.id === 'GAME')?.problem, undefined);
    assert.deepEqual(view.trees.map(tree => tree.id), ['ILVL']);
    assert.equal(view.meta.find(row => row.label === 'Level')?.value, '1');
    assert.equal(view.config?.length, 652);
});

test('a truncated save opens with what is there', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const view = new SaveDocumentModel('cut.sav', file.subarray(0, game.bodyOffset + 1000)).view;
    assert.ok(view.problems.some(problem => problem.includes('ends')) || view.chunks.some(chunk => chunk.problem));
    assert.equal(view.meta.find(row => row.label === 'Campaign')?.value, "Heroes' Journey");
    assert.equal(view.trees.length, 0);
});

test('damage to the schema leaves the chunks listed and no trees', () => {
    const file = fixture('save-heroes-journey.sav');
    const schm = parseContainer(file).chunks.find(chunk => chunk.id === 'SCHM');
    assert.ok(schm);
    const damaged = withByte(file, schm.bodyOffset + 50, file[schm.bodyOffset + 50] ^ 0xff);
    const view = new SaveDocumentModel('badschema.sav', damaged).view;
    assert.equal(view.trees.length, 0);
    assert.equal(view.chunks.length, 7);
    assert.equal(view.names?.length, 12);
});

test('creatures in a real save are shown with their model name', () => {
    const model = new SaveDocumentModel('save-heroes-journey.sav', fixture('save-heroes-journey.sav'));
    let named: string | undefined;
    for (let index = 0; index < 4000 && !named; index++) {
        const nodes = model.children('GAME', ['things_data', index], 0, 100).nodes;
        if (nodes.find(node => node.name === 'class_id')?.value === '5') {
            named = nodes.find(node => node.name === 'model')?.note;
        }
    }
    assert.ok(named, 'a creature model name');
    assert.match(named, /^[A-Z_0-9]+$/);
});

test('an empty file is not a save', () => {
    const view = new SaveDocumentModel('empty.sav', new Uint8Array(0)).view;
    assert.equal(view.kind, 'unknown');
    assert.equal(view.fileSize, 0);
});

test('a request for children is limited to a page, and a negative start is the first', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    assert.equal(model.children('GAME', ['things_data'], 0, 1_000_000_000).nodes.length, MAX_PAGE);
    assert.equal(model.children('GAME', ['things_data'], -5, 2).nodes[0].name, '[0]');
    assert.equal(model.children('GAME', ['things_data'], 0, -1).nodes.length, 0);
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm run test:kfxs`
Expected: FAIL at the compile step: `Cannot find module '../../kfxs/model'`.

- [ ] **Step 3: Write the model**

`src/kfxs/model.ts`:

```ts
import { ChunkFlag, hasMagic, parseContainer, unpackChunk } from './container';
import type { ChunkInfo, FileHeader } from './container';
import { CHUNK_STRUCT, parseConfigOverlay, parseNames, recordStructFor, splitRecords } from './chunks';
import type { ConfigEntry } from './chunks';
import { parseLegacySave } from './legacy';
import type { LegacyInfo } from './legacy';
import { DOMAIN_LABELS, makeNameResolver } from './names';
import { RecordReader } from './record';
import type { Children, NameResolver, PathSeg, TreeNode } from './record';
import { parseSchema, StoredType, TYPE_NAMES } from './schema';
import type { Schema } from './schema';

export interface ChunkRow {
    id: string;
    flags: string;
    storedLen: number;
    rawLen: number;
    problem?: string;
}

export interface TreeRoot {
    id: string;
    label: string;
    root: TreeNode;
}

export interface RecordTable {
    struct: string;
    columns: string[];
    rows: string[][];
    /** The number of records in the file; rows holds the first ones. */
    total: number;
}

export interface NameSection {
    domain: number;
    label: string;
    names: string[];
}

export interface LuaInfo {
    size: number;
    hex: string;
    strings: string[];
}

export interface SchemaStruct {
    name: string;
    fields: string[];
}

export interface MetaRow {
    label: string;
    value: string;
}

/** Everything the viewer shows, apart from the tree nodes it asks for as it expands them. */
export interface ViewModel {
    fileName: string;
    fileSize: number;
    kind: 'kfxs' | 'legacy' | 'unknown';
    header?: FileHeader;
    problems: string[];
    chunks: ChunkRow[];
    meta: MetaRow[];
    trees: TreeRoot[];
    records?: RecordTable;
    config?: ConfigEntry[];
    names?: NameSection[];
    lua?: LuaInfo;
    schema?: SchemaStruct[];
    legacy?: LegacyInfo;
}

export const MAX_RECORD_ROWS = 200;
/** The most nodes one request for children returns, whatever the viewer asks for. */
export const MAX_PAGE = 1000;
const HEX_BYTES = 256;
const MAX_STRINGS = 200;
const MIN_STRING = 4;

const META_LABELS: Readonly<Record<string, string>> = {
    textname: 'Save name',
    level_num: 'Level',
    campaign_name: 'Campaign',
    campaign_fname: 'Campaign file',
    player_name: 'Player',
    flags: 'Flags',
};

const TREE_LABELS: Readonly<Record<string, string>> = {
    GAME: 'Game state',
    ILVL: 'Campaign progress',
    PHDR: 'Replay header',
};

function describeFlags(flags: number): string {
    const names: string[] = [];
    if (flags & ChunkFlag.Zlib) {
        names.push('zlib');
    }
    if (flags & ChunkFlag.Required) {
        names.push('required');
    }
    if (flags & ChunkFlag.RawBytes) {
        names.push((flags & ChunkFlag.RawBigEndian) ? 'raw bytes (big endian)' : 'raw bytes');
    }
    return names.join(', ');
}

function unquote(text: string | undefined): string {
    if (text === undefined) {
        return '';
    }
    try {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'string' ? parsed : text;
    } catch {
        return text;
    }
}

function luaInfo(data: Uint8Array): LuaInfo {
    const rows: string[] = [];
    for (let at = 0; at < Math.min(data.length, HEX_BYTES); at += 16) {
        const row = Array.from(data.subarray(at, Math.min(at + 16, data.length)));
        rows.push(`${at.toString(16).padStart(4, '0')}  ${row.map(byte => byte.toString(16).padStart(2, '0')).join(' ')}`);
    }
    const strings: string[] = [];
    let run = '';
    for (let i = 0; i <= data.length && strings.length < MAX_STRINGS; i++) {
        const byte = i < data.length ? data[i] : 0;
        if (byte >= 0x20 && byte < 0x7f) {
            run += String.fromCharCode(byte);
            continue;
        }
        if (run.length >= MIN_STRING) {
            strings.push(run);
        }
        run = '';
    }
    return { size: data.length, hex: rows.join('\n'), strings };
}

function schemaSummary(schema: Schema): SchemaStruct[] {
    return schema.order.map(name => {
        const def = schema.structs.get(name);
        const fields = (def?.fields ?? []).map(field => {
            const base = field.type === StoredType.Struct ? field.subType : TYPE_NAMES[field.type];
            return `${field.name}: ${base}${field.dims.map(dim => `[${dim}]`).join('')}`;
        });
        return { name, fields };
    });
}

/** A file opened in the viewer: what it shows, and the means to read tree nodes on demand. */
export class SaveDocumentModel {
    readonly view: ViewModel;
    private readonly readers = new Map<string, RecordReader>();

    constructor(fileName: string, file: Uint8Array) {
        this.view = {
            fileName,
            fileSize: file.length,
            kind: 'unknown',
            problems: [],
            chunks: [],
            meta: [],
            trees: [],
        };
        if (hasMagic(file)) {
            this.view.kind = 'kfxs';
            this.readKfxs(file);
            return;
        }
        const legacy = parseLegacySave(file);
        if (legacy) {
            this.view.kind = 'legacy';
            this.view.legacy = legacy;
            return;
        }
        this.view.problems.push('This is not a KeeperFX save in the KFXS format. It may be older, or not a save at all.');
    }

    /** The children of a tree node, a page at a time. Never throws: a failure gives no children. */
    children(treeId: string, path: PathSeg[], start: number, limit: number): Children {
        const reader = this.readers.get(treeId);
        if (!reader) {
            return { nodes: [], total: 0 };
        }
        try {
            return reader.children(path, Math.max(0, start), Math.max(0, Math.min(limit, MAX_PAGE)));
        } catch {
            return { nodes: [], total: 0 };
        }
    }

    private readKfxs(file: Uint8Array): void {
        const view = this.view;
        const container = parseContainer(file);
        view.header = container.header;
        view.problems.push(...container.problems);

        const data = new Map<string, Uint8Array>();
        for (const chunk of container.chunks) {
            const unpacked = unpackChunk(file, chunk);
            if (unpacked.data && !data.has(chunk.id)) {
                data.set(chunk.id, unpacked.data);
            }
            view.chunks.push(this.chunkRow(chunk, unpacked.problem));
        }

        let schema: Schema | undefined;
        const schemaData = data.get('SCHM');
        if (schemaData) {
            const parsed = parseSchema(schemaData);
            schema = parsed.schema;
            if (parsed.problem) {
                view.problems.push(parsed.problem);
            }
        }
        if (schema) {
            view.schema = schemaSummary(schema);
        }

        const namesData = data.get('NAMS');
        let resolver: NameResolver | undefined;
        if (namesData) {
            try {
                const tables = parseNames(namesData);
                resolver = makeNameResolver(tables);
                view.names = tables.map(table => ({
                    domain: table.domain,
                    label: DOMAIN_LABELS[table.domain] ?? `Table ${table.domain}`,
                    names: table.names,
                }));
            } catch (error) {
                view.problems.push(`NAMS: ${(error as Error).message}`);
            }
        }

        const configData = data.get('CONF');
        if (configData) {
            try {
                view.config = parseConfigOverlay(configData);
            } catch (error) {
                view.problems.push(`CONF: ${(error as Error).message}`);
            }
        }

        const luaData = data.get('LUA ');
        if (luaData) {
            view.lua = luaInfo(luaData);
        }

        if (!schema) {
            return;
        }
        for (const [id, struct] of Object.entries(CHUNK_STRUCT)) {
            const bytes = data.get(id);
            if (!bytes || !schema.structs.has(struct)) {
                continue;
            }
            try {
                const reader = new RecordReader(schema, bytes, struct, id === 'GAME' || id === 'ILVL' ? resolver : undefined);
                if (id === 'META') {
                    view.meta = this.metaRows(reader);
                } else {
                    this.readers.set(id, reader);
                    view.trees.push({ id, label: TREE_LABELS[id] ?? id, root: reader.rootNode() });
                }
            } catch (error) {
                view.problems.push(`${id}: ${(error as Error).message}`);
            }
        }

        const records = data.get('RECS');
        const recordStruct = view.header ? recordStructFor(view.header.kind, schema) : undefined;
        if (records && recordStruct && schema.structs.has(recordStruct)) {
            try {
                view.records = this.recordTable(schema, records, recordStruct);
            } catch (error) {
                view.problems.push(`RECS: ${(error as Error).message}`);
            }
        }
    }

    private chunkRow(chunk: ChunkInfo, problem?: string): ChunkRow {
        return {
            id: chunk.id,
            flags: describeFlags(chunk.flags),
            storedLen: chunk.storedLen,
            rawLen: chunk.rawLen,
            problem: problem ?? chunk.problem,
        };
    }

    private metaRows(reader: RecordReader): MetaRow[] {
        const nodes = reader.children([], 0, 100).nodes;
        const rows: MetaRow[] = [];
        for (const node of nodes) {
            const label = META_LABELS[node.name];
            if (label) {
                rows.push({ label, value: unquote(node.value) });
            }
        }
        const part = (name: string): string => nodes.find(node => node.name === name)?.value ?? '?';
        rows.push({
            label: 'Game version',
            value: ['game_ver_major', 'game_ver_minor', 'game_ver_release', 'game_ver_build'].map(part).join('.'),
        });
        return rows;
    }

    private recordTable(schema: Schema, records: Uint8Array, struct: string): RecordTable {
        const set = splitRecords(schema, records, struct);
        const columns: string[] = [];
        const rows: string[][] = [];
        for (const span of set.spans.slice(0, MAX_RECORD_ROWS)) {
            const reader = new RecordReader(schema, records.subarray(span.offset, span.offset + span.length), struct);
            const nodes = reader.children([], 0, 1000).nodes;
            if (columns.length === 0) {
                columns.push(...nodes.map(node => node.name));
            }
            rows.push(nodes.map(node => unquote(node.value ?? `${node.type} (${node.childCount ?? 0})`)));
        }
        return { struct, columns, rows, total: set.spans.length };
    }
}
```

- [ ] **Step 4: Run the tests**

Run: `npm run test:kfxs`
Expected: `tests 61`, `pass 61`, `fail 0`.

- [ ] **Step 5: Lint and commit**

```bash
npm run lint
git add src/kfxs/model.ts src/test/kfxs/model.test.ts
git commit -m "feat(save viewer): describe a file for the viewer"
```

---

### Task 8: Editor provider and webview

**Files:**
- Create: `src/saveViewer/messages.ts`, `src/saveViewer/SaveViewerProvider.ts`, `src/webview/saveViewer/host.ts`, `src/webview/saveViewer/index.tsx`, `src/webview/saveViewer/TreeView.tsx`, `src/webview/saveViewer/App.tsx`, `src/webview/saveViewer/styles.css`

**Interfaces:**
- Consumes: `SaveDocumentModel`, `ViewModel`, `Children`, `PathSeg`, `TreeNode`.
- Produces `messages.ts`: `HostMessage` (`model`, `children`), `ViewMessage` (`ready`, `children`, `openAsText`).
- Produces `SaveViewerProvider.register(context): Disposable`, which registers the provider for both `keeperfx.saveViewer` and `keeperfx.saveViewerAny`.
- The webview does not import the decoder at run time, only types.
- No unit tests: the logic is in the model (Task 7). Verification is type-checking, lint, the bundle build in Task 9, and the manual check in Task 10.

- [ ] **Step 1: Messages**

`src/saveViewer/messages.ts`:

```ts
import type { ViewModel } from '../kfxs/model';
import type { Children, PathSeg } from '../kfxs/record';

/** Messages from the extension to the viewer. */
export type HostMessage =
    | { type: 'model'; model: ViewModel }
    | { type: 'children'; requestId: number; result: Children };

/** Messages from the viewer to the extension. */
export type ViewMessage =
    | { type: 'ready' }
    | { type: 'children'; requestId: number; treeId: string; path: PathSeg[]; start: number; limit: number }
    | { type: 'openAsText' };
```

- [ ] **Step 2: Provider**

`src/saveViewer/SaveViewerProvider.ts`:

```ts
import * as path from 'path';
import * as vscode from 'vscode';
import { SaveDocumentModel } from '../kfxs/model';
import type { HostMessage, ViewMessage } from './messages';

class SaveDocument implements vscode.CustomDocument {
    constructor(readonly uri: vscode.Uri, readonly model: SaveDocumentModel) {}

    dispose(): void {}
}

/** Opens KeeperFX save files (KFXS) in a read-only viewer. */
export class SaveViewerProvider implements vscode.CustomReadonlyEditorProvider<SaveDocument> {
    /** The editor that is the default for the game's own file names, and the one offered for any other .sav. */
    static readonly viewTypes = ['keeperfx.saveViewer', 'keeperfx.saveViewerAny'];

    static register(context: vscode.ExtensionContext): vscode.Disposable {
        const provider = new SaveViewerProvider(context);
        return vscode.Disposable.from(...SaveViewerProvider.viewTypes.map(viewType =>
            vscode.window.registerCustomEditorProvider(
                viewType,
                provider,
                { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false }
            )));
    }

    constructor(private readonly context: vscode.ExtensionContext) {}

    async openCustomDocument(uri: vscode.Uri): Promise<SaveDocument> {
        const bytes = await vscode.workspace.fs.readFile(uri);
        return new SaveDocument(uri, new SaveDocumentModel(path.basename(uri.path), bytes));
    }

    async resolveCustomEditor(document: SaveDocument, panel: vscode.WebviewPanel): Promise<void> {
        const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
        panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
        panel.webview.html = this.html(panel.webview, dist);
        const post = (message: HostMessage): Thenable<boolean> => panel.webview.postMessage(message);
        panel.webview.onDidReceiveMessage((message: ViewMessage) => {
            switch (message.type) {
                case 'ready':
                    void post({ type: 'model', model: document.model.view });
                    break;
                case 'children':
                    void post({
                        type: 'children',
                        requestId: message.requestId,
                        result: document.model.children(message.treeId, message.path, message.start, message.limit),
                    });
                    break;
                case 'openAsText':
                    void this.openAsText(document.uri);
                    break;
            }
        });
    }

    private async openAsText(uri: vscode.Uri): Promise<void> {
        try {
            await vscode.commands.executeCommand('vscode.openWith', uri, 'hexEditor.hexedit');
        } catch {
            await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
        }
    }

    private html(webview: vscode.Webview, dist: vscode.Uri): string {
        const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'saveViewer.js'));
        const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'saveViewer.css'));
        const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>KeeperFX save</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }
}
```

- [ ] **Step 3: Webview host connection and entry point**

`src/webview/saveViewer/host.ts`:

```ts
import type { HostMessage, ViewMessage } from '../../saveViewer/messages';
import type { ViewModel } from '../../kfxs/model';
import type { Children, PathSeg } from '../../kfxs/record';

export interface VsCodeApi {
    postMessage(message: ViewMessage): void;
}

/** The viewer's side of the conversation with the extension. */
export class Host {
    private nextId = 1;
    private readonly pending = new Map<number, (result: Children) => void>();
    private onModel: (model: ViewModel) => void = () => undefined;

    constructor(private readonly api: VsCodeApi) {
        window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
            const message = event.data;
            if (message.type === 'model') {
                this.onModel(message.model);
            } else if (message.type === 'children') {
                this.pending.get(message.requestId)?.(message.result);
                this.pending.delete(message.requestId);
            }
        });
    }

    start(onModel: (model: ViewModel) => void): void {
        this.onModel = onModel;
        this.api.postMessage({ type: 'ready' });
    }

    children(treeId: string, path: PathSeg[], start: number, limit: number): Promise<Children> {
        return new Promise(resolve => {
            const requestId = this.nextId++;
            this.pending.set(requestId, resolve);
            this.api.postMessage({ type: 'children', requestId, treeId, path, start, limit });
        });
    }

    openAsText(): void {
        this.api.postMessage({ type: 'openAsText' });
    }
}
```

`src/webview/saveViewer/index.tsx` (it does not redeclare `Window.acquireVsCodeApi`: `src/webview/index.tsx` already does, with another type, and both files are in one TypeScript project):

```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { Host } from './host';
import type { VsCodeApi } from './host';
import './styles.css';

const api = (window as unknown as { acquireVsCodeApi(): VsCodeApi }).acquireVsCodeApi();
const host = new Host(api);

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App host={host} />
    </React.StrictMode>
);
```

- [ ] **Step 4: Tree view**

`src/webview/saveViewer/TreeView.tsx`:

```tsx
import React, { useEffect, useRef, useState } from 'react';
import type { Children, PathSeg, TreeNode } from '../../kfxs/record';
import type { Host } from './host';

const PAGE = 100;

interface Loaded {
    total: number;
    nodes: TreeNode[];
}

const keyOf = (path: PathSeg[]): string => JSON.stringify(path);

/** "dungeon[1].total_money" as path segments. */
export function parsePath(text: string): PathSeg[] {
    const segments: PathSeg[] = [];
    for (const match of text.matchAll(/([^.[\]\s]+)|\[(\d+)\]/g)) {
        segments.push(match[2] !== undefined ? Number(match[2]) : match[1]);
    }
    return segments;
}

function hasChildren(node: TreeNode): boolean {
    return node.kind === 'struct' || node.kind === 'array' || (node.kind === 'union' && (node.childCount ?? 0) > 0);
}

export function TreeView({ treeId, root, host }: { treeId: string; root: TreeNode; host: Host }): React.ReactElement {
    const cache = useRef(new Map<string, Loaded>());
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set([keyOf([])]));
    const [, refresh] = useState(0);
    const [filter, setFilter] = useState('');
    const [goTo, setGoTo] = useState('');
    const [selected, setSelected] = useState<string | undefined>();
    const [message, setMessage] = useState('');

    const loadMore = async (path: PathSeg[]): Promise<Loaded> => {
        const key = keyOf(path);
        const have = cache.current.get(key) ?? { total: 0, nodes: [] };
        const result: Children = await host.children(treeId, path, have.nodes.length, PAGE);
        const next = { total: result.total, nodes: [...have.nodes, ...result.nodes] };
        cache.current.set(key, next);
        refresh(count => count + 1);
        return next;
    };

    const expand = (path: PathSeg[]): void => {
        setExpanded(previous => new Set(previous).add(keyOf(path)));
    };

    const toggle = async (path: PathSeg[]): Promise<void> => {
        const key = keyOf(path);
        if (expanded.has(key)) {
            setExpanded(previous => {
                const next = new Set(previous);
                next.delete(key);
                return next;
            });
            return;
        }
        expand(path);
        if (!cache.current.has(key)) {
            await loadMore(path);
        }
    };

    const jump = async (): Promise<void> => {
        const target = parsePath(goTo);
        setMessage('');
        for (let depth = 0; depth < target.length; depth++) {
            const path = target.slice(0, depth);
            expand(path);
            let loaded = cache.current.get(keyOf(path)) ?? await loadMore(path);
            const want = target[depth];
            const matches = (node: TreeNode): boolean => node.path[node.path.length - 1] === want;
            while (!loaded.nodes.some(matches) && loaded.nodes.length < loaded.total) {
                loaded = await loadMore(path);
            }
            if (!loaded.nodes.some(matches)) {
                setMessage(`No ${String(want)} in ${path.length === 0 ? root.name : String(path[path.length - 1])}`);
                return;
            }
        }
        setSelected(keyOf(target));
        window.setTimeout(() => document.getElementById(keyOf(target))?.scrollIntoView({ block: 'center' }), 0);
    };

    const rows = (path: PathSeg[], depth: number): React.ReactNode => {
        const loaded = cache.current.get(keyOf(path));
        if (!loaded) {
            return <div className="tree-note" style={{ paddingLeft: depth * 16 }}>Loading...</div>;
        }
        const needle = filter.toLowerCase();
        return (
            <>
                {loaded.nodes.filter(node => !needle || node.name.toLowerCase().includes(needle)).map(node => {
                    const key = keyOf(node.path);
                    const isOpen = expanded.has(key);
                    const openable = hasChildren(node);
                    return (
                        <div key={key}>
                            <div id={key} className={`tree-row${selected === key ? ' selected' : ''}`} style={{ paddingLeft: depth * 16 }}>
                                <span className="tree-toggle" onClick={openable ? () => void toggle(node.path) : undefined}>
                                    {openable ? (isOpen ? '▾' : '▸') : ' '}
                                </span>
                                <span className="tree-name">{node.name}</span>
                                <span className="tree-type">{node.type}</span>
                                {node.value !== undefined && <span className="tree-value">{node.value}</span>}
                                {node.note && <span className="tree-note-name">{node.note}</span>}
                                {openable && node.kind !== 'union' && <span className="tree-count">{node.childCount}</span>}
                            </div>
                            {openable && isOpen && rows(node.path, depth + 1)}
                        </div>
                    );
                })}
                {loaded.nodes.length < loaded.total && (
                    <div className="tree-more" style={{ paddingLeft: depth * 16 }}>
                        <button onClick={() => void loadMore(path)}>
                            Show more ({loaded.nodes.length} of {loaded.total})
                        </button>
                    </div>
                )}
            </>
        );
    };

    useEffect(() => {
        void loadMore([]);
    }, [treeId]);

    return (
        <div className="tree">
            <div className="tree-tools">
                <input placeholder="Filter loaded rows" value={filter} onChange={event => setFilter(event.target.value)} />
                <input
                    placeholder="Go to path, e.g. dungeon[1].total_money"
                    value={goTo}
                    onChange={event => setGoTo(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { void jump(); } }}
                />
                <button onClick={() => void jump()}>Go</button>
                {message && <span className="tree-message">{message}</span>}
            </div>
            <div className="tree-root">{root.name}</div>
            {rows([], 1)}
        </div>
    );
}
```

- [ ] **Step 5: App and tabs**

`src/webview/saveViewer/App.tsx`:

```tsx
import React, { useEffect, useState } from 'react';
import type { ViewModel } from '../../kfxs/model';
import type { Host } from './host';
import { TreeView } from './TreeView';

const MAX_CONFIG_ROWS = 1000;

function Problems({ problems }: { problems: string[] }): React.ReactElement | null {
    if (problems.length === 0) {
        return null;
    }
    return <ul className="problems">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>;
}

function Overview({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <div>
            <Problems problems={model.problems} />
            <h3>{model.fileName}</h3>
            <table className="facts">
                <tbody>
                    <tr><th>Kind</th><td>{model.header?.kind}</td></tr>
                    <tr><th>Format</th><td>{model.header ? `${model.header.major}.${model.header.minor}` : ''}</td></tr>
                    <tr><th>Size</th><td>{model.fileSize.toLocaleString()} bytes</td></tr>
                    {model.meta.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.value}</td></tr>)}
                </tbody>
            </table>
            <h3>Chunks</h3>
            <table className="grid">
                <thead><tr><th>Id</th><th>Stored</th><th>Raw</th><th>Flags</th><th>Status</th></tr></thead>
                <tbody>
                    {model.chunks.map((chunk, index) => (
                        <tr key={index} className={chunk.problem ? 'bad' : ''}>
                            <td>{chunk.id}</td>
                            <td className="num">{chunk.storedLen.toLocaleString()}</td>
                            <td className="num">{chunk.rawLen.toLocaleString()}</td>
                            <td>{chunk.flags}</td>
                            <td>{chunk.problem ?? 'ok'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

function State({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    const [treeId, setTreeId] = useState(model.trees[0]?.id);
    const tree = model.trees.find(candidate => candidate.id === treeId) ?? model.trees[0];
    return (
        <div>
            <div className="subtabs">
                {model.trees.map(candidate => (
                    <button key={candidate.id} className={candidate.id === tree.id ? 'active' : ''} onClick={() => setTreeId(candidate.id)}>
                        {candidate.label}
                    </button>
                ))}
            </div>
            <TreeView key={tree.id} treeId={tree.id} root={tree.root} host={host} />
        </div>
    );
}

function Records({ model }: { model: ViewModel }): React.ReactElement {
    const records = model.records;
    if (!records) {
        return <div />;
    }
    return (
        <div>
            <p>{records.struct}: {records.total.toLocaleString()} records{records.total > records.rows.length ? `, showing the first ${records.rows.length}` : ''}</p>
            <table className="grid">
                <thead><tr>{records.columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
                <tbody>{records.rows.map((row, index) => <tr key={index}>{row.map((cell, at) => <td key={at}>{cell}</td>)}</tr>)}</tbody>
            </table>
        </div>
    );
}

function Config({ model }: { model: ViewModel }): React.ReactElement {
    const [filter, setFilter] = useState('');
    const entries = (model.config ?? []).filter(entry => entry.path.toLowerCase().includes(filter.toLowerCase()));
    return (
        <div>
            <p>{model.config?.length ?? 0} values this level changed from its config files.</p>
            <input placeholder="Filter by path" value={filter} onChange={event => setFilter(event.target.value)} />
            <table className="grid">
                <thead><tr><th>Path</th><th>Type</th><th>Value</th></tr></thead>
                <tbody>
                    {entries.slice(0, MAX_CONFIG_ROWS).map(entry => (
                        <tr key={entry.path}><td>{entry.path}</td><td>{entry.type}</td><td>{entry.value}</td></tr>
                    ))}
                </tbody>
            </table>
            {entries.length > MAX_CONFIG_ROWS && <p>Showing the first {MAX_CONFIG_ROWS}; filter to narrow it down.</p>}
        </div>
    );
}

function Names({ model }: { model: ViewModel }): React.ReactElement {
    const sections = model.names ?? [];
    const [domain, setDomain] = useState(sections[0]?.domain);
    const section = sections.find(candidate => candidate.domain === domain) ?? sections[0];
    return (
        <div>
            <div className="subtabs">
                {sections.map(candidate => (
                    <button key={candidate.domain} className={candidate.domain === section?.domain ? 'active' : ''} onClick={() => setDomain(candidate.domain)}>
                        {candidate.label} ({candidate.names.length})
                    </button>
                ))}
            </div>
            <table className="grid">
                <thead><tr><th>Index</th><th>Name</th></tr></thead>
                <tbody>{(section?.names ?? []).map((name, index) => <tr key={index}><td className="num">{index}</td><td>{name}</td></tr>)}</tbody>
            </table>
        </div>
    );
}

function Lua({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <div>
            <p>{model.lua?.size.toLocaleString()} bytes of serialised Lua state. The first bytes, and the readable text in it:</p>
            <pre>{model.lua?.hex}</pre>
            <pre>{model.lua?.strings.join('\n')}</pre>
        </div>
    );
}

function Schema({ model }: { model: ViewModel }): React.ReactElement {
    const [filter, setFilter] = useState('');
    const structs = (model.schema ?? []).filter(struct => struct.name.toLowerCase().includes(filter.toLowerCase()));
    return (
        <div>
            <input placeholder="Filter structs" value={filter} onChange={event => setFilter(event.target.value)} />
            {structs.map(struct => (
                <details key={struct.name}>
                    <summary>{struct.name} ({struct.fields.length})</summary>
                    <pre>{struct.fields.join('\n')}</pre>
                </details>
            ))}
        </div>
    );
}

function Legacy({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    const legacy = model.legacy;
    return (
        <div>
            <h3>{model.fileName}</h3>
            <p>This save was made before the save format changed. The game can not load it any more.</p>
            <table className="facts">
                <tbody>
                    <tr><th>Save name</th><td>{legacy?.textname}</td></tr>
                    <tr><th>Level</th><td>{legacy?.levelNumber}</td></tr>
                    <tr><th>Campaign</th><td>{legacy?.campaignName}</td></tr>
                    <tr><th>Campaign file</th><td>{legacy?.campaignFname}</td></tr>
                    <tr><th>Player</th><td>{legacy?.playerName}</td></tr>
                    <tr><th>Game version</th><td>{legacy?.version}</td></tr>
                </tbody>
            </table>
            <button onClick={() => host.openAsText()}>Open as text or hex</button>
        </div>
    );
}

function NotASave({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    return (
        <div>
            <Problems problems={model.problems} />
            <p>{model.fileName} can be opened as text or hex instead.</p>
            <button onClick={() => host.openAsText()}>Open as text or hex</button>
        </div>
    );
}

export function App({ host }: { host: Host }): React.ReactElement {
    const [model, setModel] = useState<ViewModel | undefined>();
    const [tab, setTab] = useState('overview');
    useEffect(() => host.start(setModel), [host]);
    if (!model) {
        return <div className="loading">Reading the file...</div>;
    }
    if (model.kind === 'legacy') {
        return <Legacy model={model} host={host} />;
    }
    if (model.kind === 'unknown') {
        return <NotASave model={model} host={host} />;
    }
    const tabs: { id: string; label: string; show: boolean; body: React.ReactElement }[] = [
        { id: 'overview', label: 'Overview', show: true, body: <Overview model={model} /> },
        { id: 'state', label: 'State', show: model.trees.length > 0, body: <State model={model} host={host} /> },
        { id: 'records', label: 'Records', show: model.records !== undefined, body: <Records model={model} /> },
        { id: 'config', label: 'Config', show: model.config !== undefined, body: <Config model={model} /> },
        { id: 'names', label: 'Names', show: model.names !== undefined, body: <Names model={model} /> },
        { id: 'lua', label: 'Lua', show: model.lua !== undefined, body: <Lua model={model} /> },
        { id: 'schema', label: 'Schema', show: model.schema !== undefined, body: <Schema model={model} /> },
    ];
    const visible = tabs.filter(candidate => candidate.show);
    const current = visible.find(candidate => candidate.id === tab) ?? visible[0];
    return (
        <div className="viewer">
            <div className="tabs">
                {visible.map(candidate => (
                    <button key={candidate.id} className={candidate.id === current.id ? 'active' : ''} onClick={() => setTab(candidate.id)}>
                        {candidate.label}
                    </button>
                ))}
            </div>
            <div className="tab-body">{current.body}</div>
        </div>
    );
}
```

- [ ] **Step 6: Styles**

`src/webview/saveViewer/styles.css`:

```css
body {
    margin: 0;
    padding: 0;
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
}

.viewer { padding: 8px 16px; }
.loading { padding: 16px; }

.tabs, .subtabs { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 8px; }
.tabs { border-bottom: 1px solid var(--vscode-panel-border); }

button {
    color: var(--vscode-button-secondaryForeground);
    background: var(--vscode-button-secondaryBackground);
    border: 1px solid transparent;
    padding: 3px 10px;
    cursor: pointer;
}
button:hover { background: var(--vscode-button-secondaryHoverBackground); }
button.active { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }

input {
    color: var(--vscode-input-foreground);
    background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, transparent);
    padding: 3px 6px;
    margin-right: 6px;
    min-width: 220px;
}

table { border-collapse: collapse; margin: 6px 0; }
th, td { text-align: left; padding: 2px 12px 2px 0; vertical-align: top; }
.facts th { color: var(--vscode-descriptionForeground); font-weight: normal; }
.grid th { border-bottom: 1px solid var(--vscode-panel-border); }
.grid td.num { text-align: right; font-variant-numeric: tabular-nums; }
tr.bad td { color: var(--vscode-errorForeground); }

.problems {
    margin: 8px 0;
    padding: 6px 6px 6px 24px;
    color: var(--vscode-errorForeground);
    border: 1px solid var(--vscode-inputValidation-errorBorder, var(--vscode-errorForeground));
}

pre {
    font-family: var(--vscode-editor-font-family);
    background: var(--vscode-textCodeBlock-background);
    padding: 6px;
    overflow: auto;
    max-height: 50vh;
}

details { margin: 2px 0; }
summary { cursor: pointer; }

.tree { font-family: var(--vscode-editor-font-family); }
.tree-tools { margin-bottom: 6px; }
.tree-message { color: var(--vscode-errorForeground); }
.tree-root { font-weight: bold; padding: 2px 0; }
.tree-row { display: flex; gap: 8px; align-items: baseline; padding: 1px 0; white-space: nowrap; }
.tree-row:hover { background: var(--vscode-list-hoverBackground); }
.tree-row.selected { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
.tree-toggle { width: 12px; cursor: pointer; user-select: none; }
.tree-name { min-width: 120px; }
.tree-type, .tree-count { color: var(--vscode-descriptionForeground); }
.tree-value { color: var(--vscode-debugTokenExpression-number, var(--vscode-foreground)); }
.tree-note-name { color: var(--vscode-textLink-foreground); }
.tree-more { padding: 2px 0; }
```

- [ ] **Step 7: Type-check and lint**

Run: `npm run check-types && npm run lint`
Expected: no output from either.

- [ ] **Step 8: Commit**

```bash
git add src/saveViewer src/webview/saveViewer
git commit -m "feat(save viewer): editor provider and webview"
```

---

### Task 9: Register the editor and build it

**Files:**
- Modify: `esbuild.js`, `package.json`, `src/extension.ts`

**Interfaces:**
- Produces `dist/saveViewer.js` and `dist/saveViewer.css` (the provider's HTML loads exactly these names), and the two `customEditors` entries.

- [ ] **Step 1: Build the second webview bundle**

In `esbuild.js`, inside `main()`, after the `webviewCtx` block add:

```js
	// Build webview bundle (for the save viewer)
	const saveViewerCtx = await esbuild.context({
		entryPoints: ['src/webview/saveViewer/index.tsx'],
		bundle: true,
		format: 'iife',
		minify: production,
		sourcemap: !production,
		sourcesContent: false,
		platform: 'browser',
		outfile: 'dist/saveViewer.js',
		logLevel: 'silent',
		plugins: [
			esbuildProblemMatcherPlugin,
		],
		loader: {
			'.tsx': 'tsx',
			'.ts': 'ts',
		},
	});
```

and add the new context next to the others:

```js
	if (watch) {
		await extensionCtx.watch();
		await webviewCtx.watch();
		await saveViewerCtx.watch();
	} else {
		await extensionCtx.rebuild();
		await webviewCtx.rebuild();
		await saveViewerCtx.rebuild();
		await extensionCtx.dispose();
		await webviewCtx.dispose();
		await saveViewerCtx.dispose();
	}
```

- [ ] **Step 2: Declare the editors**

In `package.json`:
- `"version"`: `"0.1.0"`.
- `"description"`: `"Development tools for KeeperFX modding (raw image viewer, sprite viewer, UI editor, save viewer)"`.
- In `"activationEvents"` add `"onCustomEditor:keeperfx.saveViewer"` and `"onCustomEditor:keeperfx.saveViewerAny"`.
- In `"contributes"."customEditors"` add after the sprite viewer entry (mind the comma):

```json
      {
        "viewType": "keeperfx.saveViewer",
        "displayName": "KeeperFX Save Viewer",
        "selector": [
          { "filenamePattern": "fx1g*.sav" },
          { "filenamePattern": "fx1lastf.sav" },
          { "filenamePattern": "*.cid" },
          { "filenamePattern": "fxconfig.net" },
          { "filenamePattern": "scr_*.dat" },
          { "filenamePattern": "*.fxpkt" }
        ],
        "priority": "default"
      },
      {
        "viewType": "keeperfx.saveViewerAny",
        "displayName": "KeeperFX Save Viewer (any .sav)",
        "selector": [
          { "filenamePattern": "*.sav" }
        ],
        "priority": "option"
      }
```

`scr_*.dat` is more specific than the sprite viewer's `*.dat` (priority `option`), so the high score files open here by default.

- [ ] **Step 3: Register the provider**

In `src/extension.ts`, add the import next to the others:

```ts
import { SaveViewerProvider } from './saveViewer/SaveViewerProvider';
```

In `activate`, after the `datRegistration` block add:

```ts
	// Register the save viewer for KeeperFX save files
	const saveViewerRegistration = SaveViewerProvider.register(context);
```

and add `saveViewerRegistration` to the `context.subscriptions.push(...)` call.

- [ ] **Step 4: Build**

Run: `npm run compile`
Expected: type check and lint clean, then `dist/saveViewer.js` and `dist/saveViewer.css` exist (`ls dist`).

- [ ] **Step 5: Production build and package**

```bash
npm run package
npx vsce package
npx vsce ls | grep -E "dist/(extension|webview|saveViewer)"
```
Expected: `keeperfx-devtools-0.1.0.vsix` is created; the listing shows `dist/extension.js`, `dist/webview.js`, `dist/webview.css`, `dist/saveViewer.js` and `dist/saveViewer.css`, and no file from `src/`.

- [ ] **Step 6: Run the tests again**

Run: `npm run test:kfxs`
Expected: `pass 61`, `fail 0`.

- [ ] **Step 7: Commit**

```bash
git add esbuild.js package.json package-lock.json src/extension.ts
git commit -m "feat(save viewer): register the editor and build its webview"
```
(`package-lock.json` only changes if the version field is mirrored there; if `git status` shows it unmodified, leave it out of the command.)

---

### Task 10: Documentation and a manual check in VS Code

**Files:**
- Modify: `README.md`, `CHANGELOG.md`

- [ ] **Step 1: README**

In `README.md`, under `## Features`, add after the raw image viewer section:

```markdown
### Save Viewer

Opens KeeperFX save files (the KFXS format, from game version 1.4) in a read-only viewer:

- **Overview**: file kind, format version, the save's name, level and campaign, and the chunk table with sizes and checksum status.
- **State**: a searchable tree of the whole game state and the campaign progress. Big arrays are paged, and index fields show the config name beside the number (for example a creature model). The path box jumps to a path such as `things_data[1].alloc_flags`; it cannot address the few fields whose names contain a dot.
- **Config**, **Names**, **Lua**, **Schema**: the config values the level changed, the config name tables, the serialised Lua state, and the structures the file describes.
- **Records**: high score tables and the continue file as tables.

It opens by default for `fx1g*.sav`, `fx1lastf.sav`, `*.cid`, `fxconfig.net`, `scr_*.dat` and `*.fxpkt`. For any other `.sav`, use "Reopen Editor With..." and choose "KeeperFX Save Viewer (any .sav)". Saves from before the format change get a short panel with what they hold and a button to open them as text or hex. A damaged save still opens, with the broken chunk marked.

Only format version 1 is read; a newer one is refused with a message.
```

- [ ] **Step 2: CHANGELOG**

In `CHANGELOG.md`, replace the `## [Unreleased]` block's `- Initial release` line with:

```markdown
## [0.1.0]

- Added the save viewer: opens KeeperFX save files, continue files, high scores and replay headers.

## [Unreleased]
```

- [ ] **Step 3: Manual check in VS Code**

Press F5 (Run Extension). In the new window open the folder `src/test/fixtures/kfxs` and check each of these:

- [ ] `save-heroes-journey.sav` opens in the save viewer without asking. Overview shows Save name `herojourney`, Level `1`, Campaign `Heroes' Journey`, Game version `1.4.0.0` and seven chunks, each `ok`.
- [ ] State tab: expand `things_data`; "Show more" loads the next 100; type `things_data[1].alloc_flags` in the path box and press Enter: the row is highlighted and scrolled into view.
- [ ] State tab: `things_data[...]` of a creature shows its model name in blue next to `model`.
- [ ] Config tab shows 652 values and the filter narrows them. Names tab shows 12 tables, the first starting `NOCREATURE`. Lua tab shows hex and some readable text. Schema tab lists 101 structs.
- [ ] `highscores.dat` opens in the viewer (not the sprite viewer) with a Records tab of 9,999 records, the first `1000 Bullfrog 10`.
- [ ] `continue-link.sav` shows one record, `fx1g0000.sav`.
- [ ] `legacy-info-only.sav`, reopened with "KeeperFX Save Viewer (any .sav)", shows the old-save panel; its button opens the file in the hex editor or the default editor.
- [ ] Rename a copy of any text file to `notes.sav`: it opens in VS Code's text editor (not ours). Reopen it with "KeeperFX Save Viewer (any .sav)": the message says it is not a KFXS save and the button works.
- [ ] Open a copy of `save-heroes-journey.sav` with one byte changed in the middle of the file (any hex editor): the file still opens, one chunk is red in the chunk table, the others work.

Record anything that does not behave as listed; do not tick a box that was not checked.

- [ ] **Step 4: Final run and commit**

```bash
npm run test:kfxs
npm run lint
npm run check-types
git add README.md CHANGELOG.md
git commit -m "docs: save viewer"
```
Expected: 61 tests pass; lint and type check print nothing.

---

## Self-review

**Spec coverage.** Decoder and lazy tree (Tasks 2-4, 7); name domains (Task 5); tabs: Overview, State, Config, Names, Lua, Schema, Records (Task 8; Replays show the `PHDR` header through the State tab, untested against a real replay); file association with default and option priorities (Task 9); old-save panel and not-a-save message (Tasks 6-8); damage tolerance (Tasks 2 and 7); testing (all tasks, 61 tests); packaging at 0.1.0 (Task 9); M2 editing is not in this plan, as the spec says.

**Placeholders.** None: every file is given in full. Edits to existing files (`esbuild.js`, `package.json`, `extension.ts`, `ci.yml`, `.vscode-test.mjs`, README, CHANGELOG) are given as exact insertions.

**Type consistency.** The names used across tasks match the files above: `RecordReader`, `TreeNode`, `PathSeg`, `Children`, `NameResolver` (record.ts); `NameTable`, `ConfigEntry`, `splitRecords`, `recordStructFor`, `CHUNK_STRUCT` (chunks.ts); `makeNameResolver`, `NameDomain`, `DOMAIN_LABELS` (names.ts); `SaveDocumentModel`, `ViewModel`, `MAX_PAGE`, `MAX_RECORD_ROWS` (model.ts); `HostMessage`, `ViewMessage` (messages.ts).
