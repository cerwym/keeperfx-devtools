import type { NameTable } from './chunks';
import type { NameResolver } from './record';

/** The config tables a NAMS chunk holds names for. The numbers are the game's SaveNameDomain values. */
export const NameDomain = {
    CreatureModel: 1,
    RoomKind: 2,
    Trap: 3,
    Door: 4,
    Object: 5,
    Spell: 6,
    Power: 7,
    Shot: 8,
    Effect: 9,
    EffectElement: 10,
    EffectGenerator: 11,
    Instance: 12,
} as const;

export const DOMAIN_LABELS: Readonly<Record<number, string>> = {
    1: 'Creature models',
    2: 'Room kinds',
    3: 'Traps',
    4: 'Doors',
    5: 'Objects',
    6: 'Spells',
    7: 'Powers',
    8: 'Shots',
    9: 'Effects',
    10: 'Effect elements',
    11: 'Effect generators',
    12: 'Instances',
};

/** Fields that are an index into one config table. The file's schema does not say; this is copied from the game's
 *  field tables (the name_domain entries in src/kfx/save/core/schema). */
const TAGGED_FIELDS: Readonly<Record<string, number>> = {
    'UserState.chosen_power_kind': NameDomain.Power,
    'CastedSpellData.spkind': NameDomain.Spell,
    'CreatureControl.instance_id': NameDomain.Instance,
    'CreatureControl.active_instance_id': NameDomain.Instance,
    'CreatureControl.summon_spl_idx': NameDomain.Spell,
    'CreatureControl.active_disease_spell': NameDomain.Spell,
    'CreatureControl.active_teleport_spell': NameDomain.Spell,
    'CreatureControl.active_timebomb_spell': NameDomain.Spell,
    'Room.kind': NameDomain.RoomKind,
};

/** ThingClass values (the game's ThingClassIndex) to the table Thing.model indexes. */
const THING_MODEL_DOMAIN: Readonly<Record<number, number>> = {
    1: NameDomain.Object,
    2: NameDomain.Shot,
    3: NameDomain.EffectElement,
    4: NameDomain.CreatureModel,
    5: NameDomain.CreatureModel,
    6: NameDomain.Effect,
    7: NameDomain.EffectGenerator,
    8: NameDomain.Trap,
    9: NameDomain.Door,
};

/** The manufacture class (a ThingClassIndex) to the table Dungeon.manufacture_kind indexes. */
const MANUFACTURE_DOMAIN: Readonly<Record<number, number>> = {
    8: NameDomain.Trap,
    9: NameDomain.Door,
};

/** "Struct.field" to the table it indexes, as read from the game source. */
export type Tagged = ReadonlyMap<string, number>;

/** The config table a field indexes, if it is such an index. */
export function domainOf(structName: string, fieldName: string,
    sibling: (name: string) => number | undefined, tagged?: Tagged): number | undefined {
    const key = `${structName}.${fieldName}`;
    if (key === 'Thing.model') {
        return THING_MODEL_DOMAIN[sibling('class_id') ?? -1];
    }
    if (key === 'Dungeon.manufacture_kind') {
        return MANUFACTURE_DOMAIN[sibling('manufacture_class') ?? -1];
    }
    return tagged ? tagged.get(key) : TAGGED_FIELDS[key];
}

export function makeNameResolver(tables: NameTable[], tagged?: Tagged): NameResolver {
    const byDomain = new Map<number, string[]>();
    for (const table of tables) {
        byDomain.set(table.domain, table.names);
    }
    return (structName, fieldName, value, sibling) => {
        const domain = domainOf(structName, fieldName, sibling, tagged);
        const names = domain === undefined ? undefined : byDomain.get(domain);
        const name = names?.[value];
        return name ? name : undefined;
    };
}
