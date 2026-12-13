// The web-standard globals core uses. Browsers and Node both provide them (WHATWG Encoding Standard); core's compiler
// settings carry no DOM or Node types, so only these are declared, and nothing else of either can creep in.
declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean });
  decode(input: Uint8Array): string;
}

declare class TextEncoder {
  encode(input: string): Uint8Array;
}
