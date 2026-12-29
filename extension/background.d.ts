import type { Client, Health } from "../client.js";
import type { AskOptions, Question } from "../panel.js";

export type ExtensionAskOptions = AskOptions & {
  /** false: throw `not_connected` instead of opening the page to connect on, such as for questions the user didn't ask for */
  connect?: boolean;
};

/** Asks with what the user picked when they connected, and resolves with the answer. When they aren't connected, it opens
 * a page where they can, brings them back and goes on. Throws an `AskError`. */
export declare function ask(question: Question, options?: ExtensionAskOptions & { client?: Client; /** the tab to come back to */ from?: { id: number; index: number } }): Promise<string>;

/** Lets this extension's content scripts use `ggLogin`. Call it once, at the top of the background script. */
export declare function serveContentScripts(options?: { client?: Client }): void;

declare global {
  /** In content scripts, once `gg-login/extension/content.js` is listed before yours in the manifest. */
  var ggLogin: {
    health(): Promise<Health | null>;
    ask(question: Question, options?: ExtensionAskOptions): Promise<string>;
  };
}
