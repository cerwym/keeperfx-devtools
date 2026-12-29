import type { ViewModel } from '../kfxs/model';
import type { Children, PathSeg } from '../kfxs/record';

export type LinkTarget = 'declaration' | 'table' | 'uses';

export interface ViewerState {
    model: ViewModel;
    developerView: boolean;
    /** Why the file can not be edited; absent when it can. */
    readOnly?: string;
    /** "Struct.field" of every field with a save table entry; absent when no game source is open. */
    linkable?: string[];
}

/** Messages from the extension to the viewer. */
export type HostMessage =
    | { type: 'state'; state: ViewerState }
    | { type: 'children'; requestId: number; result: Children }
    | { type: 'reveal'; treeId: string; path: PathSeg[] };

/** Messages from the viewer to the extension. */
export type ViewMessage =
    | { type: 'ready' }
    | { type: 'children'; requestId: number; treeId: string; path: PathSeg[]; start: number; limit: number }
    | { type: 'openAsText' }
    | { type: 'viewed'; name: string; index: number }
    | { type: 'setDeveloperView'; on: boolean }
    | { type: 'copySummary'; includePlayer: boolean }
    | { type: 'openCode'; struct: string; field: string; target: LinkTarget }
    | { type: 'editGold'; keeper: number; value: string }
    | { type: 'editHealth'; thing: number; value: string }
    | { type: 'edit'; chunk: 'GAME' | 'ILVL'; path: PathSeg[]; value: string };
