import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

interface RawImageDocument extends vscode.CustomDocument {
    readonly pixels: Uint8Array;
    readonly width: number;
    readonly height: number;
}

export class RawImageEditorProvider implements vscode.CustomReadonlyEditorProvider<RawImageDocument> {
    private palette: Uint8Array | null = null;
    private readonly RAW_SIZE = 256 * 256;  // 256x256 pixels

    constructor(private readonly context: vscode.ExtensionContext) {}

    async openCustomDocument(
        uri: vscode.Uri,
        openContext: vscode.CustomDocumentOpenContext,
        token: vscode.CancellationToken
    ): Promise<RawImageDocument> {
        // Read the raw file data
        const fileData = await vscode.workspace.fs.readFile(uri);
        
        if (fileData.length !== this.RAW_SIZE) {
            throw new Error(`Invalid .raw file size: expected ${this.RAW_SIZE} bytes, got ${fileData.length} bytes`);
        }

        return {
            uri,
            pixels: fileData,
            width: 256,
            height: 256,
            dispose: () => {}
        };
    }

    async resolveCustomEditor(
        document: RawImageDocument,
        webviewPanel: vscode.WebviewPanel,
        token: vscode.CancellationToken
    ): Promise<void> {
        // Load palette if not already loaded
        if (!this.palette) {
            this.palette = await this.loadPalette();
        }

        // Configure webview
        webviewPanel.webview.options = {
            enableScripts: true
        };

        // Set initial HTML
        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, document);
    }

    private async loadPalette(): Promise<Uint8Array> {
        // Try to find palette.dat in the workspace
        const workspaceFolders = vscode.workspace.workspaceFolders;
        
        if (workspaceFolders) {
            // Try each workspace folder
            for (const folder of workspaceFolders) {
                const palettePath = path.join(folder.uri.fsPath, 'data', 'palette.dat');
                
                if (fs.existsSync(palettePath)) {
                    const paletteData = fs.readFileSync(palettePath);
                    
                    if (paletteData.length === 768) {  // 256 colors × 3 bytes (RGB)
                        vscode.window.showInformationMessage(`Loaded palette from ${path.basename(folder.uri.fsPath)}`);
                        return paletteData;
                    }
                }
            }
        }

        // If palette not found, show warning and use grayscale fallback
        vscode.window.showWarningMessage('Could not find palette.dat in workspace. Using grayscale fallback.');
        return this.createGrayscalePalette();
    }

    private createGrayscalePalette(): Uint8Array {
        const palette = new Uint8Array(768);
        for (let i = 0; i < 256; i++) {
            const value = Math.floor((i / 255) * 63);  // 6-bit value
            palette[i * 3] = value;     // R
            palette[i * 3 + 1] = value; // G
            palette[i * 3 + 2] = value; // B
        }
        return palette;
    }

    private getHtmlForWebview(webview: vscode.Webview, document: RawImageDocument): string {
        if (!this.palette) {
            return '<html><body><h3>Error: Palette not loaded</h3></body></html>';
        }

        // Convert indexed pixels to RGB using palette
        const rgbaData = this.convertToRGBA(document.pixels, this.palette);
        
        // Convert RGBA data to base64 for transmission to webview
        const rgbaBase64 = Buffer.from(rgbaData).toString('base64');

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Raw Image Viewer</title>
    <style>
        body {
            margin: 0;
            padding: 20px;
            background-color: var(--vscode-editor-background);
            color: var(--vscode-editor-foreground);
            font-family: var(--vscode-font-family);
            display: flex;
            flex-direction: column;
            height: 100vh;
        }
        .toolbar {
            display: flex;
            gap: 10px;
            padding: 10px 0;
            border-bottom: 1px solid var(--vscode-panel-border);
            margin-bottom: 20px;
        }
        button {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 6px 12px;
            cursor: pointer;
            border-radius: 2px;
        }
        button:hover {
            background-color: var(--vscode-button-hoverBackground);
        }
        .info {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            margin-left: auto;
        }
        .image-container {
            flex: 1;
            overflow: auto;
            display: flex;
            justify-content: center;
            align-items: flex-start;
            padding: 20px;
        }
        .canvas-wrapper {
            background-image: 
                linear-gradient(45deg, #404040 25%, transparent 25%),
                linear-gradient(-45deg, #404040 25%, transparent 25%),
                linear-gradient(45deg, transparent 75%, #404040 75%),
                linear-gradient(-45deg, transparent 75%, #404040 75%);
            background-size: 20px 20px;
            background-position: 0 0, 0 10px, 10px -10px, -10px 0px;
            display: inline-block;
        }
        canvas {
            image-rendering: pixelated;
            image-rendering: -moz-crisp-edges;
            image-rendering: crisp-edges;
        }
    </style>
</head>
<body>
    <div class="toolbar">
        <button onclick="setZoom(1)">Fit</button>
        <button onclick="setZoom(1, true)">100%</button>
        <button onclick="setZoom(2, true)">200%</button>
        <button onclick="setZoom(4, true)">400%</button>
        <button onclick="setZoom(8, true)">800%</button>
        <span class="info">${document.width}×${document.height} | 256 colors | ${path.basename(document.uri.fsPath)}</span>
    </div>
    <div class="image-container" id="container">
        <div class="canvas-wrapper">
            <canvas id="canvas" width="${document.width}" height="${document.height}"></canvas>
        </div>
    </div>
    <script>
        const canvas = document.getElementById('canvas');
        const ctx = canvas.getContext('2d');
        const container = document.getElementById('container');
        
        // Decode the RGBA data
        const rgbaBase64 = '${rgbaBase64}';
        const rgbaData = Uint8ClampedArray.from(atob(rgbaBase64), c => c.charCodeAt(0));
        
        // Create ImageData and put on canvas
        const imageData = new ImageData(rgbaData, ${document.width}, ${document.height});
        ctx.putImageData(imageData, 0, 0);
        
        let currentZoom = 2;
        
        function setZoom(scale, exact = false) {
            if (exact) {
                currentZoom = scale;
                canvas.style.width = (${document.width} * scale) + 'px';
                canvas.style.height = (${document.height} * scale) + 'px';
            } else {
                // Fit to container
                const containerWidth = container.clientWidth - 40;
                const containerHeight = container.clientHeight - 40;
                const scaleX = containerWidth / ${document.width};
                const scaleY = containerHeight / ${document.height};
                const fitScale = Math.min(scaleX, scaleY, 8); // Max 800%
                currentZoom = fitScale;
                canvas.style.width = (${document.width} * fitScale) + 'px';
                canvas.style.height = (${document.height} * fitScale) + 'px';
            }
        }
        
        // Start at 200% zoom for better visibility
        setZoom(2, true);
    </script>
</body>
</html>`;
    }

    private convertToRGBA(pixels: Uint8Array, palette: Uint8Array): Uint8Array {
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
}
