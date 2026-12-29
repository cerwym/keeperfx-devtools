import type { NameTable } from './chunks';
import type { MetaRow } from './model';
import type { PathSeg, RecordReader } from './record';

/** null is shown as "not available": this save's version of the game does not have the field. */
export type Maybe<T> = T | null;

export interface Keeper {
    index: number;
    label: string;
    gold: Maybe<number>;
    /** The part of the gold that is not in treasure rooms. */
    offmapGold: Maybe<number>;
    creatures: Maybe<number>;
    rooms: Maybe<number>;
    traps: Maybe<number>;
    doors: Maybe<number>;
}

export interface CreatureRow {
    thing: number;
    kind: string;
    owner: string;
    level: Maybe<number>;
    health: Maybe<number>;
    maxHealth: Maybe<number>;
    x: Maybe<number>;
    y: Maybe<number>;
}

export interface Summary {
    saveName: Maybe<string>;
    campaign: Maybe<string>;
    playerName: Maybe<string>;
    level: Maybe<number>;
    gameTurns: Maybe<number>;
    keepers: Keeper[];
    creatures: CreatureRow[];
    /** false when this save's things can not be read, so an empty list means nothing. */
    creaturesKnown: boolean;
    gameVersion: Maybe<string>;
}

const OWNERS = ['Red', 'Blue', 'Green', 'Yellow', 'Heroes', 'Neutral'];
const EXISTS = 0x01;
const CLASS_CREATURE = 5;
const CLASS_TRAP = 8;
const MAX_KEEPERS = 9;
const SUBTILE = 256;
const CREATURE_MODELS = 1;

export function friendlyName(code: string): string {
    return code.split('_').filter(word => word).map(word => word[0] + word.slice(1).toLowerCase()).join(' ');
}

function ownerLabel(index: number | undefined): string {
    if (index === undefined) {
        return 'not available';
    }
    return OWNERS[index] ?? `Player ${index + 1}`;
}

function readThings(game: RecordReader, names: NameTable[]): { creatures: CreatureRow[]; traps: Map<number, number>; known: boolean } {
    const models = names.find(table => table.domain === CREATURE_MODELS)?.names ?? [];
    const creatures: CreatureRow[] = [];
    const traps = new Map<number, number>();
    const count = game.length(['things_data']);
    const known = count > 0 && ['alloc_flags', 'class_id', 'owner'].every(field => game.number(['things_data', 0, field]) !== undefined);
    for (let thing = 0; thing < count; thing++) {
        const read = (...field: PathSeg[]): number | undefined => game.number(['things_data', thing, ...field]);
        if (!((read('alloc_flags') ?? 0) & EXISTS)) {
            continue;
        }
        const owner = read('owner');
        const classId = read('class_id');
        if (classId === CLASS_TRAP && owner !== undefined) {
            traps.set(owner, (traps.get(owner) ?? 0) + 1);
        }
        if (classId !== CLASS_CREATURE) {
            continue;
        }
        const model = read('model');
        const control = read('ccontrol_idx') ?? 0;
        const fromControl = (field: string): number | undefined =>
            control > 0 ? game.number(['cctrl_data', control, field]) : undefined;
        const level = fromControl('exp_level');
        const x = read('mappos', 'x.val');
        const y = read('mappos', 'y.val');
        creatures.push({
            thing,
            kind: model === undefined ? 'not available' : models[model] ? friendlyName(models[model]) : `Unknown creature ${model}`,
            owner: ownerLabel(owner),
            level: level === undefined ? null : level + 1,
            health: read('health') ?? null,
            maxHealth: fromControl('max_health') ?? null,
            x: x === undefined ? null : Math.floor(x / SUBTILE),
            y: y === undefined ? null : Math.floor(y / SUBTILE),
        });
    }
    return { creatures, traps, known };
}

function readKeepers(game: RecordReader, traps: Map<number, number> | undefined): Keeper[] {
    const keepers: Keeper[] = [];
    const count = Math.min(game.length(['dungeon']), MAX_KEEPERS);
    for (let index = 0; index < count; index++) {
        const read = (field: string): Maybe<number> => game.number(['dungeon', index, field]) ?? null;
        const keeper: Keeper = {
            index,
            label: ownerLabel(index),
            gold: read('total_money_owned'),
            offmapGold: read('offmap_money_owned'),
            creatures: read('num_active_creatrs'),
            rooms: read('total_rooms'),
            traps: traps ? traps.get(index) ?? 0 : null,
            doors: read('total_doors'),
        };
        if ((keeper.gold ?? 0) > 0 || (keeper.creatures ?? 0) > 0 || (keeper.rooms ?? 0) > 0) {
            keepers.push(keeper);
        }
    }
    return keepers;
}

export function buildSummary(game: RecordReader | undefined, meta: MetaRow[], names: NameTable[]): Summary {
    const text = (label: string): Maybe<string> => meta.find(row => row.label === label)?.value || null;
    const level = text('Level');
    const things = game ? readThings(game, names) : { creatures: [], traps: new Map<number, number>(), known: false };
    return {
        saveName: text('Save name'),
        campaign: text('Campaign'),
        playerName: meta.find(row => row.label === 'Player')?.value ?? null,
        level: level === null ? null : Number(level),
        gameTurns: game?.number(['play_gameturn']) ?? null,
        keepers: game ? readKeepers(game, things.known ? things.traps : undefined) : [],
        creatures: things.creatures,
        creaturesKnown: things.known,
        gameVersion: text('Game version'),
    };
}

export function copyText(summary: Summary, options: { includePlayer: boolean; editedOutside: boolean; damage?: string[] }): string {
    const show = (value: Maybe<string | number>): string => value === null ? 'not available' : String(value);
    const lines = [
        `Save: ${show(summary.saveName)}`,
        `Game version: ${show(summary.gameVersion)}`,
        `Campaign: ${show(summary.campaign)}, level ${show(summary.level)}`,
        `Game turns played: ${show(summary.gameTurns)}`,
    ];
    if (options.includePlayer) {
        lines.push(`Player: ${show(summary.playerName === '' ? 'none' : summary.playerName)}`);
    }
    for (const keeper of summary.keepers) {
        lines.push(`${keeper.label} keeper: gold ${show(keeper.gold)}, creatures ${show(keeper.creatures)}, `
            + `rooms ${show(keeper.rooms)}, traps ${show(keeper.traps)}, doors ${show(keeper.doors)}`);
    }
    lines.push(...options.damage ?? []);
    if (options.editedOutside) {
        lines.push('Note: this save was edited outside the game.');
    }
    return lines.join('\n');
}
