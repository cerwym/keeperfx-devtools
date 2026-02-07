/**
 * Webview entry point for UI Editor
 * This runs in the webview context (separate from extension host)
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import { UIEditor } from './components/UIEditor';
import './styles.css';

// VS Code API singleton
declare global {
    interface Window {
        acquireVsCodeApi(): any;
    }
}

const vscode = window.acquireVsCodeApi();

const root = ReactDOM.createRoot(document.getElementById('root')!);
root.render(
    <React.StrictMode>
        <UIEditor vscode={vscode} />
    </React.StrictMode>
);
