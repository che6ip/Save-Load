import {AUTOSAVE_SLOTS, MODULE_ID, SAVE_FOLDER, SETTING_HIDDEN_SLOTS} from "./constants.mjs";

/**
 * Extension used for save files.
 * Foundry only permits overwriting media files, and overwriting is the only way a
 * client-side module can destroy a file. The snapshot itself is still JSON text.
 */
const SAVE_EXTENSION = ".png";

/** Matches manual saves created by this module. */
const SAVE_FILE_PATTERN = /__\d{8}-\d{6}-[a-z0-9]+\.(?:png|json)$/i;

/** Matches rotating autosave slots. */
const AUTOSAVE_PATTERN = /^autosave-(\d+)\.png$/i;

/**
 * Resolve the FilePicker class currently used by the client.
 * @returns {typeof foundry.applications.apps.FilePicker}
 */
function filePicker() {
  const FilePicker = foundry.applications?.apps?.FilePicker;
  if ( !FilePicker ) throw new Error("FilePicker API is unavailable");
  return FilePicker.implementation;
}

/** @returns {string} Path of the current world directory inside the data source. */
export function getWorldDir() {
  return `worlds/${game.world.id}`;
}

/** @returns {string} Path of the module save folder inside the current world directory. */
export function getSaveDir() {
  return `${getWorldDir()}/${SAVE_FOLDER}`;
}

/**
 * Create the save directory if needed and return its listing.
 * @returns {Promise<object>} FilePicker browse result.
 */
export async function ensureSaveDir() {
  const FP = filePicker();
  const dir = getSaveDir();
  try {
    await FP.createDirectory("data", dir);
  } catch ( err ) {
    // The directory usually already exists; browsing below is the real check.
  }
  return FP.browse("data", dir);
}

/** @returns {string[]} File names hidden by the GM. */
export function getHiddenSlots() {
  try {
    const value = game.settings.get(MODULE_ID, SETTING_HIDDEN_SLOTS);
    return Array.isArray(value) ? value : [];
  } catch ( err ) {
    console.warn(`${MODULE_ID} | Could not read hidden slots:`, err);
    return [];
  }
}

/**
 * Hide a slot from the list. The file itself stays on disk because modules cannot delete files.
 * @param {string} fileName
 * @returns {Promise<void>}
 */
export async function hideSlot(fileName) {
  const hidden = new Set(getHiddenSlots());
  hidden.add(fileName);
  await game.settings.set(MODULE_ID, SETTING_HIDDEN_SLOTS, [...hidden]);
}

/**
 * Turn a label into a file system safe slug, keeping Cyrillic and other letters.
 * @param {string} label
 * @returns {string}
 */
export function slugifyLabel(label) {
  const cleaned = String(label ?? "")
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 60);
  return cleaned || "save";
}

/**
 * Build the timestamp chunk of a save file name.
 * @param {Date} date
 * @returns {string} `YYYYMMDD-HHmmss`
 */
