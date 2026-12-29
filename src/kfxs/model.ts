import { ChunkFlag, hasMagic, parseContainer, unpackChunk } from './container';
import type { ChunkInfo, FileHeader } from './container';
import { CHUNK_STRUCT, parseConfigOverlay, parseNames, parseSprites, recordStructFor, splitRecords } from './chunks';
import type { ConfigEntry, SpriteTable } from './chunks';
import { parseLegacySave } from './legacy';
import type { LegacyInfo } from './legacy';
import { DOMAIN_LABELS, makeNameResolver } from './names';
import type { Tagged } from './names';
import { RecordReader } from './record';
import { buildSummary } from './summary';
import type { Summary } from './summary';
import type { Children, NameResolver, PathSeg, TreeNode } from './record';
import { parseSchema, StoredType, TYPE_NAMES } from './schema';
import type { Schema } from './schema';

export interface ChunkRow {
    id: string;
    flags: string;
    storedLen: number;
    rawLen: number;
    problem?: string;
}

export interface TreeRoot {
    id: string;
    label: string;
    root: TreeNode;
}

export interface RecordTable {
    struct: string;
    columns: string[];
    rows: string[][];
    /** The number of records in the file; rows holds the first ones. */
    total: number;
}

export interface NameSection {
    domain: number;
    label: string;
    names: string[];
}

export interface LuaInfo {
    size: number;
    hex: string;
    strings: string[];
}

export interface SchemaStruct {
    name: string;
    fields: string[];
}

export interface MetaRow {
    label: string;
    value: string;
}

/** Everything the viewer shows, apart from the tree nodes it asks for as it expands them. */
export interface ViewModel {
    fileName: string;
    fileSize: number;
    kind: 'kfxs' | 'legacy' | 'unknown';
    header?: FileHeader;
    problems: string[];
    chunks: ChunkRow[];
    meta: MetaRow[];
    trees: TreeRoot[];
    records?: RecordTable;
    config?: ConfigEntry[];
    names?: NameSection[];
    lua?: LuaInfo;
    schema?: SchemaStruct[];
    legacy?: LegacyInfo;
    summary?: Summary;
    sprites?: SpriteTable[];
    campaignData?: LuaInfo;
    /** The extension has written this file since the game last did. */
    editedOutside: boolean;
    /** A sentence for each damaged part, in plain words. */
    damage: string[];
}

export const MAX_RECORD_ROWS = 200;
/** The most nodes one request for children returns, whatever the viewer asks for. */
export const MAX_PAGE = 1000;
const HEX_BYTES = 256;
const MAX_STRINGS = 200;
const MIN_STRING = 4;

const META_LABELS: Readonly<Record<string, string>> = {
    textname: 'Save name',
    level_num: 'Level',
    campaign_name: 'Campaign',
    campaign_fname: 'Campaign file',
    player_name: 'Player',
    flags: 'Flags',
};

const TREE_LABELS: Readonly<Record<string, string>> = {
    GAME: 'Game state',
    ILVL: 'Campaign progress',
    PHDR: 'Replay header',
};

function describeFlags(flags: number): string {
    const names: string[] = [];
    if (flags & ChunkFlag.Zlib) {
        names.push('zlib');
    }
    if (flags & ChunkFlag.Required) {
        names.push('required');
    }
    if (flags & ChunkFlag.RawBytes) {
        names.push((flags & ChunkFlag.RawBigEndian) ? 'raw bytes (big endian)' : 'raw bytes');
    }
    return names.join(', ');
}

function unquote(text: string | undefined): string {
    if (text === undefined) {
        return '';
    }
    try {
        const parsed: unknown = JSON.parse(text);
        return typeof parsed === 'string' ? parsed : text;
    } catch {
        return text;
    }
}

