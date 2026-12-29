import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { applyEdits, checkValue, editable, goldEdits, healthEdit } from '../../kfxs/edit';
import { SaveDocumentModel } from '../../kfxs/model';
import { StoredType } from '../../kfxs/schema';
import { fixture, makeFile, withByte } from './helpers';

const save = fixture('save-heroes-journey.sav');
const gold = (value: string) => ({ chunk: 'GAME' as const, path: ['dungeon', 0, 'total_money_owned'], value });
const keeperGold = (file: Uint8Array) => new SaveDocumentModel('a.sav', file).view.summary?.keepers[0].gold;
const body = (file: Uint8Array, id: string) => {
    const chunk = parseContainer(file).chunks.find(candidate => candidate.id === id);
    assert.ok(chunk, id);
    return Buffer.from(file.subarray(chunk.bodyOffset - 20, chunk.bodyOffset + chunk.storedLen));
};

test('typed values are checked against the stored type', () => {
    for (const bad of ['', 'abc', '1.5', '256', '-1', '1e2']) {
        assert.match(checkValue(StoredType.U8, 1, bad).problem ?? '', /0 to 255/, bad);
    }
    assert.deepEqual(checkValue(StoredType.I32, 4, '-5').bytes, Uint8Array.of(0xfb, 0xff, 0xff, 0xff));
    assert.ok(checkValue(StoredType.Str, 4, 'abcd').problem);
    assert.ok(checkValue(StoredType.Str, 4, 'é').problem);
    assert.deepEqual(checkValue(StoredType.Str, 4, 'ab').bytes, Uint8Array.of(97, 98, 0, 0));
});

test('an edit changes only the game chunk and marks the file once', () => {
    const first = applyEdits(save, [gold('1234')]);
    assert.ok(first.file, first.problem);
    assert.equal(keeperGold(first.file), 1234);
    for (const id of ['META', 'SCHM', 'NAMS', 'CONF', 'ILVL', 'LUA ']) {
        assert.deepEqual(body(first.file, id), body(save, id), id);
    }
    const second = applyEdits(first.file, [gold('99')]);
    assert.ok(second.file);
    const container = parseContainer(second.file);
    assert.equal(container.chunks.filter(chunk => chunk.id === 'EDIT').length, 1);
    for (const chunk of container.chunks) {
        assert.equal(unpackChunk(second.file, chunk).problem, undefined, chunk.id);
    }
});

test('a config index must name an entry, and a missing field is refused', () => {
    const model = { chunk: 'GAME' as const, path: ['things_data', 427, 'model'], value: '30000' };
    assert.match(applyEdits(save, [model]).problem ?? '', /0 to \d+/);
    assert.ok(applyEdits(save, [{ chunk: 'GAME', path: ['nothing'], value: '1' }]).problem);
});

test('gold moves the total and the off-map part together', () => {
    assert.deepEqual(goldEdits(0, 3000, 1000, '5000').edits?.map(edit => edit.value), ['5000', '3000']);
    assert.match(goldEdits(0, 3000, 1000, '1999').problem ?? '', /2000/);
});

test('health stays between 1 and the maximum', () => {
    assert.ok(healthEdit(3, 250, '0').problem);
    assert.ok(healthEdit(3, 250, '251').problem);
    assert.equal(healthEdit(3, 250, '250').edits?.[0].value, '250');
});

test('damaged files and files that are not saves are read-only', () => {
    const chunk = parseContainer(save).chunks[4];
    assert.equal(editable(withByte(save, chunk.bodyOffset + 9, save[chunk.bodyOffset + 9] ^ 0xff)).ok, false);
    assert.equal(editable(makeFile('CONT', [])).ok, false);
    assert.equal(editable(fixture('legacy-info-only.sav')).ok, false);
    assert.equal(editable(save).ok, true);
});
