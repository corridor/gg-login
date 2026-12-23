export declare const DEFAULT_URL: string;

/** The command your users run to start gg-login for your site: `npx -y gg-login@latest --allow <origin>`. */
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
  clis?: Record<Cli, { found: boolean; version?: string; /** as the CLI lists them, its default first */ models?: Model[] }>;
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
  /** Agent skills to install in the folder (`.claude/skills/<name>` or `.agents/skills/<name>`). */
  skills?: { name: string; files: FileMap }[] | null;
  /** One skill, same as `skills: [skill]`. */
  skill?: { name: string; files: FileMap } | null;
  /** Allow web search and fetch. Default false. */
  web?: boolean;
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

export type Client = {
  url: string;
  /** gg-login's status, or null when it isn't running or can't be reached. Asks the user to approve your site. */
  health(signal?: AbortSignal): Promise<Health | null>;
  /** Runs one CLI turn, passing each line of its JSON output to `onLine`. Never throws. Abort to stop the CLI. */
  run(spec: RunSpec, options?: { signal?: AbortSignal; onLine?: (line: string) => void }): Promise<Exit>;
  /** The files in a run's folder (without skill copies and dependency folders). */
  files(workspace: string): Promise<{ path: string; size: number }[]>;
  /** One of those files, or null. */
  file(workspace: string, path: string): Promise<Blob | null>;
  /** For a run with a `repo`: what differs from its commit. Null when there's no such run, or too much changed. */
  changes(workspace: string): Promise<{ files: FileMap; deleted: string[] } | null>;
};

export declare function createClient(options?: { url?: string; local?: boolean }): Client;