function luaInfo(data: Uint8Array): LuaInfo {
    const rows: string[] = [];
    for (let at = 0; at < Math.min(data.length, HEX_BYTES); at += 16) {
        const row = Array.from(data.subarray(at, Math.min(at + 16, data.length)));
        rows.push(`${at.toString(16).padStart(4, '0')}  ${row.map(byte => byte.toString(16).padStart(2, '0')).join(' ')}`);
    }
    const strings: string[] = [];
    let run = '';
    for (let i = 0; i <= data.length && strings.length < MAX_STRINGS; i++) {
        const byte = i < data.length ? data[i] : 0;
        if (byte >= 0x20 && byte < 0x7f) {
            run += String.fromCharCode(byte);
            continue;
        }
        if (run.length >= MIN_STRING) {
            strings.push(run);
        }
        run = '';
    }
    return { size: data.length, hex: rows.join('\n'), strings };
}

function schemaSummary(schema: Schema): SchemaStruct[] {
    return schema.order.map(name => {
        const def = schema.structs.get(name);
        const fields = (def?.fields ?? []).map(field => {
            const base = field.type === StoredType.Struct ? field.subType : TYPE_NAMES[field.type];
            return `${field.name}: ${base}${field.dims.map(dim => `[${dim}]`).join('')}`;
        });
        return { name, fields };
    });
}

const SUBJECTS: Readonly<Record<string, string>> = {
    META: 'save title', SCHM: 'save description', NAMS: 'name list', CONF: 'level settings', GAME: 'game',
    ILVL: 'campaign progress', CILD: 'campaign script data', 'LUA ': 'level script', SPRN: 'mod graphics',
};

function damageLines(chunks: ChunkRow[], problems: string[]): string[] {
    const lines = chunks.filter(chunk => chunk.problem)
        .map(chunk => `The ${SUBJECTS[chunk.id] ?? 'extra'} part of this save is damaged; the rest can be read.`);
    if (lines.length === 0 && problems.length > 0) {
        lines.push('Parts of this save could not be read. It may be damaged or from a newer game.');
    }
    return lines;
}

/** A file opened in the viewer: what it shows, and the means to read tree nodes on demand. */
export class SaveDocumentModel {
    readonly view: ViewModel;
    private readonly readers = new Map<string, RecordReader>();
    /** The schema the file carries, when it could be read. */
    schema?: Schema;

    constructor(fileName: string, file: Uint8Array, private readonly tagged?: Tagged) {
        this.view = {
            fileName,
            fileSize: file.length,
            kind: 'unknown',
            problems: [],
            chunks: [],
            meta: [],
            trees: [],
            editedOutside: false,
            damage: [],
        };
        if (hasMagic(file)) {
            this.view.kind = 'kfxs';
            this.readKfxs(file);
            this.view.damage = damageLines(this.view.chunks, this.view.problems);
            return;
        }
        const legacy = parseLegacySave(file);
        if (legacy) {
            this.view.kind = 'legacy';
            this.view.legacy = legacy;
            return;
        }
        this.view.problems.push('This is not a KeeperFX save in the KFXS format. It may be older, or not a save at all.');
    }

    /** The children of a tree node, a page at a time. Never throws: a failure gives no children. */
    children(treeId: string, path: PathSeg[], start: number, limit: number): Children {
        const reader = this.readers.get(treeId);
        if (!reader) {
            return { nodes: [], total: 0 };
        }
        try {
            return reader.children(path, Math.max(0, start), Math.max(0, Math.min(limit, MAX_PAGE)));
        } catch {
            return { nodes: [], total: 0 };
        }
    }

