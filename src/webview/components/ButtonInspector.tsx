import React, { useState } from 'react';
import { ButtonDefinition, ButtonType, CallbackConfig } from '../../models/MenuDefinition';

interface ButtonInspectorProps {
    button: ButtonDefinition;
    onChange: (updates: Partial<ButtonDefinition>) => void;
}

export const ButtonInspector: React.FC<ButtonInspectorProps> = ({ button, onChange }) => {
    const buttonTypes: ButtonType[] = ['NormalBtn', 'HoldableBtn', 'ToggleBtn', 'RadioBtn', 'HorizSlider', 'EditBox', 'Hotspot'];
    
    const drawCallbacks = [
        'frontend_draw_large_menu_button',
        'frontend_draw_vlarge_menu_button',
        'gui_area_text',
        'gui_area_no_anim_button',
        'frontend_draw_slider_button',
        'frontend_draw_load_game_button',
        'frontend_draw_high_score_table',
    ];

    const commonStringIds = [
        'GUIStr_Empty',
        'GUIStr_MnuContinueGame',
        'GUIStr_MnuLoadGame',
        'GUIStr_MnuMultiplayer',
        'GUIStr_MnuOptions',
        'GUIStr_MnuQuit',
        'GUIStr_MnuOk',
        'GUIStr_MnuCancel',
        'GUIStr_MnuReturnToMain',
    ];

    return (
        <div className="button-inspector">
            <h3>Button Properties</h3>
            
            <div className="property-group">
                <h4>Identification</h4>
                
                <label>
                    ID:
                    <input
                        type="text"
                        value={button.id}
                        onChange={(e) => onChange({ id: e.target.value })}
                    />
                </label>

                <label>
                    Type:
                    <select
                        value={button.type}
                        onChange={(e) => onChange({ type: e.target.value as ButtonType })}
                    >
                        {buttonTypes.map(type => (
                            <option key={type} value={type}>{type}</option>
                        ))}
                    </select>
                </label>
            </div>

            <div className="property-group">
                <h4>Position</h4>
                
                <label>
                    X:
                    <input
                        type="number"
                        value={button.position.x === 'center' ? '' : button.position.x}
                        placeholder="center"
                        onChange={(e) => {
                            const val = e.target.value === '' ? 'center' : parseInt(e.target.value);
                            onChange({
                                position: { ...button.position, x: val }
                            });
                        }}
                    />
                    <button onClick={() => onChange({ position: { ...button.position, x: 'center' } })}>
                        Center
                    </button>
                </label>

                <label>
                    Y:
                    <input
                        type="number"
                        value={button.position.y === 'center' ? '' : button.position.y}
                        placeholder="center"
                        onChange={(e) => {
                            const val = e.target.value === '' ? 'center' : parseInt(e.target.value);
                            onChange({
                                position: { ...button.position, y: val }
                            });
                        }}
                    />
                    <button onClick={() => onChange({ position: { ...button.position, y: 'center' } })}>
                        Center
                    </button>
                </label>
            </div>

            <div className="property-group">
                <h4>Size</h4>
                
                <label>
                    Width:
                    <input
                        type="number"
                        value={button.size.width}
                        onChange={(e) => onChange({
                            size: { ...button.size, width: parseInt(e.target.value) }
                        })}
                    />
                </label>

                <label>
                    Height:
                    <input
                        type="number"
                        value={button.size.height}
                        onChange={(e) => onChange({
                            size: { ...button.size, height: parseInt(e.target.value) }
                        })}
                    />
                </label>
            </div>

            <div className="property-group">
                <h4>Visual</h4>
                
                <label>
                    Sprite Index:
                    <input
                        type="number"
                        value={button.visual?.sprite_index || ''}
                        placeholder="None"
                        onChange={(e) => onChange({
                            visual: { ...button.visual, sprite_index: parseInt(e.target.value) || undefined }
                        })}
                    />
                </label>

                <label>
                    Draw Callback:
                    <select
                        value={button.visual?.draw_callback || ''}
                        onChange={(e) => onChange({
                            visual: { ...button.visual, draw_callback: e.target.value || undefined }
                        })}
                    >
                        <option value="">None</option>
                        {drawCallbacks.map(cb => (
                            <option key={cb} value={cb}>{cb}</option>
                        ))}
                    </select>
                </label>
            </div>

            <div className="property-group">
                <h4>Text</h4>
                
                <label>
                    String ID:
                    <select
                        value={button.text?.string_id || ''}
                        onChange={(e) => onChange({
                            text: { ...button.text, string_id: e.target.value || undefined }
                        })}
                    >
                        <option value="">None</option>
                        {commonStringIds.map(id => (
                            <option key={id} value={id}>{id}</option>
                        ))}
                    </select>
                </label>

                <label>
                    <input
                        type="checkbox"
                        checked={button.text?.dynamic || false}
                        onChange={(e) => onChange({
                            text: { ...button.text, dynamic: e.target.checked }
                        })}
                    />
                    Dynamic Text (from Lua)
                </label>

                {button.text?.dynamic && (
                    <label>
                        Lua Getter:
                        <input
                            type="text"
                            value={button.text.lua_getter || ''}
                            placeholder="get_campaign_name(0)"
                            onChange={(e) => onChange({
                                text: { ...button.text, lua_getter: e.target.value }
                            })}
                        />
                    </label>
                )}
            </div>

            <div className="property-group">
                <h4>Callbacks</h4>
                
                <CallbackEditor
                    label="On Click"
                    callback={button.callbacks?.on_click}
                    onChange={(cb) => onChange({
                        callbacks: { ...button.callbacks, on_click: cb }
                    })}
                />

                <CallbackEditor
                    label="On Hover"
                    callback={button.callbacks?.on_hover}
                    onChange={(cb) => onChange({
                        callbacks: { ...button.callbacks, on_hover: cb }
                    })}
                />

                <CallbackEditor
                    label="On Maintain"
                    callback={button.callbacks?.on_maintain}
                    onChange={(cb) => onChange({
                        callbacks: { ...button.callbacks, on_maintain: cb }
                    })}
                />
            </div>

            <div className="property-group">
                <h4>State</h4>
                
                <label>
                    <input
                        type="checkbox"
                        checked={button.state?.enabled ?? true}
                        onChange={(e) => onChange({
                            state: { ...button.state, enabled: e.target.checked }
                        })}
                    />
                    Enabled
                </label>

                <label>
                    <input
                        type="checkbox"
                        checked={button.state?.visible ?? true}
                        onChange={(e) => onChange({
                            state: { ...button.state, visible: e.target.checked }
                        })}
                    />
                    Visible
                </label>

                <label>
                    <input
                        type="checkbox"
                        checked={button.state?.clickable ?? true}
                        onChange={(e) => onChange({
                            state: { ...button.state, clickable: e.target.checked }
                        })}
                    />
                    Clickable
                </label>
            </div>

            <div className="property-group">
                <h4>Custom Data</h4>
                <textarea
                    className="json-editor"
                    value={JSON.stringify(button.data || {}, null, 2)}
                    onChange={(e) => {
                        try {
                            const data = JSON.parse(e.target.value);
                            onChange({ data });
                        } catch (err) {
                            // Invalid JSON, ignore
                        }
                    }}
                    rows={5}
                    placeholder='{ "campaign_index": 0 }'
                />
            </div>
        </div>
    );
};

