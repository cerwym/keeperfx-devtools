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
