import * as path from 'path';
import * as vscode from 'vscode';
import { SaveDocumentModel } from '../kfxs/model';
import type { HostMessage, ViewMessage } from './messages';

class SaveDocument implements vscode.CustomDocument {
    constructor(readonly uri: vscode.Uri, readonly model: SaveDocumentModel) {}

    dispose(): void {}
}

/** Opens KeeperFX save files (KFXS) in a read-only viewer. */
export class SaveViewerProvider implements vscode.CustomReadonlyEditorProvider<SaveDocument> {
    /** The editor that is the default for the game's own file names, and the one offered for any other .sav. */
    static readonly viewTypes = ['keeperfx.saveViewer', 'keeperfx.saveViewerAny'];

    static register(context: vscode.ExtensionContext): vscode.Disposable {
        const provider = new SaveViewerProvider(context);
        return vscode.Disposable.from(...SaveViewerProvider.viewTypes.map(viewType =>
            vscode.window.registerCustomEditorProvider(
                viewType,
                provider,
                { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false }
            )));
    }

    constructor(private readonly context: vscode.ExtensionContext) {}

    async openCustomDocument(uri: vscode.Uri): Promise<SaveDocument> {
        const bytes = await vscode.workspace.fs.readFile(uri);
        return new SaveDocument(uri, new SaveDocumentModel(path.basename(uri.path), bytes));
    }

    async resolveCustomEditor(document: SaveDocument, panel: vscode.WebviewPanel): Promise<void> {
        const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
        panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
        panel.webview.html = this.html(panel.webview, dist);
        const post = (message: HostMessage): Thenable<boolean> => panel.webview.postMessage(message);
        panel.webview.onDidReceiveMessage((message: ViewMessage) => {
            switch (message.type) {
                case 'ready':
                    void post({ type: 'model', model: document.model.view });
                    break;
                case 'children':
                    void post({
                        type: 'children',
                        requestId: message.requestId,
                        result: document.model.children(message.treeId, message.path, message.start, message.limit),
                    });
                    break;
                case 'openAsText':
                    void this.openAsText(document.uri);
                    break;
            }
        });
    }

    private async openAsText(uri: vscode.Uri): Promise<void> {
        try {
            await vscode.commands.executeCommand('vscode.openWith', uri, 'hexEditor.hexedit');
        } catch {
            await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
        }
    }

    private html(webview: vscode.Webview, dist: vscode.Uri): string {
        const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'saveViewer.js'));
        const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'saveViewer.css'));
        const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>KeeperFX save</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
    }
}
