import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseContainer, unpackChunk } from '../../kfxs/container';
import { pathsTo } from '../../kfxs/locate';
import { parseSchema } from '../../kfxs/schema';
import { fixture } from './helpers';

test('a field is found by the paths that reach its struct', () => {
    const file = fixture('save-heroes-journey.sav');
    const chunk = parseContainer(file).chunks.find(candidate => candidate.id === 'SCHM');
    assert.ok(chunk);
    const schema = parseSchema(unpackChunk(file, chunk).data ?? new Uint8Array()).schema;
    assert.ok(schema);
    assert.deepEqual(pathsTo(schema, ['Game'], 'Dungeon', 'total_money_owned'), [{ root: 'Game', path: ['dungeon', 0, 'total_money_owned'] }]);
    assert.deepEqual(pathsTo(schema, ['Game'], 'Dungeon', 'nothing'), []);
});
