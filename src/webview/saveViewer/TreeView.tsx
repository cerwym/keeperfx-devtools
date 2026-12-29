import React, { useEffect, useRef, useState } from 'react';
import type { Children, PathSeg, TreeNode } from '../../kfxs/record';
import type { Host } from './host';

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

export function TreeView({ treeId, root, host }: { treeId: string; root: TreeNode; host: Host }): React.ReactElement {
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
        if (!cache.current.has(key)) {
            await loadMore(path);
        }
    };

    const jump = async (): Promise<void> => {
        const target = parsePath(goTo);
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
                                <span className="tree-name">{node.name}</span>
                                <span className="tree-type">{node.type}</span>
                                {node.value !== undefined && <span className="tree-value">{node.value}</span>}
                                {node.note && <span className="tree-note-name">{node.note}</span>}
                                {openable && node.kind !== 'union' && <span className="tree-count">{node.childCount}</span>}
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
        void loadMore([]);
    }, [treeId]);

    return (
        <div className="tree">
            <div className="tree-tools">
                <input placeholder="Filter loaded rows" value={filter} onChange={event => setFilter(event.target.value)} />
                <input
                    placeholder="Go to path, e.g. dungeon[1].total_money"
                    value={goTo}
                    onChange={event => setGoTo(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { void jump(); } }}
                />
                <button onClick={() => void jump()}>Go</button>
                {message && <span className="tree-message">{message}</span>}
            </div>
            <div className="tree-root">{root.name}</div>
            {rows([], 1)}
        </div>
    );
}
