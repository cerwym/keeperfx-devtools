import { ByteReader, ShortRead } from './bytes';

export const StoredType = {
    U8: 1, I8: 2, U16: 3, I16: 4, U32: 5, I32: 6, U64: 7, I64: 8,
    F32: 9, F64: 10, Bool8: 11, Str: 12, Struct: 13, Union: 14,
} as const;

/** Bytes of one stored element; 0 for struct and union. */
export const TYPE_SIZE: readonly number[] = [0, 1, 1, 2, 2, 4, 4, 8, 8, 4, 8, 1, 1, 0, 0];

export const TYPE_NAMES: readonly string[] = [
    '?', 'U8', 'I8', 'U16', 'I16', 'U32', 'I32', 'U64', 'I64', 'F32', 'F64', 'BOOL8', 'STR', 'STRUCT', 'UNION',
];

export interface UnionMember {
    name: string;
    /** Empty for a member that is raw bytes. */
    subType: string;
    rawSize: number;
}

export interface FieldDef {
    name: string;
    type: number;
    flags: number;
    dims: number[];
    subType: string;
    members: UnionMember[];
}

export interface StructDef {
    name: string;
    fields: FieldDef[];
}

export interface Schema {
    structs: Map<string, StructDef>;
    order: string[];
}

export interface SchemaResult {
    schema?: Schema;
    problem?: string;
}

const MAX_DIMS = 3;

function readField(reader: ByteReader): FieldDef {
    const name = reader.str('a field name');
    const type = reader.u8();
    const flags = reader.u8();
    const dimCount = reader.u8();
    if (type < StoredType.U8 || type > StoredType.Union || dimCount > MAX_DIMS) {
        throw new Error(`field ${name} is not valid`);
    }
    const dims: number[] = [];
    for (let i = 0; i < dimCount; i++) {
        dims.push(reader.u32());
    }
    const subType = reader.str('a type name');
    const members: UnionMember[] = [];
    if (type === StoredType.Union) {
        if (dimCount !== 0) {
            throw new Error(`union ${name} has dimensions`);
        }
        const count = reader.u16();
        for (let i = 0; i < count; i++) {
            members.push({ name: reader.str(), subType: reader.str(), rawSize: reader.u32() });
        }
    }
    return { name, type, flags, dims, subType, members };
}

export function parseSchema(data: Uint8Array): SchemaResult {
    try {
        const reader = new ByteReader(data);
        const count = reader.u32();
        const schema: Schema = { structs: new Map(), order: [] };
        for (let i = 0; i < count; i++) {
            const name = reader.str('a struct name');
            const fieldCount = reader.u16();
            const fields: FieldDef[] = [];
            for (let f = 0; f < fieldCount; f++) {
                fields.push(readField(reader));
            }
            schema.structs.set(name, { name, fields });
            schema.order.push(name);
        }
        if (reader.left() !== 0) {
            return { problem: 'the schema has extra bytes at its end' };
        }
        return { schema };
    } catch (error) {
        const reason = (error instanceof ShortRead || error instanceof Error) ? error.message : 'unreadable';
        return { problem: `the schema is damaged: ${reason}` };
    }
}
