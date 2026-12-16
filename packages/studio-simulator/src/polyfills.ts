// Browser-safe lightweight Buffer shim for @contextos/evals Stage 5 (uses Buffer.byteLength for UTF-8 LVGL byte caps)
const encoder = new TextEncoder();

const g = globalThis as Record<string, unknown>;

if (typeof g.Buffer === 'undefined') {
  g.Buffer = {
    byteLength(input: string | Uint8Array): number {
      if (typeof input === 'string') {
        return encoder.encode(input).byteLength;
      }
      return input.byteLength;
    },
    from(input: string | Uint8Array): Uint8Array {
      return typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
    },
    isBuffer(v: unknown): boolean {
      return v instanceof Uint8Array;
    },
  };
}

export {};
