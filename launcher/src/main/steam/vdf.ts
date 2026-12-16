export type VdfObject = { [key: string]: string | VdfObject };

export class VdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VdfError";
  }
}

type Token = { t: "str"; v: string } | { t: "{" } | { t: "}" };

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n" || c === "﻿") { i++; continue; }
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (c === "{") { out.push({ t: "{" }); i++; continue; }
    if (c === "}") { out.push({ t: "}" }); i++; continue; }
    if (c === '"') {
      let v = "";
      i++;
      for (;;) {
        if (i >= text.length) throw new VdfError("unterminated string");
        const ch = text[i];
        if (ch === "\\" && i + 1 < text.length) {
          const n = text[i + 1];
          v += n === "n" ? "\n" : n === "t" ? "\t" : n;
          i += 2;
          continue;
        }
        if (ch === '"') { i++; break; }
        v += ch;
        i++;
      }
      out.push({ t: "str", v });
      continue;
    }
    // unquoted token
    let v = "";
    while (i < text.length && !/[\s{}"]/.test(text[i])) v += text[i++];
    out.push({ t: "str", v });
  }
  return out;
}

export function parseVdf(text: string): VdfObject {
  const toks = tokenize(text);
  let pos = 0;
  function block(top: boolean): VdfObject {
    const obj: VdfObject = {};
    for (;;) {
      const k = toks[pos++];
      if (!k) {
        if (top) return obj;
        throw new VdfError("unexpected end of input: missing '}'");
      }
      if (k.t === "}") {
        if (top) throw new VdfError("unexpected '}'");
        return obj;
      }
      if (k.t === "{") throw new VdfError("unexpected '{'");
      const v = toks[pos++];
      if (!v) throw new VdfError(`missing value for key "${k.v}"`);
      if (v.t === "}") throw new VdfError(`missing value for key "${k.v}"`);
      obj[k.v] = v.t === "{" ? block(false) : v.v;
    }
  }
  return block(true);
}

export function vdfGet(obj: VdfObject, key: string): string | VdfObject | undefined {
  if (key in obj) return obj[key];
  const lk = key.toLowerCase();
  for (const k of Object.keys(obj)) if (k.toLowerCase() === lk) return obj[k];
  return undefined;
}
