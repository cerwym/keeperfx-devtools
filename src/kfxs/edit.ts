import * as zlib from 'node:zlib';
import { parseNames } from './chunks';
import type { NameTable } from './chunks';
import { CHUNK_HEADER_SIZE, ChunkFlag, crc32, hasMagic, parseContainer, unpackChunk } from './container';
import { domainOf } from './names';
import type { Tagged } from './names';
import { RecordReader } from './record';
import type { PathSeg } from './record';
import { parseSchema, StoredType, TYPE_SIZE } from './schema';

export interface Edit {
    chunk: 'GAME' | 'ILVL';
    path: PathSeg[];
    value: string;
}

const STRUCTS = { GAME: 'Game', ILVL: 'IntralevelData' } as const;
const MARK_ID = 'EDIT';
const MARK_BODY = Uint8Array.of(1, 0);
const MAX_GOLD = 0x7fffffff;

const INTEGERS: Readonly<Record<number, [bigint, bigint]>> = {
    [StoredType.U8]: [0n, 255n],
    [StoredType.I8]: [-128n, 127n],
    [StoredType.U16]: [0n, 65535n],
    [StoredType.I16]: [-32768n, 32767n],
    [StoredType.U32]: [0n, 4294967295n],
    [StoredType.I32]: [-2147483648n, 2147483647n],
    [StoredType.U64]: [0n, 18446744073709551615n],
    [StoredType.I64]: [-9223372036854775808n, 9223372036854775807n],
    [StoredType.Bool8]: [0n, 1n],
};

/** The bytes a typed value is stored as, or why it can not be stored. */
export function checkValue(type: number, size: number, text: string): { bytes?: Uint8Array; problem?: string } {
    if (type === StoredType.Str) {
        if (!/^[\x20-\x7e]*$/.test(text) || text.length >= size) {
            return { problem: `use up to ${size - 1} plain characters` };
        }
        const bytes = new Uint8Array(size);
        bytes.set(Buffer.from(text, 'latin1'));
        return { bytes };
    }
    const bytes = new Uint8Array(TYPE_SIZE[type]);
    const view = new DataView(bytes.buffer);
    if (type === StoredType.F32 || type === StoredType.F64) {
        const value = Number(text);
        if (text.trim() === '' || !Number.isFinite(type === StoredType.F32 ? Math.fround(value) : value)) {
            return { problem: 'use a number' };
        }
        if (type === StoredType.F32) {
            view.setFloat32(0, value, true);
        } else {
            view.setFloat64(0, value, true);
        }
        return { bytes };
    }
    const range = INTEGERS[type];
    if (!range) {
        return { problem: 'this value can not be edited' };
    }
    const value = /^-?\d+$/.test(text.trim()) ? BigInt(text.trim()) : undefined;
    if (value === undefined || value < range[0] || value > range[1]) {
        return { problem: `use a whole number from ${range[0]} to ${range[1]}` };
    }
    let rest = BigInt.asUintN(64, value);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Number(rest & 0xffn);
        rest >>= 8n;
    }
    return { bytes };
}

/** Only an undamaged saved game can be written back. */
export function editable(file: Uint8Array): { ok: boolean; reason?: string } {
    if (!hasMagic(file)) {
        return { ok: false, reason: 'Only saves in the current format can be edited.' };
    }
    const container = parseContainer(file);
    if (container.header?.kind !== 'SAVE') {
        return { ok: false, reason: 'Only saved games can be edited.' };
    }
    if (container.problems.length > 0 || container.chunks.some(chunk => unpackChunk(file, chunk).problem)) {
        return { ok: false, reason: 'This save is damaged or from a newer game, so it is read-only.' };
    }
    return { ok: true };
}

