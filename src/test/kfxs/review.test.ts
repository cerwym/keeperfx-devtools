// One test per finding of the branch review.
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { findDeclarations } from '../../codeLink/declarations';
import { applyEdits, goldEdits, healthEdit } from '../../kfxs/edit';
import { EditHistory, packBackup, unpackBackup } from '../../kfxs/history';
import { withViewed } from '../../kfxs/locate';
import { SaveDocumentModel } from '../../kfxs/model';
import { RecordReader } from '../../kfxs/record';
import { onDiskChange, saveHistory } from '../../kfxs/saving';
import type { SaveFiles } from '../../kfxs/saving';
import { parseSchema, StoredType } from '../../kfxs/schema';
import { buildSummary, copyText } from '../../kfxs/summary';
import { editorFor } from '../../webview/saveViewer/editorFor';
import { fixture, makeFile, makeSchema } from './helpers';

const save = fixture('save-heroes-journey.sav');
const gold = (value: string) => [{ chunk: 'GAME' as const, path: ['dungeon', 0, 'total_money_owned'], value }];
const edited = (from: Uint8Array, value: string): Uint8Array => applyEdits(from, gold(value)).file!;

function files(disk: Uint8Array | undefined): SaveFiles & { disk?: Uint8Array; backup?: Uint8Array } {
    const store: SaveFiles & { disk?: Uint8Array; backup?: Uint8Array } = {
        disk,
        read: async () => store.disk,
        write: async bytes => { store.disk = bytes; },
        writeBackup: async bytes => { store.backup = bytes; },
    };
    return store;
}

/** The game writing the slot again: a file without the edit mark that differs from the fixture. */
const gameWrote = (): Uint8Array => {
    const copy = new Uint8Array(save.length + 0);
    copy.set(save);
    copy[copy.length - 1] ^= 1;
    return copy;
};

test('C1: after a restore, a save the game has since rewritten is not overwritten', async () => {
    const before = new EditHistory(save);
    before.apply(gold('10'));
    const backup = unpackBackup(packBackup(before));
    assert.ok(backup);
    const restored = new EditHistory(backup.current, undefined, backup.saved);
    const disk = files(gameWrote());
    assert.equal(restored.dirty, true);
    assert.equal(await saveHistory(restored, disk, true), 'conflict');
    assert.deepEqual(disk.disk, gameWrote());
});

test('I2: the backup follows the last file the game wrote', async () => {
    const disk = files(save);
    const history = new EditHistory(save);
    history.apply(gold('10'));
    assert.equal(await saveHistory(history, disk, true), 'saved');
    assert.deepEqual(disk.backup, save);
    history.apply(gold('11'));
    await saveHistory(history, disk, true);
    assert.deepEqual(disk.backup, save, 'an edited file is not an original');
    disk.disk = gameWrote();
    const next = new EditHistory(disk.disk);
    next.apply(gold('12'));
    await saveHistory(next, disk, true);
    assert.deepEqual(disk.backup, gameWrote());
});

test('I6: each edit knows the states on both sides of it', async () => {
    const history = new EditHistory(save);
    const a = history.apply(gold('1'));
    await saveHistory(history, files(save), false);
    history.apply(gold('2'));
    history.reload(history.saved);
    const c = history.apply(gold('3'));
    history.set(c.before!);
    history.set(a.before!);
    history.set(a.after!);
    assert.deepEqual(history.current(), a.after);
    assert.equal(history.dirty, false);
});

test('I6, I10: a file the game rewrote is reloaded only when there is nothing to lose', () => {
    const clean = new EditHistory(save);
    assert.equal(onDiskChange(clean, gameWrote()), true);
    assert.equal(clean.generation, 1);
    assert.deepEqual(clean.current(), gameWrote());
    const busy = new EditHistory(save);
    busy.apply(gold('10'));
    assert.equal(onDiskChange(busy, gameWrote()), false);
    assert.equal(busy.dirty, true);
});

