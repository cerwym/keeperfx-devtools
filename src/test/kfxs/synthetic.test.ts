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