function u32(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function packChunk(id: string, flags: number, raw: Uint8Array): Uint8Array {
    let body = raw;
    let stored = flags & ~ChunkFlag.Zlib;
    if (flags & ChunkFlag.Zlib) {
        const packed = zlib.deflateSync(raw, { level: 1 });
        if (packed.length < raw.length) {
            body = packed;
            stored |= ChunkFlag.Zlib;
        }
    }
    return Buffer.concat([
        Buffer.from(id, 'latin1'),
        Uint8Array.from([...u32(stored), ...u32(body.length), ...u32(raw.length), ...u32(crc32(raw))]),
        body,
    ]);
}

/** Text after the end of a string means the array holds more than one. */
export function isPool(bytes: Uint8Array): boolean {
    const end = bytes.indexOf(0);
    return end >= 0 && bytes.subarray(end).some(byte => byte !== 0);
}

/** A copy of the file with the values changed. Untouched chunks are copied byte for byte. */
export function applyEdits(file: Uint8Array, edits: Edit[], tagged?: Tagged): { file?: Uint8Array; problem?: string } {
    const check = editable(file);
    if (!check.ok) {
        return { problem: check.reason };
    }
    const container = parseContainer(file);
    const data = (id: string): Uint8Array | undefined => {
        const chunk = container.chunks.find(candidate => candidate.id === id);
        return chunk && unpackChunk(file, chunk).data;
    };
    const schemaData = data('SCHM');
    const schema = schemaData && parseSchema(schemaData).schema;
    if (!schema) {
        return { problem: 'the save has no schema' };
    }
    const namesData = data('NAMS');
    const names: NameTable[] = namesData ? parseNames(namesData) : [];

    const changed = new Map<string, Uint8Array>();
    for (const edit of edits) {
        const original = data(edit.chunk);
        // Buffer.slice is a view, so copy: an uncompressed chunk must not change the file it came from.
        const current = changed.get(edit.chunk) ?? (original && new Uint8Array(original));
        if (!current) {
            return { problem: 'the save does not have that part' };
        }
        const reader = new RecordReader(schema, current, STRUCTS[edit.chunk]);
        const at = reader.locate(edit.path);
        if (!at) {
            return { problem: `the save has no value at ${edit.path.join('.')}` };
        }
        const value = checkValue(at.type, at.size, edit.value);
        if (!value.bytes) {
            return { problem: value.problem };
        }
        if (at.type === StoredType.Str && isPool(current.subarray(at.offset, at.offset + at.size))) {
            return { problem: 'this holds several texts, so it can not be edited' };
        }
        const parent = edit.path.slice(0, -1);
        const domain = at.structName && at.fieldName
            ? domainOf(at.structName, at.fieldName, name => reader.number([...parent, name]), tagged)
            : undefined;
        const table = names.find(candidate => candidate.domain === domain);
        if (table && !(Number(edit.value) >= 0 && Number(edit.value) < table.names.length)) {
            return { problem: `use a number from 0 to ${table.names.length - 1}` };
        }
        current.set(value.bytes, at.offset);
        changed.set(edit.chunk, current);
    }

    const parts: Uint8Array[] = [file.subarray(0, 20)];
    for (const chunk of container.chunks) {
        const raw = changed.get(chunk.id);
        parts.push(raw
            ? packChunk(chunk.id, chunk.flags, raw)
            : file.subarray(chunk.bodyOffset - CHUNK_HEADER_SIZE, chunk.bodyOffset + chunk.storedLen));
    }
    if (!container.chunks.some(chunk => chunk.id === MARK_ID)) {
        parts.push(packChunk(MARK_ID, 0, MARK_BODY));
    }
    return { file: new Uint8Array(Buffer.concat(parts)) };
}

const wholeNumber = (text: string): number => /^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN;

/** Total gold includes the gold in treasure rooms, so the off-map part moves by the same amount. */
export function goldEdits(keeper: number, total: number, offmap: number, text: string): { edits?: Edit[]; problem?: string } {
    const inRooms = Math.max(0, total - offmap);
    const wanted = wholeNumber(text);
    if (!(wanted >= inRooms && wanted <= MAX_GOLD)) {
        return { problem: `use a whole number from ${inRooms} to ${MAX_GOLD}; ${inRooms} is in treasure rooms` };
    }
    const edit = (field: string, value: number): Edit => ({ chunk: 'GAME', path: ['dungeon', keeper, field], value: String(value) });
    return { edits: [edit('total_money_owned', wanted), edit('offmap_money_owned', offmap + wanted - total)] };
}

export function healthEdit(thing: number, maxHealth: number, text: string): { edits?: Edit[]; problem?: string } {
    const wanted = wholeNumber(text);
    if (!(wanted >= 1 && wanted <= maxHealth)) {
        return { problem: `use a whole number from 1 to ${maxHealth}` };
    }
    return { edits: [{ chunk: 'GAME', path: ['things_data', thing, 'health'], value: String(wanted) }] };
}
