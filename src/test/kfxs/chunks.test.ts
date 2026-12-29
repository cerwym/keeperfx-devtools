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
