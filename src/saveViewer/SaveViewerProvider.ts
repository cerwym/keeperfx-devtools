import * as path from 'path';
import * as vscode from 'vscode';
import type { CodeLinks } from '../codeLink/linkProvider';
import { editable, goldEdits, healthEdit } from '../kfxs/edit';
import type { Edit } from '../kfxs/edit';
import { EditHistory } from '../kfxs/history';
import { pathsTo } from '../kfxs/locate';
import type { FieldPath } from '../kfxs/locate';
import { SaveDocumentModel } from '../kfxs/model';
import type { Tagged } from '../kfxs/names';
import { copyText } from '../kfxs/summary';
import type { HostMessage, ViewMessage } from './messages';

const DEVELOPER_VIEW = 'keeperfx.saveViewer.developerView';
const TREES: Readonly<Record<string, string>> = { Game: 'GAME', IntralevelData: 'ILVL' };

class SaveDocument implements vscode.CustomDocument {
    history: EditHistory;
    model: SaveDocumentModel;
    panel?: vscode.WebviewPanel;
    pendingReveal?: { treeId: string; path: FieldPath['path'] };
    ready = false;

    constructor(readonly uri: vscode.Uri, bytes: Uint8Array, private readonly tagged?: Tagged) {
        this.history = new EditHistory(bytes, tagged);
        this.model = this.decode();
    }

    reset(bytes: Uint8Array): void {
        this.history = new EditHistory(bytes, this.tagged);
        this.model = this.decode();
    }

    decode(): SaveDocumentModel {
        return new SaveDocumentModel(path.basename(this.uri.path), this.history.current(), this.tagged);
    }

    dispose(): void {}
}

/** The viewer and editor for KeeperFX save files (KFXS). */
export class SaveViewerProvider implements vscode.CustomEditorProvider<SaveDocument> {
    /** The editor that is the default for the game's own file names, and the one offered for any other .sav. */
    static readonly viewTypes = ['keeperfx.saveViewer', 'keeperfx.saveViewerAny'];

    private readonly changes = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<SaveDocument>>();
    readonly onDidChangeCustomDocument = this.changes.event;
    private readonly open = new Set<SaveDocument>();
    private lastActive?: SaveDocument;
    private warned = false;

    static register(context: vscode.ExtensionContext, links: CodeLinks): { provider: SaveViewerProvider; disposable: vscode.Disposable } {
        const provider = new SaveViewerProvider(context, links);
        const disposable = vscode.Disposable.from(...SaveViewerProvider.viewTypes.map(viewType =>
            vscode.window.registerCustomEditorProvider(viewType, provider,
                { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false })));
        return { provider, disposable };
    }

    constructor(private readonly context: vscode.ExtensionContext, private readonly links: CodeLinks) {
        context.subscriptions.push(links.onDidChange(() => this.open.forEach(document => void this.postState(document))));
    }

    async openCustomDocument(uri: vscode.Uri, openContext: vscode.CustomDocumentOpenContext): Promise<SaveDocument> {
        const tagged = await this.links.tagged();
        const document = new SaveDocument(uri, await vscode.workspace.fs.readFile(uri), tagged);
        if (openContext.backupId) {
            document.history.restore(await vscode.workspace.fs.readFile(vscode.Uri.parse(openContext.backupId)));
            document.model = document.decode();
        }
        this.open.add(document);
        return document;
    }

    async resolveCustomEditor(document: SaveDocument, panel: vscode.WebviewPanel): Promise<void> {
        const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist');
        document.panel = panel;
        this.lastActive = document;
        panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
        panel.webview.html = this.html(panel.webview, dist);
        panel.onDidChangeViewState(() => {
            if (panel.active) {
                this.lastActive = document;
            }
        });
        panel.onDidDispose(() => {
            this.open.delete(document);
            if (this.lastActive === document) {
                this.lastActive = [...this.open].pop();
            }
        });
        panel.webview.onDidReceiveMessage((message: ViewMessage) => void this.receive(document, message));
    }

