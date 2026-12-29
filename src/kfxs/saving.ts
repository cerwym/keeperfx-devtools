import { parseContainer } from './container';
import { sameBytes } from './history';
import type { EditHistory } from './history';

export interface SaveFiles {
    /** undefined when the file is gone. */
    read(): Promise<Uint8Array | undefined>;
    write(bytes: Uint8Array): Promise<void>;
    writeBackup(bytes: Uint8Array): Promise<void>;
}

/** Writes the editor's state, unless something else has written the file since. */
export async function saveHistory(history: EditHistory, files: SaveFiles, keepBackup: boolean): Promise<'saved' | 'conflict'> {
    const bytes = history.current();
    const disk = await files.read();
    if (disk && history.changedOnDisk(disk)) {
        return 'conflict';
    }
    // A file without the edit mark was written by the game, so it is the original worth keeping.
    if (keepBackup && disk && !parseContainer(disk).chunks.some(chunk => chunk.id === 'EDIT')) {
        await files.writeBackup(disk);
    }
    await files.write(bytes);
    history.markSaved(bytes);
    return 'saved';
}

/** Picks up a file the game has rewritten, when no unsaved work would be lost. */
export function onDiskChange(history: EditHistory, disk: Uint8Array): boolean {
    if (history.dirty || sameBytes(disk, history.current())) {
        return false;
    }
    history.reload(disk);
    return true;
}
