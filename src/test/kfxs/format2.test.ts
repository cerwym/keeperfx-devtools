import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseSprites } from '../../kfxs/chunks';
import { SaveDocumentModel } from '../../kfxs/model';
import { StoredType } from '../../kfxs/schema';
import { fixture, makeFile, makeSchema } from './helpers';

const u16 = (v: number): number[] => [v & 0xff, v >> 8];
const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const str = (s: string): number[] => [...u16(s.length), ...Buffer.from(s)];
const sprn = Uint8Array.from([...u16(1), ...u16(1), ...u32(1), ...str('IMP_MOD'), ...u32(16384), ...u32(16400), ...u32(8)]);
const chunk = (id: string, body: Uint8Array, flags = 0) => ({ id, flags, body });

test('SPRN gives the mod animations by name', () => {
    assert.deepEqual(parseSprites(sprn), [{ table: 1, entries: [{ name: 'IMP_MOD', first: 16384, fpFirst: 16400, frames: 8 }] }]);
});

test('a truncated SPRN is marked and the rest still reads', () => {
    const model = new SaveDocumentModel('a.sav', makeFile('SAVE', [
        chunk('SPRN', sprn.subarray(0, 9)), chunk('CILD', Uint8Array.from(Buffer.from('hello'))),
    ]));
    assert.ok(model.view.chunks[0].problem);
    assert.equal(model.view.sprites, undefined);
    assert.deepEqual(model.view.campaignData?.strings, ['hello']);
});

test('campaign progress reads from ILVL, or from RECS in older files', () => {
    const schema = makeSchema([{ name: 'IntralevelData', fields: [{ name: 'next_level', type: StoredType.U8 }] }]);
    const now = new SaveDocumentModel('a.cid', makeFile('CONT', [chunk('SCHM', schema, 2), chunk('ILVL', Uint8Array.of(3), 2)]));
    assert.deepEqual(now.view.trees.map(tree => tree.id), ['ILVL']);
    const old = new SaveDocumentModel('a.cid', makeFile('CONT', [chunk('SCHM', schema, 2), chunk('RECS', Uint8Array.of(3), 2)]));
    assert.deepEqual(old.view.records?.rows, [['3']]);
});

test('an EDIT chunk marks the file as edited outside the game', () => {
    const edited = new SaveDocumentModel('a.sav', makeFile('SAVE', [chunk('EDIT', Uint8Array.of(1, 0))]));
    assert.equal(edited.view.editedOutside, true);
    assert.equal(new SaveDocumentModel('a.sav', fixture('save-heroes-journey.sav')).view.editedOutside, false);
});
