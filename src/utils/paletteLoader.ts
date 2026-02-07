import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export const PALETTE_DAT_SIZE = 768; // 256 colors × 3 bytes (RGB)

let cachedPalette: Uint8Array | null = null;

/**
 * Loads a palette file from the workspace or from the same directory as a reference file.
 * Returns a Uint8Array of 768 bytes (256 colors × 3 bytes RGB, 6-bit values 0-63).
 * Results are cached for palette.dat only.
 * If not found, returns a grayscale fallback palette.
 * @param paletteName - Name of the palette file (default: 'png_conv_pal.dat' for sprite viewing).
 *                      Supports both .pal and .dat extensions.
 * @param referenceUri - Optional URI of a file to search near (e.g., the opened DAT file)
 */
export async function loadPalette(paletteName: string = 'png_conv_pal.dat', referenceUri?: vscode.Uri): Promise<Uint8Array> {
    // Return cached palette if available (only for palette.dat)
    if (paletteName === 'palette.dat' && cachedPalette) {
        return cachedPalette;
    }

    // If we have a reference file, try its directory first
    if (referenceUri) {
        const referenceDir = path.dirname(referenceUri.fsPath);
        const palettePath = path.join(referenceDir, paletteName);
        
        if (fs.existsSync(palettePath)) {
            const paletteData = fs.readFileSync(palettePath);
            
            if (paletteData.length === PALETTE_DAT_SIZE) {
                const palette = new Uint8Array(paletteData);
                if (paletteName === 'palette.dat') {
                    cachedPalette = palette;
                }
                return palette;
            }
        }
    }

    // Try to find palette file in the workspace
    const workspaceFolders = vscode.workspace.workspaceFolders;
    
    if (workspaceFolders) {
        // Try each workspace folder
        for (const folder of workspaceFolders) {
            const palettePath = path.join(folder.uri.fsPath, 'data', paletteName);
            
            if (fs.existsSync(palettePath)) {
                const paletteData = fs.readFileSync(palettePath);
                
                if (paletteData.length === PALETTE_DAT_SIZE) {
                    const palette = new Uint8Array(paletteData);
                    // Only cache palette.dat
                    if (paletteName === 'palette.dat') {
                        cachedPalette = palette;
                    }
                    return palette;
                }
            }
        }
    }

    // If palette not found, show warning and use grayscale fallback
    vscode.window.showWarningMessage(`Could not find ${paletteName} in workspace. Using grayscale fallback.`);
    const fallback = createGrayscalePalette();
    if (paletteName === 'palette.dat') {
        cachedPalette = fallback;
    }
    return fallback;
}

/**
 * Lists available palette files in the workspace or near a reference file.
 * Searches for .pal files (preferred) and .dat files that are exactly 768 bytes.
 * @param referenceUri - Optional URI of a file to search near (e.g., the opened DAT file)
 * @returns Array of palette filenames found
 */
export async function listAvailablePalettes(referenceUri?: vscode.Uri): Promise<string[]> {
    const palettes: Set<string> = new Set();
    
    // If we have a reference file, search its directory first
    if (referenceUri) {
        const referenceDir = path.dirname(referenceUri.fsPath);
        
        if (fs.existsSync(referenceDir)) {
            const files = fs.readdirSync(referenceDir);
            for (const file of files) {
                if (file.endsWith('.pal') || file.endsWith('.dat')) {
                    const filePath = path.join(referenceDir, file);
                    const stats = fs.statSync(filePath);
                    // Only include 768-byte palette files
                    if (stats.size === PALETTE_DAT_SIZE) {
                        palettes.add(file);
                    }
                }
            }
        }
    }
    
    // Also check workspace folders
    const workspaceFolders = vscode.workspace.workspaceFolders;
    
    if (workspaceFolders) {
        for (const folder of workspaceFolders) {
            const dataPath = path.join(folder.uri.fsPath, 'data');
            
            if (fs.existsSync(dataPath)) {
                const files = fs.readdirSync(dataPath);
                for (const file of files) {
                    // Check .pal files first (preferred format), then .dat files
                    if (file.endsWith('.pal') || file.endsWith('.dat')) {
                        const filePath = path.join(dataPath, file);
                        const stats = fs.statSync(filePath);
                        // Only include 768-byte palette files
                        if (stats.size === PALETTE_DAT_SIZE) {
                            palettes.add(file);
                        }
                    }
                }
                break; // Only check first workspace folder
            }
        }
    }
    
    return Array.from(palettes).sort();
}

/**
 * Clears the cached palette, forcing a reload on next call to loadPalette().
 */
export function clearPaletteCache(): void {
    cachedPalette = null;
}

/**
 * Converts indexed color pixels to RGBA format using the provided palette.
 * @param pixels - Uint8Array of palette indices (0-255)
 * @param palette - Uint8Array of 768 bytes (256 colors × 3 bytes RGB, 6-bit values)
 * @returns Uint8Array of RGBA data (4 bytes per pixel)
 */
export function convertIndexedToRGBA(pixels: Uint8Array, palette: Uint8Array): Uint8Array {
    const rgba = new Uint8Array(pixels.length * 4);
    
    for (let i = 0; i < pixels.length; i++) {
        const colorIndex = pixels[i];
        const paletteOffset = colorIndex * 3;
        
        // Palette uses 6-bit RGB (0-63), scale to 8-bit (0-255)
        const r = palette[paletteOffset] * 4;
        const g = palette[paletteOffset + 1] * 4;
        const b = palette[paletteOffset + 2] * 4;
        
        // Color index 0 is transparent
        const a = colorIndex === 0 ? 0 : 255;
        
        rgba[i * 4] = r;
        rgba[i * 4 + 1] = g;
        rgba[i * 4 + 2] = b;
        rgba[i * 4 + 3] = a;
    }
    
    return rgba;
}

/**
 * Creates a grayscale fallback palette (768 bytes).
 */
function createGrayscalePalette(): Uint8Array {
    const palette = new Uint8Array(PALETTE_DAT_SIZE);
    for (let i = 0; i < 256; i++) {
        const value = Math.floor((i / 255) * 63);  // 6-bit value
        palette[i * 3] = value;     // R
        palette[i * 3 + 1] = value; // G
        palette[i * 3 + 2] = value; // B
    }
    return palette;
}
