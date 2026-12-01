/**
 * Shared module runtime flags.
 * `busy` is true while a manual save or a world restore is running; periodic
 * autosaves must not start in the middle of those operations.
 */
export const runtime = {
  busy: false
};
