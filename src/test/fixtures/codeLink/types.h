/* struct Thing { int owner; } in a comment */
struct Thing {
    unsigned char owner;
    union { int gold; } valuable;
    struct Coord3d mappos;
#if (BFDEBUG_LEVEL > 0)
    unsigned short spell;
#else
    short spell;
#endif
};
typedef struct Coord3d {
    union {
        unsigned short val;
    } x;
} Coord3d;
