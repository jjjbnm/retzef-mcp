declare module "node:fs" {
  export const readFileSync: any;
}

declare module "node:url" {
  export const fileURLToPath: any;
  export const URL: any;
}

declare module "node:http" {
  export type IncomingMessage = any;
  export type ServerResponse = any;
}

declare module "node:crypto" {
  export const createHmac: any;
  export const timingSafeEqual: any;
}

declare module "node:assert/strict" {
  const assert: any;
  export default assert;
}

declare module "node:test" {
  const test: any;
  export default test;
}

type Buffer = any;
declare const Buffer: any;

declare const process: {
  env: Record<string, string | undefined>;
};
