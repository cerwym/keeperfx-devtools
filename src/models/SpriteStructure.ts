import * as vscode from 'vscode';

/**
 * Format constants for sprite files
 */
export const PALETTE_DAT_SIZE = 768; // 256 colors × 3 bytes (RGB)
export const SPRITE_ENTRY_V1_SIZE = 6; // offset(4) + width(1) + height(1)
export const SPRITE_ENTRY_V2_SIZE = 8; // offset(4) + width(2) + height(2)

/**
 * Represents a single sprite's metadata from the TAB file
 */
export interface SpriteEntry {
    /** Byte offset in the DAT file where this sprite's data begins */
    offset: number;
    /** Width of the sprite in pixels */
    width: number;
    /** Height of the sprite in pixels */
    height: number;
}

/**
 * Represents the format version of the sprite TAB file
 */
export enum SpriteFormat {
    /** V1 format: 6 bytes per entry (uint32 offset, uint8 width, uint8 height) */
    V1 = 'v1',
    /** V2 format: 8 bytes per entry (uint32 offset, uint16 width, uint16 height) */
    V2 = 'v2'
}

/**
 * Custom document for DAT sprite viewer
 */
export interface DatDocument extends vscode.CustomDocument {
    /** The URI of the DAT file */
    readonly uri: vscode.Uri;
    /** The URI of the TAB file */
    readonly tabUri: vscode.Uri;
    /** Array of sprite metadata entries */
    readonly sprites: SpriteEntry[];
    /** The format version of the sprite file */
    readonly format: SpriteFormat;
    /** Raw DAT file data (RLE-encoded sprite pixels) */
    readonly datData: Uint8Array;
    /** Palette data (768 bytes: 256 colors × 3 bytes RGB) */
    readonly palette: Uint8Array;
}
