import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { Host } from './host';
import type { VsCodeApi } from './host';
import './styles.css';

const api = (window as unknown as { acquireVsCodeApi(): VsCodeApi }).acquireVsCodeApi();
const host = new Host(api);

ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
        <App host={host} />
    </React.StrictMode>
);
