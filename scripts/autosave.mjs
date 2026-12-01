import {MODULE_ID, SETTING_AUTOSAVE_ENABLED, SETTING_AUTOSAVE_INTERVAL} from "./constants.mjs";
import {collectSnapshot} from "./snapshot.mjs";
import {saveAutosaveSnapshot} from "./storage.mjs";
import {runtime} from "./runtime.mjs";

/** @type {ReturnType<typeof setInterval>|null} */
let timer = null;

/** Guard against overlapping autosave writes. */
let writing = false;

/**
 * Configured autosave interval in minutes.
 * @returns {number}
 */
export function getAutosaveInterval() {
  let minutes = 15;
  try {
    minutes = Number(game.settings.get(MODULE_ID, SETTING_AUTOSAVE_INTERVAL));
  } catch ( err ) {
    minutes = 15;
  }
  return (Number.isFinite(minutes) && (minutes >= 1)) ? minutes : 15;
}

/**
 * Start (or restart) the periodic autosave timer according to the current settings.
 * The timer runs on GM clients only; the actual write is limited to the active GM.
 * @returns {void}
 */
export function scheduleAutosave() {
  stopAutosave();
  if ( !game.user?.isGM ) return;

  let enabled = false;
  try {
    enabled = game.settings.get(MODULE_ID, SETTING_AUTOSAVE_ENABLED);
  } catch ( err ) {
    enabled = false;
  }
  if ( !enabled ) return;

  const interval = getAutosaveInterval() * 60_000;
  timer = setInterval(() => {
    autosaveNow().catch(err => console.error(`${MODULE_ID} | Periodic autosave failed:`, err));
  }, interval);
}

/**
 * Stop the periodic autosave timer.
 * @returns {void}
 */
export function stopAutosave() {
  if ( timer ) clearInterval(timer);
  timer = null;
}

/**
 * Write one periodic autosave into the next rotating slot.
 * Only the active GM writes, so several connected GMs do not duplicate slots.
 * Chat messages are not part of periodic autosaves.
 * @returns {Promise<{file: string, path: string, size: number}|null>}
 */
export async function autosaveNow() {
  if ( !game.ready || !game.user?.isActiveGM || runtime.busy || writing ) return null;

  writing = true;
  try {
    const label = game.i18n.localize("SAVELOAD.AutosaveLabelGeneric");
    const snapshot = collectSnapshot({label, includeChat: false});
    const saved = await saveAutosaveSnapshot(snapshot);
    console.info(`${MODULE_ID} | Autosave written to ${saved.file}`);
    return saved;
  } finally {
    writing = false;
  }
}
