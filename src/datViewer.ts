import * as vscode from 'vscode';
import * as path from 'path';
import { DatDocument, SpriteEntry, SpriteFormat, SPRITE_ENTRY_V1_SIZE, SPRITE_ENTRY_V2_SIZE, PALETTE_DAT_SIZE } from './models/SpriteStructure';
import { loadPalette, listAvailablePalettes } from './utils/paletteLoader';
import { outputChannel } from './extension';

export class DatViewerProvider implements vscode.CustomReadonlyEditorProvider<DatDocument> {
    constructor(private readonly context: vscode.ExtensionContext) {}

    async openCustomDocument(
        uri: vscode.Uri,
        openContext: vscode.CustomDocumentOpenContext,
        token: vscode.CancellationToken
    ): Promise<DatDocument> {
        outputChannel?.show(true); // Show output channel (preservesFocus: true)
        outputChannel?.appendLine(`Opening DAT file: ${uri.fsPath}`);
        
        // Read the DAT file
        const datData = await vscode.workspace.fs.readFile(uri);
        
        // Check if this is a palette file (768 bytes)
        if (datData.length === PALETTE_DAT_SIZE) {
            throw new Error(`This appears to be a palette file, not a sprite sheet. Palette files cannot be displayed in the DAT viewer.`);
        }

        // Find the companion TAB file
        const tabUri = this.findTabFile(uri);
        if (!tabUri) {
            throw new Error(`Could not find companion .tab file for ${path.basename(uri.fsPath)}`);
        }
        
        // Check if TAB file actually exists
        try {
            await vscode.workspace.fs.stat(tabUri);
        } catch (error) {
            throw new Error(`This DAT file is not a sprite sheet. Sprite sheets require a companion .tab file, but ${path.basename(tabUri.fsPath)} was not found.`);
        }

        // Read and parse the TAB file
        const tabData = await vscode.workspace.fs.readFile(tabUri);
        const { sprites, format } = this.parseTabFile(tabData);

        outputChannel?.appendLine(`Parsed ${sprites.length} sprites from TAB file (format: ${format})`);

        if (sprites.length === 0) {
            throw new Error('No sprites found in TAB file');
        }

        // Load the default palette (png_conv_pal.dat is standard for sprite viewing)
        const palette = await loadPalette('png_conv_pal.dat', uri);
        outputChannel?.appendLine(`Loaded palette (${palette.length} bytes)`);

        return {
            uri,
            tabUri,
            sprites,
            format,
            datData,
            palette,
            dispose: () => {}
        };
    }

    async resolveCustomEditor(
        document: DatDocument,
        webviewPanel: vscode.WebviewPanel,
        token: vscode.CancellationToken
    ): Promise<void> {
        // Configure webview
        webviewPanel.webview.options = {
            enableScripts: true
        };

        // Get available palettes from the same directory as the DAT file
        const availablePalettes = await listAvailablePalettes(document.uri);
        outputChannel?.appendLine(`Found ${availablePalettes.length} palette files`);

        // Set initial HTML
        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview, document, availablePalettes);

