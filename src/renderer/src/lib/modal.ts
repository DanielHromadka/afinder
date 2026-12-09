// Whether something modal has the keyboard: a context menu, a dialog (ours or a native <dialog>) or the
// guided tour. The window's and the tabs' shortcuts both stand back while one is open.

const MODAL = '.context-menu, .modal-backdrop, dialog[open], .tour-overlay'

/** `inside`: an element of the caller. A modal that contains it (the folder picker hosting a tab) does not count. */
export const isModalOpen = (inside?: Element | null): boolean =>
  inside ? [...document.querySelectorAll(MODAL)].some((m) => !m.contains(inside)) : document.querySelector(MODAL) !== null