function timestampChunk(date = new Date()) {
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`
    + `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/**
 * Parse the creation time back out of a save file name.
 * @param {string} fileName
 * @returns {number} Unix timestamp in milliseconds, or 0.
 */
function parseTimestamp(fileName) {
  const match = /__(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[a-z0-9]+\.(?:png|json)$/i.exec(fileName);
  if ( !match ) return 0;
  const [, year, month, day, hour, minute, second] = match;
  return new Date(+year, +month - 1, +day, +hour, +minute, +second).getTime();
}

/**
 * Extract the label from a save file name.
 * @param {string} fileName
 * @returns {string}
 */
function parseLabel(fileName) {
  const index = fileName.lastIndexOf("__");
  return (index > 0) ? fileName.slice(0, index) : fileName.replace(/\.json$/i, "");
}

/**
 * Decode a file name taken from a FilePicker path.
 * @param {string} fileName
 * @returns {string}
 */
function decodeFileName(fileName) {
  try {
    return decodeURIComponent(fileName);
  } catch ( err ) {
    return fileName;
  }
}

/**
 * Read metadata of a stored file without downloading it.
 * @param {string} path
 * @returns {Promise<{exists: boolean, size: number|null, modified: number}>}
 */
async function getFileMeta(path) {
  try {
    const response = await fetch(`/${path}`, {
      method: "HEAD",
      credentials: "same-origin",
      cache: "no-store"
    });
    if ( !response.ok ) return {exists: false, size: 0, modified: 0};
    const sizeValue = response.headers.get("content-length");
    const size = (sizeValue === null) ? null : Number(sizeValue);
    const modified = Date.parse(response.headers.get("last-modified") ?? "") || 0;
    return {exists: true, size, modified};
  } catch ( err ) {
    return {exists: false, size: 0, modified: 0};
  }
}

/**
 * Read creation metadata of an autosave snapshot. Missing, erased (one byte) and
 * unreadable files all return null, which marks the slot as free.
 * @param {string} path
 * @returns {Promise<{created: number}|null>}
 */
async function readSnapshotMeta(path) {
  try {
    const response = await fetch(`/${path}`, {credentials: "same-origin", cache: "no-store"});
    if ( !response.ok ) return null;
    const data = await response.json();
    if ( !data || (typeof data !== "object") ) return null;
    return {created: Number(data.created) || 0};
  } catch ( err ) {
    return null;
  }
}

/**
 * List visible save slots sorted newest first. Erased files (one-byte placeholders)
 * are filtered out, so a deleted slot never comes back even if settings are reset.
 * @returns {Promise<object[]>} Slot descriptors.
 */
export async function listSlots() {
  const listing = await ensureSaveDir();
  const hidden = new Set(getHiddenSlots());
  const candidates = [];

  for ( const path of listing.files ?? [] ) {
    const fileName = decodeFileName(path.split("/").pop());
    const autosaveMatch = AUTOSAVE_PATTERN.exec(fileName);
    if ( !autosaveMatch && !SAVE_FILE_PATTERN.test(fileName) ) continue;
    if ( hidden.has(fileName) ) continue;
    candidates.push({
      file: fileName,
      path,
      label: autosaveMatch
        ? game.i18n.format("SAVELOAD.AutosaveLabel", {number: Number(autosaveMatch[1])})
        : parseLabel(fileName),
      created: autosaveMatch ? 0 : parseTimestamp(fileName),
      autosave: Boolean(autosaveMatch),
      erasable: fileName.toLowerCase().endsWith(SAVE_EXTENSION)
    });
  }

  const checked = await Promise.all(candidates.map(async slot => {
    // Autosaves carry an exact millisecond timestamp inside the snapshot.
    if ( slot.autosave ) {
      const meta = await readSnapshotMeta(slot.path);
      if ( !meta ) return null;
      slot.created = meta.created;
      return slot;
    }
    const meta = await getFileMeta(slot.path);
    if ( meta.exists && (meta.size !== null) && (meta.size <= 1) ) return null;
    return slot;
  }));

  return checked.filter(Boolean).sort((a, b) => b.created - a.created);
}

/**
 * Whether a slot file can be destroyed through Foundry's upload API.
 * @param {object} slot
 * @returns {boolean}
 */
export function isErasable(slot) {
  return (typeof slot?.file === "string") && slot.file.toLowerCase().endsWith(SAVE_EXTENSION);
}

/**
 * Permanently destroy the contents of a save file.
 *
 * Foundry exposes no file deletion to modules. Media files may be overwritten, so the
 * snapshot is replaced by a one-byte placeholder; the data is unrecoverable and the
 * placeholder is skipped by listSlots(). The file entry itself stays on disk.
 *
 * @param {object} slot  Slot descriptor from listSlots().
 * @returns {Promise<object>} Upload result.
 */
export async function eraseSlot(slot) {
  if ( !isErasable(slot) ) throw new Error("This save uses the legacy format and cannot be erased");
  const FP = filePicker();
  const file = new File(["\u0000"], slot.file, {type: "image/png"});
  const result = await FP.upload("data", getSaveDir(), file, {}, {notify: false});
  if ( !result?.path ) throw new Error(result?.error ?? "Upload failed");
  return result;
}

/**
 * Serialize a snapshot and upload it under a concrete file name.
 * @param {string} fileName
 * @param {object} snapshot
 * @returns {Promise<{file: string, path: string, size: number}>}
 */
async function uploadSnapshot(fileName, snapshot) {
  const FP = filePicker();
  await ensureSaveDir();

  const json = JSON.stringify(snapshot);
  const file = new File([json], fileName, {type: "image/png"});
  const result = await FP.upload("data", getSaveDir(), file, {}, {notify: false});

  if ( !result?.path ) throw new Error(result?.error ?? "Upload failed");
  return {file: fileName, path: result.path, size: json.length};
}

/**
 * Serialize a snapshot and upload it as a new manual save.
 * @param {object} snapshot
 * @param {string} label
 * @returns {Promise<{file: string, path: string, size: number}>}
 */
export async function saveSnapshotFile(snapshot, label) {
  const suffix = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  const fileName = `${slugifyLabel(label)}__${timestampChunk()}-${suffix}${SAVE_EXTENSION}`;
  return uploadSnapshot(fileName, snapshot);
}

/**
 * File name of a rotating autosave slot.
 * @param {number} index  1-based slot number.
 * @returns {string}
 */
export function getAutosaveFileName(index) {
  return `autosave-${index}${SAVE_EXTENSION}`;
}

/**
 * Pick the next rotating autosave slot: the first missing/erased one, otherwise the oldest.
 * @returns {Promise<string>} File name to write.
 */
export async function chooseAutosaveFileName() {
  const names = Array.from({length: AUTOSAVE_SLOTS}, (_, index) => getAutosaveFileName(index + 1));
  const dir = getSaveDir();
  const metas = await Promise.all(names.map(name => readSnapshotMeta(`${dir}/${name}`)));

  let oldest = null;
  for ( let index = 0; index < names.length; index++ ) {
    const meta = metas[index];
    if ( !meta ) return names[index];
    if ( !oldest || (meta.created < oldest.created) ) oldest = {name: names[index], created: meta.created};
  }
  return oldest.name;
}

/**
 * Write a snapshot into the next rotating autosave slot.
 * @param {object} snapshot
 * @returns {Promise<{file: string, path: string, size: number}>}
 */
export async function saveAutosaveSnapshot(snapshot) {
  const fileName = await chooseAutosaveFileName();
  return uploadSnapshot(fileName, snapshot);
}

/**
 * Download and parse a snapshot file.
 * @param {string} path  Path returned by the FilePicker or listSlots().
 * @returns {Promise<object>}
 */
export async function readSnapshotFile(path) {
  const url = `/${String(path).replace(/^\/+/, "")}`;
  const response = await fetch(url, {credentials: "same-origin", cache: "no-store"});
  if ( !response.ok ) throw new Error(`HTTP ${response.status}: ${url}`);
  return response.json();
}
