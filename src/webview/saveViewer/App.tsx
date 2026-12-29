import React, { useEffect, useState } from 'react';
import type { ViewModel } from '../../kfxs/model';
import type { Host } from './host';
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

function State({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    const [treeId, setTreeId] = useState(model.trees[0]?.id);
    const tree = model.trees.find(candidate => candidate.id === treeId) ?? model.trees[0];
    return (
        <div>
            <div className="subtabs">
                {model.trees.map(candidate => (
                    <button key={candidate.id} className={candidate.id === tree.id ? 'active' : ''} onClick={() => setTreeId(candidate.id)}>
                        {candidate.label}
                    </button>
                ))}
            </div>
            <TreeView key={tree.id} treeId={tree.id} root={tree.root} host={host} />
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

function Schema({ model }: { model: ViewModel }): React.ReactElement {
    const [filter, setFilter] = useState('');
    const structs = (model.schema ?? []).filter(struct => struct.name.toLowerCase().includes(filter.toLowerCase()));
    return (
        <div>
            <input placeholder="Filter structs" value={filter} onChange={event => setFilter(event.target.value)} />
            {structs.map(struct => (
                <details key={struct.name}>
                    <summary>{struct.name} ({struct.fields.length})</summary>
                    <pre>{struct.fields.join('\n')}</pre>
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
            <button onClick={() => host.openAsText()}>Open as text or hex</button>
        </div>
    );
}

function NotASave({ model, host }: { model: ViewModel; host: Host }): React.ReactElement {
    return (
        <div>
            <Problems problems={model.problems} />
            <p>{model.fileName} can be opened as text or hex instead.</p>
            <button onClick={() => host.openAsText()}>Open as text or hex</button>
        </div>
    );
}

export function App({ host }: { host: Host }): React.ReactElement {
    const [model, setModel] = useState<ViewModel | undefined>();
    const [tab, setTab] = useState('overview');
    useEffect(() => host.start(setModel), [host]);
    if (!model) {
        return <div className="loading">Reading the file...</div>;
    }
    if (model.kind === 'legacy') {
        return <Legacy model={model} host={host} />;
    }
    if (model.kind === 'unknown') {
        return <NotASave model={model} host={host} />;
    }
    const tabs: { id: string; label: string; show: boolean; body: React.ReactElement }[] = [
        { id: 'overview', label: 'Overview', show: true, body: <Overview model={model} /> },
        { id: 'state', label: 'State', show: model.trees.length > 0, body: <State model={model} host={host} /> },
        { id: 'records', label: 'Records', show: model.records !== undefined, body: <Records model={model} /> },
        { id: 'config', label: 'Config', show: model.config !== undefined, body: <Config model={model} /> },
        { id: 'names', label: 'Names', show: model.names !== undefined, body: <Names model={model} /> },
        { id: 'lua', label: 'Lua', show: model.lua !== undefined, body: <Lua model={model} /> },
        { id: 'schema', label: 'Schema', show: model.schema !== undefined, body: <Schema model={model} /> },
    ];
    const visible = tabs.filter(candidate => candidate.show);
    const current = visible.find(candidate => candidate.id === tab) ?? visible[0];
    return (
        <div className="viewer">
            <div className="tabs">
                {visible.map(candidate => (
                    <button key={candidate.id} className={candidate.id === current.id ? 'active' : ''} onClick={() => setTab(candidate.id)}>
                        {candidate.label}
                    </button>
                ))}
            </div>
            <div className="tab-body">{current.body}</div>
        </div>
    );
}
