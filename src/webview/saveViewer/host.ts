import type { HostMessage, ViewMessage } from '../../saveViewer/messages';
import type { ViewModel } from '../../kfxs/model';
import type { Children, PathSeg } from '../../kfxs/record';

export interface VsCodeApi {
    postMessage(message: ViewMessage): void;
}

/** The viewer's side of the conversation with the extension. */
export class Host {
    private nextId = 1;
    private readonly pending = new Map<number, (result: Children) => void>();
    private onModel: (model: ViewModel) => void = () => undefined;

    constructor(private readonly api: VsCodeApi) {
        window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
            const message = event.data;
            if (message.type === 'model') {
                this.onModel(message.model);
            } else if (message.type === 'children') {
                this.pending.get(message.requestId)?.(message.result);
                this.pending.delete(message.requestId);
            }
        });
    }

    start(onModel: (model: ViewModel) => void): void {
        this.onModel = onModel;
        this.api.postMessage({ type: 'ready' });
    }

    children(treeId: string, path: PathSeg[], start: number, limit: number): Promise<Children> {
        return new Promise(resolve => {
            const requestId = this.nextId++;
            this.pending.set(requestId, resolve);
            this.api.postMessage({ type: 'children', requestId, treeId, path, start, limit });
        });
    }

    openAsText(): void {
        this.api.postMessage({ type: 'openAsText' });
    }
}
