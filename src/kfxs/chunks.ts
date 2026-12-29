import { ByteReader, cString } from './bytes';
import { RecordReader } from './record';
import type { Schema } from './schema';
import { StoredType, TYPE_NAMES, TYPE_SIZE } from './schema';

/** The struct each single-record chunk holds. The file does not say; it is fixed by the format. */
export const CHUNK_STRUCT: Readonly<Record<string, string>> = {
    META: 'CatalogueEntry',
    GAME: 'Game',
    ILVL: 'IntralevelData',
    PHDR: 'PacketSaveHead',
};

/** The struct a records chunk (RECS) holds, by file kind. */
export function recordStructFor(kind: string, schema: Schema): string | undefined {
    switch (kind) {
        case 'HSCR': return 'HighScore';
        case 'NCFG': return 'ConfigInfo';
        case 'CONT': return schema.structs.has('ContinueData') ? 'ContinueData' : 'IntralevelData';
        default: return undefined;
    }
}

export interface NameTable {
    domain: number;
    names: string[];
}

/** NAMS: u16 table count, then per table u16 domain id, u32 count, and count strings. */
export function parseNames(data: Uint8Array): NameTable[] {
    const reader = new ByteReader(data);
    const tables: NameTable[] = [];
    const tableCount = reader.u16();
    for (let i = 0; i < tableCount; i++) {
        const domain = reader.u16();
        const count = reader.u32();
        if (count > reader.left() / 2) {
            throw new RangeError('the name table is damaged');
        }
        const names: string[] = [];
        for (let n = 0; n < count; n++) {
            names.push(reader.str());
        }
        tables.push({ domain, names });
    }
    return tables;
}

export interface ConfigEntry {
    path: string;
    type: string;
    value: string;
}

/** CONF: u32 entry count, then per entry a string path, u8 stored type, and the value (a string, or the type's bytes). */
export function parseConfigOverlay(data: Uint8Array): ConfigEntry[] {
    const reader = new ByteReader(data);
    const count = reader.u32();
    const entries: ConfigEntry[] = [];
    for (let i = 0; i < count; i++) {
        const path = reader.str('a config path');
        const type = reader.u8();
        if (type === StoredType.Str) {
            entries.push({ path, type: 'STR', value: JSON.stringify(reader.str()) });
            continue;
        }
        const size = TYPE_SIZE[type];
        if (type < StoredType.U8 || type > StoredType.Bool8 || size === 0) {
            throw new RangeError(`${path}: type ${type} is not a plain value`);
        }
        const bytes = reader.take(size, path);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        entries.push({ path, type: TYPE_NAMES[type], value: String(readNumber(view, type)) });
    }
    if (reader.left() !== 0) {
        throw new RangeError('the config overlay has extra bytes at its end');
    }
    return entries;
}

function readNumber(view: DataView, type: number): number | bigint | boolean {
    switch (type) {
        case StoredType.U8: return view.getUint8(0);
        case StoredType.I8: return view.getInt8(0);
        case StoredType.U16: return view.getUint16(0, true);
        case StoredType.I16: return view.getInt16(0, true);
        case StoredType.U32: return view.getUint32(0, true);
        case StoredType.I32: return view.getInt32(0, true);
        case StoredType.U64: return view.getBigUint64(0, true);
        case StoredType.I64: return view.getBigInt64(0, true);
        case StoredType.F32: return Number(view.getFloat32(0, true).toPrecision(7));
        case StoredType.F64: return view.getFloat64(0, true);
        default: return view.getUint8(0) !== 0;
    }
}

export interface RecordSet {
    struct: string;
    /** Where each record starts in the chunk, and how long it is. */
    spans: { offset: number; length: number }[];
}

/** RECS: records of one struct back to back until the chunk ends; no count is stored. */
export function splitRecords(schema: Schema, data: Uint8Array, struct: string): RecordSet {
    const spans: { offset: number; length: number }[] = [];
    let pos = 0;
    while (pos < data.length) {
        const length = new RecordReader(schema, data.subarray(pos), struct).size();
        if (length === 0) {
            throw new RangeError('a record is empty');
        }
        spans.push({ offset: pos, length });
        pos += length;
    }
    return { struct, spans };
}

/** The text of one char-array field of a record, for the overview. */
export function recordString(schema: Schema, data: Uint8Array, struct: string, field: string): string | undefined {
    const node = new RecordReader(schema, data, struct).children([], 0, 1000).nodes.find(n => n.name === field);
    return node?.value === undefined ? undefined : cString(new TextEncoder().encode(JSON.parse(node.value)));
}

export interface SpriteTable {
    /** 1 animation, 2 icon. */
    table: number;
    entries: { name: string; first: number; fpFirst: number; frames: number }[];
}

/** SPRN: u16 table count, then per table u16 id, u32 count, and per entry a name and three u32. */
export function parseSprites(data: Uint8Array): SpriteTable[] {
    const reader = new ByteReader(data);
    const tables: SpriteTable[] = [];
    const tableCount = reader.u16();
    for (let i = 0; i < tableCount; i++) {
        const table = reader.u16();
        const count = reader.u32();
        const entries: SpriteTable['entries'] = [];
        for (let n = 0; n < count; n++) {
            entries.push({ name: reader.str(), first: reader.u32(), fpFirst: reader.u32(), frames: reader.u32() });
        }
        tables.push({ table, entries });
    }
    return tables;
}