    private post(document: SaveDocument, message: HostMessage): void {
        void document.panel?.webview.postMessage(message);
    }

    private async postState(document: SaveDocument): Promise<void> {
        const check = editable(document.history.current());
        const linkable = await this.links.linkable();
        this.post(document, {
            type: 'state',
            state: {
                model: document.model.view,
                developerView: this.context.globalState.get(DEVELOPER_VIEW, false),
                readOnly: check.ok ? undefined : check.reason,
                linkable,
            },
        });
    }

    private async receive(document: SaveDocument, message: ViewMessage): Promise<void> {
        switch (message.type) {
            case 'ready':
                await this.postState(document);
                document.ready = true;
                this.sendReveal(document);
                break;
            case 'children':
                this.post(document, {
                    type: 'children',
                    requestId: message.requestId,
                    result: document.model.children(message.treeId, message.path, message.start, message.limit),
                });
                break;
            case 'openAsText':
                await this.openAsText(document.uri);
                break;
            case 'setDeveloperView':
                await this.context.globalState.update(DEVELOPER_VIEW, message.on);
                break;
            case 'copySummary': {
                const summary = document.model.view.summary;
                if (summary) {
                    await vscode.env.clipboard.writeText(copyText(summary,
                        { includePlayer: message.includePlayer, editedOutside: document.model.view.editedOutside }));
                    void vscode.window.showInformationMessage('Copied. Paste it into your bug report.');
                }
                break;
            }
            case 'openCode':
                await this.links.openCode(message.struct, message.field, message.target);
                break;
            case 'edit':
                await this.edit(document, [{ chunk: message.chunk, path: message.path, value: message.value }]);
                break;
            case 'editGold': {
                const keeper = document.model.view.summary?.keepers.find(candidate => candidate.index === message.keeper);
                if (keeper && keeper.gold !== null && keeper.offmapGold !== null) {
                    await this.editChecked(document, goldEdits(keeper.index, keeper.gold, keeper.offmapGold, Number(message.value || NaN)));
                }
                break;
            }
            case 'editHealth': {
                const creature = document.model.view.summary?.creatures.find(candidate => candidate.thing === message.thing);
                if (creature && creature.maxHealth !== null) {
                    await this.editChecked(document, healthEdit(creature.thing, creature.maxHealth, Number(message.value || NaN)));
                }
                break;
            }
        }
    }

    private async editChecked(document: SaveDocument, result: { edits?: Edit[]; problem?: string }): Promise<void> {
        if (!result.edits) {
            void vscode.window.showErrorMessage(`Not changed: ${result.problem}.`);
            await this.postState(document);
            return;
        }
        await this.edit(document, result.edits);
    }

    private async edit(document: SaveDocument, edits: Edit[]): Promise<void> {
        if (!this.warned) {
            const answer = await vscode.window.showWarningMessage(
                'The game may reject or crash on values it does not expect.', { modal: true }, 'Edit anyway');
            if (answer !== 'Edit anyway') {
                await this.postState(document);
                return;
            }
            this.warned = true;
        }
        const { problem } = document.history.apply(edits);
        if (problem) {
            void vscode.window.showErrorMessage(`Not changed: ${problem}.`);
            await this.postState(document);
            return;
        }
        await this.refresh(document);
        this.changes.fire({
            document,
            label: 'Edit save value',
            undo: async () => { document.history.undo(); await this.refresh(document); },
            redo: async () => { document.history.redo(); await this.refresh(document); },
        });
    }

    private async refresh(document: SaveDocument): Promise<void> {
        document.model = document.decode();
        await this.postState(document);
    }

