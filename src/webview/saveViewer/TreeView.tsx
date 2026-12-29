import React, { useEffect, useRef, useState } from 'react';
import type { Children, PathSeg, TreeNode } from '../../kfxs/record';
import type { LinkTarget, ViewerState } from '../../saveViewer/messages';
import type { Host } from './host';
import { ValueInput } from './ValueInput';
import { editorFor } from './editorFor';

const PAGE = 100;

interface Loaded {
    total: number;
    nodes: TreeNode[];
}

const keyOf = (path: PathSeg[]): string => JSON.stringify(path);

/** "dungeon[1].total_money" as path segments. */
export function parsePath(text: string): PathSeg[] {
    const segments: PathSeg[] = [];
    for (const match of text.matchAll(/([^.[\]\s]+)|\[(\d+)\]/g)) {
        segments.push(match[2] !== undefined ? Number(match[2]) : match[1]);
    }
    return segments;
}

function hasChildren(node: TreeNode): boolean {
    return node.kind === 'struct' || node.kind === 'array' || (node.kind === 'union' && (node.childCount ?? 0) > 0);
}

const LINKS: [LinkTarget, string][] = [['table', 'save table'], ['uses', 'uses']];

interface Props {
    treeId: string;
    root: TreeNode;
    host: Host;
    state: ViewerState;
    /** A path to open and select; a new object each time it is asked for. */
    target?: { path: PathSeg[] };
}

