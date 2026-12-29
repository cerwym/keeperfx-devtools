import { lineAt, stripComments } from './saveTables';
import type { SourceFile, TableIndex } from './saveTables';

export interface Declaration {
    path: string;
    line: number;
}

/** A struct's or union's body in one file: text between its braces. */
interface Body {
    file: SourceFile;
    text: string;
    start: number;
    end: number;
}

function matching(text: string, from: number, step: 1 | -1): number {
    let depth = 0;
    for (let i = from; i >= 0 && i < text.length; i += step) {
        depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
        if (depth === 0) {
            return i;
        }
    }
    return -1;
}

/** Every struct and union body in the files, by each name it goes by. */
function bodies(files: SourceFile[]): Map<string, Body[]> {
    const found = new Map<string, Body[]>();
    const add = (name: string, body: Body): void => {
        found.set(name, [...(found.get(name) ?? []), body]);
    };
    for (const file of files) {
        const text = stripComments(file.text);
        for (const match of text.matchAll(/\b(struct|union)\s+(\w+)\s*\{/g)) {
            const start = match.index + match[0].length - 1;
            const end = matching(text, start, 1);
            if (end >= 0) {
                add(`${match[1]} ${match[2]}`, { file, text, start, end });
            }
        }
        for (const match of text.matchAll(/\}\s*(\w+)\s*;/g)) {
            const start = matching(text, match.index, -1);
            if (start >= 0 && /typedef\s+(struct|union)(\s+\w+)?\s*$/.test(text.slice(Math.max(0, start - 120), start))) {
                add(match[1], { file, text, start, end: match.index });
            }
        }
    }
    return found;
}

/** The lines of a body that declare the member, preferring the body's own members to nested ones. */
function linesIn(body: Body, member: string): Declaration[] {
    const inner = body.text.slice(body.start + 1, body.end);
    const pattern = new RegExp(`\\b${member}\\b(?=\\s*(\\[[^\\]]*\\]\\s*)*(:\\s*\\w+\\s*)?[;,])`, 'g');
    const matches = Array.from(inner.matchAll(pattern), match => {
        const before = inner.slice(0, match.index);
        return { at: match.index, depth: before.split('{').length - before.split('}').length };
    });
    const shallowest = Math.min(...matches.map(match => match.depth));
    return matches.filter(match => match.depth === shallowest)
        .map(match => ({ path: body.file.path, line: lineAt(body.text, body.start + 1 + match.at) }));
}

/** x.val is declared where x is, unless x's type is written out in place, which is left at x. */
function declarationsIn(found: Map<string, Body[]>, cType: string, field: string): Declaration[] {
    const [first, ...rest] = field.replace(/^union:/, '').split('.');
    return (found.get(cType) ?? []).flatMap(body => {
        const lines = linesIn(body, first);
        if (rest.length === 0 || lines.length === 0) {
            return lines;
        }
        const nested = linesIn(body, rest[rest.length - 1]);
        return nested.length > 0 ? nested : lines;
    });
}

export function findDeclarations(files: SourceFile[], cType: string, field: string): Declaration[] {
    return declarationsIn(bodies(files), cType, field);
}

export interface SaveField {
    struct: string;
    field: string;
}

/** From "path:line" of a declaration to the save fields declared there. */
export function declarationIndex(files: SourceFile[], index: TableIndex): Map<string, SaveField[]> {
    const found = bodies(files);
    const back = new Map<string, SaveField[]>();
    for (const struct of index.values()) {
        for (const field of struct.fields) {
            for (const at of declarationsIn(found, struct.cType, field.name)) {
                const key = `${at.path}:${at.line}`;
                back.set(key, [...(back.get(key) ?? []), { struct: struct.name, field: field.name }]);
            }
        }
    }
    return back;
}
