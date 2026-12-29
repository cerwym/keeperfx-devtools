import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseContainer } from '../../kfxs/container';
import { MAX_PAGE, MAX_RECORD_ROWS, SaveDocumentModel } from '../../kfxs/model';
import { fixture, withByte } from './helpers';

test('a save is described for the viewer', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    const view = model.view;
    assert.equal(view.kind, 'kfxs');
    assert.deepEqual(view.problems, []);
    assert.deepEqual(view.header, { major: 1, minor: 0, kind: 'SAVE' });
    assert.equal(view.fileSize, 329912);
    assert.deepEqual(view.chunks.map(chunk => [chunk.id, chunk.problem]), [
        ['META', undefined], ['SCHM', undefined], ['NAMS', undefined], ['CONF', undefined],
        ['GAME', undefined], ['ILVL', undefined], ['LUA ', undefined],
    ]);
    assert.equal(view.chunks[4].flags, 'zlib, required, raw bytes');
    assert.deepEqual(view.meta, [
        { label: 'Flags', value: '1' },
        { label: 'Save name', value: 'herojourney' },
        { label: 'Level', value: '1' },
        { label: 'Campaign', value: "Heroes' Journey" },
        { label: 'Campaign file', value: 'campgns/heroes_journey.cfg' },
        { label: 'Player', value: '' },
        { label: 'Game version', value: '1.4.0.0' },
    ]);
    assert.deepEqual(view.trees.map(tree => [tree.id, tree.label]), [['GAME', 'Game state'], ['ILVL', 'Campaign progress']]);
    assert.equal(view.names?.length, 12);
    assert.equal(view.names?.[0].label, 'Creature models');
    assert.equal(view.config?.length, 652);
    assert.equal(view.lua?.size, 21207);
    assert.ok(view.lua?.strings.some(text => text.includes('DefaultRoamingEnemy')));
    assert.equal(view.schema?.length, 101);
    assert.ok(view.schema?.find(struct => struct.name === 'CatalogueEntry')?.fields.includes('level_num: I32'));
});

test('tree nodes are read on request', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    const top = model.children('GAME', [], 0, 5);
    assert.equal(top.nodes[0].name, 'continue_level_number');
    assert.equal(top.total, 134);
    assert.equal(model.children('NOSUCH', [], 0, 5).total, 0);
    assert.equal(model.children('GAME', ['no_such_field'], 0, 5).total, 0);
});

test('high scores are a table', () => {
    const view = new SaveDocumentModel('scr_dkpr.dat', fixture('highscores.dat')).view;
    assert.equal(view.kind, 'kfxs');
    assert.equal(view.header?.kind, 'HSCR');
    assert.equal(view.records?.struct, 'HighScore');
    assert.equal(view.records?.total, 9999);
    assert.equal(view.records?.rows.length, MAX_RECORD_ROWS);
    assert.deepEqual(view.records?.columns, ['score', 'name', 'lvnum']);
    assert.deepEqual(view.records?.rows[0], ['1000', 'Bullfrog', '10']);
    assert.equal(view.trees.length, 0);
});

test('the continue link is a table of one', () => {
    const view = new SaveDocumentModel('fx1lastf.sav', fixture('continue-link.sav')).view;
    assert.equal(view.records?.struct, 'ContinueData');
    assert.deepEqual(view.records?.rows, [['fx1g0000.sav']]);
});

test('a legacy save gets the legacy panel', () => {
    const view = new SaveDocumentModel('fx1g0001.sav', fixture('legacy-info-only.sav')).view;
    assert.equal(view.kind, 'legacy');
    assert.equal(view.legacy?.campaignName, 'Sapphire Realms');
    assert.equal(view.chunks.length, 0);
});

test('a file that is not a save is said not to be', () => {
    const view = new SaveDocumentModel('notes.sav', new TextEncoder().encode('just some text')).view;
    assert.equal(view.kind, 'unknown');
    assert.deepEqual(view.problems, ['This is not a KeeperFX save in the KFXS format. It may be older, or not a save at all.']);
});

test('damage to one chunk leaves the rest of the save viewable', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const damaged = withByte(file, game.bodyOffset + 100, file[game.bodyOffset + 100] ^ 0xff);
    const view = new SaveDocumentModel('damaged.sav', damaged).view;
    assert.notEqual(view.chunks.find(chunk => chunk.id === 'GAME')?.problem, undefined);
    assert.deepEqual(view.trees.map(tree => tree.id), ['ILVL']);
    assert.equal(view.meta.find(row => row.label === 'Level')?.value, '1');
    assert.equal(view.config?.length, 652);
});

test('a truncated save opens with what is there', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const view = new SaveDocumentModel('cut.sav', file.subarray(0, game.bodyOffset + 1000)).view;
    assert.ok(view.problems.some(problem => problem.includes('ends')) || view.chunks.some(chunk => chunk.problem));
    assert.equal(view.meta.find(row => row.label === 'Campaign')?.value, "Heroes' Journey");
    assert.equal(view.trees.length, 0);
});

test('damage to the schema leaves the chunks listed and no trees', () => {
    const file = fixture('save-heroes-journey.sav');
    const schm = parseContainer(file).chunks.find(chunk => chunk.id === 'SCHM');
    assert.ok(schm);
    const damaged = withByte(file, schm.bodyOffset + 50, file[schm.bodyOffset + 50] ^ 0xff);
    const view = new SaveDocumentModel('badschema.sav', damaged).view;
    assert.equal(view.trees.length, 0);
    assert.equal(view.chunks.length, 7);
    assert.equal(view.names?.length, 12);
});

test('creatures in a real save are shown with their model name', () => {
    const model = new SaveDocumentModel('save-heroes-journey.sav', fixture('save-heroes-journey.sav'));
    let named: string | undefined;
    for (let index = 0; index < 4000 && !named; index++) {
        const nodes = model.children('GAME', ['things_data', index], 0, 100).nodes;
        if (nodes.find(node => node.name === 'class_id')?.value === '5') {
            named = nodes.find(node => node.name === 'model')?.note;
        }
    }
    assert.ok(named, 'a creature model name');
    assert.match(named, /^[A-Z_0-9]+$/);
});

test('an empty file is not a save', () => {
    const view = new SaveDocumentModel('empty.sav', new Uint8Array(0)).view;
    assert.equal(view.kind, 'unknown');
    assert.equal(view.fileSize, 0);
});

test('a request for children is limited to a page, and a negative start is the first', () => {
    const model = new SaveDocumentModel('fx1g0000.sav', fixture('save-heroes-journey.sav'));
    assert.equal(model.children('GAME', ['things_data'], 0, 1_000_000_000).nodes.length, MAX_PAGE);
    assert.equal(model.children('GAME', ['things_data'], -5, 2).nodes[0].name, '[0]');
    assert.equal(model.children('GAME', ['things_data'], 0, -1).nodes.length, 0);
});
