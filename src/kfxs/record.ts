import { domainOf } from './names';
import type { Tagged } from './names';
import { cString } from './bytes';
import { StoredType, TYPE_NAMES, TYPE_SIZE } from './schema';
import type { FieldDef, Schema, StructDef } from './schema';

export type PathSeg = string | number;
export type NodeKind = 'struct' | 'array' | 'scalar' | 'string' | 'union' | 'raw';

export interface TreeNode {
    path: PathSeg[];
    /** The field name, or [index] for an array element. */
    name: string;
    /** The stored type, or the struct name, with dimensions. */
    type: string;
    kind: NodeKind;
    /** The text of a leaf, or the member of a union. */
    value?: string;
    /** The number of children of a struct, array or union. */
    childCount?: number;
    /** What the value means, for example the config name an index points at. */
    note?: string;
    /** For a struct's field, the struct it belongs to. */
    owner?: string;
    /** The config table the value indexes. */
    domain?: number;
    /** The whole text of a string too long to show. */
    full?: string;
    /** The string's array holds more than this one text, so it must not be edited. */
    locked?: boolean;
}

export interface Location {
    offset: number;
    type: number;
    size: number;
    /** The struct and field, when the value is a field and not an array element. */
    structName?: string;
    fieldName?: string;
}

export interface Children {
    nodes: TreeNode[];
    total: number;
}

/** Gives the name an index field points at, or undefined. sibling reads a number field of the same struct. */
export type NameResolver = (structName: string, fieldName: string, value: number,
    sibling: (name: string) => number | undefined) => string | undefined;

interface StructCtx { kind: 'struct'; def: StructDef; offset: number }
interface ArrayCtx { kind: 'array'; field: FieldDef; offset: number; count: number }
interface UnionCtx { kind: 'union'; field: FieldDef; offset: number }
type Ctx = StructCtx | ArrayCtx | UnionCtx;

const MAX_DEPTH = 64;
const MAX_TEXT = 200;
const RAW_PREVIEW = 32;

/** Reads one record of a struct out of a chunk's bytes, node by node, using the schema stored in the file. */
export class RecordReader {
    private readonly schema: Schema;
    private readonly data: Uint8Array;
    private readonly view: DataView;
    private readonly rootName: string;
    private readonly resolver?: NameResolver;
    private readonly fixedCache = new Map<string, number | null>();
    private readonly offsetCache = new Map<string, number[]>();
    private readonly elementCache = new Map<string, number[]>();

    constructor(schema: Schema, data: Uint8Array, rootName: string, resolver?: NameResolver, private readonly tagged?: Tagged) {
        this.schema = schema;
        this.data = data;
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
        this.rootName = rootName;
        this.resolver = resolver;
        if (!schema.structs.has(rootName)) {
            throw new Error(`the schema has no struct ${rootName}`);
        }
    }

    /** The bytes the whole record occupies. Throws RangeError when the data ends inside it. */
    size(): number {
        return this.structSpan(this.rootName, 0, 0);
    }

    rootNode(): TreeNode {
        const def = this.struct(this.rootName);
        return { path: [], name: this.rootName, type: this.rootName, kind: 'struct', childCount: def.fields.length };
    }

    children(path: PathSeg[], start: number, limit: number): Children {
        const ctx = this.resolve(path);
        if (ctx.kind === 'struct') {
            const offsets = this.fieldOffsets(ctx.def, ctx.offset);
            const nodes: TreeNode[] = [];
            const end = Math.min(ctx.def.fields.length, start + limit);
            for (let i = start; i < end; i++) {
                nodes.push(this.fieldNode(ctx, path, i, offsets[i]));
            }
            return { nodes, total: ctx.def.fields.length };
        }
        if (ctx.kind === 'array') {
            return this.arrayChildren(ctx, path, start, limit);
        }
        const member = this.unionMember(ctx);
        if (member?.struct) {
            return this.children([...path, '\0member'], start, limit);
        }
        return { nodes: [], total: 0 };
    }

    /** Where a number or string field sits in the record; undefined for anything else. Never throws. */
    locate(path: PathSeg[]): Location | undefined {
        const last = path[path.length - 1];
        try {
            const ctx = this.resolve(path.slice(0, -1));
            if (ctx.kind === 'struct') {
                const index = ctx.def.fields.findIndex(field => field.name === last);
                const field = ctx.def.fields[index];
                const isString = field?.type === StoredType.Str && field.dims.length === 1;
                if (!field || field.type === StoredType.Struct || field.type === StoredType.Union
                    || (field.dims.length > 0 && !isString)) {
                    return undefined;
                }
                return {
                    offset: this.fieldOffsets(ctx.def, ctx.offset)[index], type: field.type, size: this.elemBytes(field),
                    structName: ctx.def.name, fieldName: field.name,
                };
            }
            if (ctx.kind !== 'array' || ctx.field.type === StoredType.Struct || typeof last !== 'number'
                || last < 0 || last >= ctx.count) {
                return undefined;
            }
            const size = this.elemBytes(ctx.field);
            return { offset: ctx.offset + last * size, type: ctx.field.type, size };
        } catch {
            return undefined;
        }
    }