const textReader = (content: string) => {
    const schema = parseSchema(makeSchema([{ name: 'Game', fields: [{ name: 'text', type: StoredType.Str, dims: [300] }] }])).schema!;
    const bytes = new Uint8Array(300);
    bytes.set(Buffer.from(content, 'latin1'));
    return { schema, bytes, node: new RecordReader(schema, bytes, 'Game').children([], 0, 1).nodes[0] };
};

test('C2: long text is edited whole, and a pool of strings not at all', () => {
    const long = 'x'.repeat(250);
    assert.deepEqual(editorFor(textReader(long).node), { kind: 'text', text: long });
    const pool = textReader('one\0two');
    assert.equal(editorFor(pool.node).kind, 'locked');
    const file = makeFile('SAVE', [
        { id: 'SCHM', flags: 2, body: makeSchema([{ name: 'Game', fields: [{ name: 'text', type: StoredType.Str, dims: [300] }] }]) },
        { id: 'GAME', flags: 2, body: pool.bytes },
    ]);
    assert.ok(applyEdits(file, [{ chunk: 'GAME', path: ['text'], value: 'new' }]).problem);
});

test('I8: a true or false value gets a true or false editor', () => {
    const schema = parseSchema(makeSchema([{ name: 'Game', fields: [{ name: 'on', type: StoredType.Bool8 }] }])).schema!;
    const node = new RecordReader(schema, Uint8Array.of(0), 'Game').children([], 0, 1).nodes[0];
    assert.deepEqual(editorFor(node), { kind: 'boolean', text: '0' });
});

test('I3: blank and non-decimal numbers are refused', () => {
    for (const bad of ['', '  ', '0x10', '1e3', '1.5', '-1']) {
        assert.ok(goldEdits(0, 3000, 3000, bad).problem, `gold ${bad}`);
        assert.ok(healthEdit(1, 5000, bad).problem, `health ${bad}`);
    }
    assert.equal(goldEdits(0, 3000, 3000, ' 25 ').edits?.[0].value, '25');
});

test('I4: what can not be read is not available, not zero', () => {
    const schema = parseSchema(makeSchema([
        { name: 'Game', fields: [{ name: 'dungeon', type: StoredType.Struct, sub: 'Dungeon', dims: [1] }] },
        { name: 'Dungeon', fields: [{ name: 'total_rooms', type: StoredType.U8 }] },
    ])).schema!;
    const summary = buildSummary(new RecordReader(schema, Uint8Array.of(2), 'Game'), [], []);
    assert.equal(summary.keepers[0].traps, null);
    assert.equal(summary.creaturesKnown, false);
});

test('I5: x.val is found inside x only', () => {
    const header = {
        path: 'g.h',
        text: ['struct Coord3d {', '    union {', '      int val;', '      struct { int pos; } stl;', '    } x;',
            '    union {', '      int val;', '    } y;', '};'].join('\n'),
    };
    assert.deepEqual(findDeclarations([header], 'struct Coord3d', 'x.val').map(at => at.line), [3]);
    assert.deepEqual(findDeclarations([header], 'struct Coord3d', 'y.val').map(at => at.line), [7]);
});

test('I9: a path lands on the element last looked at', () => {
    const viewed = new Map([['things_data', 7]]);
    assert.deepEqual(withViewed(['things_data', 0, 'health'], viewed), ['things_data', 7, 'health']);
    assert.deepEqual(withViewed(['dungeon', 0, 'owner'], viewed), ['dungeon', 0, 'owner']);
});

test('I11: the bug report text has the game version and any damage', () => {
    const view = new SaveDocumentModel('a.sav', save).view;
    const text = copyText(view.summary!, { includePlayer: false, editedOutside: false, damage: ['The level script part is damaged.'] });
    assert.match(text, /Game version: 1\.4\.0\.0/);
    assert.match(text, /level script part is damaged/);
});