        // Handle palette change messages from webview
        webviewPanel.webview.onDidReceiveMessage(async (message) => {
            if (message.type === 'changePalette') {
                outputChannel?.appendLine(`Changing palette to: ${message.paletteName}`);
                const newPalette = await loadPalette(message.paletteName, document.uri);
                const paletteBase64 = Buffer.from(newPalette).toString('base64');
                webviewPanel.webview.postMessage({
                    type: 'paletteChanged',
                    paletteBase64: paletteBase64
                });
                outputChannel?.appendLine(`Palette changed successfully`);
            }
        });
    }

    /**
     * Finds the companion TAB file for a given DAT file
     */
    private findTabFile(datUri: vscode.Uri): vscode.Uri | null {
        const datPath = datUri.fsPath;
        const basePath = datPath.replace(/\.dat$/i, '');
        const tabPath = basePath + '.tab';
        
        return vscode.Uri.file(tabPath);
    }

    /**
     * Parses a TAB file and returns sprite entries
     */
    private parseTabFile(tabData: Uint8Array): { sprites: SpriteEntry[], format: SpriteFormat } {
        // Detect format based on file size
        const isV1 = tabData.length % SPRITE_ENTRY_V1_SIZE === 0;
        const isV2 = tabData.length % SPRITE_ENTRY_V2_SIZE === 0;
        
        let format: SpriteFormat;
        let entrySize: number;
        
        if (isV1 && !isV2) {
            format = SpriteFormat.V1;
            entrySize = SPRITE_ENTRY_V1_SIZE;
        } else if (isV2 && !isV1) {
            format = SpriteFormat.V2;
            entrySize = SPRITE_ENTRY_V2_SIZE;
        } else if (isV1 && isV2) {
            // Ambiguous - prefer V1 as it's more common
            format = SpriteFormat.V1;
            entrySize = SPRITE_ENTRY_V1_SIZE;
        } else {
            throw new Error('Invalid TAB file format');
        }

        const numSprites = Math.floor(tabData.length / entrySize);
        const sprites: SpriteEntry[] = [];
        const view = new DataView(tabData.buffer, tabData.byteOffset, tabData.byteLength);

        for (let i = 0; i < numSprites; i++) {
            const baseOffset = i * entrySize;
            
            // Read offset (uint32, little-endian)
            const offset = view.getUint32(baseOffset, true);
            
            // Read width and height based on format
            let width: number;
            let height: number;
            
            if (format === SpriteFormat.V1) {
                width = view.getUint8(baseOffset + 4);
                height = view.getUint8(baseOffset + 5);
            } else {
                width = view.getUint16(baseOffset + 4, true);
                height = view.getUint16(baseOffset + 6, true);
            }
            
            sprites.push({ offset, width, height });
        }

        return { sprites, format };
    }

    /**
     * Generates the HTML content for the webview
     */
    private getHtmlForWebview(webview: vscode.Webview, document: DatDocument, availablePalettes: string[]): string {
        // Convert DAT data to base64 for transmission
        const datBase64 = Buffer.from(document.datData).toString('base64');
        const paletteBase64 = Buffer.from(document.palette).toString('base64');
        
        // Serialize sprite metadata
        const spritesJson = JSON.stringify(document.sprites);
        
        const fileName = path.basename(document.uri.fsPath);
        const totalSprites = document.sprites.length;

        return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>DAT Sprite Viewer</title>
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
            align-items: center;
            flex-wrap: wrap;
        }
        button {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
            border: none;
            padding: 6px 12px;
            cursor: pointer;
            border-radius: 2px;
            font-size: 12px;
        }
        button:hover {
            background-color: var(--vscode-button-hoverBackground);
        }
        button.active {
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
        select {
            background-color: var(--vscode-dropdown-background);
            color: var(--vscode-dropdown-foreground);
            border: 1px solid var(--vscode-dropdown-border);
            padding: 4px 8px;
            border-radius: 2px;
            font-size: 12px;
        }
        .info {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            margin-left: auto;
        }
        .view-container {
            flex: 1;
            overflow: auto;
            padding: 20px;
        }
        .grid-view {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
            gap: 15px;
        }
        .sprite-card {
            border: 1px solid var(--vscode-panel-border);
            border-radius: 4px;
            padding: 10px;
            background-color: var(--vscode-sideBar-background);
            display: flex;
            flex-direction: column;
            align-items: center;
            cursor: pointer;
        }
        .sprite-card:hover {
            background-color: var(--vscode-list-hoverBackground);
        }
        .sprite-card canvas {
            background-image: 
                linear-gradient(45deg, #404040 25%, transparent 25%),
                linear-gradient(-45deg, #404040 25%, transparent 25%),
                linear-gradient(45deg, transparent 75%, #404040 75%),
                linear-gradient(-45deg, transparent 75%, #404040 75%);
            background-size: 10px 10px;
            background-position: 0 0, 0 5px, 5px -5px, -5px 0px;
            image-rendering: pixelated;
            image-rendering: -moz-crisp-edges;
            image-rendering: crisp-edges;
            margin-bottom: 8px;
        }
        .sprite-info {
            font-size: 11px;
            color: var(--vscode-descriptionForeground);
            text-align: center;
        }
        .single-view {
            display: flex;
            justify-content: center;
            align-items: center;
            flex-direction: column;
        }
        .single-canvas-wrapper {
            background-image: 
                linear-gradient(45deg, #404040 25%, transparent 25%),
                linear-gradient(-45deg, #404040 25%, transparent 25%),
                linear-gradient(45deg, transparent 75%, #404040 75%),
                linear-gradient(-45deg, transparent 75%, #404040 75%);
            background-size: 20px 20px;
            background-position: 0 0, 0 10px, 10px -10px, -10px 0px;
            display: inline-block;
            margin-bottom: 20px;
        }
        .single-canvas-wrapper canvas {
            image-rendering: pixelated;
            image-rendering: -moz-crisp-edges;
            image-rendering: crisp-edges;
        }
        .sprite-details {
            font-size: 12px;
            color: var(--vscode-descriptionForeground);
            text-align: center;
        }
        .debug-panel {
            position: fixed;
            bottom: 0;
            left: 0;
            right: 0;
            background: var(--vscode-editor-background);
            border-top: 1px solid var(--vscode-panel-border);
            padding: 10px;
            max-height: 300px;
            overflow-y: auto;
            display: none;
            font-family: var(--vscode-font-family);
            font-size: 12px;
        }
        .debug-panel.visible {
            display: block;
        }
        .debug-section {
            margin-bottom: 10px;
        }
        .debug-title {
            font-weight: bold;
            color: var(--vscode-foreground);
            margin-bottom: 5px;
        }
        .debug-item {
            padding: 2px 0;
            color: var(--vscode-descriptionForeground);
        }
        .debug-error {
            color: var(--vscode-errorForeground);
        }
        .debug-warning {
            color: var(--vscode-editorWarning-foreground);
        }
        .debug-toggle {
            background: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
        }
    </style>
</head>
<body>
    <div class="toolbar">
        <button id="gridViewBtn" class="active" onclick="setViewMode('grid')">Grid View</button>
        <button id="singleViewBtn" onclick="setViewMode('single')">Single View</button>
        <select id="spriteSelector" style="display:none" onchange="displaySingleSprite()">
            <option value="">Select sprite...</option>
        </select>
        <span style="margin-left: 10px; margin-right: 5px; font-weight: bold;">Palette:</span>
        <select id="paletteSelector" onchange="changePalette()" style="min-width: 180px; font-weight: bold;">
            ${this.generatePaletteOptions(availablePalettes)}
        </select>
        <button onclick="setZoom(1)">Fit</button>
        <button onclick="setZoom(1, true)">100%</button>
        <button onclick="setZoom(2, true)">200%</button>
        <button onclick="setZoom(4, true)">400%</button>
        <button class="debug-toggle" onclick="toggleDebugPanel()">Debug Info</button>
        <span class="info">${fileName} | ${totalSprites} sprites | Format: ${document.format.toUpperCase()}</span>
    </div>
    <div class="view-container" id="viewContainer"></div>
    <div class="debug-panel" id="debugPanel">
        <div class="debug-section">
            <div class="debug-title">Sprite Data Info</div>
            <div class="debug-item">Total Sprites: <span id="debugTotalSprites">-</span></div>
            <div class="debug-item">DAT Data Size: <span id="debugDataSize">-</span> bytes</div>
            <div class="debug-item">Palette Size: <span id="debugPaletteSize">-</span> bytes</div>
            <div class="debug-item">Format: <span id="debugFormat">-</span></div>
        </div>
        <div class="debug-section">
            <div class="debug-title">Rendering Issues</div>
            <div id="debugIssues" class="debug-item">No issues detected</div>
        </div>
    </div>
    
    <script>
        // Decode data
        const datBase64 = '${datBase64}';
        const paletteBase64 = '${paletteBase64}';
        const datData = Uint8Array.from(atob(datBase64), c => c.charCodeAt(0));
        let palette = Uint8Array.from(atob(paletteBase64), c => c.charCodeAt(0));
        const sprites = ${spritesJson};
        const formatType = '${document.format.toUpperCase()}';
        
        let currentViewMode = 'grid';
        let currentZoom = 2;
        let currentSpriteIndex = 0;
        
        // Debug tracking
        const debugIssues = [];
        
        // Update debug panel with initial data
        function updateDebugInfo() {
            document.getElementById('debugTotalSprites').textContent = sprites.length;
            document.getElementById('debugDataSize').textContent = datData.length.toLocaleString();
            document.getElementById('debugPaletteSize').textContent = palette.length;
            document.getElementById('debugFormat').textContent = formatType;
            
            const issuesDiv = document.getElementById('debugIssues');
            if (debugIssues.length === 0) {
                issuesDiv.innerHTML = '<span style="color: var(--vscode-testing-iconPassed);">✓ No issues detected</span>';
            } else {
                issuesDiv.innerHTML = debugIssues.map(function(issue) {
                    return '<div class="debug-' + issue.type + '">' + issue.message + '</div>';
                }).join('');
            }
        }
        
        function toggleDebugPanel() {
            const panel = document.getElementById('debugPanel');
            panel.classList.toggle('visible');
        }
        
        /**
         * Converts a palette index to RGBA
         */
        function paletteToRGBA(index) {
            const paletteOffset = index * 3;
            const r = palette[paletteOffset] * 4;     // 6-bit to 8-bit
            const g = palette[paletteOffset + 1] * 4;
            const b = palette[paletteOffset + 2] * 4;
            const a = index === 0 ? 0 : 255;          // Color 0 = transparent
            return [r, g, b, a];
        }
        
        /**
         * Decodes RLE sprite data using KeeperFX format
         * Format: Line-based RLE with signed byte commands
         * - 0: End of line
         * - Positive N: Draw N pixels (followed by N palette indices)
         * - Negative N: Skip |N| transparent pixels (color index 0)
         */
        function decodeSpriteData(offset, size, width, height) {
            const pixelCount = width * height;
            const pixels = new Uint8Array(pixelCount);
            
            // Validate offset and size
            if (offset < 0 || offset >= datData.length) {
                console.error('Invalid sprite offset: ' + offset + ' (data length: ' + datData.length + ')');
                return pixels; // Return transparent sprite
            }
            
            let dataPos = offset;
            const dataEnd = Math.min(offset + size, datData.length);
            let outputPos = 0;
            
            // Decode each scanline
            for (let y = 0; y < height && outputPos < pixelCount; y++) {
                let x = 0;
                const lineStart = outputPos;
                
                // Process commands until end of line or end of data
                while (x < width && dataPos < dataEnd) {
                    // Read command byte (as signed 8-bit integer)
                    let command = datData[dataPos++];
                    
                    // Convert to signed byte (-128 to 127)
                    if (command > 127) {
                        command = command - 256;
                    }
                    
                    if (command === 0) {
                        // End of line marker
                        break;
                    }
                    else if (command < 0) {
                        // SKIP COMMAND: Skip |command| transparent pixels
                        const skipCount = Math.min(-command, width - x);
                        for (let i = 0; i < skipCount; i++) {
                            if (outputPos < pixelCount) {
                                pixels[outputPos++] = 0;  // Color index 0 = transparent
                            }
                            x++;
                        }
                    }
                    else {
                        // DRAW COMMAND: Draw 'command' pixels (followed by 'command' palette indices)
                        // We must consume ALL 'command' bytes from the stream, even if we can't draw them all
                        const pixelsToRead = Math.min(command, dataEnd - dataPos);
                        const pixelsToDraw = Math.min(command, width - x);
                        
                        // Read and draw what we can
                        for (let i = 0; i < pixelsToRead; i++) {
                            const colorIndex = datData[dataPos++];
                            if (i < pixelsToDraw && outputPos < pixelCount) {
                                pixels[outputPos++] = colorIndex;
                            }
                        }
                        x += pixelsToDraw;
                        
                        // If we couldn't read all the pixel data, the stream is corrupted
                        if (pixelsToRead < command) {
                            console.warn('Sprite RLE data ended mid-command at line ' + y + ' (expected ' + command + ' bytes, got ' + pixelsToRead + ')');
                            // Fill rest of line with transparent
                            while (x < width && outputPos < pixelCount) {
                                pixels[outputPos++] = 0;
                                x++;
                            }
                            break;
                        }
                    }
                }
                
                // Fill remaining pixels in line with transparent (if any)
                while (x < width && outputPos < pixelCount) {
                    pixels[outputPos++] = 0;
                    x++;
                }
            }
            
            return pixels;
        }
        
        /**
         * Converts indexed pixels to RGBA
         */
        function indexedToRGBA(pixels) {
            const rgba = new Uint8ClampedArray(pixels.length * 4);
            for (let i = 0; i < pixels.length; i++) {
                const [r, g, b, a] = paletteToRGBA(pixels[i]);
                rgba[i * 4] = r;
                rgba[i * 4 + 1] = g;
                rgba[i * 4 + 2] = b;
                rgba[i * 4 + 3] = a;
            }
            return rgba;
        }
        
        /**
         * Renders a sprite to a canvas
         */
        function renderSprite(canvas, spriteIndex) {
            const sprite = sprites[spriteIndex];
            
            // Calculate size: find the next sprite's offset, or use end of data
            // Note: This assumes sprites are stored sequentially, which should be true for KeeperFX
            let size;
            if (spriteIndex < sprites.length - 1) {
                const nextSprite = sprites[spriteIndex + 1];
                size = nextSprite.offset - sprite.offset;
                
                // Sanity check: if size is negative, sprites may not be sequential
                if (size < 0) {
                    console.error('Sprite #' + spriteIndex + ': Negative size ' + size + ' (offset: ' + sprite.offset + ', next offset: ' + nextSprite.offset + '). Sprites may not be sequential in TAB file.');
                    // Use a large upper bound instead
                    size = datData.length - sprite.offset;
                }
            } else {
                // Last sprite - use remaining data
                size = datData.length - sprite.offset;
            }
            
            canvas.width = sprite.width;
            canvas.height = sprite.height;
            
            if (sprite.width === 0 || sprite.height === 0) {
                return;
            }
            
            // Validate sprite metadata
            if (sprite.offset < 0 || sprite.offset >= datData.length) {
                const msg = 'Sprite #' + spriteIndex + ': Invalid offset ' + sprite.offset + ' (data length: ' + datData.length + ')';
                console.error(msg);
                debugIssues.push({ type: 'error', message: msg });
                updateDebugInfo();
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ff0000';
                ctx.fillRect(0, 0, sprite.width, sprite.height);
                return;
            }
            
            if (size <= 0) {
                const msg = 'Sprite #' + spriteIndex + ': Invalid size ' + size + ' (offset: ' + sprite.offset + ')';
                console.warn(msg);
                debugIssues.push({ type: 'warning', message: msg });
                updateDebugInfo();
                // Render as transparent/empty
                return;
            }
            
            try {
                const ctx = canvas.getContext('2d');
                const pixels = decodeSpriteData(sprite.offset, size, sprite.width, sprite.height);
                const rgbaData = indexedToRGBA(pixels);
                const imageData = new ImageData(rgbaData, sprite.width, sprite.height);
                ctx.putImageData(imageData, 0, 0);
            } catch (err) {
                // If rendering fails, fill with red to indicate error
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ff0000';
                ctx.fillRect(0, 0, sprite.width, sprite.height);
                const msg = 'Failed to render sprite #' + spriteIndex + ' (' + sprite.width + 'x' + sprite.height + ', offset: ' + sprite.offset + ', size: ' + size + ')';
                console.error(msg, err);
                debugIssues.push({ type: 'error', message: msg });
                updateDebugInfo();
            }
        }
        
        /**
         * Displays grid view of all sprites
         */
        function displayGridView() {
            debugIssues.length = 0; // Clear previous issues
            const container = document.getElementById('viewContainer');
            container.innerHTML = '';
            container.className = 'view-container';
            
            const gridDiv = document.createElement('div');
            gridDiv.className = 'grid-view';
            
            for (let i = 0; i < sprites.length; i++) {
                const sprite = sprites[i];
                
                const card = document.createElement('div');
                card.className = 'sprite-card';
                card.onclick = () => {
                    currentSpriteIndex = i;
                    setViewMode('single');
                };
                
                const canvas = document.createElement('canvas');
                renderSprite(canvas, i);
                
                // Scale canvas for display
                const maxSize = 100;
                const scale = Math.min(maxSize / sprite.width, maxSize / sprite.height, 4);
                canvas.style.width = (sprite.width * scale) + 'px';
                canvas.style.height = (sprite.height * scale) + 'px';
                
                const info = document.createElement('div');
                info.className = 'sprite-info';
                info.textContent = '#' + i + ' | ' + sprite.width + '×' + sprite.height;
                
                card.appendChild(canvas);
                card.appendChild(info);
                gridDiv.appendChild(card);
            }
            
            container.appendChild(gridDiv);
            updateDebugInfo(); // Update after all sprites rendered
        }
        
        /**
         * Displays a single sprite
         */
        function displaySingleSprite() {
            debugIssues.length = 0; // Clear previous issues
            const selector = document.getElementById('spriteSelector');
            const index = parseInt(selector.value);
            if (isNaN(index)) return;
            
            currentSpriteIndex = index;
            
            const container = document.getElementById('viewContainer');
            container.innerHTML = '';
            container.className = 'view-container';
            
            const singleDiv = document.createElement('div');
            singleDiv.className = 'single-view';
            
            const wrapper = document.createElement('div');
            wrapper.className = 'single-canvas-wrapper';
            
            const canvas = document.createElement('canvas');
            renderSprite(canvas, index);
            
            // Apply zoom
            canvas.style.width = (sprites[index].width * currentZoom) + 'px';
            canvas.style.height = (sprites[index].height * currentZoom) + 'px';
            
            const details = document.createElement('div');
            details.className = 'sprite-details';
            details.innerHTML = 
                '<strong>Sprite #' + index + '</strong><br>' +
                'Size: ' + sprites[index].width + '×' + sprites[index].height + 'px<br>' +
                'Offset: ' + sprites[index].offset + ' bytes<br>' +
                'Zoom: ' + Math.round(currentZoom * 100) + '%';
            
            wrapper.appendChild(canvas);
            singleDiv.appendChild(wrapper);
            singleDiv.appendChild(details);
            updateDebugInfo(); // Update after sprite rendered
            container.appendChild(singleDiv);
        }
        
        /**
         * Sets the view mode
         */
        function setViewMode(mode) {
            currentViewMode = mode;
            
            const gridBtn = document.getElementById('gridViewBtn');
            const singleBtn = document.getElementById('singleViewBtn');
            const selector = document.getElementById('spriteSelector');
            
            if (mode === 'grid') {
                gridBtn.classList.add('active');
                singleBtn.classList.remove('active');
                selector.style.display = 'none';
                displayGridView();
            } else {
                gridBtn.classList.remove('active');
                singleBtn.classList.add('active');
                selector.style.display = 'inline-block';
                
                // Populate selector if empty
                if (selector.options.length === 1) {
                    for (let i = 0; i < sprites.length; i++) {
                        const option = document.createElement('option');
                        option.value = i;
                        option.textContent = '#' + i + ' - ' + sprites[i].width + '×' + sprites[i].height;
                        selector.appendChild(option);
                    }
                }
                
                selector.value = currentSpriteIndex;
                displaySingleSprite();
            }
        }
        
        /**
         * Sets zoom level
         */
        function setZoom(scale, exact = false) {
            currentZoom = scale;
            if (currentViewMode === 'single') {
                displaySingleSprite();
            }
        }
        
        // Handle palette changes from extension
        window.addEventListener('message', event => {
            const message = event.data;
            if (message.type === 'paletteChanged') {
                // Update palette data
                const newPaletteBase64 = message.paletteBase64;
                palette = Uint8Array.from(atob(newPaletteBase64), c => c.charCodeAt(0));
                
                // Re-render current view
                if (currentViewMode === 'grid') {
                    displayGridView();
                } else {
                    displaySingleSprite();
                }
            }
        });
        
        // Palette change function
        function changePalette() {
            const selector = document.getElementById('paletteSelector');
            const paletteName = selector.value;
            
            // Send message to extension to load new palette
            vscode.postMessage({
                type: 'changePalette',
                paletteName: paletteName
            });
        }
        
        // VS Code API for messaging
        const vscode = acquireVsCodeApi();
        
        // Initialize
        updateDebugInfo();
        displayGridView();
    </script>
</body>
</html>`;
    }

    /**
     * Generates HTML options for palette selector
     */
    private generatePaletteOptions(palettes: string[]): string {
        if (palettes.length === 0) {
            return '<option value="png_conv_pal.dat">png_conv_pal.dat (default)</option>';
        }

        // Prioritize commonly used palettes (.pal files are native format, .dat are conversion files)
        const priorityOrder = [
            'png_conv_pal.dat',  // Recommended for sprites
            'palette.dat',        // Main game palette
            'dogpal.pal',         // Common effect palettes
            'vampal.pal',
            'lightng.pal',
            'pal00000.dat',       // Game state palettes
            'pal00001.dat',
            'pal00002.dat',
            'pal00003.dat',
            'pal00004.dat'
        ];
        
        const sortedPalettes = [...palettes].sort((a, b) => {
            const aIndex = priorityOrder.indexOf(a);
            const bIndex = priorityOrder.indexOf(b);
            
            // Both in priority list - sort by priority
            if (aIndex !== -1 && bIndex !== -1) {
                return aIndex - bIndex;
            }
            // Only a is in priority list
            if (aIndex !== -1) {
                return -1;
            }
            // Only b is in priority list
            if (bIndex !== -1) {
                return 1;
            }
            // Neither in priority list - prefer .pal over .dat, then alphabetical
            const aIsPal = a.endsWith('.pal');
            const bIsPal = b.endsWith('.pal');
            if (aIsPal && !bIsPal) {
                return -1;
            }
            if (!aIsPal && bIsPal) {
                return 1;
            }
            return a.localeCompare(b);
        });

        return sortedPalettes.map(palette => {
            const isDefault = palette === 'png_conv_pal.dat';
            const selected = isDefault ? ' selected' : '';
            const label = isDefault ? `${palette} (recommended)` : palette;
            return `<option value="${palette}"${selected}>${label}</option>`;
        }).join('\n            ');
    }
}
