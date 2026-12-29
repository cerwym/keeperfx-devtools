import { applyEdits } from './edit';
import type { Edit } from './edit';
import type { Tagged } from './names';

const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.from(a).equals(Buffer.from(b));

/** The states a save has been through since it was opened; each is the whole file. */
export class EditHistory {
    private states: Uint8Array[];
    private at = 0;
    private saved: Uint8Array;

    constructor(original: Uint8Array, private readonly tagged?: Tagged) {
        this.states = [original];
        this.saved = original;
    }

    current(): Uint8Array {
        return this.states[this.at];
    }

    get dirty(): boolean {
        return !same(this.current(), this.saved);
    }

    apply(edits: Edit[]): { problem?: string } {
        const result = applyEdits(this.current(), edits, this.tagged);
        if (!result.file) {
            return { problem: result.problem };
        }
        this.states = [...this.states.slice(0, this.at + 1), result.file];
        this.at++;
        return {};
    }

    /** Puts back unsaved work from a backup. */
    restore(state: Uint8Array): void {
        this.states = [...this.states.slice(0, this.at + 1), state];
        this.at++;
    }

    undo(): void {
        this.at = Math.max(0, this.at - 1);
    }

    redo(): void {
        this.at = Math.min(this.states.length - 1, this.at + 1);
    }

    markSaved(): void {
        this.saved = this.current();
    }

    /** Whether the file on disk is no longer what was opened or last saved. */
    changedOnDisk(disk: Uint8Array): boolean {
        return !same(disk, this.saved);
    }
}
