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

type Buffer = any;
declare const Buffer: any;

declare const process: {
  env: Record<string, string | undefined>;
};
