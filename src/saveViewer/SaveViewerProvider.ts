import * as path from 'path';
import * as vscode from 'vscode';
import type { CodeLinks } from '../codeLink/linkProvider';
import { editable, goldEdits, healthEdit } from '../kfxs/edit';
import type { Edit } from '../kfxs/edit';
import { EditHistory, packBackup, unpackBackup } from '../kfxs/history';
import { pathsTo, withViewed } from '../kfxs/locate';
import type { FieldPath } from '../kfxs/locate';
import { SaveDocumentModel } from '../kfxs/model';
import type { Tagged } from '../kfxs/names';
import { onDiskChange, saveHistory } from '../kfxs/saving';
import type { SaveFiles } from '../kfxs/saving';
import { copyText } from '../kfxs/summary';
import type { HostMessage, ViewMessage } from './messages';

const DEVELOPER_VIEW = 'keeperfx.saveViewer.developerView';
const TREES: Readonly<Record<string, string>> = { Game: 'GAME', IntralevelData: 'ILVL' };

class SaveDocument implements vscode.CustomDocument {
    model: SaveDocumentModel;
    panel?: vscode.WebviewPanel;
    pendingReveal?: { treeId: string; path: FieldPath['path'] };
    ready = false;
    /** The array elements last looked at, by the array's field name. */
    readonly viewed = new Map<string, number>();
    watcher?: vscode.Disposable;

    constructor(readonly uri: vscode.Uri, readonly history: EditHistory, private readonly tagged?: Tagged) {
        this.model = this.decode();
    }

    decode(): SaveDocumentModel {
        return new SaveDocumentModel(path.basename(this.uri.path), this.history.current(), this.tagged);
    }

    dispose(): void {
        this.watcher?.dispose();
    }
}

