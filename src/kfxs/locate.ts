import type { PathSeg } from './record';
import { StoredType } from './schema';
import type { Schema } from './schema';

export interface FieldPath {
    root: string;
    path: PathSeg[];
}

const MAX_DEPTH = 8;

/** The ways to a struct's field from the root structs. Arrays are entered at element 0; unions are not entered. */
export function pathsTo(schema: Schema, roots: string[], struct: string, field: string): FieldPath[] {
    const found: FieldPath[] = [];
    const walk = (root: string, name: string, path: PathSeg[], depth: number): void => {
        for (const candidate of schema.structs.get(name)?.fields ?? []) {
            if (name === struct && candidate.name === field) {
                found.push({ root, path: [...path, candidate.name] });
            }
            if (candidate.type === StoredType.Struct && depth < MAX_DEPTH) {
                walk(root, candidate.subType, [...path, candidate.name, ...candidate.dims.map(() => 0)], depth + 1);
            }
        }
    };
    for (const root of roots) {
        walk(root, root, [], 0);
    }
    return found;
}

/** The same path through the array elements last looked at, keyed by the array's field name. */
export function withViewed(path: PathSeg[], viewed: ReadonlyMap<string, number>): PathSeg[] {
    return path.map((segment, index) => typeof segment === 'number' ? viewed.get(String(path[index - 1])) ?? segment : segment);
}
