import * as vscode from 'vscode';
import type { Tagged } from '../kfxs/names';
import type { LinkTarget } from '../saveViewer/messages';
import { declarationIndex, findDeclarations } from './declarations';
import type { Declaration, SaveField } from './declarations';
import { findField, parseSaveTables } from './saveTables';
import type { SourceFile, TableIndex } from './saveTables';

const SCHEMA_DIR = 'src/kfx/save/core/schema';
/** The game's SaveNameDomain names to the numbers the NAMS chunk uses. */
const DOMAINS: Readonly<Record<string, number>> = {
    SND_CreatureModel: 1, SND_RoomKind: 2, SND_Trap: 3, SND_Door: 4, SND_Object: 5, SND_Spell: 6,
    SND_Power: 7, SND_Shot: 8, SND_Effect: 9, SND_EffectElement: 10, SND_EffectGenerator: 11, SND_Instance: 12,
};

interface Source {
    files: SourceFile[];
    tables: TableIndex;
    back?: Map<string, SaveField[]>;
}

const keyOf = (file: string, line: number): string =>
    `${process.platform === 'win32' ? file.toLowerCase() : file}:${line}`;

/** The links between save fields and the game source open in the workspace. */
export class CodeLinks implements vscode.Disposable {
    private source?: Promise<Source | undefined>;
    private readonly changed = new vscode.EventEmitter<void>();
    readonly onDidChange = this.changed.event;
    private readonly watcher = vscode.workspace.createFileSystemWatcher('**/src/**/*.{c,h,cpp,hpp}');
    private readonly subscriptions: vscode.Disposable[];

    constructor() {
        let pending: NodeJS.Timeout | undefined;
        const drop = (): void => {
            clearTimeout(pending);
            pending = setTimeout(() => {
                this.source = undefined;
                this.changed.fire();
            }, 500);
        };
        this.subscriptions = [
            this.watcher, this.changed,
            this.watcher.onDidChange(drop), this.watcher.onDidCreate(drop), this.watcher.onDidDelete(drop),
            vscode.workspace.onDidChangeWorkspaceFolders(drop),
        ];
    }

    dispose(): void {
        this.subscriptions.forEach(item => item.dispose());
    }

    private load(): Promise<Source | undefined> {
        this.source ??= this.read().catch(() => {
            // A file can vanish mid-read, during a branch switch say: try again next time.
            this.source = undefined;
            return undefined;
        });
        return this.source;
    }