    private readKfxs(file: Uint8Array): void {
        const view = this.view;
        const container = parseContainer(file);
        view.header = container.header;
        view.problems.push(...container.problems);

        const data = new Map<string, Uint8Array>();
        for (const chunk of container.chunks) {
            const unpacked = unpackChunk(file, chunk);
            if (unpacked.data && !data.has(chunk.id)) {
                data.set(chunk.id, unpacked.data);
            }
            view.chunks.push(this.chunkRow(chunk, unpacked.problem));
        }

        let schema: Schema | undefined;
        const schemaData = data.get('SCHM');
        if (schemaData) {
            const parsed = parseSchema(schemaData);
            schema = parsed.schema;
            if (parsed.problem) {
                view.problems.push(parsed.problem);
            }
        }
        if (schema) {
            view.schema = schemaSummary(schema);
            this.schema = schema;
        }

        const namesData = data.get('NAMS');
        let resolver: NameResolver | undefined;
        if (namesData) {
            try {
                const tables = parseNames(namesData);
                resolver = makeNameResolver(tables, this.tagged);
                view.names = tables.map(table => ({
                    domain: table.domain,
                    label: DOMAIN_LABELS[table.domain] ?? `Table ${table.domain}`,
                    names: table.names,
                }));
            } catch (error) {
                view.problems.push(`NAMS: ${(error as Error).message}`);
            }
        }

        const configData = data.get('CONF');
        if (configData) {
            try {
                view.config = parseConfigOverlay(configData);
            } catch (error) {
                view.problems.push(`CONF: ${(error as Error).message}`);
            }
        }

        const luaData = data.get('LUA ');
        if (luaData) {
            view.lua = luaInfo(luaData);
        }

        const campaignData = data.get('CILD');
        if (campaignData) {
            view.campaignData = luaInfo(campaignData);
        }

        view.editedOutside = container.chunks.some(chunk => chunk.id === 'EDIT');

        const spriteData = data.get('SPRN');
        if (spriteData) {
            try {
                view.sprites = parseSprites(spriteData);
            } catch (error) {
                const row = view.chunks.find(chunk => chunk.id === 'SPRN');
                if (row) {
                    row.problem ??= (error as Error).message;
                }
            }
        }

        if (!schema) {
            return;
        }
        for (const [id, struct] of Object.entries(CHUNK_STRUCT)) {
            const bytes = data.get(id);
            if (!bytes || !schema.structs.has(struct)) {
                continue;
            }
            try {
                const reader = new RecordReader(schema, bytes, struct, id === 'GAME' || id === 'ILVL' ? resolver : undefined, this.tagged);
                if (id === 'META') {
                    view.meta = this.metaRows(reader);
                } else {
                    this.readers.set(id, reader);
                    view.trees.push({ id, label: TREE_LABELS[id] ?? id, root: reader.rootNode() });
                }
            } catch (error) {
                view.problems.push(`${id}: ${(error as Error).message}`);
            }
        }

        const game = this.readers.get('GAME');
        if (game) {
            view.summary = buildSummary(game, view.meta,
                (view.names ?? []).map(section => ({ domain: section.domain, names: section.names })));
        }

        const records = data.get('RECS');
        const recordStruct = view.header ? recordStructFor(view.header.kind, schema) : undefined;
        if (records && recordStruct && schema.structs.has(recordStruct)) {
            try {
                view.records = this.recordTable(schema, records, recordStruct);
            } catch (error) {
                view.problems.push(`RECS: ${(error as Error).message}`);
            }
        }
    }

    private chunkRow(chunk: ChunkInfo, problem?: string): ChunkRow {
        return {
            id: chunk.id,
            flags: describeFlags(chunk.flags),
            storedLen: chunk.storedLen,
            rawLen: chunk.rawLen,
            problem: problem ?? chunk.problem,
        };
    }

    private metaRows(reader: RecordReader): MetaRow[] {
        const nodes = reader.children([], 0, 100).nodes;
        const rows: MetaRow[] = [];
        for (const node of nodes) {
            const label = META_LABELS[node.name];
            if (label) {
                rows.push({ label, value: unquote(node.value) });
            }
        }
        const part = (name: string): string => nodes.find(node => node.name === name)?.value ?? '?';
        rows.push({
            label: 'Game version',
            value: ['game_ver_major', 'game_ver_minor', 'game_ver_release', 'game_ver_build'].map(part).join('.'),
        });
        return rows;
    }

    private recordTable(schema: Schema, records: Uint8Array, struct: string): RecordTable {
        const set = splitRecords(schema, records, struct);
        const columns: string[] = [];
        const rows: string[][] = [];
        for (const span of set.spans.slice(0, MAX_RECORD_ROWS)) {
            const reader = new RecordReader(schema, records.subarray(span.offset, span.offset + span.length), struct);
            const nodes = reader.children([], 0, 1000).nodes;
            if (columns.length === 0) {
                columns.push(...nodes.map(node => node.name));
            }
            rows.push(nodes.map(node => unquote(node.value ?? `${node.type} (${node.childCount ?? 0})`)));
        }
        return { struct, columns, rows, total: set.spans.length };
    }
}
