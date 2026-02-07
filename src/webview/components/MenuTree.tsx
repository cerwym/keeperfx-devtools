import React from 'react';
import { MenuDefinition } from '../../models/MenuDefinition';

interface MenuTreeProps {
    menu: MenuDefinition;
    selectedButtonId: string | null;
    onButtonSelect: (buttonId: string) => void;
    onButtonDelete: (buttonId: string) => void;
}

export const MenuTree: React.FC<MenuTreeProps> = ({
    menu,
    selectedButtonId,
    onButtonSelect,
    onButtonDelete
}) => {
    return (
        <div className="menu-tree">
            <h3>Menu Structure</h3>
            
            <div className="menu-info">
                <div className="info-row">
                    <span className="label">Menu ID:</span>
                    <span className="value">{menu.menu_id}</span>
                </div>
                <div className="info-row">
                    <span className="label">Size:</span>
                    <span className="value">{menu.size.width} × {menu.size.height}</span>
                </div>
                <div className="info-row">
                    <span className="label">Buttons:</span>
                    <span className="value">{menu.buttons.length}</span>
                </div>
            </div>

            <div className="button-list">
                <h4>Buttons</h4>
                {menu.buttons.map((button, index) => (
                    <div
                        key={button.id}
                        className={`button-item ${selectedButtonId === button.id ? 'selected' : ''}`}
                        onClick={() => onButtonSelect(button.id)}
                    >
                        <div className="button-item-header">
                            <span className="button-index">{index + 1}</span>
                            <span className="button-id">{button.id}</span>
                            <button
                                className="delete-btn"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (confirm(`Delete button "${button.id}"?`)) {
                                        onButtonDelete(button.id);
                                    }
                                }}
                                title="Delete button"
                            >
                                ×
                            </button>
                        </div>
                        <div className="button-item-details">
                            <span className="button-type">{button.type}</span>
                            {button.text?.string_id && (
                                <span className="button-text">{button.text.string_id}</span>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            {menu.lua_scripts && menu.lua_scripts.length > 0 && (
                <div className="lua-scripts">
                    <h4>Lua Scripts</h4>
                    {menu.lua_scripts.map((script, index) => (
                        <div key={index} className="script-item">
                            {script}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};
