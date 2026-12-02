declare module 'pako' {
  export interface InflateOptions {
    raw?: boolean;
    windowBits?: number;
    chunkSize?: number;
  }

  export class Inflate {
    constructor(options?: InflateOptions);
    onData: (chunk: Uint8Array) => void;
    onEnd: (status: number) => void;
    ended: boolean;
    err: number;
    msg: string;
    result: Uint8Array | string;
    strm: {
      total_in: number;
      avail_in: number;
      total_out: number;
    };
    push(data: Uint8Array, mode?: boolean | number): boolean;
  }

  export class Deflate {
    constructor(options?: InflateOptions);
    ended: boolean;
    err: number;
    msg: string;
    result: Uint8Array | string;
    push(data: Uint8Array, mode?: boolean | number): boolean;
  }
}
