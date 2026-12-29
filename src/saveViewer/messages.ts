import type { ViewModel } from '../kfxs/model';
import type { Children, PathSeg } from '../kfxs/record';

/** Messages from the extension to the viewer. */
export type HostMessage =
    | { type: 'model'; model: ViewModel }
    | { type: 'children'; requestId: number; result: Children };

/** Messages from the viewer to the extension. */
export type ViewMessage =
    | { type: 'ready' }
    | { type: 'children'; requestId: number; treeId: string; path: PathSeg[]; start: number; limit: number }
    | { type: 'openAsText' };