    /** A numeric field's value, or undefined when the save has no such field. */
    number(path: PathSeg[]): number | undefined {
        const at = this.locate(path);
        if (!at || at.type === StoredType.Str) {
            return undefined;
        }
        try {
            return Number(this.readScalar(at.type, at.offset));
        } catch {
            return undefined;
        }
    }

    /** The number of elements of an array, 0 when there is no such array. */
    length(path: PathSeg[]): number {
        try {
            const ctx = this.resolve(path);
            return ctx.kind === 'array' ? ctx.count : 0;
        } catch {
            return 0;
        }
    }

    // ---- sizes -----------------------------------------------------------------------------------------

    private struct(name: string): StructDef {
        const def = this.schema.structs.get(name);
        if (!def) {
            throw new Error(`the schema has no struct ${name}`);
        }
        return def;
    }

    /** The number of elements of a field: the product of its dimensions, not counting a string's length. */
    private count(field: FieldDef): number {
        const dims = field.type === StoredType.Str ? field.dims.slice(0, -1) : field.dims;
        return dims.reduce((total, dim) => total * dim, 1);
    }

    private elemBytes(field: FieldDef): number {
        if (field.type === StoredType.Str) {
            return field.dims.length > 0 ? field.dims[field.dims.length - 1] : 1;
        }
        return TYPE_SIZE[field.type];
    }

    /** The size of a struct if every instance has the same size, otherwise null (it holds a union). */
    private fixedSize(name: string, depth = 0): number | null {
        const cached = this.fixedCache.get(name);
        if (cached !== undefined) {
            return cached;
        }
        if (depth > MAX_DEPTH) {
            throw new Error('the schema nests too deeply');
        }
        let total: number | null = 0;
        for (const field of this.struct(name).fields) {
            if (field.type === StoredType.Union) {
                total = null;
            } else if (field.type === StoredType.Struct) {
                const inner = this.fixedSize(field.subType, depth + 1);
                total = (total === null || inner === null) ? null : total + inner * this.count(field);
            } else if (total !== null) {
                total += this.count(field) * this.elemBytes(field);
            }
            if (total === null) {
                break;
            }
        }
        this.fixedCache.set(name, total);
        return total;
    }

    private structSpan(name: string, offset: number, depth: number): number {
        const fixed = this.fixedSize(name);
        if (fixed !== null) {
            this.check(offset, fixed, name);
            return fixed;
        }
        let at = offset;
        for (const field of this.struct(name).fields) {
            at += this.fieldSpan(field, at, depth + 1);
        }
        return at - offset;
    }

    private fieldSpan(field: FieldDef, offset: number, depth: number): number {
        if (depth > MAX_DEPTH) {
            throw new Error('the schema nests too deeply');
        }
        if (field.type === StoredType.Union) {
            return this.unionSpan(field, offset, depth);
        }
        if (field.type === StoredType.Struct) {
            const fixed = this.fixedSize(field.subType);
            if (fixed !== null) {
                const bytes = fixed * this.count(field);
                this.check(offset, bytes, field.name);
                return bytes;
            }
            let at = offset;
            for (let i = 0, count = this.count(field); i < count; i++) {
                at += this.structSpan(field.subType, at, depth + 1);
            }
            return at - offset;
        }
        const bytes = this.count(field) * this.elemBytes(field);
        this.check(offset, bytes, field.name);
        return bytes;
    }

    private unionSpan(field: FieldDef, offset: number, depth: number): number {
        this.check(offset, 1, field.name);
        const code = this.data[offset];
        if (code === 0) {
            return 1;
        }
        if (code > field.members.length) {
            throw new RangeError(`${field.name}: union member out of range`);
        }
        const member = field.members[code - 1];
        if (member.subType === '') {
            this.check(offset + 1, member.rawSize, field.name);
            return 1 + member.rawSize;
        }
        let at = offset + 1 + this.structSpan(member.subType, offset + 1, depth + 1);
        this.check(at, 2, field.name);
        const tail = this.view.getUint16(at, true);
        at += 2;
        if (tail > 0) {
            this.check(at, 2 + tail, field.name);
            at += 2 + tail;
        }
        return at - offset;
    }

    private check(offset: number, bytes: number, what: string): void {
        if (offset + bytes > this.data.length) {
            throw new RangeError(`the record ends inside ${what}`);
        }
    }