export function TreeView({ treeId, root, host, state, target: asked }: Props): React.ReactElement {
    const linkable = new Set(state.linkable);
    const editableTree = !state.readOnly && (treeId === 'GAME' || treeId === 'ILVL');
    const cache = useRef(new Map<string, Loaded>());
    const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set([keyOf([])]));
    const [, refresh] = useState(0);
    const [filter, setFilter] = useState('');
    const [goTo, setGoTo] = useState('');
    const [selected, setSelected] = useState<string | undefined>();
    const [message, setMessage] = useState('');

    const loadMore = async (path: PathSeg[]): Promise<Loaded> => {
        const key = keyOf(path);
        const have = cache.current.get(key) ?? { total: 0, nodes: [] };
        const result: Children = await host.children(treeId, path, have.nodes.length, PAGE);
        const next = { total: result.total, nodes: [...have.nodes, ...result.nodes] };
        cache.current.set(key, next);
        refresh(count => count + 1);
        return next;
    };

    const expand = (path: PathSeg[]): void => {
        setExpanded(previous => new Set(previous).add(keyOf(path)));
    };

    const toggle = async (path: PathSeg[]): Promise<void> => {
        const key = keyOf(path);
        if (expanded.has(key)) {
            setExpanded(previous => {
                const next = new Set(previous);
                next.delete(key);
                return next;
            });
            return;
        }
        expand(path);
        const index = path[path.length - 1];
        if (typeof index === 'number') {
            host.send({ type: 'viewed', name: String(path[path.length - 2]), index });
        }
        if (!cache.current.has(key)) {
            await loadMore(path);
        }
    };

    /** After an edit, fetches again what was already on screen. */
    const reload = async (): Promise<void> => {
        for (const [key, loaded] of [...cache.current]) {
            const result = await host.children(treeId, JSON.parse(key) as PathSeg[], 0, loaded.nodes.length);
            cache.current.set(key, { total: result.total, nodes: result.nodes });
        }
        refresh(count => count + 1);
    };

    const jump = async (target: PathSeg[]): Promise<void> => {
        setMessage('');
        for (let depth = 0; depth < target.length; depth++) {
            const path = target.slice(0, depth);
            expand(path);
            let loaded = cache.current.get(keyOf(path)) ?? await loadMore(path);
            const want = target[depth];
            const matches = (node: TreeNode): boolean => node.path[node.path.length - 1] === want;
            while (!loaded.nodes.some(matches) && loaded.nodes.length < loaded.total) {
                loaded = await loadMore(path);
            }
            if (!loaded.nodes.some(matches)) {
                setMessage(`No ${String(want)} in ${path.length === 0 ? root.name : String(path[path.length - 1])}`);
                return;
            }
        }
        setSelected(keyOf(target));
        window.setTimeout(() => document.getElementById(keyOf(target))?.scrollIntoView({ block: 'center' }), 0);
    };

    const open = (node: TreeNode, target: LinkTarget): void => {
        host.send({ type: 'openCode', struct: node.owner!, field: node.name, target });
    };

    const name = (node: TreeNode): React.ReactNode => {
        if (!node.owner) {
            return <span className="tree-name">{node.name}</span>;
        }
        if (linkable.has(`${node.owner}.${node.name}`)) {
            return <button className="link tree-name" title="Open the declaration" onClick={() => open(node, 'declaration')}>{node.name}</button>;
        }
        const why = state.linkable ? 'Not in the save tables of the open source' : 'No game source in the workspace';
        return <span className="tree-name" title={why}>{node.name}</span>;
    };

    const links = (node: TreeNode): React.ReactNode => node.owner && linkable.has(`${node.owner}.${node.name}`)
        && LINKS.map(([target, label]) => <button key={target} className="link side" onClick={() => open(node, target)}>{label}</button>);

    const value = (node: TreeNode): React.ReactNode => {
        if (node.value === undefined) {
            return null;
        }
        if (!editableTree || (node.kind !== 'scalar' && node.kind !== 'string')) {
            return <span className="tree-value">{node.value}</span>;
        }
        const commit = (next: string): void => host.send({ type: 'edit', chunk: treeId as 'GAME' | 'ILVL', path: node.path, value: next });
        const names = state.model.names?.find(section => section.domain === node.domain)?.names;
        if (names) {
            return (
                <select value={node.value} onChange={event => commit(event.target.value)}>
                    {!names[Number(node.value)] && <option value={node.value}>{node.value}</option>}
                    {names.map((entry, index) => <option key={index} value={index}>{index} {entry}</option>)}
                </select>
            );
        }
        const editor = editorFor(node);
        if (editor.kind === 'locked') {
            return <span className="tree-value" title="This holds several texts, so it can not be edited">{node.value}</span>;
        }
        if (editor.kind === 'boolean') {
            return (
                <select value={editor.text} onChange={event => commit(event.target.value)}>
                    <option value="0">false</option>
                    <option value="1">true</option>
                </select>
            );
        }
        return <ValueInput value={editor.text} onCommit={commit} />;
    };

    const rows = (path: PathSeg[], depth: number): React.ReactNode => {
        const loaded = cache.current.get(keyOf(path));
        if (!loaded) {
            return <div className="tree-note" style={{ paddingLeft: depth * 16 }}>Loading...</div>;
        }
        const needle = filter.toLowerCase();
        return (
            <>
                {loaded.nodes.filter(node => !needle || node.name.toLowerCase().includes(needle)).map(node => {
                    const key = keyOf(node.path);
                    const isOpen = expanded.has(key);
                    const openable = hasChildren(node);
                    return (
                        <div key={key}>
                            <div id={key} className={`tree-row${selected === key ? ' selected' : ''}`} style={{ paddingLeft: depth * 16 }}>
                                <span className="tree-toggle" onClick={openable ? () => void toggle(node.path) : undefined}>
                                    {openable ? (isOpen ? '▾' : '▸') : ' '}
                                </span>
                                {name(node)}
                                <span className="tree-type">{node.type}</span>
                                {value(node)}
                                {node.note && <span className="tree-note-name">{node.note}</span>}
                                {openable && node.kind !== 'union' && <span className="tree-count">{node.childCount}</span>}
                                {links(node)}
                            </div>
                            {openable && isOpen && rows(node.path, depth + 1)}
                        </div>
                    );
                })}
                {loaded.nodes.length < loaded.total && (
                    <div className="tree-more" style={{ paddingLeft: depth * 16 }}>
                        <button onClick={() => void loadMore(path)}>
                            Show more ({loaded.nodes.length} of {loaded.total})
                        </button>
                    </div>
                )}
            </>
        );
    };

    useEffect(() => {
        const first = async (): Promise<void> => {
            await (cache.current.size === 0 ? loadMore([]) : reload());
        };
        void first();
    }, [treeId, state.model]);

    useEffect(() => {
        if (asked) {
            void jump(asked.path);
        }
    }, [asked]);

    return (
        <div className="tree">
            <div className="tree-tools">
                <input placeholder="Filter loaded rows" value={filter} onChange={event => setFilter(event.target.value)} />
                <input
                    placeholder="Go to path, e.g. dungeon[1].total_money"
                    value={goTo}
                    onChange={event => setGoTo(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { void jump(parsePath(goTo)); } }}
                />
                <button onClick={() => void jump(parsePath(goTo))}>Go</button>
                {message && <span className="tree-message">{message}</span>}
            </div>
            <div className="tree-root">{root.name}</div>
            {rows([], 1)}
        </div>
    );
}
