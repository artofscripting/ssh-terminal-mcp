/**
 * Expand ${env:VAR} and $VAR / %VAR% style references in strings.
 * Also resolves bare env names when used as passwordEnv fields.
 */
export function expandEnvRefs(input: string): string {
  return input
    .replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/gi, (_, name: string) => {
      const v = process.env[name];
      if (v === undefined) {
        throw new Error(`Environment variable ${name} is not set.`);
      }
      return v;
    })
    .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (_, name: string) => {
      const v = process.env[name];
      if (v === undefined) {
        throw new Error(`Environment variable ${name} is not set.`);
      }
      return v;
    });
}

export function readEnvSecret(name: string | undefined): string | undefined {
  if (!name?.trim()) return undefined;
  const key = name.trim();
  const value = process.env[key];
  if (value === undefined || value === "") {
    throw new Error(`Environment variable ${key} is not set (required for secret).`);
  }
  return value;
}