    // ---- locating nodes --------------------------------------------------------------------------------

    private fieldOffsets(def: StructDef, offset: number): number[] {
        const key = `${def.name}@${offset}`;
        const cached = this.offsetCache.get(key);
        if (cached) {
            return cached;
        }
        const offsets: number[] = [];
        let at = offset;
        for (const field of def.fields) {
            offsets.push(at);
            at += this.fieldSpan(field, at, 0);
        }
        this.offsetCache.set(key, offsets);
        return offsets;
    }

    private elementOffsets(field: FieldDef, offset: number): number[] {
        const key = `${field.name}@${offset}`;
        const cached = this.elementCache.get(key);
        if (cached) {
            return cached;
        }
        const offsets: number[] = [];
        let at = offset;
        for (let i = 0, count = this.count(field); i < count; i++) {
            offsets.push(at);
            at += this.structSpan(field.subType, at, 0);
        }
        this.elementCache.set(key, offsets);
        return offsets;
    }

    private elementOffset(field: FieldDef, offset: number, index: number): number {
        const fixed = this.fixedSize(field.subType);
        if (fixed !== null) {
            return offset + index * fixed;
        }
        return this.elementOffsets(field, offset)[index];
    }

    private contextForField(field: FieldDef, offset: number): Ctx | undefined {
        if (field.type === StoredType.Union) {
            return { kind: 'union', field, offset };
        }
        if (field.type === StoredType.Struct && field.dims.length === 0) {
            return { kind: 'struct', def: this.struct(field.subType), offset };
        }
        const isLeaf = field.dims.length === 0 || (field.type === StoredType.Str && field.dims.length === 1);
        if (isLeaf) {
            return undefined;
        }
        return { kind: 'array', field, offset, count: this.count(field) };
    }

    private unionMember(ctx: UnionCtx): { name: string; struct?: StructDef; rawSize: number; offset: number } | undefined {
        const code = this.data[ctx.offset];
        if (code === 0 || code > ctx.field.members.length) {
            return undefined;
        }
        const member = ctx.field.members[code - 1];
        return {
            name: member.name,
            struct: member.subType === '' ? undefined : this.struct(member.subType),
            rawSize: member.rawSize,
            offset: ctx.offset + 1,
        };
    }

    private resolve(path: PathSeg[]): Ctx {
        let ctx: Ctx = { kind: 'struct', def: this.struct(this.rootName), offset: 0 };
        for (const segment of path) {
            ctx = this.step(ctx, segment);
        }
        return ctx;
    }

    private step(ctx: Ctx, segment: PathSeg): Ctx {
        if (ctx.kind === 'struct') {
            const index = ctx.def.fields.findIndex(field => field.name === segment);
            if (index < 0) {
                throw new Error(`${ctx.def.name} has no field ${String(segment)}`);
            }
            const next = this.contextForField(ctx.def.fields[index], this.fieldOffsets(ctx.def, ctx.offset)[index]);
            if (!next) {
                throw new Error(`${String(segment)} has no children`);
            }
            return next;
        }
        if (ctx.kind === 'array') {
            if (typeof segment !== 'number' || segment < 0 || segment >= ctx.count || ctx.field.type !== StoredType.Struct) {
                throw new Error('not an element with children');
            }
            return { kind: 'struct', def: this.struct(ctx.field.subType), offset: this.elementOffset(ctx.field, ctx.offset, segment) };
        }
        const member = this.unionMember(ctx);
        if (segment !== '\0member' || !member?.struct) {
            throw new Error('the union has no members with children');
        }
        return { kind: 'struct', def: member.struct, offset: member.offset };
    }

    // ---- nodes -----------------------------------------------------------------------------------------

    private typeLabel(field: FieldDef): string {
        if (field.type === StoredType.Str) {
            const rows = field.dims.slice(0, -1);
            return `char[${this.elemBytes(field)}]${rows.map(dim => `[${dim}]`).join('')}`;
        }
        const base = field.type === StoredType.Struct ? field.subType : TYPE_NAMES[field.type];
        return base + field.dims.map(dim => `[${dim}]`).join('');
    }

