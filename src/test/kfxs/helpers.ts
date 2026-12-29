import * as fs from 'node:fs';
import * as path from 'node:path';
import { crc32, MAGIC } from '../../kfxs/container';

const FIXTURES = path.join(__dirname, '..', '..', '..', 'src', 'test', 'fixtures', 'kfxs');

/** The bytes of a fixture file. */
export function fixture(name: string): Uint8Array {
    return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)));
}

function u32(value: number): number[] {
    return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

function ascii(text: string): number[] {
    return Array.from(text).map(char => char.charCodeAt(0));
}

export interface TestChunk {
    id: string;
    flags: number;
    body: Uint8Array;
    /** The raw length to claim; the body's length when not given. */
    rawLen?: number;
}

/** A KFXS file made from parts, for the cases the real fixtures don't have. */
export function makeFile(kind: string, chunks: TestChunk[], major = 1): Uint8Array {
    const head = [...MAGIC, major & 0xff, major >> 8, 0, 0, ...ascii(kind)];
    const bytes: number[] = [...head, ...u32(crc32(Uint8Array.from(head)))];
    for (const chunk of chunks) {
        bytes.push(...ascii(chunk.id), ...u32(chunk.flags), ...u32(chunk.body.length),
            ...u32(chunk.rawLen ?? chunk.body.length), ...u32(crc32(chunk.body)), ...chunk.body);
    }
    return Uint8Array.from(bytes);
}

/** A copy of data with one byte changed. */
export function withByte(data: Uint8Array, offset: number, value: number): Uint8Array {
    const copy = data.slice();
    copy[offset] = value;
    return copy;
}

export interface TestField {
    name: string;
    type: number;
    dims?: number[];
    sub?: string;
    members?: { name: string; sub: string; raw: number }[];
}

function str(text: string): number[] {
    return [text.length & 0xff, text.length >> 8, ...ascii(text)];
}

/** The bytes of a SCHM chunk for the given structs. */
export function makeSchema(structs: { name: string; fields: TestField[] }[]): Uint8Array {
    const bytes: number[] = [...u32(structs.length)];
    for (const struct of structs) {
        bytes.push(...str(struct.name), struct.fields.length & 0xff, struct.fields.length >> 8);
        for (const field of struct.fields) {
            const dims = field.dims ?? [];
            bytes.push(...str(field.name), field.type, 3, dims.length);
            for (const dim of dims) {
                bytes.push(...u32(dim));
            }
            bytes.push(...str(field.sub ?? ''));
            if (field.members) {
                bytes.push(field.members.length & 0xff, field.members.length >> 8);
                for (const member of field.members) {
                    bytes.push(...str(member.name), ...str(member.sub), ...u32(member.raw));
                }
            }
        }
    }
    return Uint8Array.from(bytes);
}
