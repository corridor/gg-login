import type { AskEvent, AskExit, AskSpec, Client, Health } from "../client.js";

/** An `ask()` that may leave out `cli`: the user's choice in the panel is used. */
export type ExtensionAskSpec = Omit<AskSpec, "cli"> & { cli?: AskSpec["cli"] };
export type ExtensionAskExit = Omit<AskExit, "error"> & { error: AskExit["error"] | "not_running" };
export type AskOptions = { signal?: AbortSignal; onEvent?: (event: AskEvent) => void };

export declare function ask(spec: ExtensionAskSpec, options?: AskOptions, client?: Client): Promise<ExtensionAskExit>;

/** Lets this extension's content scripts use `ggLogin`. Call it once, at the top of the background script. */
export declare function serveContentScripts(options?: { client?: Client }): void;

declare global {
  /** In content scripts, once `gg-login/extension/content.js` is listed before yours in the manifest. */
  var ggLogin: {
    health(): Promise<Health | null>;
    ask(spec: ExtensionAskSpec, options?: AskOptions): Promise<ExtensionAskExit>;
  };
}
