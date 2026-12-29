# Change Log

All notable changes to the "KeeperFX Developer Tools" extension are documented in this file.

The format follows [Keep a Changelog](http://keepachangelog.com/).

## [Unreleased]

## [0.1.0] - 2026-12-29

### Added

- Save viewer for KeeperFX saves (`.sav`, and old-format saves), opened like any other file.
- Tester view in plain language: a summary of the save, the keepers and the creatures, and a text copy for bug reports.
- Developer view showing every saved field, the level settings, name lists, level script data and the save layout.
- Editing: gold and creature health in the tester view, any fixed-size value in the developer view, with undo and redo.
- A `.bak` copy before overwriting a save the game wrote (setting `keeperfx.saveViewer.backup`), and a warning instead of an overwrite when the game has changed the file.
- Links between save fields and the game source: from a field to its declaration and save table, and from the source to the field in the open save ("Show in save").
- Fields added by newer versions of the game appear without an extension update.

## [0.0.2] - 2026-02-08

### Added

- Basic sprite viewer for `.dat` files.

## [0.0.1]

- Initial release.
