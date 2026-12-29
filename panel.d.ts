import type { Client, Cli } from "./client.js";

export type Choice = { cli: Cli; model: string };

export type Panel = {
  client: Client;
  /** what the user picked, or null while not connected */
  choice: Choice | null;
  /** Stops checking. Call it when you remove the element. */
  stop(): void;
};

/** Shows the panel in `element`: the command to run, then a choice of CLI and model once connected. */
export declare function connectPanel(
  element: HTMLElement,
  options?: { client?: Client; onChange?: (state: { connected: boolean; choice: Choice | null }) => void },
): Panel;

/** What the user picked in the panel. In an extension it needs the "storage" permission. */
export declare function savedChoice(): Promise<Choice | null>;
