import * as vscode from 'vscode';
import { MenuDefinition, ButtonDefinition } from '../models/MenuDefinition';

/**
 * Provider for the KeeperFX UI Editor custom editor
 */
export class UIEditorProvider implements vscode.CustomTextEditorProvider {

    public static register(context: vscode.ExtensionContext): vscode.Disposable {
        const provider = new UIEditorProvider(context);
        const providerRegistration = vscode.window.registerCustomEditorProvider(
            UIEditorProvider.viewType,
            provider,
            {
                webviewOptions: {
                    retainContextWhenHidden: true
                },
                supportsMultipleEditorsPerDocument: false
            }
        );
        return providerRegistration;
    }

    private static readonly viewType = 'keeperfx.uiEditor';

    constructor(
        private readonly context: vscode.ExtensionContext
    ) { }

    /**
     * Called when our custom editor is opened.
     */
    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel,
        _token: vscode.CancellationToken
    ): Promise<void> {
        
        // Setup initial content for the webview
        webviewPanel.webview.options = {
            enableScripts: true,
        };
        webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

        // Parse the menu definition
        let menuDefinition: MenuDefinition;
        try {
            menuDefinition = JSON.parse(document.getText());
        } catch (error) {
            vscode.window.showErrorMessage(`Failed to parse menu JSON: ${error}`);
            return;
        }

        // Send the menu definition to the webview
        webviewPanel.webview.postMessage({
            type: 'loadMenu',
            menu: menuDefinition,
            documentUri: document.uri.toString()
        });

        // Handle messages from the webview
        webviewPanel.webview.onDidReceiveMessage(
            async message => {
                switch (message.type) {
                    case 'updateMenu':
                        await this.updateDocument(document, message.menu);
                        return;
                    case 'validateMenu':
                        const errors = this.validateMenu(message.menu);
                        webviewPanel.webview.postMessage({
                            type: 'validationResult',
                            errors: errors
                        });
                        return;
                    case 'selectButton':
                        // Handle button selection
                        return;
                    case 'openSource':
                        // Open JSON source in split view
                        await vscode.commands.executeCommand('keeperfx.uiEditor.openSource', document.uri);
                        return;
                    case 'log':
                        console.log('Webview:', message.message);
                        return;
                }
            }
        );
    }

    /**
     * Get the static HTML used for the editor webview.
     */
    private getHtmlForWebview(webview: vscode.Webview): string {
        const scriptUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js')
        );
        const styleUri = webview.asWebviewUri(
            vscode.Uri.joinPath(this.context.extensionUri, 'media', 'ui-editor.css')
        );

        const nonce = getNonce();

        return /* html */`
            <!DOCTYPE html>
            <html lang="en">
            <head>
                <meta charset="UTF-8">
                <meta name="viewport" content="width=device-width, initial-scale=1.0">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
                <link href="${styleUri}" rel="stylesheet">
                <title>KeeperFX UI Editor</title>
            </head>
            <body>
                <div id="root"></div>
                <script nonce="${nonce}" src="${scriptUri}"></script>
            </body>
            </html>
        `;
    }

    /**
     * Update the document with new menu data
     */
    private async updateDocument(document: vscode.TextDocument, menu: MenuDefinition): Promise<void> {
        const json = JSON.stringify(menu, null, 2);
        const edit = new vscode.WorkspaceEdit();
        
        // Replace entire document content
        edit.replace(
            document.uri,
            new vscode.Range(0, 0, document.lineCount, 0),
            json
        );

        await vscode.workspace.applyEdit(edit);
    }

    /**
     * Validate menu definition
     */
    private validateMenu(menu: MenuDefinition): string[] {
        const errors: string[] = [];

        if (!menu.menu_id) {
            errors.push('Missing menu_id');
        }

        if (!menu.buttons || menu.buttons.length === 0) {
            errors.push('Menu must have at least one button');
        }

        const buttonIds = new Set<string>();
        menu.buttons.forEach((button, index) => {
            if (!button.id) {
                errors.push(`Button ${index} missing id`);
            } else if (buttonIds.has(button.id)) {
                errors.push(`Duplicate button id: ${button.id}`);
            } else {
                buttonIds.add(button.id);
            }

            if (!button.type) {
                errors.push(`Button ${button.id} missing type`);
            }

            if (button.position.x === undefined || button.position.y === undefined) {
                errors.push(`Button ${button.id} missing position`);
            }

            if (!button.size || !button.size.width || !button.size.height) {
                errors.push(`Button ${button.id} missing size`);
            }
        });

        return errors;
    }
}

function getNonce() {
    let text = '';
    const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 32; i++) {
        text += possible.charAt(Math.floor(Math.random() * possible.length));
    }
    return text;
}
