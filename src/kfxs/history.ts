import { applyEdits } from './edit';
import type { Edit } from './edit';
import type { Tagged } from './names';

export const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** An open save: the file as it is in the editor, and as it was last known on disk. */
export class EditHistory {
    private state: Uint8Array;
    private onDisk: Uint8Array;
    /** Goes up when something else wrote the file; undo steps from before then no longer apply. */
    generation = 0;

    constructor(original: Uint8Array, private readonly tagged?: Tagged, saved: Uint8Array = original) {
        this.state = original;
        this.onDisk = saved;
    }

    current(): Uint8Array {
        return this.state;
    }

    get saved(): Uint8Array {
        return this.onDisk;
    }

    get dirty(): boolean {
        return !sameBytes(this.state, this.onDisk);
    }

    apply(edits: Edit[]): { problem?: string; before?: Uint8Array; after?: Uint8Array } {
        const result = applyEdits(this.state, edits, this.tagged);
        if (!result.file) {
            return { problem: result.problem };
        }
        const before = this.state;
        this.state = result.file;
        return { before, after: result.file };
    }

    /** Puts back a state, for undo and redo. */
    set(state: Uint8Array): void {
        this.state = state;
    }

    markSaved(written: Uint8Array): void {
        this.onDisk = written;
    }

    /** Takes what is on disk, dropping unsaved work. */
    reload(disk: Uint8Array): void {
        if (!sameBytes(disk, this.onDisk)) {
            this.generation++;
        }
        this.state = disk;
        this.onDisk = disk;
    }

    /** Whether the file on disk is no longer what was opened or last saved. */
    changedOnDisk(disk: Uint8Array): boolean {
        return !sameBytes(disk, this.onDisk);
    }
}

/** A hot exit backup keeps what was on disk too, so a later save can tell whether the game has written since. */
export function packBackup(history: EditHistory): Uint8Array {
    const head = Buffer.alloc(4);
    head.writeUInt32LE(history.saved.length);
    return new Uint8Array(Buffer.concat([head, history.saved, history.current()]));
}

export function unpackBackup(bytes: Uint8Array): { saved: Uint8Array; current: Uint8Array } | undefined {
    const data = Buffer.from(bytes);
    if (data.length < 4 || data.readUInt32LE(0) > data.length - 4) {
        return undefined;
    }
    const end = 4 + data.readUInt32LE(0);
    return { saved: new Uint8Array(data.subarray(4, end)), current: new Uint8Array(data.subarray(end)) };
}
