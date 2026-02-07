import React, { useState, useEffect, useCallback } from 'react';
import { MenuDefinition, ButtonDefinition } from '../../models/MenuDefinition';
import { Canvas } from './Canvas';
import { ButtonInspector } from './ButtonInspector';
import { MenuTree } from './MenuTree';
import { Toolbar } from './Toolbar';

interface UIEditorProps {
    vscode: any;
}

export const UIEditor: React.FC<UIEditorProps> = ({ vscode }) => {
    const [menu, setMenu] = useState<MenuDefinition | null>(null);
    const [selectedButtonId, setSelectedButtonId] = useState<string | null>(null);
    const [validationErrors, setValidationErrors] = useState<string[]>([]);
    const [isDirty, setIsDirty] = useState(false);
    const [documentUri, setDocumentUri] = useState<string | null>(null);

    // Listen for messages from the extension
    useEffect(() => {
        const messageHandler = (event: MessageEvent) => {
            const message = event.data;
            
            switch (message.type) {
                case 'loadMenu':
                    setMenu(message.menu);
                    setDocumentUri(message.documentUri);
                    setIsDirty(false);
                    break;
                case 'validationResult':
                    setValidationErrors(message.errors);
                    break;
            }
        };

        window.addEventListener('message', messageHandler);
        return () => window.removeEventListener('message', messageHandler);
    }, []);

    const updateMenu = useCallback((updatedMenu: MenuDefinition) => {
        setMenu(updatedMenu);
        setIsDirty(true);
        
        // Send update to extension
        vscode.postMessage({
            type: 'updateMenu',
            menu: updatedMenu
        });
    }, [vscode]);

    const handleButtonSelect = useCallback((buttonId: string) => {
        setSelectedButtonId(buttonId);
    }, []);

    const handleButtonUpdate = useCallback((buttonId: string, updates: Partial<ButtonDefinition>) => {
        if (!menu) return;

        const updatedButtons = menu.buttons.map(btn =>
            btn.id === buttonId ? { ...btn, ...updates } : btn
        );

        updateMenu({ ...menu, buttons: updatedButtons });
    }, [menu, updateMenu]);

    const handleButtonMove = useCallback((buttonId: string, deltaX: number, deltaY: number) => {
        if (!menu) return;

        const updatedButtons = menu.buttons.map(btn => {
            if (btn.id === buttonId) {
                const newX = typeof btn.position.x === 'number' ? btn.position.x + deltaX : btn.position.x;
                const newY = typeof btn.position.y === 'number' ? btn.position.y + deltaY : btn.position.y;
                return {
                    ...btn,
                    position: { ...btn.position, x: newX, y: newY }
                };
            }
            return btn;
        });

        updateMenu({ ...menu, buttons: updatedButtons });
    }, [menu, updateMenu]);

    const handleButtonResize = useCallback((buttonId: string, newWidth: number, newHeight: number) => {
        if (!menu) return;

        const updatedButtons = menu.buttons.map(btn =>
            btn.id === buttonId
                ? { ...btn, size: { width: newWidth, height: newHeight } }
                : btn
        );

        updateMenu({ ...menu, buttons: updatedButtons });
    }, [menu, updateMenu]);

    const handleAddButton = useCallback(() => {
        if (!menu) return;

        const newButton: ButtonDefinition = {
            id: `btn_${Date.now()}`,
            type: 'NormalBtn',
            position: { x: 100, y: 100 },
            size: { width: 200, height: 40 },
            state: { enabled: true, visible: true },
            text: { string_id: 'GUIStr_Empty' }
        };

        updateMenu({
            ...menu,
            buttons: [...menu.buttons, newButton]
        });

        setSelectedButtonId(newButton.id);
    }, [menu, updateMenu]);

    const handleDeleteButton = useCallback((buttonId: string) => {
        if (!menu) return;

        const updatedButtons = menu.buttons.filter(btn => btn.id !== buttonId);
        updateMenu({ ...menu, buttons: updatedButtons });

        if (selectedButtonId === buttonId) {
            setSelectedButtonId(null);
        }
    }, [menu, selectedButtonId, updateMenu]);

    const handleValidate = useCallback(() => {
        if (!menu) return;

        vscode.postMessage({
            type: 'validateMenu',
            menu: menu
        });
    }, [menu, vscode]);

    const selectedButton = menu?.buttons.find(btn => btn.id === selectedButtonId);

    if (!menu) {
        return (
            <div className="loading">
                <p>Loading menu definition...</p>
            </div>
        );
    }

    return (
        <div className="ui-editor">
            <Toolbar
                isDirty={isDirty}
                onAddButton={handleAddButton}
                onValidate={handleValidate}
                validationErrors={validationErrors}
                documentUri={documentUri}
                vscode={vscode}
            />
            
            <div className="editor-content">
                <div className="left-panel">
                    <MenuTree
                        menu={menu}
                        selectedButtonId={selectedButtonId}
                        onButtonSelect={handleButtonSelect}
                        onButtonDelete={handleDeleteButton}
                    />
                </div>

                <div className="center-panel">
                    <Canvas
                        menu={menu}
                        selectedButtonId={selectedButtonId}
                        onButtonSelect={handleButtonSelect}
                        onButtonMove={handleButtonMove}
                        onButtonResize={handleButtonResize}
                    />
                </div>

                <div className="right-panel">
                    {selectedButton && (
                        <ButtonInspector
                            button={selectedButton}
                            onChange={(updates) => handleButtonUpdate(selectedButton.id, updates)}
                        />
                    )}
                </div>
            </div>
        </div>
    );
};
