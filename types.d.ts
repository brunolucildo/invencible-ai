// Tipos minimos usados pelos scripts de build/serve (Bun) sem depender de @types.
declare module "bun" {
  export interface BuildOutput {
    success: boolean;
    logs: unknown[];
    outputs: { path: string; text(): Promise<string> }[];
  }
  export interface BunServer {
    port: number;
    stop(): void;
  }
  export const build: (options: {
    entrypoints: string[];
    target?: "browser" | "bun" | "node";
    format?: "esm" | "cjs" | "iife";
    minify?: boolean;
    outdir?: string;
    naming?: string;
  }) => Promise<BuildOutput>;
  export const serve: (options: {
    port?: number;
    fetch: (req: Request) => Response | Promise<Response>;
  }) => BunServer;
  export const file: (path: string) => Blob & { text(): Promise<string> };
  export const write: (path: string, data: string | ArrayBufferView) => Promise<number>;
}

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exit(code?: number): never;
};

interface ImportMeta {
  /** Pasta do módulo atual (Bun). */
  dir: string;
}

declare module "bun:test" {
  export const describe: (name: string, fn: () => void) => void;
  export const test: (name: string, fn: () => void | Promise<void>, timeoutMs?: number) => void;
  export const expect: (value: unknown) => {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toBeNull(): void;
    toBeTruthy(): void;
    toContain(item: unknown): void;
    toThrow(): void;
    toBeCloseTo(expected: number, digits?: number): void;
    toBeGreaterThan(n: number): void;
    toBeGreaterThanOrEqual(n: number): void;
    toBeLessThan(n: number): void;
    not: {
      toBe(expected: unknown): void;
      toContain(item: unknown): void;
    };
  };
}
