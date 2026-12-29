import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { RecordReader } from '../../kfxs/record';
import { parseSchema, StoredType } from '../../kfxs/schema';
import { SaveDocumentModel } from '../../kfxs/model';
import { buildSummary, copyText, friendlyName } from '../../kfxs/summary';
import { fixture, makeSchema } from './helpers';

test('code names become readable', () => {
    assert.equal(friendlyName('BILE_DEMON'), 'Bile Demon');
});

test('the fixture save is summarised', () => {
    const summary = new SaveDocumentModel('a.sav', fixture('save-heroes-journey.sav')).view.summary;
    assert.ok(summary);
    assert.equal(summary.level, 1);
    assert.equal(typeof summary.keepers[0].offmapGold, 'number');
    assert.match(summary.campaign ?? '', /Heroes/);
    assert.ok(summary.keepers.some(keeper => keeper.label === 'Red' && keeper.gold === 6500));
    assert.ok(summary.creatures.length > 0);
    for (const creature of summary.creatures) {
        assert.ok(creature.kind, 'kind');
        assert.ok(creature.level !== null && creature.level >= 1 && creature.level <= 10, `level ${creature.level}`);
    }
});

/** A Game with one dungeon that has no gold field, and two creatures, one with a bad control index. */
function synthetic(): RecordReader {
    const u8 = StoredType.U8;
    const schema = parseSchema(makeSchema([
        { name: 'Game', fields: [
            { name: 'things_data', type: StoredType.Struct, sub: 'Thing', dims: [2] },
            { name: 'cctrl_data', type: StoredType.Struct, sub: 'CreatureControl', dims: [2] },
            { name: 'dungeon', type: StoredType.Struct, sub: 'Dungeon', dims: [1] },
        ] },
        { name: 'Thing', fields: ['alloc_flags', 'class_id', 'model', 'owner', 'ccontrol_idx', 'health'].map(name => ({ name, type: u8 })) },
        { name: 'CreatureControl', fields: ['exp_level', 'max_health'].map(name => ({ name, type: u8 })) },
        { name: 'Dungeon', fields: [{ name: 'num_active_creatrs', type: u8 }] },
    ])).schema;
    assert.ok(schema);
    return new RecordReader(schema, Uint8Array.from([1, 5, 1, 0, 9, 50, 1, 5, 1, 0, 1, 60, 0, 0, 3, 80, 2]), 'Game');
}

test('a missing field is not available, and a bad control index spoils only its row', () => {
    const summary = buildSummary(synthetic(), [], [{ domain: 1, names: ['', 'IMP'] }]);
    assert.equal(summary.keepers[0].gold, null);
    assert.equal(summary.keepers[0].creatures, 2);
    assert.equal(summary.creatures[0].level, null);
    assert.equal(summary.creatures[1].level, 4);
    assert.equal(summary.creatures[1].kind, 'Imp');
    assert.equal(summary.creatures[1].maxHealth, 80);
});

test('the bug report text has the player only when asked, and says when the save was edited', () => {
    const summary = buildSummary(undefined, [{ label: 'Player', value: 'Zed' }], []);
    assert.doesNotMatch(copyText(summary, { includePlayer: false, editedOutside: false }), /Zed/);
    assert.match(copyText(summary, { includePlayer: true, editedOutside: false }), /Player: Zed/);
    assert.match(copyText(summary, { includePlayer: false, editedOutside: true }), /edited outside the game/);
});

test('an empty player name is empty, not missing', () => {
    assert.equal(buildSummary(undefined, [{ label: 'Player', value: '' }], []).playerName, '');
    assert.equal(buildSummary(undefined, [], []).playerName, null);
});