    private fieldNode(ctx: StructCtx, path: PathSeg[], index: number, offset: number): TreeNode {
        const field = ctx.def.fields[index];
        const base = { path: [...path, field.name], name: field.name, type: this.typeLabel(field), owner: ctx.def.name };
        if (field.type === StoredType.Union) {
            return this.unionNode(base, { kind: 'union', field, offset });
        }
        const next = this.contextForField(field, offset);
        if (next?.kind === 'struct') {
            return { ...base, kind: 'struct', childCount: next.def.fields.length };
        }
        if (next?.kind === 'array') {
            return { ...base, kind: 'array', childCount: next.count };
        }
        if (field.type === StoredType.Str) {
            return { ...base, kind: 'string', ...this.stringParts(offset, this.elemBytes(field)) };
        }
        const raw = this.readScalar(field.type, offset);
        const node: TreeNode = { ...base, kind: 'scalar', value: this.formatScalar(field.type, raw) };
        if (this.resolver && typeof raw === 'number') {
            const sibling = (name: string): number | undefined => {
                const at = ctx.def.fields.findIndex(candidate => candidate.name === name);
                if (at < 0 || ctx.def.fields[at].dims.length > 0 || TYPE_SIZE[ctx.def.fields[at].type] === 0) {
                    return undefined;
                }
                const value = this.readScalar(ctx.def.fields[at].type, this.fieldOffsets(ctx.def, ctx.offset)[at]);
                return typeof value === 'number' ? value : undefined;
            };
            node.note = this.resolver(ctx.def.name, field.name, raw, sibling);
            node.domain = domainOf(ctx.def.name, field.name, sibling, this.tagged);
        }
        return node;
    }

    private unionNode(base: { path: PathSeg[]; name: string; type: string; owner: string }, ctx: UnionCtx): TreeNode {
        const member = this.unionMember(ctx);
        if (!member) {
            return { ...base, kind: 'union', value: '(none)', childCount: 0 };
        }
        if (member.struct) {
            return { ...base, kind: 'union', value: member.name, childCount: member.struct.fields.length };
        }
        const preview = Array.from(this.data.subarray(member.offset, member.offset + Math.min(member.rawSize, RAW_PREVIEW)))
            .map(byte => byte.toString(16).padStart(2, '0')).join(' ');
        const more = member.rawSize > RAW_PREVIEW ? ' ...' : '';
        return { ...base, kind: 'raw', value: `${member.name}: ${member.rawSize} bytes ${preview}${more}`, childCount: 0 };
    }

    private arrayChildren(ctx: ArrayCtx, path: PathSeg[], start: number, limit: number): Children {
        const nodes: TreeNode[] = [];
        const end = Math.min(ctx.count, start + limit);
        const field = ctx.field;
        for (let i = start; i < end; i++) {
            const base = { path: [...path, i], name: `[${i}]` };
            if (field.type === StoredType.Struct) {
                const def = this.struct(field.subType);
                nodes.push({ ...base, type: def.name, kind: 'struct', childCount: def.fields.length });
            } else if (field.type === StoredType.Str) {
                const capacity = this.elemBytes(field);
                nodes.push({ ...base, type: `char[${capacity}]`, kind: 'string', ...this.stringParts(ctx.offset + i * capacity, capacity) });
            } else {
                const size = TYPE_SIZE[field.type];
                const raw = this.readScalar(field.type, ctx.offset + i * size);
                nodes.push({ ...base, type: TYPE_NAMES[field.type], kind: 'scalar', value: this.formatScalar(field.type, raw) });
            }
        }
        return { nodes, total: ctx.count };
    }

    private stringParts(offset: number, capacity: number): { value: string; full?: string; locked?: boolean } {
        const bytes = this.data.subarray(offset, offset + capacity);
        const text = cString(bytes);
        const long = text.length > MAX_TEXT;
        const end = bytes.indexOf(0);
        return {
            value: JSON.stringify(long ? `${text.slice(0, MAX_TEXT)}...` : text),
            full: long ? text : undefined,
            locked: end >= 0 && bytes.subarray(end).some(byte => byte !== 0) ? true : undefined,
        };
    }

    private readScalar(type: number, offset: number): number | bigint {
        switch (type) {
            case StoredType.U8: case StoredType.Bool8: return this.view.getUint8(offset);
            case StoredType.I8: return this.view.getInt8(offset);
            case StoredType.U16: return this.view.getUint16(offset, true);
            case StoredType.I16: return this.view.getInt16(offset, true);
            case StoredType.U32: return this.view.getUint32(offset, true);
            case StoredType.I32: return this.view.getInt32(offset, true);
            case StoredType.U64: return this.view.getBigUint64(offset, true);
            case StoredType.I64: return this.view.getBigInt64(offset, true);
            case StoredType.F32: return this.view.getFloat32(offset, true);
            case StoredType.F64: return this.view.getFloat64(offset, true);
            default: throw new Error(`type ${type} is not a number`);
        }
    }

    private formatScalar(type: number, value: number | bigint): string {
        if (type === StoredType.Bool8 && (value === 0 || value === 1)) {
            return value === 1 ? 'true' : 'false';
        }
        if (type === StoredType.F32) {
            return String(Number(Number(value).toPrecision(7)));
        }
        return String(value);
    }
}
