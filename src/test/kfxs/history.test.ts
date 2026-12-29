import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { EditHistory } from '../../kfxs/history';
import { fixture } from './helpers';

const save = fixture('save-heroes-journey.sav');
const gold = (value: string) => [{ chunk: 'GAME' as const, path: ['dungeon', 0, 'total_money_owned'], value }];

test('undo gives the original bytes back and redo the edited ones', () => {
    const history = new EditHistory(save);
    assert.equal(history.apply(gold('10')).problem, undefined);
    const edited = history.current();
    assert.equal(history.dirty, true);
    history.undo();
    assert.deepEqual(history.current(), save);
    assert.equal(history.dirty, false);
    history.redo();
    assert.deepEqual(history.current(), edited);
});

test('a refused edit changes nothing', () => {
    const history = new EditHistory(save);
    assert.ok(history.apply(gold('lots')).problem);
    assert.equal(history.dirty, false);
});

test('a change on disk is noticed, our own save is not', () => {
    const history = new EditHistory(save);
    history.apply(gold('10'));
    assert.equal(history.changedOnDisk(save.slice()), false);
    history.markSaved();
    assert.equal(history.changedOnDisk(history.current().slice()), false);
    assert.equal(history.changedOnDisk(save), true);
    assert.equal(history.dirty, false);
});

test('a restored backup is an unsaved change on top of the file on disk', () => {
    const history = new EditHistory(save);
    const other = new EditHistory(save);
    other.apply(gold('10'));
    history.restore(other.current());
    assert.equal(history.dirty, true);
    assert.equal(history.changedOnDisk(save), false);
});
