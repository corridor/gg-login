import type { Client, Cli } from "./client.js";

export type Choice = { cli: Cli; model: string };

export type Panel = {
  client: Client;
  /** what the user picked, or null while not connected */
  choice: Choice | null;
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
