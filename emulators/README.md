# Emulator cheat catalog

This is the repository contribution path for emulator cheats. It is separate from the PC Cheat Engine `.CT` catalog. Contributors can add files directly with a pull request; the Vortex Prime website is an optional upload helper.

## Add a cheat file

1. Get the game ID shown by Mod X for the manually added non-PC game. Use that exact ID in both the folder name and `game.id`.
2. Create `emulators/<game-id>/<release-id>.json`. Use a unique UUID as the release ID, for example `emulators/cusa12345/550e8400-e29b-41d4-a716-446655440000.json`.
3. Follow [`catalog.schema.json`](catalog.schema.json). Keep the file under 2 MB and include at least one named cheat with a `codes` array.
4. Set `offlineOnly` to `true`. Only submit cheats intended for offline or single-player use.
5. Open a pull request. After it is merged into `main`, Mod X discovers the JSON file from the repository and offers it on the matching game's page.

Example:

```json
{
  "schemaVersion": 1,
  "offlineOnly": true,
  "game": {
    "id": "cusa12345",
    "title": "Example Game",
    "platform": "PlayStation 4",
    "version": "1.00"
  },
  "emulator": "RPCS3",
  "version": "1.0.0",
  "cheats": [
    {
      "id": "infinite-health",
      "name": "Infinite Health",
      "codes": []
    }
  ]
}
```

Keep emulator-specific code data inside each cheat's `codes` array. Mod X stores and distributes the JSON as submitted; it does not interpret or execute emulator code.
