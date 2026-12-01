# Save / Load

World-state save slots for **Foundry VTT v14**. Capture the world from the Escape menu and
roll it back later.

![Foundry VTT](https://img.shields.io/badge/Foundry_VTT-14-informational)
![Version](https://img.shields.io/badge/version-0.4.0-blue)
![Languages](https://img.shields.io/badge/languages-EN_%7C_RU-green)

**Русская версия:** [README.ru.md](README.ru.md)

---

## Overview

Save / Load snapshots the documents of the current world into files inside the world folder,
and restores them through Foundry's Document API. Restoring a snapshot removes documents that
did not exist at the time of the save, recreates deleted ones, and replaces modified ones, then
reloads the connected clients.

The module runs entirely on the client: no server component, no database migration, no build step.

## Features

- **Save / Load entry in the Escape menu**, between "User Management" and "Return to Setup".
- **Named manual saves** with an optional chat log.
- **True rollback**: deletes documents created after the snapshot, recreates deleted documents,
  replaces changed documents.
- **Three rotating autosaves** every N minutes (default 15).
- **Optional safety backup before loading** a slot (disabled by default).
- **Permanent deletion** of save slots.
- **English and Russian UI**.
- Document-level restore; compendium packs and asset files are never modified.

## Requirements

| | |
|---|---|
| Foundry VTT | 14.x (tested on **14.371**) |
| Permissions | Gamemaster (file uploads and document writes) |
| Game system | Any; tested with **Pathfinder Second Edition 8.7.2** |

The module uses core document APIs only and does not depend on a specific game system.

## Installation

### Manual (current)

Clone the repository into your Foundry `Data/modules` directory:

```bash
cd path/to/FoundryVTT/Data/modules
git clone https://github.com/che6ip/Save-Load.git save-load
```

Or download the repository ZIP and extract it so that
`Data/modules/save-load/module.json` exists. Then enable **Save / Load** in
*Manage Modules* and reload the world.

There is no build step: `scripts/*.mjs`, `templates/` and `styles/` are loaded directly.

### One-click install

A manifest-based install will be available after the first GitHub release publishes
`module.json` and `module.zip` as release assets:

```
https://github.com/che6ip/Save-Load/releases/latest/download/module.json
```

## Usage

1. Press **ESC** and choose **Save / Load**.
2. Type a name and press **Save world state**. The file is written to
   `Data/worlds/<world-id>/save-load/`.
3. Press **Load** on a slot to roll the world back.
   The module asks for confirmation, optionally creates a safety backup, pauses the world,
   restores the documents and reloads the client. Other connected clients receive a socket
   message and reload as well.
4. Press the trash button to delete a slot permanently.

## Settings

All settings are world-scoped and available in *Configure Settings → Module Settings*.

| Setting | Default | Description |
|---|---|---|
| **Automatic backup before loading** | off | Create a safety snapshot of the current world before every load. |
| **Periodic autosave** | on | While the world is running, the active GM writes a snapshot every N minutes. |
| **Autosave interval (minutes)** | 15 | Autosave period, minimum 1 minute. Changing it restarts the timer. |

## Periodic autosaves

- Three fixed slots: `autosave-1.png`, `autosave-2.png`, `autosave-3.png`.
- Each tick overwrites the **oldest** slot, so the cycle is `1 → 2 → 3 → 1`.
  Ordering is taken from the millisecond `created` value inside the snapshot, so it survives
  world reloads and Foundry restarts.
- Only the **active GM** writes (`game.user.isActiveGM`), so multiple connected GMs never
  duplicate slots. If the active GM changes, the other GM's timer takes over.
- Autosaves are skipped while a manual save or a restore is in progress.
- The chat log is **not** included in periodic autosaves: loading such a slot does not remove
  messages written after the snapshot.
- Autosave slots appear in the list with an **AUTO** badge and can be loaded or deleted.
  A deleted slot is reused on the next tick.

## What is saved

All world documents and their embedded documents:

- `Folder`, `Actor`, `Item`, `Scene`, `JournalEntry`, `Macro`, `RollTable`, `Playlist`,
  `Cards`, `Combat`;
- `ChatMessage` — only in manual saves when **Include the chat log** is checked.

Scenes are stored with tokens, walls, lights, tiles, drawings, sounds, notes, templates,
levels, regions and region behaviors.

## What is not saved

- users, passwords and permissions;
- world settings and module settings;
- fog of war (`FogExploration`);
- asset files (images, audio, video);
- compendium packs.

These are deliberate limits: users, settings and fog are restored differently by the core and
blindly overwriting them can break the world. Asset files and compendiums are outside the
world's document state, and a client-side module cannot copy or delete them.

## Storage layout

```
Data/worlds/<world-id>/save-load/
├── Before the battle__20261201-121403-abcd.png
├── Autosave 2026-12-01 12-09-28__20261201-120928-efgh.png
├── autosave-1.png
├── autosave-2.png
└── autosave-3.png
```

### Why are saves stored as `.png`?

Foundry's file API gives modules no way to delete files, and it forbids overwriting non-media
files. Media files may be overwritten, so a snapshot is stored as JSON text inside a `.png`
container. This allows the module to:

- overwrite a rotating autosave slot;
- **permanently erase** a slot by replacing its content with a one-byte placeholder.

The list ignores files of 1 byte or less, so an erased slot never reappears. The placeholder
file itself stays on disk because the client cannot remove it. Saves created by versions before
0.2 used `.json`; they are still readable, but can only be hidden, not erased.

## Safety notes

- Loading a slot **changes the world for every connected user**. Do it outside an active game.
- The world is paused before a restore, and clients are reloaded afterwards.
- With **Automatic backup before loading** enabled, the current state is saved first; with it
  disabled there is no intermediate copy.
- This module is **not a replacement** for Foundry's world backups
  (*Return to Setup → Backups*), which copy the whole world database and assets.

## Module API

Available as `game.modules.get("save-load").api`:

```js
const api = game.modules.get("save-load").api;

// Open the manager window
await api.open();

// Collect a snapshot without writing it to disk
const snapshot = api.collectSnapshot({label: "test", includeChat: true});

// List slots (manual saves, autosaves, legacy saves)
const slots = await api.listSlots();

// Read and apply a slot
const data = await api.readSnapshotFile(slots[0].path);
await api.applySnapshot(data);

// Write a manual save / an immediate autosave (active GM only)
await api.saveSnapshotFile(snapshot, "My save");
await api.autosaveNow();

// Settings
api.getAutosaveInterval(); // minutes
api.scheduleAutosave();    // restart the periodic timer
```

## Project layout

```
save-load/
├── module.json
├── scripts/
│   ├── main.mjs          entry point, settings, Escape menu, socket
│   ├── app.mjs           ApplicationV2 manager window
│   ├── snapshot.mjs      collect / validate / apply world documents
│   ├── storage.mjs       save folder, slots, rotation, erasure
│   ├── autosave.mjs      periodic autosave timer
│   ├── runtime.mjs       shared busy flag
│   └── constants.mjs
├── templates/save-load.hbs
├── styles/save-load.css
├── lang/en.json
├── lang/ru.json
├── README.md
└── README.ru.md
```

## Development

- No compiler or bundler; edit the files and reload the world.
- `module.json` is cached by the server at startup, so a version change is visible after a
  Foundry restart.
- There is no automated test suite. Manual checks used during development:
  save with ASCII/Cyrillic names, restore a deleted document, remove a document created after
  the save, chat included/excluded, autosave rotation, deletion to a one-byte placeholder,
  reload of other clients.

## Known limitations

- Users, world settings, fog of war, assets and compendiums are not part of a snapshot.
- Deleted save files leave a one-byte placeholder on disk.
- Legacy `.json` saves can only be hidden, not erased.
- Restoring rewrites documents live; it is a document-level rollback, not a database restore.

## Contributing

Issues and pull requests are welcome. When reporting a problem, include the Foundry version,
the game system and version, the module version, and the browser console output.

## Links

- Repository: <https://github.com/che6ip/Save-Load>
- Русская документация: [README.ru.md](README.ru.md)
