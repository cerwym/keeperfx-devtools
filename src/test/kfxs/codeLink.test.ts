import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { declarationIndex, findDeclarations } from '../../codeLink/declarations';
import { findField, parseSaveTables } from '../../codeLink/saveTables';
import type { SourceFile } from '../../codeLink/saveTables';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { parseSchema } from '../../kfxs/schema';
import { fixture } from './helpers';

const excerpt = (name: string): SourceFile => ({
    path: name,
    text: fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'codeLink', name), 'utf8'),
});
const tables = parseSaveTables([excerpt('tables.c')]);
const headers = [excerpt('types.h')];

test('table entries are found with their line, aliases and name domain', () => {
    assert.equal(findField(tables, 'Thing', 'owner')?.line, 4);
    assert.equal(findField(tables, 'Thing', 'keeper')?.name, 'owner');
    assert.equal(findField(tables, 'Thing', 'union:valuable')?.line, 5);
    assert.equal(findField(tables, 'Thing', 'spell')?.nameDomain, 'SND_Spell');
    assert.equal(tables.get('Thing')?.cType, 'struct Thing');
});

test('commented-out entries and unknown macros give no field', () => {
    assert.equal(findField(tables, 'Thing', 'health'), undefined);
    assert.equal(findField(tables, 'Thing', 'model'), undefined);
});

test('declarations are found in structs, typedefs and both sides of #if', () => {
    const lines = (type: string, field: string) => findDeclarations(headers, type, field).map(found => found.line);
    assert.deepEqual(lines('struct Thing', 'owner'), [3]);
    assert.deepEqual(lines('struct Thing', 'valuable'), [4]);
    assert.deepEqual(lines('struct Thing', 'spell'), [7, 9]);
    assert.deepEqual(lines('struct Coord3d', 'x.val'), [14]);
    assert.deepEqual(lines('Coord3d', 'x.val'), [14]);
    assert.deepEqual(lines('struct Thing', 'absent'), []);
    assert.deepEqual(lines('struct Thing', 'union:valuable'), [4]);
});

test('a source line leads back to its save field', () => {
    const back = declarationIndex(headers, tables);
    assert.deepEqual(back.get('types.h:3'), [{ struct: 'Thing', field: 'owner' }]);
});

test('most fields of a real save match the game source', { skip: !process.env.KEEPERFX_SRC }, () => {
    const root = path.join(process.env.KEEPERFX_SRC ?? '', 'src', 'kfx', 'save', 'core', 'schema');
    const index = parseSaveTables(fs.readdirSync(root).filter(name => name.endsWith('.c'))
        .map(name => ({ path: name, text: fs.readFileSync(path.join(root, name), 'utf8') })));
    const file = fixture('save-heroes-journey.sav');
    const chunk = parseContainer(file).chunks.find(candidate => candidate.id === 'SCHM');
    assert.ok(chunk);
    const schema = parseSchema(unpackChunk(file, chunk).data ?? new Uint8Array()).schema;
    assert.ok(schema);
    let total = 0;
    let found = 0;
    for (const struct of schema.structs.values()) {
        for (const field of struct.fields) {
            total++;
            found += findField(index, struct.name, field.name) ? 1 : 0;
        }
    }
    console.log(`matched ${found} of ${total}`);
    assert.ok(found >= total * 0.95);
});
