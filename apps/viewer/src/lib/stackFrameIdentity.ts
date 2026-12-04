export interface StackFrameIdentity {
  imageId: string;
}

export function resolveStackFrameIdentity(
  stack: readonly StackFrameIdentity[],
  actualImageId: string | null | undefined,
  fallbackIndex: number,
): { index: number; image: StackFrameIdentity | null } {
  if (typeof actualImageId === 'string' && actualImageId.length > 0) {
    const index = stack.findIndex((image) => image.imageId === actualImageId);
    return index >= 0
      ? { index, image: stack[index]! }
      : { index: -1, image: null };
  }

  if (stack.length === 0) return { index: -1, image: null };
  const index = Math.min(Math.max(0, fallbackIndex), stack.length - 1);
  return { index, image: stack[index]! };
}
