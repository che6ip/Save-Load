import {MODULE_ID, SETTING_AUTO_BACKUP, SETTING_INCLUDE_CHAT, SOCKET_CHANNEL} from "./constants.mjs";
import {runtime} from "./runtime.mjs";
import {collectSnapshot, applySnapshot, describeSnapshot, validateSnapshot} from "./snapshot.mjs";
import {
  eraseSlot,
  getSaveDir,
  hideSlot,
  listSlots,
  readSnapshotFile,
  saveSnapshotFile
} from "./storage.mjs";

const {ApplicationV2, HandlebarsApplicationMixin, DialogV2} = foundry.applications.api;

/** @type {SaveLoadApp|null} */
let instance = null;

/**
 * Format a timestamp for display in the current game language.
 * @param {number} timestamp
 * @returns {string}
 */
function formatDate(timestamp) {
  if ( !timestamp ) return "";
  const date = new Date(timestamp);
  try {
    return new Intl.DateTimeFormat(game.i18n.lang, {dateStyle: "short", timeStyle: "medium"}).format(date);
  } catch ( err ) {
    return date.toLocaleString();
  }
}

/**
 * Compact, file-system safe timestamp used inside profile labels.
 * @param {number} [timestamp]
 * @returns {string} `YYYY-MM-DD HH-mm-ss`
 */