    async saveCustomDocument(document: SaveDocument): Promise<void> {
        const disk = await vscode.workspace.fs.readFile(document.uri);
        if (document.history.changedOnDisk(disk)) {
            const answer = await vscode.window.showWarningMessage(
                'This save has changed on disk, probably because the game wrote it. It has not been overwritten.',
                { modal: true }, 'Reload (drops your edits)', 'Save as');
            if (answer === 'Reload (drops your edits)') {
                await this.revertCustomDocument(document);
                return;
            }
            const target = answer === 'Save as'
                ? await vscode.window.showSaveDialog({ defaultUri: document.uri }) : undefined;
            if (target) {
                await vscode.workspace.fs.writeFile(target, document.history.current());
            }
            throw new vscode.CancellationError();
        }
        if (vscode.workspace.getConfiguration('keeperfx.saveViewer').get('backup', true)) {
            const backup = document.uri.with({ path: `${document.uri.path}.bak` });
            try {
                await vscode.workspace.fs.stat(backup);
            } catch {
                await vscode.workspace.fs.writeFile(backup, disk);
            }
        }
        await vscode.workspace.fs.writeFile(document.uri, document.history.current());
        document.history.markSaved();
    }

    async saveCustomDocumentAs(document: SaveDocument, destination: vscode.Uri): Promise<void> {
        await vscode.workspace.fs.writeFile(destination, document.history.current());
    }

    async revertCustomDocument(document: SaveDocument): Promise<void> {
        document.reset(await vscode.workspace.fs.readFile(document.uri));
        await this.postState(document);
    }

    async backupCustomDocument(document: SaveDocument, context: vscode.CustomDocumentBackupContext): Promise<vscode.CustomDocumentBackup> {
        await vscode.workspace.fs.writeFile(context.destination, document.history.current());
        return {
            id: context.destination.toString(),
            delete: () => { void vscode.workspace.fs.delete(context.destination).then(undefined, () => undefined); },
        };
    }

    /** Shows a source field in the last used save, asking for one when none is open. */
    async reveal(struct: string, field: string): Promise<void> {
        if (!this.lastActive) {
            const picked = await vscode.window.showOpenDialog({ filters: { 'KeeperFX save': ['sav', 'cid'] }, canSelectMany: false });
            if (!picked) {
                return;
            }
            await vscode.commands.executeCommand('vscode.openWith', picked[0], 'keeperfx.saveViewer', vscode.ViewColumn.Beside);
        }
        const document = this.lastActive;
        const schema = document?.model.schema;
        if (!document || !schema) {
            return;
        }
        const roots = document.model.view.trees.map(tree => tree.root.name).filter(name => TREES[name]);
        const found = pathsTo(schema, roots, struct, field);
        if (found.length === 0) {
            void vscode.window.showInformationMessage(`This save has no field ${struct}.${field}.`);
            return;
        }
        const items = found.map(at => ({ label: `${at.root}.${at.path.join('.')}`, at }));
        const chosen = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: `Where ${struct}.${field} is` });
        if (!chosen) {
            return;
        }
        document.pendingReveal = { treeId: TREES[chosen.at.root], path: chosen.at.path };
        document.panel?.reveal();
        this.sendReveal(document);
    }

    /** The value of a source field in an open save, for hovers. */
    peek(struct: string, field: string): string | undefined {
        const document = this.lastActive;
        const schema = document?.model.schema;
        if (!document || !schema) {
            return undefined;
        }
        const at = pathsTo(schema, document.model.view.trees.map(tree => tree.root.name).filter(name => TREES[name]), struct, field)[0];
        if (!at) {
            return undefined;
        }
        const nodes = document.model.children(TREES[at.root], at.path.slice(0, -1), 0, 1000).nodes;
        return nodes.find(node => node.name === field)?.value;
    }

    private sendReveal(document: SaveDocument): void {
        if (document.ready && document.pendingReveal) {
            this.post(document, { type: 'reveal', ...document.pendingReveal });
            document.pendingReveal = undefined;
        }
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
