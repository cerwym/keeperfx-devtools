/** Reads the game's save field tables (src/kfx/save/core/schema/*.c) as text. */
export interface SourceFile {
    path: string;
    text: string;
}

export interface TableField {
    name: string;
    aliases: string[];
    nameDomain?: string;
    path: string;
    line: number;
}

export interface TableStruct {
    name: string;
    cType: string;
    fields: TableField[];
    path: string;
    line: number;
}

export type TableIndex = Map<string, TableStruct>;

const FIELD_MACROS = new Set(['FIELD', 'FIELD_EX', 'ARRAY', 'ARRAY_EX', 'ARRAY2', 'ARRAY2_EX', 'SUB', 'SUB_EX', 'SUB_ARRAY',
    'SUB_ARRAY_EX', 'SUB_ARRAY2', 'STRING', 'DERIVED', 'RUNTIME', 'UNION', 'OPAQUE'].map(name => `SAVE_${name}`));

/** Blanks comments, keeping every line where it was. */
export function stripComments(text: string): string {
    return text.replace(/"(?:\\.|[^"\\\n])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
        found => found.startsWith('"') ? found : found.replace(/[^\n]/g, ' '));
}

export function lineAt(text: string, index: number): number {
    let line = 1;
    for (let at = text.indexOf('\n'); at >= 0 && at < index; at = text.indexOf('\n', at + 1)) {
        line++;
    }
    return line;
}

/** The arguments of the call whose opening bracket is at open, with where each starts. */
function callArguments(text: string, open: number): { text: string; at: number }[] {
    const found: { text: string; at: number }[] = [];
    let depth = 0;
    let start = open + 1;
    for (let i = open; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
            for (i++; i < text.length && text[i] !== '"'; i++) {
                i += text[i] === '\\' ? 1 : 0;
            }
        } else if (char === '(' || char === '{') {
            depth++;
        } else if (char === ')' || char === '}') {
            depth--;
        }
        if ((depth === 1 && char === ',') || depth === 0) {
            const argument = text.slice(start, i);
            found.push({ text: argument.trim(), at: start + argument.length - argument.trimStart().length });
            start = i + 1;
            if (depth === 0) {
                break;
            }
        }
    }
    return found;
}

export function parseSaveTables(files: SourceFile[]): TableIndex {
    const index: TableIndex = new Map();
    for (const file of files) {
        const text = stripComments(file.text);
        const aliasLists = new Map<string, string[]>();
        for (const match of text.matchAll(/char\s*\*\s*const\s+(\w+)\s*\[\s*\]\s*=\s*\{([^}]*)\}/g)) {
            aliasLists.set(match[1], Array.from(match[2].matchAll(/"([^"]*)"/g), name => name[1]));
        }
        for (const match of text.matchAll(/^[ \t]*SAVE_STRUCT\s*\(/gm)) {
            const open = match.index + match[0].length - 1;
            const [name, cType, ...entries] = callArguments(text, open);
            if (!cType || !/^\w+$/.test(name.text)) {
                continue;
            }
            const struct: TableStruct = {
                name: name.text, cType: cType.text, fields: [], path: file.path, line: lineAt(text, match.index),
            };
            for (const entry of entries) {
                const macro = /^(SAVE_\w+)\s*\(/.exec(entry.text);
                if (!macro || !FIELD_MACROS.has(macro[1])) {
                    continue;
                }
                const args = callArguments(entry.text, macro[0].length - 1);
                const labelled = macro[1] === 'SAVE_UNION' || macro[1] === 'SAVE_OPAQUE';
                const field = labelled ? args[2]?.text.replace(/^"|"$/g, '') : args[1]?.text;
                if (!field) {
                    continue;
                }
                const aliases = /\.aliases\s*=\s*(\w+)/.exec(entry.text)?.[1];
                struct.fields.push({
                    name: field,
                    aliases: (aliases && aliasLists.get(aliases)) || [],
                    nameDomain: /\.name_domain\s*=\s*(\w+)/.exec(entry.text)?.[1],
                    path: file.path,
                    line: lineAt(text, entry.at),
                });
            }
            index.set(struct.name, struct);
        }
    }
    return index;
}

export function findField(index: TableIndex, struct: string, field: string): TableField | undefined {
    const fields = index.get(struct)?.fields ?? [];
    return fields.find(candidate => candidate.name === field) ?? fields.find(candidate => candidate.aliases.includes(field));
}
