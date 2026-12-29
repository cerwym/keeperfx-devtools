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

test('a tag list read from the game source replaces the built-in one', () => {
    const tables = [{ domain: 6, names: ['', 'HASTE'] }];
    const tagged = new Map([['Mod.spell_slot', 6]]);
    const sibling = (): undefined => undefined;
    assert.equal(makeNameResolver(tables, tagged)('Mod', 'spell_slot', 1, sibling), 'HASTE');
    assert.equal(makeNameResolver(tables)('Mod', 'spell_slot', 1, sibling), undefined);
});
