/** A tool's answer in words. */
export const text = (value: string) => ({
  content: [{ type: 'text' as const, text: value }],
});

/** A tool's answer for a call it refused, in words for the caller. */
export const failure = (message: string) => ({
  ...text(message),
  isError: true,
});

/** What a workspace tool answers. */
export type ToolResult = ReturnType<typeof text> & { isError?: boolean };