    private async read(): Promise<Source | undefined> {
        for (const folder of vscode.workspace.workspaceFolders ?? []) {
            const schema = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, `${SCHEMA_DIR}/*.c`));
            if (schema.length === 0) {
                continue;
            }
            const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, 'src/**/*.{c,h,cpp,hpp}'));
            const files: SourceFile[] = await Promise.all(uris.map(async uri => ({
                path: uri.fsPath,
                text: Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8'),
            })));
            const tableFiles = new Set(schema.map(uri => uri.fsPath));
            return { files, tables: parseSaveTables(files.filter(file => tableFiles.has(file.path))) };
        }
        return undefined;
    }

    async linkable(): Promise<string[] | undefined> {
        const source = await this.load();
        return source && [...source.tables.values()].flatMap(struct => struct.fields.flatMap(
            field => [field.name, ...field.aliases].map(name => `${struct.name}.${name}`)));
    }

    /** The config index fields as the source tags them; undefined without source, so the built-in list is used. */
    async tagged(): Promise<Tagged | undefined> {
        const source = await this.load();
        if (!source) {
            return undefined;
        }
        const tagged = new Map<string, number>();
        for (const struct of source.tables.values()) {
            for (const field of struct.fields) {
                const domain = DOMAINS[field.nameDomain ?? ''];
                if (domain !== undefined) {
                    tagged.set(`${struct.name}.${field.name}`, domain);
                }
            }
        }
        return tagged;
    }

    async openCode(struct: string, field: string, target: LinkTarget): Promise<void> {
        const source = await this.load();
        const entry = source && findField(source.tables, struct, field);
        const table = source?.tables.get(struct);
        if (!source || !entry || !table) {
            void vscode.window.showInformationMessage(`${struct}.${field} is not in the open game source.`);
            return;
        }
        if (target === 'table') {
            await this.show(entry);
            return;
        }
        const declarations = findDeclarations(source.files, table.cType, entry.name);
        if (declarations.length === 0) {
            void vscode.window.showInformationMessage(`The declaration of ${struct}.${field} was not found.`);
            return;
        }
        const items = declarations.map(at => ({ label: `${vscode.workspace.asRelativePath(at.path)}:${at.line}`, at }));
        const chosen = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: `${struct}.${field}` });
        if (!chosen) {
            return;
        }
        const editor = await this.show(chosen.at);
        if (target === 'uses') {
            await this.uses(editor, entry.name.replace(/^union:/, '').split('.').pop() ?? entry.name);
        }
    }

    private async show(at: Declaration): Promise<vscode.TextEditor> {
        const editor = await vscode.window.showTextDocument(vscode.Uri.file(at.path), { viewColumn: vscode.ViewColumn.Beside });
        const position = new vscode.Position(at.line - 1, 0);
        editor.selection = new vscode.Selection(position, position);
        editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
        return editor;
    }

    private async uses(editor: vscode.TextEditor, name: string): Promise<void> {
        const line = editor.selection.active.line;
        const column = editor.document.lineAt(line).text.search(new RegExp(`\\b${name}\\b`));
        if (column >= 0) {
            const position = new vscode.Position(line, column);
            editor.selection = new vscode.Selection(position, position);
            const found = await vscode.commands.executeCommand<vscode.Location[]>(
                'vscode.executeReferenceProvider', editor.document.uri, position);
            if (found && found.length > 0) {
                await vscode.commands.executeCommand('editor.action.showReferences', editor.document.uri, position, found);
                return;
            }
        }
        await vscode.commands.executeCommand('workbench.action.findInFiles',
            { query: `\\b${name}\\b`, isRegex: true, isCaseSensitive: true, filesToInclude: 'src', triggerSearch: true });
    }

    /** The save field named at a position of a source file, from a declaration or a table entry. */
    async fieldAt(document: vscode.TextDocument, position: vscode.Position): Promise<SaveField | undefined> {
        const source = await this.load();
        if (!source) {
            return undefined;
        }
        if (!source.back) {
            source.back = new Map();
            for (const [key, fields] of declarationIndex(source.files, source.tables)) {
                const colon = key.lastIndexOf(':');
                source.back.set(keyOf(key.slice(0, colon), Number(key.slice(colon + 1))), fields);
            }
            for (const struct of source.tables.values()) {
                for (const field of struct.fields) {
                    const key = keyOf(field.path, field.line);
                    source.back.set(key, [...(source.back.get(key) ?? []), { struct: struct.name, field: field.name }]);
                }
            }
        }
        const fields = source.back.get(keyOf(document.uri.fsPath, position.line + 1)) ?? [];
        const range = document.getWordRangeAtPosition(position);
        const word = range && document.getText(range);
        return fields.find(candidate => candidate.field.split(/[.:]/).includes(word ?? '')) ?? fields[0];
    }
}

const COMMAND = 'keeperfx.showInSave';

/** The code to save direction: a hover link and a command on saved fields in C and C++ files. */
export function registerShowInSave(links: CodeLinks,
    saves: {
        reveal(struct: string, field: string): Promise<void>;
        peek(struct: string, field: string): { value: string; where: string } | undefined;
    }): vscode.Disposable {
    const hover = vscode.languages.registerHoverProvider(['c', 'cpp'], {
        async provideHover(document, position) {
            const found = await links.fieldAt(document, position);
            const range = document.getWordRangeAtPosition(position);
            if (!found || !range || !found.field.split(/[.:]/).includes(document.getText(range))) {
                return undefined;
            }
            const value = saves.peek(found.struct, found.field);
            const text = new vscode.MarkdownString(
                `[Show in save](command:${COMMAND}?${encodeURIComponent(JSON.stringify([found.struct, found.field]))})`);
            text.isTrusted = { enabledCommands: [COMMAND] };
            if (value !== undefined) {
                text.appendText(`\nIn the open save, ${value.where} is ${value.value}`);
            }
            return new vscode.Hover(text, range);
        },
    });
    const command = vscode.commands.registerCommand(COMMAND, async (struct?: string, field?: string) => {
        if (typeof struct !== 'string' || typeof field !== 'string') {
            const editor = vscode.window.activeTextEditor;
            const found = editor && await links.fieldAt(editor.document, editor.selection.active);
            if (!found) {
                void vscode.window.showInformationMessage('No saved field on this line.');
                return;
            }
            ({ struct, field } = found);
        }
        await saves.reveal(struct, field);
    });
    return vscode.Disposable.from(hover, command);
}
