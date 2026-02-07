/**
 * TypeScript interfaces for KeeperFX menu definitions
 */

export interface Position {
    x: number | 'center';
    y: number | 'center';
    anchor?: 'top-left' | 'top-center' | 'top-right' | 'center' | 'bottom-left' | 'bottom-center' | 'bottom-right';
}

export interface Size {
    width: number;
    height: number;
}

export interface Visual {
    sprite_index?: number;
    draw_callback?: string;
    hover_sprite?: number;
}

export interface TextConfig {
    string_id?: string;
    dynamic?: boolean;
    lua_getter?: string;
    alignment?: 'left' | 'center' | 'right';
}

export interface CallbackConfig {
    type: 'c' | 'lua' | 'state_change';
    function?: string;
    script?: string;
    state?: string;
    params?: Record<string, any>;
}

export interface ButtonState {
    enabled: boolean;
    visible: boolean;
    clickable?: boolean;
}

export interface ButtonCallbacks {
    on_click?: CallbackConfig;
    on_hover?: CallbackConfig;
    on_maintain?: CallbackConfig;
}

export type ButtonType = 'NormalBtn' | 'HoldableBtn' | 'ToggleBtn' | 'RadioBtn' | 'HorizSlider' | 'EditBox' | 'Hotspot';

export interface ButtonDefinition {
    id: string;
    type: ButtonType;
    position: Position;
    size: Size;
    visual?: Visual;
    text?: TextConfig;
    state: ButtonState;
    callbacks?: ButtonCallbacks;
    data?: Record<string, any>;
}

export interface MenuDefinition {
    schema_version: string;
    menu_id: string;
    description?: string;
    position: Position;
    size: Size;
    background?: string | null;
    buttons: ButtonDefinition[];
    lua_scripts?: string[];
}

export interface SpriteInfo {
    index: number;
    name: string;
    width: number;
    height: number;
    preview?: string; // base64 encoded image
}

export interface CallbackInfo {
    name: string;
    description?: string;
    parameters?: string[];
}
