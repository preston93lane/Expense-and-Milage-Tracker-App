/** Lets routes close the app cleanly (database closed first). main.ts registers the handler. */
let handler: (() => void) | null = null;

export function setQuitHandler(fn: () => void) {
  handler = fn;
}

export function quitApp() {
  if (handler) handler();
}
