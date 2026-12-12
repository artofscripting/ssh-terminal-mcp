export function okText(text: string) {
  return {
    content: [{ type: "text" as const, text }],
  };
}

export function okJson(value: unknown) {
  return okText(JSON.stringify(value, null, 2));
}

export function errText(message: string) {
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}

export function catchTool(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return errText(message);
}
