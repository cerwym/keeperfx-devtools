import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as zlib from 'node:zlib';
import { crc32, hasMagic, parseContainer, unpackChunk } from '../../kfxs/container';
import { fixture, makeFile, withByte } from './helpers';

test('crc32 of a known string', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('a save has the chunks the game writes, in order, and every one unpacks', () => {
    const file = fixture('save-heroes-journey.sav');
    assert.ok(hasMagic(file));
    const container = parseContainer(file);
    assert.deepEqual(container.problems, []);
    assert.deepEqual(container.header, { major: 1, minor: 0, kind: 'SAVE' });
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META', 'SCHM', 'NAMS', 'CONF', 'GAME', 'ILVL', 'LUA ']);
    assert.deepEqual(container.chunks.map(chunk => chunk.rawLen), [412, 32047, 29843, 19776, 18580778, 67617, 21207]);
    for (const chunk of container.chunks) {
        const unpacked = unpackChunk(file, chunk);
        assert.equal(unpacked.problem, undefined, chunk.id);
        assert.equal(unpacked.data?.length, chunk.rawLen, chunk.id);
    }
});

test('record files are read as their kinds', () => {
    assert.equal(parseContainer(fixture('continue-link.sav')).header?.kind, 'CONT');
    assert.equal(parseContainer(fixture('highscores.dat')).header?.kind, 'HSCR');
});

test('a file without the magic is not KFXS', () => {
    const container = parseContainer(fixture('legacy-info-only.sav'));
    assert.equal(container.header, undefined);
    assert.deepEqual(container.problems, ['not a KFXS file']);
    assert.equal(hasMagic(new Uint8Array(3)), false);
});

test('a damaged header is reported and the chunks are still listed', () => {
    const container = parseContainer(withByte(fixture('save-heroes-journey.sav'), 12, 0x58));
    assert.ok(container.problems.some(problem => problem.includes('header is damaged')));
    assert.equal(container.chunks.length, 7);
});

test('a newer format major is refused with its chunks left out', () => {
    const container = parseContainer(makeFile('SAVE', [{ id: 'META', flags: 2, body: Uint8Array.of(1) }], 2));
    assert.ok(container.problems.some(problem => problem.includes('newer build')));
    assert.equal(container.chunks.length, 0);
});

test('a chunk whose checksum fails still gives its bytes, with the problem', () => {
    const file = fixture('save-heroes-journey.sav');
    const meta = parseContainer(file).chunks[0];
    const damaged = withByte(file, meta.bodyOffset + 5, file[meta.bodyOffset + 5] ^ 0x40);
    const unpacked = unpackChunk(damaged, parseContainer(damaged).chunks[0]);
    assert.equal(unpacked.data?.length, 412);
    assert.ok(unpacked.problem?.includes('checksum'));
});

test('damage inside a compressed chunk leaves the other chunks readable', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const damaged = withByte(file, game.bodyOffset + 100, file[game.bodyOffset + 100] ^ 0xff);
    const container = parseContainer(damaged);
    const results = new Map(container.chunks.map(chunk => [chunk.id, unpackChunk(damaged, chunk)]));
    assert.notEqual(results.get('GAME')?.problem, undefined);
    assert.equal(results.get('ILVL')?.problem, undefined);
    assert.equal(results.get('META')?.problem, undefined);
});

test('a truncated file lists the chunks before the break', () => {
    const file = fixture('save-heroes-journey.sav');
    const game = parseContainer(file).chunks.find(chunk => chunk.id === 'GAME');
    assert.ok(game);
    const container = parseContainer(file.subarray(0, game.bodyOffset + 1000));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META', 'SCHM', 'NAMS', 'CONF', 'GAME']);
    assert.equal(container.chunks[4].problem, 'the chunk is longer than the file');
    assert.equal(unpackChunk(file.subarray(0, game.bodyOffset + 1000), container.chunks[4]).data, undefined);
});

test('a file that ends inside a chunk header says so', () => {
    const file = makeFile('SAVE', [
        { id: 'META', flags: 2, body: Uint8Array.of(1, 2, 3) },
        { id: 'LUA ', flags: 0, body: Uint8Array.of(4) },
    ]);
    const container = parseContainer(file.subarray(0, 20 + 20 + 3 + 7));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['META']);
    assert.ok(container.problems.includes('the file ends inside a chunk header'));
});

test('an unknown chunk is skipped, an unknown required chunk is a problem', () => {
    const container = parseContainer(makeFile('SAVE', [
        { id: 'ZZZZ', flags: 0, body: Uint8Array.of(1) },
        { id: 'YYYY', flags: 2, body: Uint8Array.of(1) },
    ]));
    assert.equal(container.chunks[0].problem, undefined);
    assert.ok(container.chunks[1].problem?.includes('newer build'));
});

test('an empty chunk is fine', () => {
    const file = makeFile('SAVE', [{ id: 'LUA ', flags: 0, body: new Uint8Array(0) }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.problem, undefined);
    assert.equal(unpacked.data?.length, 0);
});

test('a chunk that claims a huge size is refused, not allocated', () => {
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.of(1, 2, 3), rawLen: 0x7fffffff }]);
    const chunk = parseContainer(file).chunks[0];
    assert.equal(chunk.problem, 'the chunk is too large');
    assert.equal(unpackChunk(file, chunk).data, undefined);
});

test('a stored chunk whose lengths disagree is refused', () => {
    const file = makeFile('SAVE', [{ id: 'META', flags: 0, body: Uint8Array.of(1, 2, 3), rawLen: 9 }]);
    assert.equal(parseContainer(file).chunks[0].problem, 'the chunk has inconsistent lengths');
});

test('a replay stops listing chunks at its turn data', () => {
    const container = parseContainer(makeFile('REPL', [
        { id: 'PHDR', flags: 2, body: Uint8Array.of(1) },
        { id: 'TURN', flags: 2, body: new Uint8Array(0) },
        { id: 'ZZZZ', flags: 0, body: Uint8Array.of(9, 9, 9, 9) },
    ]));
    assert.deepEqual(container.chunks.map(chunk => chunk.id), ['PHDR', 'TURN']);
});

test('a compressed chunk that inflates to more than it claims is refused', () => {
    const body = zlib.deflateSync(Buffer.alloc(100));
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.from(body), rawLen: 3 }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.data, undefined);
    assert.equal(unpacked.problem, 'the chunk can not be decompressed');
});

test('a compressed chunk that inflates to less than it claims is refused', () => {
    const body = zlib.deflateSync(Buffer.alloc(10));
    const file = makeFile('SAVE', [{ id: 'GAME', flags: 1, body: Uint8Array.from(body), rawLen: 50 }]);
    const unpacked = unpackChunk(file, parseContainer(file).chunks[0]);
    assert.equal(unpacked.data, undefined);
    assert.equal(unpacked.problem, 'the chunk decompresses to the wrong length');
});
