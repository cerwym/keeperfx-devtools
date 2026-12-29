import type { HostMessage, ViewerState, ViewMessage } from '../../saveViewer/messages';
import type { Children, PathSeg } from '../../kfxs/record';

export interface VsCodeApi {
    postMessage(message: ViewMessage): void;
}

export interface Reveal {
    treeId: string;
    path: PathSeg[];
}

/** The viewer's side of the conversation with the extension. */
export class Host {
    private nextId = 1;
    private readonly pending = new Map<number, (result: Children) => void>();

    constructor(private readonly api: VsCodeApi) {}

    start(onState: (state: ViewerState) => void, onReveal: (reveal: Reveal) => void): () => void {
        const listen = (event: MessageEvent<HostMessage>): void => {
            const message = event.data;
            if (message.type === 'state') {
                onState(message.state);
            } else if (message.type === 'reveal') {
                onReveal({ treeId: message.treeId, path: message.path });
            } else if (typeof message === 'object' && message !== null && 'requestId' in message && typeof message.requestId === 'number') {
                this.pending.get(message.requestId)?.(message.result);
                this.pending.delete(message.requestId);
            }
        };
        window.addEventListener('message', listen);
        this.api.postMessage({ type: 'ready' });
        return () => window.removeEventListener('message', listen);
    }

    children(treeId: string, path: PathSeg[], start: number, limit: number): Promise<Children> {
        return new Promise(resolve => {
            const requestId = this.nextId++;
            this.pending.set(requestId, resolve);
            this.api.postMessage({ type: 'children', requestId, treeId, path, start, limit });
        });
    }

    send(message: ViewMessage): void {
        this.api.postMessage(message);
    }
}
