import React, { useEffect, useRef, useState } from 'react';
import type { ViewModel } from '../../kfxs/model';
import type { PathSeg } from '../../kfxs/record';
import type { ViewerState } from '../../saveViewer/messages';
import type { Host, Reveal } from './host';
import { TesterView } from './TesterView';
import { TreeView } from './TreeView';

const MAX_CONFIG_ROWS = 1000;

function Problems({ problems }: { problems: string[] }): React.ReactElement | null {
    if (problems.length === 0) {
        return null;
    }
    return <ul className="problems">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>;
}

function Overview({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <div>
            <Problems problems={model.problems} />
            <h3>{model.fileName}</h3>
            <table className="facts">
                <tbody>
                    <tr><th>Kind</th><td>{model.header?.kind}</td></tr>
                    <tr><th>Format</th><td>{model.header ? `${model.header.major}.${model.header.minor}` : ''}</td></tr>
                    <tr><th>Size</th><td>{model.fileSize.toLocaleString()} bytes</td></tr>
                    {model.meta.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.value}</td></tr>)}
                </tbody>
            </table>
            <h3>Chunks</h3>
            <table className="grid">
                <thead><tr><th>Id</th><th>Stored</th><th>Raw</th><th>Flags</th><th>Status</th></tr></thead>
                <tbody>
                    {model.chunks.map((chunk, index) => (
                        <tr key={index} className={chunk.problem ? 'bad' : ''}>
                            <td>{chunk.id}</td>
                            <td className="num">{chunk.storedLen.toLocaleString()}</td>
                            <td className="num">{chunk.rawLen.toLocaleString()}</td>
                            <td>{chunk.flags}</td>
                            <td>{chunk.problem ?? 'ok'}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

interface StateProps {
    state: ViewerState;
    host: Host;
    target?: Reveal;
}

function State({ state, host, target }: StateProps): React.ReactElement {
    const trees = state.model.trees;
    const [treeId, setTreeId] = useState(target?.treeId ?? trees[0]?.id);
    useEffect(() => {
        if (target) {
            setTreeId(target.treeId);
        }
    }, [target]);
    const tree = trees.find(candidate => candidate.id === treeId) ?? trees[0];
    return (
        <div>
            {state.readOnly && <p className="note">{state.readOnly}</p>}
            <div className="subtabs">
                {trees.map(candidate => (
                    <button key={candidate.id} className={candidate.id === tree.id ? 'active' : ''} onClick={() => setTreeId(candidate.id)}>
                        {candidate.label}
                    </button>
                ))}
            </div>
            <TreeView key={tree.id} treeId={tree.id} root={tree.root} host={host} state={state}
                target={target?.treeId === tree.id ? target : undefined} />
        </div>
    );
}

function Records({ model }: { model: ViewModel }): React.ReactElement {
    const records = model.records;
    if (!records) {
        return <div />;
    }
    return (
        <div>
            <p>{records.struct}: {records.total.toLocaleString()} records{records.total > records.rows.length ? `, showing the first ${records.rows.length}` : ''}</p>
            <table className="grid">
                <thead><tr>{records.columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
                <tbody>{records.rows.map((row, index) => <tr key={index}>{row.map((cell, at) => <td key={at}>{cell}</td>)}</tr>)}</tbody>
            </table>
        </div>
    );
}

function Config({ model }: { model: ViewModel }): React.ReactElement {
    const [filter, setFilter] = useState('');
    const entries = (model.config ?? []).filter(entry => entry.path.toLowerCase().includes(filter.toLowerCase()));
    return (
        <div>
            <p>{model.config?.length ?? 0} values this level changed from its config files.</p>
            <input placeholder="Filter by path" value={filter} onChange={event => setFilter(event.target.value)} />
            <table className="grid">
                <thead><tr><th>Path</th><th>Type</th><th>Value</th></tr></thead>
                <tbody>
                    {entries.slice(0, MAX_CONFIG_ROWS).map(entry => (
                        <tr key={entry.path}><td>{entry.path}</td><td>{entry.type}</td><td>{entry.value}</td></tr>
                    ))}
                </tbody>
            </table>
            {entries.length > MAX_CONFIG_ROWS && <p>Showing the first {MAX_CONFIG_ROWS}; filter to narrow it down.</p>}
        </div>
    );
}

function Names({ model }: { model: ViewModel }): React.ReactElement {
    const sections = model.names ?? [];
    const [domain, setDomain] = useState(sections[0]?.domain);
    const section = sections.find(candidate => candidate.domain === domain) ?? sections[0];
    return (
        <div>
            <div className="subtabs">
                {sections.map(candidate => (
                    <button key={candidate.domain} className={candidate.domain === section?.domain ? 'active' : ''} onClick={() => setDomain(candidate.domain)}>
                        {candidate.label} ({candidate.names.length})
                    </button>
                ))}
            </div>
            <table className="grid">
                <thead><tr><th>Index</th><th>Name</th></tr></thead>
                <tbody>{(section?.names ?? []).map((name, index) => <tr key={index}><td className="num">{index}</td><td>{name}</td></tr>)}</tbody>
            </table>
        </div>
    );
}

function Lua({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <div>
            <p>{model.lua?.size.toLocaleString()} bytes of serialised Lua state. The first bytes, and the readable text in it:</p>
            <pre>{model.lua?.hex}</pre>
            <pre>{model.lua?.strings.join('\n')}</pre>
        </div>
    );
}

function Sprites({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <table className="grid">
            <thead><tr><th>Table</th><th>Name</th><th>First frame</th><th>First person</th><th>Frames</th></tr></thead>
            <tbody>
                {(model.sprites ?? []).flatMap(table => table.entries.map(entry => (
                    <tr key={`${table.table}:${entry.name}`}>
                        <td>{table.table === 1 ? 'animation' : table.table === 2 ? 'icon' : table.table}</td>
                        <td>{entry.name}</td><td className="num">{entry.first}</td>
                        <td className="num">{entry.fpFirst}</td><td className="num">{entry.frames}</td>
                    </tr>
                )))}
            </tbody>
        </table>
    );
}

function CampaignData({ model }: { model: ViewModel }): React.ReactElement {
    return (
        <div>
            <p>{model.campaignData?.size.toLocaleString()} bytes of campaign script data.</p>
            <pre>{model.campaignData?.hex}</pre>
            <pre>{model.campaignData?.strings.join('\n')}</pre>
        </div>
    );
}

function Schema({ state, host }: { state: ViewerState; host: Host }): React.ReactElement {
    const [filter, setFilter] = useState('');
    const linkable = new Set(state.linkable);
    const structs = (state.model.schema ?? []).filter(struct => struct.name.toLowerCase().includes(filter.toLowerCase()));
    return (
        <div>
            <input placeholder="Filter structs" value={filter} onChange={event => setFilter(event.target.value)} />
            {structs.map(struct => (
                <details key={struct.name}>
                    <summary>{struct.name} ({struct.fields.length})</summary>
                    {struct.fields.map(line => {
                        const field = line.slice(0, line.indexOf(': '));
                        const open = (target: 'declaration' | 'table' | 'uses') => () =>
                            host.send({ type: 'openCode', struct: struct.name, field, target });
                        return linkable.has(`${struct.name}.${field}`) ? (
                            <div key={field} className="schema-row">
                                <button className="link" onClick={open('declaration')}>{line}</button>
                                <button className="link side" onClick={open('table')}>save table</button>
                                <button className="link side" onClick={open('uses')}>uses</button>
                            </div>
                        ) : <div key={field} className="schema-row">{line}</div>;
                    })}
                </details>
            ))}
        </div>
    );
}

function Legacy({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    const legacy = model.legacy;
    return (
        <div>
            <h3>{model.fileName}</h3>
            <p>This save was made before the save format changed. The game can not load it any more.</p>
            <table className="facts">
                <tbody>
                    <tr><th>Save name</th><td>{legacy?.textname}</td></tr>
                    <tr><th>Level</th><td>{legacy?.levelNumber}</td></tr>
                    <tr><th>Campaign</th><td>{legacy?.campaignName}</td></tr>
                    <tr><th>Campaign file</th><td>{legacy?.campaignFname}</td></tr>
                    <tr><th>Player</th><td>{legacy?.playerName}</td></tr>
                    <tr><th>Game version</th><td>{legacy?.version}</td></tr>
                </tbody>
            </table>
            <button onClick={() => host.send({ type: 'openAsText' })}>Open as text or hex</button>
        </div>
    );
}

function NotASave({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    return (
        <div>
            <Problems problems={model.problems} />
            <p>{model.fileName} can be opened as text or hex instead.</p>
            <button onClick={() => host.send({ type: 'openAsText' })}>Open as text or hex</button>
        </div>
    );
}

export function App({ host }: { host: Host }): React.ReactElement {
    const [state, setState] = useState<ViewerState | undefined>();
    const [developer, setDeveloper] = useState(false);
    const [tab, setTab] = useState('overview');
    const [target, setTarget] = useState<Reveal | undefined>();
    /** The array elements last looked at, so that a link from code lands on the same one. */
    const viewed = useRef(new Map<string, number>());

    useEffect(() => host.start(
        next => {
            setState(next);
            setDeveloper(current => current || next.developerView);
        },
        reveal => {
            const path = reveal.path.map((segment, index) => typeof segment === 'number'
                ? viewed.current.get(String(reveal.path[index - 1])) ?? segment : segment);
            setDeveloper(true);
            setTab('state');
            setTarget({ treeId: reveal.treeId, path });
        }), [host]);

    if (!state) {
        return <div className="loading">Reading the file...</div>;
    }
    const model = state.model;
    if (model.kind === 'legacy') {
        return <Legacy model={model} host={host} />;
    }
    if (model.kind === 'unknown') {
        return <NotASave model={model} host={host} />;
    }
    const showAll = (path: PathSeg[]): void => {
        viewed.current.set(String(path[0]), Number(path[1]));
        setDeveloper(true);
        setTab('state');
        setTarget({ treeId: 'GAME', path });
    };
    const toggle = (on: boolean): void => {
        setDeveloper(on);
        host.send({ type: 'setDeveloperView', on });
    };
    const tabs: { id: string; label: string; show: boolean; body: React.ReactElement }[] = [
        { id: 'overview', label: 'Overview', show: true, body: <Overview model={model} /> },
        { id: 'state', label: 'State', show: model.trees.length > 0, body: <State state={state} host={host} target={target} /> },
        { id: 'records', label: 'Records', show: model.records !== undefined, body: <Records model={model} /> },
        { id: 'config', label: 'Config', show: model.config !== undefined, body: <Config model={model} /> },
        { id: 'names', label: 'Names', show: model.names !== undefined, body: <Names model={model} /> },
        { id: 'lua', label: 'Lua', show: model.lua !== undefined, body: <Lua model={model} /> },
        { id: 'sprites', label: 'Sprites', show: model.sprites !== undefined, body: <Sprites model={model} /> },
        { id: 'campaign', label: 'Campaign data', show: model.campaignData !== undefined, body: <CampaignData model={model} /> },
        { id: 'schema', label: 'Schema', show: model.schema !== undefined, body: <Schema state={state} host={host} /> },
    ];
    const visible = tabs.filter(candidate => candidate.show);
    const current = visible.find(candidate => candidate.id === tab) ?? visible[0];
    return (
        <div className="viewer">
            <label className="developer-switch">
                <input type="checkbox" checked={developer} onChange={event => toggle(event.target.checked)} /> Developer view
            </label>
            {developer ? (
                <>
                    <div className="tabs">
                        {visible.map(candidate => (
                            <button key={candidate.id} className={candidate.id === current.id ? 'active' : ''} onClick={() => setTab(candidate.id)}>
                                {candidate.label}
                            </button>
                        ))}
                    </div>
                    <div className="tab-body">{current.body}</div>
                </>
            ) : <TesterView state={state} host={host} showAll={showAll} />}
        </div>
    );
}
