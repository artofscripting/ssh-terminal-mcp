import type { SafetyFinding } from "../types.js";

const BLOCK_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\brm\s+(-[a-zA-Z]*f[a-zA-Z]*\s+|--force\s+)*\/(?!\S)/i, label: "rm -rf /" },
  { re: /\bmkfs(\.\w+)?\b/i, label: "mkfs" },
  { re: /\bdd\s+.*\bof=\/dev\//i, label: "dd to device" },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, label: "shutdown/reboot" },
  { re: /\bdiskpart\b/i, label: "diskpart" },
  { re: /\bformat\s+[A-Za-z]:/i, label: "format drive" },
  { re: /\bRemove-Item\s+.*-Recurse.*-Force\s+[A-Z]:\\?\s*$/i, label: "Remove-Item force drive" },
];

const WARN_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/i, label: "rm -rf" },
  { re: /\bkill\s+(-9\s+)?-1\b|\bkillall\b/i, label: "kill broad" },
  { re: /\bchmod\s+-R\s+777\b/i, label: "chmod -R 777" },
  { re: /\bcurl\s+[^\n]*\|\s*(ba)?sh\b/i, label: "curl|sh" },
  { re: /\bwget\s+[^\n]*\|\s*(ba)?sh\b/i, label: "wget|sh" },
  { re: /\bDROP\s+(TABLE|DATABASE)\b/i, label: "SQL DROP" },
  { re: /\biptables\s+-F\b|\bufw\s+(--force\s+)?reset\b/i, label: "firewall flush" },
  { re: /\bStop-Computer\b|\bRestart-Computer\b/i, label: "Stop/Restart-Computer" },
];

export interface SafetySettings {
  enabled: boolean;
  allowlist: string[];
  denylist: string[];
}

let settings: SafetySettings = {
  enabled: process.env.SSH_TERMINAL_MCP_SAFETY !== "0",
  allowlist: [],
  denylist: [],
};

export function getSafetySettings(): SafetySettings {
  return { ...settings, allowlist: [...settings.allowlist], denylist: [...settings.denylist] };
}

export function updateSafetySettings(patch: Partial<SafetySettings>): SafetySettings {
  settings = {
    enabled: patch.enabled ?? settings.enabled,
    allowlist: patch.allowlist ?? settings.allowlist,
    denylist: patch.denylist ?? settings.denylist,
  };
  return getSafetySettings();
}

export function assessCommand(command: string, confirm = false): SafetyFinding | undefined {
  if (!settings.enabled) return undefined;
  const text = command.trim();
  if (!text) return undefined;

  for (const allow of settings.allowlist) {
    if (allow && text.includes(allow)) return undefined;
  }

  const matched: string[] = [];
  for (const d of settings.denylist) {
    if (d && text.includes(d)) matched.push(`denylist:${d}`);
  }
  for (const p of BLOCK_PATTERNS) {
    if (p.re.test(text)) matched.push(p.label);
  }
  if (matched.length) {
    if (confirm) {
      return {
        level: "warn",
        matched,
        message: `Destructive command confirmed by caller: ${matched.join(", ")}`,
        requiresConfirm: false,
      };
    }
    return {
      level: "block",
      matched,
      message: `Blocked potentially destructive command (${matched.join(", ")}). Re-run with confirm=true if intentional.`,
      requiresConfirm: true,
    };
  }

  for (const p of WARN_PATTERNS) {
    if (p.re.test(text)) matched.push(p.label);
  }
  if (matched.length) {
    if (confirm) {
      return {
        level: "info",
        matched,
        message: `Warning acknowledged: ${matched.join(", ")}`,
        requiresConfirm: false,
      };
    }
    return {
      level: "warn",
      matched,
      message: `Warning: command looks risky (${matched.join(", ")}). Pass confirm=true to proceed.`,
      requiresConfirm: true,
    };
  }
  return undefined;
}

export function assertSafeOrConfirmed(command: string, confirm = false): SafetyFinding | undefined {
  const finding = assessCommand(command, confirm);
  if (!finding) return undefined;
  if (finding.level === "block" || (finding.requiresConfirm && !confirm)) {
    throw new Error(finding.message);
  }
  return finding;
}
