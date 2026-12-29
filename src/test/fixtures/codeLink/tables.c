static const char *const owner_aliases[] = { "plyr", "keeper", NULL };

SAVE_STRUCT(Thing, struct Thing,
    SAVE_FIELD_EX(struct Thing, owner, SV_U8, .aliases = owner_aliases),
    SAVE_UNION(struct Thing, valuable, "union:valuable", (uint32_t)(offsetof(struct Thing, model) - 1), Thing_u_valuable),  /* union */
    SAVE_SUB(struct Thing, mappos, Coord3d),
    // SAVE_FIELD(struct Thing, health, SV_I32),
    SAVE_MYSTERY(struct Thing, model, SV_I16),
    SAVE_FIELD_EX(struct Thing, spell, SV_U16, .flags = 0, .name_domain = SND_Spell),
);

SAVE_STRUCT(Coord3d, struct Coord3d,
    SAVE_FIELD(struct Coord3d, x.val, SV_U16),
);
