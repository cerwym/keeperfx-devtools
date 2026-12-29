import { cString, latin1 } from './bytes';

/** What the catalogue entry of a save made before the KFXS format holds. */
export interface LegacyInfo {
    textname: string;
    levelNumber: number;
    campaignName: string;
    campaignFname: string;
    playerName: string;
    version: string;
}

// An old save starts with a chunk header (u32 length, u32 id "INFO", u32 version) and then the packed
// CatalogueEntry: u16 flags, char[30] name, i32 level, char[160] campaign, char[144] campaign file,
// char[64] player, four u16 version numbers.
const ENTRY_SIZE = 412;
const HEADER_SIZE = 12;

export function parseLegacySave(file: Uint8Array): LegacyInfo | undefined {
    if (file.length < HEADER_SIZE + ENTRY_SIZE) {
        return undefined;
    }
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    if (view.getUint32(0, true) !== ENTRY_SIZE || latin1(file.subarray(4, 8)) !== 'INFO') {
        return undefined;
    }
    const entry = file.subarray(HEADER_SIZE, HEADER_SIZE + ENTRY_SIZE);
    const at = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
    return {
        textname: cString(entry.subarray(2, 32)),
        levelNumber: at.getInt32(32, true),
        campaignName: cString(entry.subarray(36, 196)),
        campaignFname: cString(entry.subarray(196, 340)),
        playerName: cString(entry.subarray(340, 404)),
        version: [404, 406, 408, 410].map(offset => at.getUint16(offset, true)).join('.'),
    };
}
