import type { TreeNode } from '../../kfxs/record';

export type Editor = { kind: 'text' | 'boolean' | 'locked'; text: string };

/** How a number, true/false or text node is edited. */
export function editorFor(node: TreeNode): Editor {
    if (node.kind === 'string') {
        const text = node.full ?? JSON.parse(node.value ?? '""') as string;
        return { kind: node.locked ? 'locked' : 'text', text };
    }
    if (node.type === 'BOOL8') {
        return { kind: 'boolean', text: node.value === 'true' ? '1' : '0' };
    }
    return { kind: 'text', text: node.value ?? '' };
}
