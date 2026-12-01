/** Minimal OSC 1.0 encode/decode — enough for X32/M32 queries. */

function pad4(buf: Buffer): Buffer {
  const rem = buf.length % 4;
  return rem === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - rem)]);
}

function str(s: string): Buffer {
  return pad4(Buffer.concat([Buffer.from(s, 'ascii'), Buffer.alloc(1)]));
}

export type OscArg = number | string | { float: number };

export function encode(address: string, args: OscArg[] = []): Buffer {
  let tags = ',';
  const parts: Buffer[] = [];
  for (const a of args) {
    if (typeof a === 'string') { tags += 's'; parts.push(str(a)); }
    else if (typeof a === 'number') { tags += 'i'; const b = Buffer.alloc(4); b.writeInt32BE(a); parts.push(b); }
    else { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(a.float); parts.push(b); }
  }
  return Buffer.concat([str(address), str(tags), ...parts]);
}

export function decode(buf: Buffer): { address: string; args: (number | string)[] } {
  let off = 0;
  const readStr = () => {
    const end = buf.indexOf(0, off);
    const s = buf.toString('ascii', off, end);
    off = end + 1;
    off += (4 - (off % 4)) % 4;
    return s;
  };
  const address = readStr();
  const tags = off < buf.length ? readStr() : ',';
  const args: (number | string)[] = [];
  for (const t of tags.slice(1)) {
    if (t === 'i') { args.push(buf.readInt32BE(off)); off += 4; }
    else if (t === 'f') { args.push(buf.readFloatBE(off)); off += 4; }
    else if (t === 's') { args.push(readStr()); }
    else if (t === 'b') { const n = buf.readInt32BE(off); off += 4 + n + ((4 - (n % 4)) % 4); }
  }
  return { address, args };
}
