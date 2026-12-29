import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { EditHistory } from '../../kfxs/history';
import { fixture } from './helpers';

const save = fixture('save-heroes-journey.sav');
const gold = (value: string) => [{ chunk: 'GAME' as const, path: ['dungeon', 0, 'total_money_owned'], value }];

test('an edit can be undone and redone', () => {
    const history = new EditHistory(save);
    const edit = history.apply(gold('10'));
    assert.equal(edit.problem, undefined);
    assert.equal(history.dirty, true);
    history.set(edit.before!);
    assert.deepEqual(history.current(), save);
    assert.equal(history.dirty, false);
    history.set(edit.after!);
    assert.deepEqual(history.current(), edit.after);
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
    history.markSaved(history.current());
    assert.equal(history.changedOnDisk(history.current().slice()), false);
    assert.equal(history.changedOnDisk(save), true);
    assert.equal(history.dirty, false);
});
