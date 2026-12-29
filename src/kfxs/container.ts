import * as zlib from 'node:zlib';
import { latin1 } from './bytes';

export const MAGIC = Uint8Array.from([0x4b, 0x46, 0x58, 0x53, 0x00, 0xff, 0x1a, 0x0a]);
export const HEADER_SIZE = 20;
export const CHUNK_HEADER_SIZE = 20;
export const MAX_RAW_LEN = 256 * 1024 * 1024;
export const SUPPORTED_MAJOR = 1;

export const ChunkFlag = {
    Zlib: 0x01,
    Required: 0x02,
    RawBytes: 0x08,
    RawBigEndian: 0x10,
} as const;

const KNOWN_CHUNKS = new Set(['META', 'SCHM', 'NAMS', 'GAME', 'CONF', 'ILVL', 'LUA ', 'RECS', 'PHDR', 'TURN']);

const CRC_TABLE: Uint32Array = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c >>> 0;
    }
    return table;
})();

export function crc32(data: Uint8Array): number {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
        c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

export interface FileHeader {
    major: number;
    minor: number;
    kind: string;
}

export interface ChunkInfo {
    id: string;
    flags: number;
    storedLen: number;
    rawLen: number;
    crc: number;
    bodyOffset: number;
    /** Set when the chunk can't be used; the text says why. */
    problem?: string;
}

export interface Container {
    header?: FileHeader;
    chunks: ChunkInfo[];
    /** Problems with the file as a whole. */
    problems: string[];
}

export function hasMagic(file: Uint8Array): boolean {
    if (file.length < MAGIC.length) {
        return false;
    }
    return MAGIC.every((byte, index) => file[index] === byte);
}

/** Reads the header and chunk table. Never throws: a damaged file gives what could be read, plus problems. */
export function parseContainer(file: Uint8Array): Container {
    const result: Container = { chunks: [], problems: [] };
    if (!hasMagic(file) || file.length < HEADER_SIZE) {
        result.problems.push('not a KFXS file');
        return result;
    }
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    result.header = {
        major: view.getUint16(8, true),
        minor: view.getUint16(10, true),
        kind: latin1(file.subarray(12, 16)),
    };
    if (view.getUint32(16, true) !== crc32(file.subarray(0, 16))) {
        result.problems.push('the file header is damaged (checksum)');
    }
    if (result.header.major > SUPPORTED_MAJOR) {
        result.problems.push(`made by a newer build (save format ${result.header.major})`);
        return result;
    }
    let pos = HEADER_SIZE;
    while (pos < file.length) {
        if (file.length - pos < CHUNK_HEADER_SIZE) {
            result.problems.push('the file ends inside a chunk header');
            break;
        }
        const chunk: ChunkInfo = {
            id: latin1(file.subarray(pos, pos + 4)),
            flags: view.getUint32(pos + 4, true),
            storedLen: view.getUint32(pos + 8, true),
            rawLen: view.getUint32(pos + 12, true),
            crc: view.getUint32(pos + 16, true),
            bodyOffset: pos + CHUNK_HEADER_SIZE,
        };
        result.chunks.push(chunk);
        const after = file.length - chunk.bodyOffset;
        if (chunk.storedLen > after) {
            chunk.problem = 'the chunk is longer than the file';
            break;
        }
        if (chunk.rawLen > MAX_RAW_LEN) {
            chunk.problem = 'the chunk is too large';
        } else if (!(chunk.flags & ChunkFlag.Zlib) && chunk.rawLen !== chunk.storedLen) {
            chunk.problem = 'the chunk has inconsistent lengths';
        } else if ((chunk.flags & ChunkFlag.Required) && !KNOWN_CHUNKS.has(chunk.id)) {
            chunk.problem = 'made by a newer build (unknown required chunk)';
        }
        pos = chunk.bodyOffset + chunk.storedLen;
        if (result.header.kind === 'REPL' && chunk.id === 'TURN') {
            break; // the rest of a replay is raw packet data
        }
    }
    return result;
}

export interface Unpacked {
    data?: Uint8Array;
    problem?: string;
}

/** Inflates a chunk and checks its CRC. The bytes are returned even when the CRC fails, with the problem. */
export function unpackChunk(file: Uint8Array, chunk: ChunkInfo): Unpacked {
    if (chunk.problem) {
        return { problem: chunk.problem };
    }
    const body = file.subarray(chunk.bodyOffset, chunk.bodyOffset + chunk.storedLen);
    let raw: Uint8Array;
    if (chunk.flags & ChunkFlag.Zlib) {
        try {
            raw = zlib.inflateSync(body, { maxOutputLength: chunk.rawLen });
        } catch {
            return { problem: 'the chunk can not be decompressed' };
        }
        if (raw.length !== chunk.rawLen) {
            return { problem: 'the chunk decompresses to the wrong length' };
        }
    } else {
        raw = body;
    }
    if (crc32(raw) !== chunk.crc) {
        return { data: raw, problem: 'the chunk failed its checksum' };
    }
    return { data: raw };
}
