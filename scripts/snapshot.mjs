import {DOCUMENT_ORDER, FORMAT_VERSION, MODULE_ID, SNAPSHOT_FORMAT} from "./constants.mjs";

/**
 * Resolve the document class registered for a world collection.
 * @param {string} documentName  Collection name, e.g. "Actor".
 * @returns {typeof foundry.abstract.Document|null}
 */
function getDocumentClass(documentName) {
  return CONFIG[documentName]?.documentClass ?? null;
}

/**
 * Resolve the live world collection for a document type.
 * @param {string} documentName
 * @returns {foundry.documents.collections.WorldCollection|null}
 */
function getCollection(documentName) {
  return game.collections.get(documentName) ?? null;
}

/**
 * Build a serializable snapshot of the current world documents.
 * @param {object} [options]
 * @param {string} [options.label]        Human readable slot label.
 * @param {boolean} [options.includeChat] Include the chat log in the snapshot.
 * @returns {object} The snapshot payload.
 */
export function collectSnapshot({label = "", includeChat = true} = {}) {
  const documents = {};
  const counts = {};

  for ( const documentName of DOCUMENT_ORDER ) {
    if ( (documentName === "ChatMessage") && !includeChat ) continue;
    const collection = getCollection(documentName);
    if ( !collection ) continue;
    const data = Array.from(collection, document => document.toObject());
    documents[documentName] = data;
    counts[documentName] = data.length;
  }

  return {
    format: SNAPSHOT_FORMAT,
    formatVersion: FORMAT_VERSION,
    moduleVersion: game.modules.get(MODULE_ID)?.version ?? "unknown",
    created: Date.now(),
    label,
    coreVersion: game.version,
    world: {
      id: game.world.id,
      title: game.world.title
    },
    system: {
      id: game.system.id,
      version: game.system.version
    },
    activeScene: game.scenes.active?.id ?? null,
    includeChat,
    counts,
    documents
  };
}

/**
 * Validate a parsed snapshot before touching world data.
 * @param {object} snapshot
 * @throws {Error} If the payload is not a usable snapshot for this world.
 */
export function validateSnapshot(snapshot) {
  const fail = key => {
    throw new Error(game.i18n.localize(key));
  };
  if ( !snapshot || (typeof snapshot !== "object") ) fail("SAVELOAD.Errors.NotSnapshot");
  if ( snapshot.format !== SNAPSHOT_FORMAT ) fail("SAVELOAD.Errors.NotSnapshot");
  if ( !Number.isInteger(snapshot.formatVersion) || (snapshot.formatVersion > FORMAT_VERSION) ) {
    fail("SAVELOAD.Errors.FormatTooNew");
  }
  if ( snapshot.world?.id !== game.world.id ) {
    throw new Error(game.i18n.format("SAVELOAD.Errors.WorldMismatch", {
      expected: snapshot.world?.id ?? "?",
      current: game.world.id
    }));
  }
  if ( !snapshot.documents || (typeof snapshot.documents !== "object") ) fail("SAVELOAD.Errors.NotSnapshot");
  for ( const data of Object.values(snapshot.documents) ) {
    if ( !Array.isArray(data) ) fail("SAVELOAD.Errors.NotSnapshot");
    const valid = data.every(entry => entry && (typeof entry === "object") && (typeof entry._id === "string") && entry._id);
    if ( !valid ) fail("SAVELOAD.Errors.NotSnapshot");
  }
}

/**
 * Restore the world to the state captured in a snapshot.
 *
 * Surplus documents are deleted first, then every captured document is created or fully
 * replaced by id. Documents of a collection absent from the snapshot are left untouched
 * (this is how the excluded chat log behaves).
 *
 * @param {object} snapshot                    Snapshot payload.
 * @param {object} [options]
 * @param {(documentName: string) => void} [options.onProgress] Progress callback.
 * @returns {Promise<void>}
 */
export async function applySnapshot(snapshot, {onProgress} = {}) {
  validateSnapshot(snapshot);
  const report = (typeof onProgress === "function") ? onProgress : () => {};
  const names = DOCUMENT_ORDER.filter(name => snapshot.documents[name] !== undefined);

  // Delete documents which did not exist at the time of the snapshot.
  for ( const documentName of [...names].reverse() ) {
    const DocumentClass = getDocumentClass(documentName);
    const collection = getCollection(documentName);
    if ( !DocumentClass || !collection ) continue;

    const keep = new Set(snapshot.documents[documentName].map(data => data._id));
    const surplus = Array.from(collection, document => document.id).filter(id => !keep.has(id));
    if ( !surplus.length ) continue;

    report(documentName);
    await DocumentClass.deleteDocuments(surplus, {render: false});
  }

  // Create missing documents and replace existing ones with the snapshot source.
  for ( const documentName of names ) {
    const DocumentClass = getDocumentClass(documentName);
    const data = snapshot.documents[documentName];
    if ( !DocumentClass || !Array.isArray(data) || !data.length ) continue;

    report(documentName);
    await DocumentClass.createOrReplaceDocuments(data, {render: false});
  }

  // Restore the viewed scene when it still exists.
  const activeSceneId = snapshot.activeScene;
  const activeScene = activeSceneId ? game.scenes.get(activeSceneId) : null;
  if ( activeScene && (game.scenes.active?.id !== activeSceneId) ) {
    try {
      await activeScene.activate({pullUsers: true});
    } catch ( err ) {
      console.warn(`${MODULE_ID} | Could not activate scene ${activeSceneId}:`, err);
    }
  }
}

/**
 * Short human readable summary of document counts in a snapshot.
 * @param {object} snapshot
 * @returns {string}
 */
export function describeSnapshot(snapshot) {
  const counts = snapshot?.counts ?? {};
  return DOCUMENT_ORDER
    .filter(name => Number.isFinite(counts[name]))
    .map(name => `${game.i18n.localize(`SAVELOAD.Documents.${name}`)}: ${counts[name]}`)
    .join(", ");
}
