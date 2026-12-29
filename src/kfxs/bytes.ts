/** Little-endian reads over a byte array. Reading past the end throws ShortRead. */
export class ShortRead extends Error {
    constructor(what: string) {
        super(`file ends inside ${what}`);
    }
}

export class ByteReader {
    readonly data: Uint8Array;
    pos: number;
    private readonly view: DataView;

    constructor(data: Uint8Array, pos = 0) {
        this.data = data;
        this.pos = pos;
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    }

    left(): number {
        return this.data.length - this.pos;
    }

    private need(count: number, what: string): number {
        if (count > this.left()) {
            throw new ShortRead(what);
        }
        const at = this.pos;
        this.pos += count;
        return at;
    }

    u8(what = 'a value'): number {
        return this.view.getUint8(this.need(1, what));
    }

    u16(what = 'a value'): number {
        return this.view.getUint16(this.need(2, what), true);
    }

    u32(what = 'a value'): number {
        return this.view.getUint32(this.need(4, what), true);
    }

    take(count: number, what = 'a value'): Uint8Array {
        const at = this.need(count, what);
        return this.data.subarray(at, at + count);
    }

    /** A string stored as u16 length plus bytes. */
    str(what = 'a string'): string {
        const length = this.u16(what);
        return latin1(this.take(length, what));
    }
}

export function latin1(bytes: Uint8Array): string {
    let text = '';
    for (let i = 0; i < bytes.length; i++) {
        text += String.fromCharCode(bytes[i]);
    }
    return text;
}

/** The text of a fixed-size char array: up to the first zero byte. */
export function cString(bytes: Uint8Array): string {
    const end = bytes.indexOf(0);
    return latin1(end < 0 ? bytes : bytes.subarray(0, end));
}