interface CallbackEditorProps {
    label: string;
    callback?: CallbackConfig;
    onChange: (callback: CallbackConfig | undefined) => void;
}

const CallbackEditor: React.FC<CallbackEditorProps> = ({ label, callback, onChange }) => {
    const [expanded, setExpanded] = useState(false);

    return (
        <div className="callback-editor">
            <div className="callback-header" onClick={() => setExpanded(!expanded)}>
                <span>{label}</span>
                <span className="indicator">{callback ? '✓' : '-'}</span>
            </div>
            
            {expanded && (
                <div className="callback-body">
                    <label>
                        Type:
                        <select
                            value={callback?.type || 'none'}
                            onChange={(e) => {
                                if (e.target.value === 'none') {
                                    onChange(undefined);
                                } else {
                                    onChange({ 
                                        ...callback, 
                                        type: e.target.value as any 
                                    } as CallbackConfig);
                                }
                            }}
                        >
                            <option value="none">None</option>
                            <option value="c">C Function</option>
                            <option value="lua">Lua Script</option>
                            <option value="state_change">State Change</option>
                        </select>
                    </label>

                    {callback?.type === 'c' && (
                        <label>
                            Function Name:
                            <input
                                type="text"
                                value={callback.function || ''}
                                placeholder="frontend_change_state"
                                onChange={(e) => onChange({
                                    ...callback,
                                    function: e.target.value
                                })}
                            />
                        </label>
                    )}

                    {callback?.type === 'lua' && (
                        <label>
                            Lua Script:
                            <textarea
                                value={callback.script || ''}
                                placeholder="on_campaign_click()"
                                onChange={(e) => onChange({
                                    ...callback,
                                    script: e.target.value
                                })}
                                rows={3}
                            />
                        </label>
                    )}

                    {callback?.type === 'state_change' && (
                        <label>
                            Target State:
                            <input
                                type="text"
                                value={callback.state || ''}
                                placeholder="FeSt_MAIN_MENU"
                                onChange={(e) => onChange({
                                    ...callback,
                                    state: e.target.value
                                })}
                            />
                        </label>
                    )}
                </div>
            )}
        </div>
    );
};
