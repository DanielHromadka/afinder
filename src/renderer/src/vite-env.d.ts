/// <reference types="vite/client" />

// Side-effect module that registers Monaco's Monarch grammars; it ships without typings.
declare module 'monaco-editor/basic-languages/monaco.contribution'
/** Side effects only: registers Monaco's inline completions (ghost text) contribution. */
declare module 'monaco-editor/editor/contrib/inlineCompletions/browser/inlineCompletions.contribution'