async function readIfThere(uri: vscode.Uri): Promise<Uint8Array | undefined> {
    try {
        return await vscode.workspace.fs.readFile(uri);
    } catch {
        return undefined;
    }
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
        const stored = openContext.backupId ? await readIfThere(vscode.Uri.parse(openContext.backupId)) : undefined;
        const backup = stored && unpackBackup(stored);
        const history = backup
            ? new EditHistory(backup.current, tagged, backup.saved)
            : new EditHistory(await vscode.workspace.fs.readFile(uri), tagged);
        const document = new SaveDocument(uri, history, tagged);
        document.watcher = this.watch(document);
        this.open.add(document);
        return document;
    }

    /** Follows the game rewriting an open save. */
    private watch(document: SaveDocument): vscode.Disposable {
        const watcher = vscode.workspace.createFileSystemWatcher(
            new vscode.RelativePattern(vscode.Uri.joinPath(document.uri, '..'), path.basename(document.uri.path)));
        const look = async (): Promise<void> => {
            const disk = await readIfThere(document.uri);
            if (disk && onDiskChange(document.history, disk)) {
                await this.refresh(document);
            }
        };
        watcher.onDidChange(look);
        watcher.onDidCreate(look);
        return watcher;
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
            case 'viewed':
                document.viewed.set(message.name, message.index);
                break;
            case 'setDeveloperView':
                await this.context.globalState.update(DEVELOPER_VIEW, message.on);
                break;
            case 'copySummary': {
                const summary = document.model.view.summary;
                if (summary) {
                    await vscode.env.clipboard.writeText(copyText(summary,
                        {
                        includePlayer: message.includePlayer,
                        editedOutside: document.model.view.editedOutside,
                        damage: document.model.view.damage,
                    }));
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
                    await this.editChecked(document, goldEdits(keeper.index, keeper.gold, keeper.offmapGold, message.value));
                }
                break;
            }
            case 'editHealth': {
                const creature = document.model.view.summary?.creatures.find(candidate => candidate.thing === message.thing);
                if (creature && creature.maxHealth !== null) {
                    await this.editChecked(document, healthEdit(creature.thing, creature.maxHealth, message.value));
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
        const { problem, before, after } = document.history.apply(edits);
        if (!before || !after) {
            void vscode.window.showErrorMessage(`Not changed: ${problem}.`);
            await this.postState(document);
            return;
        }
        const generation = document.history.generation;
        const go = async (state: Uint8Array): Promise<void> => {
            if (document.history.generation === generation) {
                document.history.set(state);
                await this.refresh(document);
            }
        };
        // Tell VS Code first: the file has changed whether or not the view can be redrawn.
        this.changes.fire({ document, label: 'Edit save value', undo: () => go(before), redo: () => go(after) });
        await this.refresh(document);
    }

    private async refresh(document: SaveDocument): Promise<void> {
        document.model = document.decode();
        await this.postState(document);
    }

    private files(uri: vscode.Uri): SaveFiles {
        return {
            read: () => readIfThere(uri),
            write: async bytes => { await vscode.workspace.fs.writeFile(uri, bytes); },
            writeBackup: async bytes => {
                await vscode.workspace.fs.writeFile(uri.with({ path: `${uri.path}.bak` }), bytes);
            },
        };
    }

    async saveCustomDocument(document: SaveDocument): Promise<void> {
        const keepBackup = vscode.workspace.getConfiguration('keeperfx.saveViewer').get('backup', true);
        if (await saveHistory(document.history, this.files(document.uri), keepBackup) === 'saved') {
            return;
        }
        const answer = await vscode.window.showWarningMessage(
            'This save has changed on disk, probably because the game wrote it. It has not been overwritten.',
            { modal: true }, 'Reload (drops your edits)', 'Save as');
        if (answer === 'Reload (drops your edits)') {
            await this.revertCustomDocument(document);
            return;
        }
        if (answer === 'Save as') {
            const suggested = document.uri.with({ path: document.uri.path.replace(/(\.[^./]*)?$/, '-edited$1') });
            const target = await vscode.window.showSaveDialog({ defaultUri: suggested });
            if (target && target.toString() === document.uri.toString()) {
                void vscode.window.showErrorMessage('Choose another name: the file on disk is newer than your edits.');
            } else if (target) {
                await vscode.workspace.fs.writeFile(target, document.history.current());
            }
        }
        throw new vscode.CancellationError();
    }

    async saveCustomDocumentAs(document: SaveDocument, destination: vscode.Uri): Promise<void> {
        if (destination.toString() === document.uri.toString()) {
            await this.saveCustomDocument(document);
            return;
        }
        await vscode.workspace.fs.writeFile(destination, document.history.current());
    }

    async revertCustomDocument(document: SaveDocument): Promise<void> {
        document.history.reload(await vscode.workspace.fs.readFile(document.uri));
        await this.refresh(document);
    }

    async backupCustomDocument(document: SaveDocument, context: vscode.CustomDocumentBackupContext): Promise<vscode.CustomDocumentBackup> {
        await vscode.workspace.fs.writeFile(context.destination, packBackup(document.history));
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
        document.pendingReveal = { treeId: TREES[chosen.at.root], path: withViewed(chosen.at.path, document.viewed) };
        document.panel?.reveal();
        this.sendReveal(document);
    }

    /** The value of a source field in an open save, for hovers. */
    peek(struct: string, field: string): { value: string; where: string } | undefined {
        const document = this.lastActive;
        const schema = document?.model.schema;
        if (!document || !schema) {
            return undefined;
        }
        const at = pathsTo(schema, document.model.view.trees.map(tree => tree.root.name).filter(name => TREES[name]), struct, field)[0];
        if (!at) {
            return undefined;
        }
        const where = withViewed(at.path, document.viewed);
        const nodes = document.model.children(TREES[at.root], where.slice(0, -1), 0, 1000).nodes;
        const value = nodes.find(node => node.name === field)?.value;
        return value === undefined ? undefined
            : { value, where: where.map(part => typeof part === 'number' ? `[${part}]` : `.${part}`).join('').slice(1) };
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