function formatStamp(timestamp = Date.now()) {
  const date = new Date(timestamp);
  const pad = value => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
    + `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/**
 * Yield to the browser so a busy indicator can paint.
 * A timer is used instead of requestAnimationFrame because animation frames are
 * suspended in background windows, which would hang the save operation.
 * @returns {Promise<void>}
 */
function nextFrame() {
  return new Promise(resolve => setTimeout(resolve, 50));
}

/**
 * Make a FilePicker path human readable.
 * @param {string} path
 * @returns {string}
 */
function displayPath(path) {
  try {
    return decodeURIComponent(path);
  } catch ( err ) {
    return path;
  }
}

/**
 * Save/Load manager window.
 */
export class SaveLoadApp extends HandlebarsApplicationMixin(ApplicationV2) {

  /** @override */
  static DEFAULT_OPTIONS = {
    id: "save-load-app",
    classes: ["save-load"],
    tag: "div",
    window: {
      title: "SAVELOAD.Title",
      icon: "fa-solid fa-floppy-disk",
      resizable: true
    },
    position: {
      width: 560,
      height: "auto"
    },
    actions: {
      save: SaveLoadApp.#onSave,
      refresh: SaveLoadApp.#onRefresh,
      load: SaveLoadApp.#onLoad,
      delete: SaveLoadApp.#onDelete
    }
  };

  /** @override */
  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/save-load.hbs`
    }
  };

  /** @type {object[]|null} */
  #slots = null;

  /** @type {boolean} */
  #needsSlots = true;

  /** @type {boolean} */
  #loading = false;

  /** @type {boolean} */
  #busy = false;

  /** @type {string} */
  #status = "";

  /** @type {string} */
  #error = "";

  /** @type {string} */
  #labelDraft = "";

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    return {
      ...context,
      worldTitle: game.world.title,
      dir: getSaveDir(),
      slots: (this.#slots ?? []).map(slot => ({...slot, dateLabel: formatDate(slot.created)})),
      loading: this.#loading,
      busy: this.#busy,
      status: this.#status,
      error: this.#error,
      labelDraft: this.#labelDraft,
      includeChat: game.settings.get(MODULE_ID, SETTING_INCLUDE_CHAT)
    };
  }

  /** @override */
  _onRender(context, options) {
    super._onRender?.(context, options);

    const input = this.element?.querySelector('input[name="label"]');
    input?.addEventListener("input", () => {
      this.#labelDraft = input.value;
    });

    const includeChat = this.element?.querySelector('input[name="includeChat"]');
    includeChat?.addEventListener("change", () => {
      game.settings.set(MODULE_ID, SETTING_INCLUDE_CHAT, includeChat.checked).catch(err => {
        console.warn(`${MODULE_ID} | Could not store the chat preference:`, err);
      });
    });

    if ( this.#needsSlots ) {
      this.#needsSlots = false;
      this.refreshSlots();
    }
  }

  /* -------------------------------------------- */
  /*  Public API                                  */
  /* -------------------------------------------- */

  /**
   * Open (or focus) the manager window.
   * @returns {Promise<SaveLoadApp>}
   */
  static async open() {
    instance ??= new SaveLoadApp();
    await instance.render({force: true});
    return instance;
  }

  /**
   * Reload the visible slot list.
   * @returns {Promise<void>}
   */
  async refreshSlots() {
    if ( this.#loading ) return;
    this.#loading = true;
    this.#error = "";
    if ( this.rendered ) await this.render();

    try {
      this.#slots = await listSlots();
    } catch ( err ) {
      console.error(`${MODULE_ID} | Could not list save slots:`, err);
      this.#error = game.i18n.format("SAVELOAD.Errors.ListFailed", {message: err.message ?? String(err)});
      this.#slots = [];
    } finally {
      this.#loading = false;
    }

    if ( this.rendered ) await this.render();
  }

  /**
   * Capture the current world and store it as a new slot.
   * @returns {Promise<{file: string, path: string, size: number}|null>}
   */
  async saveCurrent() {
    if ( this.#busy ) return null;
    runtime.busy = true;
    const includeChat = this.element?.querySelector('input[name="includeChat"]')?.checked ?? true;
    const label = (this.element?.querySelector('input[name="label"]')?.value ?? "").trim()
      || game.i18n.format("SAVELOAD.DefaultLabel", {date: formatStamp()});

    this.#labelDraft = label;
    await this.#setBusy(true, game.i18n.localize("SAVELOAD.Status.Saving"));
    try {
      await nextFrame();
      const snapshot = collectSnapshot({label, includeChat});
      const saved = await saveSnapshotFile(snapshot, label);
      this.#labelDraft = "";
      ui.notifications.info(game.i18n.format("SAVELOAD.Notifications.Saved", {
        label,
        path: displayPath(saved.path)
      }));
      await this.refreshSlots();
      return saved;
    } catch ( err ) {
      console.error(`${MODULE_ID} | Save failed:`, err);
      ui.notifications.error(game.i18n.format("SAVELOAD.Notifications.SaveFailed", {message: err.message ?? String(err)}));
      this.#error = game.i18n.format("SAVELOAD.Notifications.SaveFailed", {message: err.message ?? String(err)});
      return null;
    } finally {
      runtime.busy = false;
      await this.#setBusy(false);
    }
  }

  /**
   * Restore the world from a slot file.
   * @param {string} fileName  Slot file name.
   * @returns {Promise<boolean>} Whether the world was restored.
   */
  async loadSlot(fileName) {
    if ( this.#busy ) return false;
    const slot = this.#slots?.find(entry => entry.file === fileName);
    if ( !slot ) {
      ui.notifications.error(game.i18n.localize("SAVELOAD.Errors.SlotNotFound"));
      return false;
    }

    await this.#setBusy(true, game.i18n.localize("SAVELOAD.Status.Reading"));
    runtime.busy = true;
    let snapshot;
    try {
      snapshot = await readSnapshotFile(slot.path);
      validateSnapshot(snapshot);
    } catch ( err ) {
      console.error(`${MODULE_ID} | Could not read a save slot:`, err);
      ui.notifications.error(game.i18n.format("SAVELOAD.Notifications.LoadFailed", {message: err.message ?? String(err)}));
      this.#error = game.i18n.format("SAVELOAD.Notifications.LoadFailed", {message: err.message ?? String(err)});
      runtime.busy = false;
      await this.#setBusy(false);
      return false;
    }

    const autoBackup = game.settings.get(MODULE_ID, SETTING_AUTO_BACKUP);
    const confirmed = await DialogV2.confirm({
      window: {title: game.i18n.localize("SAVELOAD.Confirm.Title"), icon: "fa-solid fa-triangle-exclamation"},
      content: `<p><strong>${game.i18n.localize("SAVELOAD.Confirm.Question")}</strong></p>
        <p>${game.i18n.format("SAVELOAD.Confirm.Slot", {label: foundry.utils.escapeHTML(slot.label)})}</p>
        <p class="notes">${game.i18n.format("SAVELOAD.Confirm.Counts", {
          counts: describeSnapshot(snapshot),
          date: formatDate(snapshot.created)
        })}</p>
        <p class="notes">${game.i18n.localize(autoBackup ? "SAVELOAD.Confirm.AutoBackup" : "SAVELOAD.Confirm.NoAutoBackup")}</p>`,
      yes: {label: "SAVELOAD.Confirm.Load", icon: "fa-solid fa-rotate-left"},
      no: {label: "SAVELOAD.Confirm.Cancel", icon: "fa-solid fa-xmark"},
      rejectClose: false
    });

    if ( !confirmed ) {
      runtime.busy = false;
      await this.#setBusy(false);
      return false;
    }

    try {
      await this.#setBusy(true, game.i18n.localize(autoBackup ? "SAVELOAD.Status.Backup" : "SAVELOAD.Status.Loading"));
      await nextFrame();
      if ( autoBackup ) {
        const backupLabel = game.i18n.format("SAVELOAD.AutoLabel", {date: formatStamp()});
        const backup = await saveSnapshotFile(collectSnapshot({label: backupLabel, includeChat: true}), backupLabel);
        ui.notifications.info(game.i18n.format("SAVELOAD.Notifications.BackupCreated", {path: displayPath(backup.path)}));
      }

      if ( !game.paused ) {
        try {
          game.togglePause(true, {broadcast: true});
        } catch ( err ) {
          console.warn(`${MODULE_ID} | Could not pause the world:`, err);
        }
      }

      await applySnapshot(snapshot, {
        onProgress: documentName => {
          const docLabel = game.i18n.localize(`SAVELOAD.Documents.${documentName}`);
          this.#setStatus(game.i18n.format("SAVELOAD.Status.Applying", {document: docLabel}));
        }
      });

      ui.notifications.info(game.i18n.localize("SAVELOAD.Notifications.Loaded"));
      game.socket.emit(SOCKET_CHANNEL, {
        type: "reloadWorld",
        worldId: game.world.id,
        origin: game.user.id
      });
      setTimeout(() => window.location.reload(), 1500);
      return true;
    } catch ( err ) {
      console.error(`${MODULE_ID} | Load failed:`, err);
      ui.notifications.error(game.i18n.format("SAVELOAD.Notifications.LoadFailed", {message: err.message ?? String(err)}));
      this.#error = game.i18n.format("SAVELOAD.Notifications.LoadFailed", {message: err.message ?? String(err)});
      runtime.busy = false;
      await this.#setBusy(false);
      return false;
    }
  }

  /* -------------------------------------------- */
  /*  Internal helpers                            */
  /* -------------------------------------------- */

  /**
   * Toggle the busy state and re-render.
   * @param {boolean} busy
   * @param {string} [status=""]
   * @returns {Promise<void>}
   */
  async #setBusy(busy, status = "") {
    this.#busy = busy;
    this.#status = busy ? status : "";
    if ( this.rendered ) await this.render();
  }

  /**
   * Update only the status line so a long operation does not re-render the window.
   * @param {string} status
   */
  #setStatus(status) {
    this.#status = status;
    const element = this.element?.querySelector(".save-load-status");
    if ( element ) element.textContent = status;
  }

  /* -------------------------------------------- */
  /*  Action handlers                             */
  /* -------------------------------------------- */

  /** @this {SaveLoadApp} */
  static async #onSave() {
    await this.saveCurrent();
  }

  /** @this {SaveLoadApp} */
  static async #onRefresh() {
    await this.refreshSlots();
  }

  /** @this {SaveLoadApp} */
  static async #onLoad(event, target) {
    const fileName = target.dataset.slot ?? target.closest("[data-slot]")?.dataset.slot;
    if ( !fileName ) return;
    await this.loadSlot(fileName);
  }

  /** @this {SaveLoadApp} */
  static async #onDelete(event, target) {
    const fileName = target.dataset.slot ?? target.closest("[data-slot]")?.dataset.slot;
    if ( !fileName ) return;
    const slot = this.#slots?.find(entry => entry.file === fileName);
    if ( !slot ) return;

    // Legacy JSON saves cannot be overwritten by the upload API, so they can only be hidden.
    if ( !slot.erasable ) {
      const hideConfirmed = await DialogV2.confirm({
        window: {title: game.i18n.localize("SAVELOAD.Hide.Title"), icon: "fa-solid fa-eye-slash"},
        content: `<p>${game.i18n.format("SAVELOAD.Hide.Question", {label: foundry.utils.escapeHTML(slot.label)})}</p>
          <p class="notes">${game.i18n.format("SAVELOAD.Hide.LegacyNote", {
            dir: getSaveDir(),
            file: foundry.utils.escapeHTML(slot.file)
          })}</p>`,
        rejectClose: false
      });
      if ( !hideConfirmed ) return;

      try {
        await hideSlot(slot.file);
        await this.refreshSlots();
        ui.notifications.info(game.i18n.format("SAVELOAD.Notifications.Hidden", {
          file: slot.file,
          dir: getSaveDir()
        }));
      } catch ( err ) {
        ui.notifications.error(game.i18n.format("SAVELOAD.Notifications.HideFailed", {message: err.message ?? String(err)}));
      }
      return;
    }

    const confirmed = await DialogV2.confirm({
      window: {title: game.i18n.localize("SAVELOAD.Delete.Title"), icon: "fa-solid fa-trash"},
      content: `<p><strong>${game.i18n.format("SAVELOAD.Delete.Question", {
        label: foundry.utils.escapeHTML(slot.label)
      })}</strong></p>
        <p class="notes">${game.i18n.localize("SAVELOAD.Delete.Note")}</p>`,
      yes: {label: "SAVELOAD.Delete.Confirm", icon: "fa-solid fa-trash"},
      no: {label: "SAVELOAD.Confirm.Cancel", icon: "fa-solid fa-xmark"},
      rejectClose: false
    });
    if ( !confirmed ) return;

    try {
      await eraseSlot(slot);
      await this.refreshSlots();
      ui.notifications.info(game.i18n.format("SAVELOAD.Notifications.Erased", {label: slot.label}));
    } catch ( err ) {
      console.error(`${MODULE_ID} | Could not erase a save slot:`, err);
      ui.notifications.error(game.i18n.format("SAVELOAD.Notifications.EraseFailed", {message: err.message ?? String(err)}));
    }
  }
}

/**
 * Open the Save/Load window, creating it once per client.
 * @returns {Promise<SaveLoadApp>}
 */
export function openSaveLoadApp() {
  return SaveLoadApp.open();
}
