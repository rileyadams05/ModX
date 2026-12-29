# Mod X game overlay

Launch a game through Mod X, then use the configured shortcut to show the compact overlay while that game's window is in front. Mod X remembers the launched installation for the current app session and checks its executable before registering the shortcut. The shortcut defaults to F8. In Settings, click the shortcut field and press a key to assign it. Ctrl, Alt and Shift combinations are supported. Press Off to disable the overlay.

The overlay shows the launched game's title. Watch Dogs has built-in controls for its bundled DLL. Games without built-in controls show an empty state. Imported community layouts remain previews and are not treated as executable trainer controls. Future built-in trainers need their own verified backend and controls.

When the panel is open, Windows hotkeys route Up, Down, Enter, Left, Right, Backspace and Escape to it. F8 or the configured shortcut closes it. Mod X creates and manages the panel on Tauri's main thread. Its window stays unfocused so the game can continue rendering and receiving regular input. The panel closes if the game loses focus or exits.

This is a desktop overlay aligned to the game's client area. It works for windowed and borderless modes. Exclusive fullscreen can cover it. Some games may still read navigation keys through raw input while it is open. Launcher-only installations without a recorded executable path cannot yet be recognized for overlay activation. Unsupported system shortcuts may fail to register, in which case Settings can assign another.
