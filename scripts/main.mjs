import {
  MODULE_ID,
  SETTING_AUTOSAVE_ENABLED,
  SETTING_AUTOSAVE_INTERVAL,
  SETTING_AUTO_BACKUP,
  SETTING_HIDDEN_SLOTS,
  SETTING_INCLUDE_CHAT,
  SOCKET_CHANNEL
} from "./constants.mjs";
import {SaveLoadApp, openSaveLoadApp} from "./app.mjs";
import {autosaveNow, getAutosaveInterval, scheduleAutosave} from "./autosave.mjs";
import {applySnapshot, collectSnapshot} from "./snapshot.mjs";
import {getSaveDir, listSlots, readSnapshotFile, saveSnapshotFile} from "./storage.mjs";

Hooks.once("init", () => {
  const fields = foundry.data.fields;

  game.settings.register(MODULE_ID, SETTING_HIDDEN_SLOTS, {
    scope: "world",
    config: false,
    type: new fields.ArrayField(new fields.StringField()),
    default: []
  });

  game.settings.register(MODULE_ID, SETTING_INCLUDE_CHAT, {
    scope: "client",
    config: false,
    type: new fields.BooleanField({initial: true}),
    default: true
  });

  game.settings.register(MODULE_ID, SETTING_AUTO_BACKUP, {
    name: "SAVELOAD.Settings.AutoBackup.Name",
    hint: "SAVELOAD.Settings.AutoBackup.Hint",
    scope: "world",
    config: true,
    type: new fields.BooleanField({initial: false}),
    default: false
  });

  game.settings.register(MODULE_ID, SETTING_AUTOSAVE_ENABLED, {
    name: "SAVELOAD.Settings.Autosave.Name",
    hint: "SAVELOAD.Settings.Autosave.Hint",
    scope: "world",
    config: true,
    type: new fields.BooleanField({initial: true}),
    default: true,
    onChange: () => scheduleAutosave()
  });

  game.settings.register(MODULE_ID, SETTING_AUTOSAVE_INTERVAL, {
    name: "SAVELOAD.Settings.AutosaveInterval.Name",
    hint: "SAVELOAD.Settings.AutosaveInterval.Hint",
    scope: "world",
    config: true,
    type: new fields.NumberField({initial: 15, min: 1, max: 1440, step: 1, integer: true}),
    default: 15,
    onChange: () => scheduleAutosave()
  });
});

Hooks.once("ready", () => {
  registerMainMenuItem();
  registerSocketListener();
  scheduleAutosave();

  Hooks.on("updateUser", (user, changes) => {
    if ( (user.id === game.user.id) && ("role" in changes) ) scheduleAutosave();
  });

  const module = game.modules.get(MODULE_ID);
  if ( module ) {
    module.api = {
      open: openSaveLoadApp,
      app: SaveLoadApp,
      collectSnapshot,
      applySnapshot,
      listSlots,
      readSnapshotFile,
      saveSnapshotFile,
      getSaveDir,
      autosaveNow,
      scheduleAutosave,
      getAutosaveInterval
    };
  }
});

/**
 * Add the Save/Load entry to the Escape menu, right before "Return to Setup".
 */
function registerMainMenuItem() {
  const MainMenu = foundry.applications?.ui?.MainMenu;
  if ( !MainMenu?.ITEMS ) {
    console.warn(`${MODULE_ID} | MainMenu.ITEMS is unavailable; the Escape menu entry was not added.`);
    return;
  }

  const items = MainMenu.ITEMS;
  if ( items.saveLoad ) return;

  const entry = {
    label: "SAVELOAD.MenuLabel",
    icon: "fa-solid fa-floppy-disk",
    enabled: () => game.user.isGM && game.ready,
    onClick() {
      this.close();
      openSaveLoadApp();
    }
  };

  // Rebuild the static record in place to keep the entry above the setup button.
  const rebuilt = {};
  for ( const [key, value] of Object.entries(items) ) {
    if ( (key === "world") && !rebuilt.saveLoad ) rebuilt.saveLoad = entry;
    rebuilt[key] = value;
  }
  rebuilt.saveLoad ??= entry;

  for ( const key of Object.keys(items) ) delete items[key];
  Object.assign(items, rebuilt);
}

/**
 * Ask other connected clients to reload once a rollback has been applied.
 */
function registerSocketListener() {
  game.socket.on(SOCKET_CHANNEL, message => {
    if ( !message || (message.type !== "reloadWorld") ) return;
    if ( message.worldId !== game.world.id ) return;
    if ( message.origin === game.user.id ) return;
    ui.notifications.warn(game.i18n.localize("SAVELOAD.Notifications.Reload"));
    setTimeout(() => window.location.reload(), 1500);
  });
}
