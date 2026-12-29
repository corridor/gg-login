export declare const DEFAULT_URL: string;

/** The command that starts gg-login: `npx -y gg-login@latest --allow <origin>`. Prefer `client.startCommand()`, whose
 * command also approves this browser's key, so gg-login has nothing left to ask. */
export declare function startCommand(origin?: string): string;

export type Cli = "claude" | "codex";

export type Model = {
  /** what to pass as a run's `model` */
  id: string;
  /** the CLI's name for it, such as "Opus 5.6" */
  label: string;
  /** what the CLI says about it */
  description?: string;
};

export type Health = {
  ok: true;
  name: "gg-login";
  version: string;
  /** false until the user approves your site in gg-login's terminal */
  allowed: boolean;
  /** the user said no; they can restart gg-login with --allow to change that */
  denied?: boolean;
  /** only once allowed */
  clis?: Record<Cli, { found: boolean; version?: string; /** as the CLI lists them, its default first */ models?: Model[]; /** Codex only, when it says: how the user is signed in */ signed_in?: "chatgpt" | "api_key" | "none" }>;
  /** what this gg-login can do; missing before 0.6.0, which had only "run" */
  can?: ("run" | "ask" | "ask_claude" | "ask_web" | "edits" | "read_only")[];
};

/** Files as base64, by path relative to their folder. */
export type FileMap = Record<string, string>;

export type RunSpec = {
  /** Your id for the run's folder (letters, digits, dashes). A follow-up turn with `resume` reuses it. */
  workspace: string;
  cli: Cli;
  model: string;
  /** Sent to the CLI on stdin. */
  prompt: string;
  /** The CLI's session id from an earlier turn, to continue that conversation. */
  resume?: string | null;
  /** Files to put in the folder before the first turn. */
  files?: FileMap | null;
  /** A public GitHub repository to check out in the folder before the first turn, at one commit (needs git). `files`
   * then go over it. Its own `.claude`, `.codex` and `.mcp.json` are left out. */
  repo?: { url: string; commit: string } | null;
  /** Paths to delete from the folder before the first turn. */
  deleted?: string[] | null;
  /** With `resume`: what changed in your app since the last turn, to change in the folder before this one (from
   * version 0.7.0, when `health().can` includes "edits"). */
  edits?: { files?: FileMap | null; deleted?: string[] | null } | null;
  /** Agent skills to install in the folder (`.claude/skills/<name>` or `.agents/skills/<name>`). */
  skills?: { name: string; files: FileMap }[] | null;
  /** One skill, same as `skills: [skill]`. */
  skill?: { name: string; files: FileMap } | null;
  /** Allow web search and fetch. Default false. */
  web?: boolean;
  /** The CLI can read the folder but not change it: Claude Code gets only its reading tools and no shell, Codex its
   * read-only sandbox. Not with `web`. Default false. From version 0.7.0, when `health().can` includes "read_only". */
  read_only?: boolean;
  /** Load the user's own CLI settings, hooks and MCP servers. Default false. */
  user_config?: boolean;
  /** Show the folder's real path as /workspace in every line. Default true. */
  hide_path?: boolean;
  /** Stop the run after this many seconds (at most 3600, the default). */
  timeout_s?: number;
};

export type Exit = {
  type: "exit";
  exit_code: number | null;
  /** null on success */
  error: "cli_missing" | "workspace_gone" | "timeout" | "stopped" | "failed" | "not_allowed" | "busy" | null;
  /** the CLI's version */
  version?: string;
  /** the CLI's own error text, when it gave one */
  message?: string;
};

export type AskSpec = {
  /** "claude" needs version 0.8.0, when `health().can` includes "ask_claude". */
  cli: Cli;
  /** A model's `id`. Leave it out for the CLI's own default. */
  model?: string | null;
  /** The instructions the model works under. */
  system?: string | null;
  prompt: string;
  /** Pictures, as base64, in order. They go to the model directly and are never written to disk. */
  images?: { type: "image/jpeg" | "image/png" | "image/webp"; data: string }[] | null;
  /** How long to think: "low", "medium", "high"… Leave it out for the model's default. */
  effort?: string | null;
  /** Let the model search the web and read pages. Text from the prompt can end up in a search. Default false. From
   * version 0.8.0, when `health().can` includes "ask_web". */
  web?: boolean | null;
  /** Stop after this many seconds (at most 3600). Default 90, or 300 with `web`. From version 0.8.0. */
  timeout_s?: number | null;
  /** One tool of your own, besides the web the only one the model has. Each call to it comes back as a `call` event. */
  tool?: {
    name: string;
    description: string;
    /** A JSON Schema for its arguments. */
    input: Record<string, unknown>;
    /** What the model is told when it calls the tool. */
    reply?: string | null;
  } | null;
};

export type AskEvent =
  | { type: "text"; text: string }
  | { type: "call"; arguments: unknown }
  /** The CLI starts its reply again: drop the text so far. */
  | { type: "retry" }
  | { type: "usage"; input_tokens?: number; output_tokens?: number };

export type AskExit = {
  type: "exit";
  /** null on success; "unsafe" when the CLI couldn't be locked down or tried another tool */
  error: "cli_missing" | "signed_out" | "unsafe" | "timeout" | "stopped" | "failed" | "not_allowed" | "busy" | null;
  version?: string;
  message?: string;
};

export type Done = { ok: boolean; error?: string; message?: string };

export type Client = {
  url: string;
  /** The command that starts gg-login with your site, in this browser, already approved. From version 0.8.0. */
  startCommand(): Promise<string>;
  /** The code gg-login shows when it asks the user about your site: show it too, so they can compare. Null on plain
   * http (except localhost), where the browser keeps no key and your site can't be approved. */
  code(): Promise<string | null>;
  /** gg-login's status, or null when it isn't running or can't be reached. Asks the user to approve your site. */
  health(signal?: AbortSignal): Promise<Health | null>;
  /** Runs one CLI turn, passing each line of its JSON output to `onLine`. Never throws. Abort to stop the CLI. */
  run(spec: RunSpec, options?: { signal?: AbortSignal; onLine?: (line: string) => void }): Promise<Exit>;
  /** One model call, with pictures and no agent: a CLI is kept ready between calls. Never throws. */
  ask(spec: AskSpec, options?: { signal?: AbortSignal; onEvent?: (event: AskEvent) => void }): Promise<AskExit>;
  /** Gets the CLI ready before the first `ask`. Sends nothing to a model. */
  warm(cli?: Cli): Promise<Done>;
  /** Opens the CLI's own sign-in in the browser and waits for it. Only for programs on the same computer. */
  login(cli?: "codex"): Promise<Done & { signed_in?: "chatgpt" | "api_key" | "none" | null }>;
  /** The files in a run's folder (without skill copies and dependency folders). */
  files(workspace: string): Promise<{ path: string; size: number }[]>;
  /** One of those files, or null. */
  file(workspace: string, path: string): Promise<Blob | null>;
  /** For a run with a `repo`: what differs from its commit. Null when there's no such run, or too much changed. */
  changes(workspace: string): Promise<{ files: FileMap; deleted: string[] } | null>;
};

export declare function createClient(options?: { url?: string; /** a program on the same computer, not a web page */ local?: boolean; /** where gg-login keeps its files, if not ~/.gg-login */ home?: string }): Client;
