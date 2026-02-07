import React from 'react';

interface ToolbarProps {
    isDirty: boolean;
    onAddButton: () => void;
    onValidate: () => void;
    validationErrors: string[];
    documentUri: string | null;
    vscode: any;
}

export const Toolbar: React.FC<ToolbarProps> = ({
    isDirty,
    onAddButton,
    onValidate,
    validationErrors,
    documentUri,
    vscode
}) => {
    const handleOpenSource = () => {
        if (documentUri) {
            vscode.postMessage({
                type: 'openSource',
                uri: documentUri
            });
        }
    };

    return (
        <div className="toolbar">
            <div className="toolbar-left">
                <button onClick={onAddButton} className="btn-primary" title="Add new button">
                    + Add Button
                </button>
                <button onClick={onValidate} className="btn-secondary" title="Validate menu definition">
                    ✓ Validate
                </button>
                <button onClick={handleOpenSource} className="btn-secondary" title="Open JSON source in split view">
                    &lt;/&gt; Open Source
                </button>
            </div>

            <div className="toolbar-center">
                {isDirty && <span className="status-indicator">● Unsaved changes</span>}
                {validationErrors.length > 0 && (
                    <span className="error-indicator" title={validationErrors.join('\n')}>
                        ⚠ {validationErrors.length} error{validationErrors.length > 1 ? 's' : ''}
                    </span>
                )}
            </div>

            <div className="toolbar-right">
                <span className="help-text">
                    Drag buttons to move • Drag handles to resize • Click to select
                </span>
            </div>
        </div>
    );
};
