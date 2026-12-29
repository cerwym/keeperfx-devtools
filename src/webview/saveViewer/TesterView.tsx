import React, { useState } from 'react';
import type { ViewerState } from '../../saveViewer/messages';
import type { CreatureRow, Keeper, Maybe } from '../../kfxs/summary';
import type { Host } from './host';
import { ValueInput } from './ValueInput';

const SUBJECTS: Readonly<Record<string, string>> = {
    META: 'save title', SCHM: 'save description', NAMS: 'name list', CONF: 'level settings', GAME: 'game',
    ILVL: 'campaign progress', CILD: 'campaign script data', 'LUA ': 'level script', SPRN: 'mod graphics',
};

interface Props {
    state: ViewerState;
    host: Host;
    showAll: (path: (string | number)[]) => void;
}

const show = (value: Maybe<string | number>): React.ReactNode =>
    value === null ? <span className="missing">not available</span> : value;

function health(state: ViewerState): { good: boolean; lines: string[] } {
    const lines = state.model.chunks.filter(chunk => chunk.problem)
        .map(chunk => `The ${SUBJECTS[chunk.id] ?? 'extra'} part of this save is damaged; the rest can be read.`);
    if (lines.length === 0 && state.model.problems.length > 0) {
        lines.push('Parts of this save could not be read. It may be damaged or from a newer game.');
    }
    return { good: lines.length === 0, lines: lines.length === 0 ? ['This save looks intact.'] : lines };
}

function SummaryPage({ state, host }: Props): React.ReactElement {
    const [includePlayer, setIncludePlayer] = useState(false);
    const summary = state.model.summary;
    const status = health(state);
    return (
        <div>
            {status.lines.map(line => <p key={line} className={status.good ? 'ok' : 'warning'}>{line}</p>)}
            {state.model.editedOutside && <p className="warning">Edited outside the game.</p>}
            {state.model.kind === 'kfxs' && !summary && <p>There is no game in this file to summarise.</p>}
            {summary && (
                <>
                    <table className="facts">
                        <tbody>
                            <tr><th>Save name</th><td>{show(summary.saveName)}</td></tr>
                            <tr><th>Campaign</th><td>{show(summary.campaign)}</td></tr>
                            <tr><th>Level</th><td>{show(summary.level)}</td></tr>
                            <tr><th>Player</th><td>{show(summary.playerName === '' ? 'none' : summary.playerName)}</td></tr>
                            <tr><th>Game version</th><td>{state.model.meta.find(row => row.label === 'Game version')?.value}</td></tr>
                            <tr><th>Game turns played</th><td>{show(summary.gameTurns)}</td></tr>
                        </tbody>
                    </table>
                    <p>
                        <button onClick={() => host.send({ type: 'copySummary', includePlayer })}>Copy for bug report</button>
                        <label><input type="checkbox" checked={includePlayer} onChange={event => setIncludePlayer(event.target.checked)} /> include player name</label>
                    </p>
                </>
            )}
        </div>
    );
}

function KeeperCard({ keeper, state, host, showAll }: Props & { keeper: Keeper }): React.ReactElement {
    const canEdit = !state.readOnly && keeper.gold !== null && keeper.offmapGold !== null;
    return (
        <div className="card">
            <h3>{keeper.label}</h3>
            <table className="facts">
                <tbody>
                    <tr><th>Gold</th><td>{canEdit
                        ? <ValueInput value={String(keeper.gold)} onCommit={value => host.send({ type: 'editGold', keeper: keeper.index, value })} />
                        : show(keeper.gold)}</td></tr>
                    <tr><th>Creatures</th><td>{show(keeper.creatures)}</td></tr>
                    <tr><th>Rooms</th><td>{show(keeper.rooms)}</td></tr>
                    <tr><th>Traps</th><td>{show(keeper.traps)}</td></tr>
                    <tr><th>Doors</th><td>{show(keeper.doors)}</td></tr>
                </tbody>
            </table>
            <button className="link" onClick={() => showAll(['dungeon', keeper.index])}>Show all fields</button>
        </div>
    );
}

type Column = 'kind' | 'owner' | 'level' | 'health' | 'x';
const COLUMNS: [Column, string][] = [['kind', 'Kind'], ['owner', 'Owner'], ['level', 'Level'], ['health', 'Health'], ['x', 'Position']];

function Creatures({ state, host, showAll }: Props): React.ReactElement {
    const [sort, setSort] = useState<{ column: Column; down: boolean }>({ column: 'owner', down: false });
    const [search, setSearch] = useState('');
    const needle = search.toLowerCase();
    const compare = (a: CreatureRow, b: CreatureRow): number => {
        const left = a[sort.column] ?? -1;
        const right = b[sort.column] ?? -1;
        const order = typeof left === 'string' ? left.localeCompare(String(right)) : left - Number(right);
        return sort.down ? -order : order;
    };
    const rows = (state.model.summary?.creatures ?? [])
        .filter(row => `${row.kind} ${row.owner}`.toLowerCase().includes(needle)).sort(compare);
    return (
        <div>
            <input placeholder="Search by kind or owner" value={search} onChange={event => setSearch(event.target.value)} />
            <span className="count">{rows.length} creatures</span>
            <table className="grid">
                <thead><tr>
                    {COLUMNS.map(([column, label]) => (
                        <th key={column} className="sortable" onClick={() => setSort({ column, down: sort.column === column && !sort.down })}>
                            {label}{sort.column === column ? (sort.down ? ' ▾' : ' ▴') : ''}
                        </th>
                    ))}
                    <th />
                </tr></thead>
                <tbody>
                    {rows.map(row => (
                        <tr key={row.thing}>
                            <td>{row.kind}</td>
                            <td>{row.owner}</td>
                            <td className="num">{show(row.level)}</td>
                            <td className="num">
                                {!state.readOnly && row.health !== null && row.maxHealth !== null
                                    ? <ValueInput value={String(row.health)} onCommit={value => host.send({ type: 'editHealth', thing: row.thing, value })} />
                                    : show(row.health)}
                                {row.maxHealth !== null && <span className="of"> of {row.maxHealth}</span>}
                            </td>
                            <td>{row.x === null || row.y === null ? show(null) : `${row.x}, ${row.y}`}</td>
                            <td><button className="link" onClick={() => showAll(['things_data', row.thing])}>Show all fields</button></td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

export function TesterView(props: Props): React.ReactElement {
    const [page, setPage] = useState('summary');
    const keepers = props.state.model.summary?.keepers ?? [];
    const pages: [string, string][] = props.state.model.summary
        ? [['summary', 'Summary'], ['keepers', 'Keepers'], ['creatures', 'Creatures']] : [['summary', 'Summary']];
    return (
        <div>
            <div className="tabs">
                {pages.map(([id, label]) => <button key={id} className={page === id ? 'active' : ''} onClick={() => setPage(id)}>{label}</button>)}
            </div>
            {props.state.readOnly && props.state.model.summary && <p className="note">{props.state.readOnly}</p>}
            <div className="tab-body">
                {page === 'summary' && <SummaryPage {...props} />}
                {page === 'keepers' && <div className="cards">{keepers.map(keeper => <KeeperCard key={keeper.index} keeper={keeper} {...props} />)}</div>}
                {page === 'creatures' && <Creatures {...props} />}
            </div>
        </div>
    );
}
