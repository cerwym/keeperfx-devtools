import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { parseLegacySave } from '../../kfxs/legacy';
import { fixture } from './helpers';

test('a legacy save gives its catalogue entry', () => {
    assert.deepEqual(parseLegacySave(fixture('legacy-info-only.sav')), {
        textname: 'saph1',
        levelNumber: 2,
        campaignName: 'Sapphire Realms',
        campaignFname: 'sapphire_realms.cfg',
        playerName: '',
        version: '1.3.2.0',
    });
});

test('only a legacy save is read as one', () => {
    assert.equal(parseLegacySave(fixture('save-heroes-journey.sav')), undefined);
    assert.equal(parseLegacySave(new TextEncoder().encode('this is not a save, just some text. '.repeat(40))), undefined);
    assert.equal(parseLegacySave(fixture('legacy-info-only.sav').subarray(0, 300)), undefined);
});
