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

/** The part of a body that is the braces of the member declared at a line's "} name;", if it was written that way. */
function nestedIn(body: Body, member: string): Body[] {
    const inner = body.text.slice(0, body.end);
    const pattern = new RegExp(`\\}\\s*${member}\\s*(\\[[^\\]]*\\]\\s*)*;`, 'g');
    pattern.lastIndex = body.start;
    const found: Body[] = [];
    for (let match = pattern.exec(inner); match; match = pattern.exec(inner)) {
        found.push({ ...body, start: matching(body.text, match.index, -1), end: match.index });
    }
    return found;
}

/** x.val is val inside x's braces; when x has a named type, it is where x is. */
function declarationsIn(found: Map<string, Body[]>, cType: string, field: string): Declaration[] {
    const parts = field.replace(/^union:/, '').split('.');
    const within = (body: Body, [first, ...rest]: string[]): Declaration[] => {
        const blocks = rest.length > 0 ? nestedIn(body, first) : [];
        const deeper = blocks.flatMap(block => within(block, rest));
        return deeper.length > 0 ? deeper : linesIn(body, first);
    };
    return (found.get(cType) ?? []).flatMap(body => within(body, parts));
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
