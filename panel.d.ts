import type { AskEvent, AskExit, AskSpec, Client, Cli } from "./client.js";

export type Choice = { cli: Cli; model: string };

/** A question, or one with more to it: `system`, `web`, `images`… The user's own AI and model are used unless it names some. */
export type Question = string | (Omit<AskSpec, "cli"> & { cli?: Cli });

export type AskOptions = {
  signal?: AbortSignal;
  /** The answer so far, each time there is more of it. */
  onText?: (text: string) => void;
  /** Everything `client.ask()` reports, such as calls to your `tool`. */
  onEvent?: (event: AskEvent) => void;
};

/** What `ask()` throws. `message` can be shown to the user. */
export type AskError = Error & { code: NonNullable<AskExit["error"]> | "not_connected" | "too_old" };

export type Panel = {
  client: Client;
  /** what the user picked, or null while not connected */
  choice: Choice | null;
  /** Asks with what the user picked, and resolves with the answer. Throws an `AskError`. */
  ask(question: Question, options?: AskOptions): Promise<string>;
  /** Stops checking. Call it when you remove the element. */
  stop(): void;
};

/** Shows a "Continue with Claude" button in `element`, then the steps to connect, then a choice of model. */
export declare function connectPanel(
  element: HTMLElement,
  options?: { client?: Client; /** which ones to offer, both by default */ clis?: Cli[]; onChange?: (state: { connected: boolean; choice: Choice | null }) => void },
): Panel;

/** What the user picked in the panel. In an extension it needs the "storage" permission. */
export declare function savedChoice(): Promise<Choice | null>;
