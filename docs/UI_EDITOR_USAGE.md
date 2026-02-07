# KeeperFX UI Editor Usage

The UI Editor is a visual tool for creating and editing KeeperFX menu definitions in JSON format.

## Getting Started

### Installation
1. Install dependencies:
   ```bash
   npm install
   ```

2. Build the extension:
   ```bash
   npm run compile
   ```

3. Launch the extension:
   - Press `F5` in VS Code to start debugging
   - This opens a new VS Code window with the extension loaded

### Opening the Editor

1. Navigate to `data/menus/` in your KeeperFX workspace
2. Open any `.json` file (e.g., `campaigns_menu.json`)
3. The UI Editor will automatically open

## Interface Overview

The UI Editor has three main panels:

### Left Panel: Menu Tree
- Shows menu metadata (ID, dimensions, button count)
- Lists all buttons with their IDs and types
- Click a button to select it
- Delete buttons with the trash icon

### Center Panel: Visual Canvas
- 640×480 canvas showing menu layout
- **Drag buttons** to reposition them
- **Resize buttons** using corner handles
- **Grid overlay** for precise alignment (toggle in toolbar)
- **Zoom** with mouse wheel (50%-200%)

### Right Panel: Button Inspector
- **ID & Type**: Button identifier and type (NormalBtn, etc.)
- **Position**: X/Y coordinates (numeric or "center")
- **Size**: Width/height in pixels
- **Visual**: Sprite index and draw callback
- **Text**: Static string ID or dynamic Lua getter
- **Callbacks**: Button actions (C function, Lua script, or state change)
- **State**: Enabled, visible, clickable flags
- **Custom Data**: JSON object for button-specific data

## Common Actions

### Add a Button
1. Click **"+ Add Button"** in the toolbar
2. The new button appears at (100, 100)
3. Drag it to the desired position
4. Edit properties in the Inspector

### Position a Button
- **Drag** on the canvas for quick positioning
- **Type coordinates** in the Inspector for precision
- Use `"center"` in X or Y fields for automatic centering

### Resize a Button
- **Drag corner handles** on the canvas
- **Type dimensions** in the Inspector

### Set Button Actions
1. Select the button
2. In the Inspector, find **Callbacks**
3. Choose callback type:
   - **C Function**: Legacy C callback (e.g., `frontend_continue_game`)
   - **Lua Script**: Execute Lua code (e.g., `on_campaign_click(0)`)
   - **State Change**: Navigate to another menu (e.g., `FeSt_MAIN_MENU`)

### Dynamic Text with Lua
1. In the **Text** section, check "Dynamic"
2. Enter Lua expression (e.g., `get_campaign_name(1)`)
3. The function is called each frame to update text

### Custom Data
Store button-specific data in the **Custom Data** section:
```json
{
  "campaign_index": 0,
  "unlock_level": 5
}
```
Access in Lua scripts via `button.data`

## Validation

Click **"Validate"** in the toolbar to check for errors:
- ❌ Missing required fields
- ❌ Invalid sprite indices
- ❌ Overlapping buttons (warning only)
- ❌ Buttons outside canvas bounds

## File Format

Menu JSON files follow this structure:

```json
{
  "schema_version": "1.0",
  "menu_id": "GMnu_CAMPAIGNS",
  "description": "Campaign selection menu",
  "position": { "x": "center", "y": "center" },
  "size": { "width": 640, "height": 480 },
  "buttons": [
    {
      "id": "btn_title",
      "type": "NormalBtn",
      "position": { "x": "center", "y": 30 },
      "size": { "width": 495, "height": 46 },
      "visual": {
        "sprite_index": 85,
        "draw_callback": "frontend_draw_vlarge_menu_button"
      },
      "text": { "string_id": "GUIStr_Campaigns" },
      "state": { "enabled": true, "visible": true }
    }
  ],
  "lua_scripts": ["menus/campaigns/main.lua"]
}
```

## Keyboard Shortcuts

- **Delete**: Delete selected button
- **Arrow Keys**: Nudge button position (1px)
- **Shift + Arrows**: Nudge button position (10px)
- **Ctrl+Z**: Undo (VS Code default)
- **Ctrl+S**: Save (triggers validation)

## Tips

1. **Use the grid**: Enable grid overlay for precise 8px alignment
2. **Center elements**: Use `"center"` for X/Y instead of calculating manually
3. **Test frequently**: Save and validate often to catch errors early
4. **Lua scripts**: Keep logic in separate `.lua` files referenced by `lua_scripts`
5. **Custom data**: Store campaign indices, level requirements, etc. for dynamic buttons

## Troubleshooting

### Editor doesn't open
- Ensure file is in `data/menus/*.json`
- Check file pattern in `package.json` custom editor selector

### React errors in console
- Run `npm install` to install React dependencies
- Rebuild with `npm run compile`

### Changes not saving
- Check file permissions
- Look for validation errors in toolbar

### Buttons not rendering
- Verify sprite_index matches available sprites
- Check draw_callback function exists in C code

## Next Steps

After creating menu JSON files:
1. Implement corresponding Lua scripts in `data/menus/lua/`
2. Register menu ID in `src/frontend_fmvid.h`
3. Build KeeperFX with cJSON runtime loader
4. Test in-game

See `docs/ui-system-architecture.md` for full architecture details.
