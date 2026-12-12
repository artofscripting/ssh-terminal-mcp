import type { ShellKind } from "../types.js";
import { DEFAULT_TERM } from "../constants.js";

export interface ShellProfileDefaults {
  kind: ShellKind;
  term: string;
  /** Regex that often matches an idle prompt. */
  promptPattern: string;
  /** Env vars helpful for this shell. */
  env: Record<string, string>;
  notes: string;
}

export function resolveShellProfile(kind: ShellKind = "auto"): ShellProfileDefaults {
  switch (kind) {
    case "powershell":
    case "pwsh":
      return {
        kind,
        term: "xterm-256color",
        promptPattern: "PS [A-Z]:\\\\.*>|\\u003e\\s*$",
        env: { TERM: "xterm-256color" },
        notes: "Windows PowerShell / pwsh — use ; instead of && on older PS.",
      };
    case "cmd":
      return {
        kind: "cmd",
        term: "xterm",
        promptPattern: "[A-Z]:\\\\[^>]*>\\s*$",
        env: {},
        notes: "cmd.exe — limited ANSI; prefer powershell when available.",
      };
    case "zsh":
      return {
        kind: "zsh",
        term: DEFAULT_TERM,
        promptPattern: "[%$#]\\s*$",
        env: { TERM: DEFAULT_TERM },
        notes: "zsh",
      };
    case "sh":
      return {
        kind: "sh",
        term: DEFAULT_TERM,
        promptPattern: "[%$#]\\s*$",
        env: { TERM: DEFAULT_TERM },
        notes: "POSIX sh",
      };
    case "bash":
      return {
        kind: "bash",
        term: DEFAULT_TERM,
        promptPattern: "[%$#]\\s*$",
        env: { TERM: DEFAULT_TERM },
        notes: "bash",
      };
    case "auto":
    default:
      return {
        kind: "auto",
        term: DEFAULT_TERM,
        promptPattern: "[%$#>]\\s*$|PS [A-Z]:\\\\.*>",
        env: { TERM: DEFAULT_TERM },
        notes: "Auto — works for Unix prompts and basic PowerShell prompts.",
      };
  }
}
