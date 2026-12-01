/** Module identifier used for settings, socket channel and template paths. */
export const MODULE_ID = "save-load";

/** Name of the folder created inside the world directory. */
export const SAVE_FOLDER = "save-load";

/** Marker written into every snapshot file. */
export const SNAPSHOT_FORMAT = "save-load";

/** Version of the snapshot file layout written by this module. */
export const FORMAT_VERSION = 1;

/** Socket channel used to tell other clients to reload after a rollback. */
export const SOCKET_CHANNEL = `module.${MODULE_ID}`;

/** World setting: file names of slots hidden from the list. */
export const SETTING_HIDDEN_SLOTS = "hiddenSlots";

/** Client setting: remember the "include chat" checkbox state. */
export const SETTING_INCLUDE_CHAT = "includeChat";

/** World setting: create a safety snapshot before every load. Disabled by default. */
export const SETTING_AUTO_BACKUP = "autoBackup";

/** World setting: enable periodic autosaves. */
export const SETTING_AUTOSAVE_ENABLED = "autosaveEnabled";

/** World setting: minutes between periodic autosaves. */
export const SETTING_AUTOSAVE_INTERVAL = "autosaveInterval";

/** Number of rotating autosave slots. */
export const AUTOSAVE_SLOTS = 3;

/**
 * World document collections stored in a snapshot, in dependency order.
 * Creation is performed in this order, deletion of surplus documents in reverse.
 * Users and settings are deliberately excluded.
 */
export const DOCUMENT_ORDER = Object.freeze([
  "Folder",
  "Actor",
  "Item",
  "Scene",
  "JournalEntry",
  "Macro",
  "RollTable",
  "Playlist",
  "Cards",
  "Combat",
  "ChatMessage"
]);
