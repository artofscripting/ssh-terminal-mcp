/** Strip common ANSI / VT escape sequences for cleaner agent-facing output. */
export function stripAnsi(input: string): string {
  return input
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b[\[\]()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]/g, "")
    .replace(/\u001b./g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}
