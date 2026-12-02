// Chrome native messaging framing: 4-byte little-endian length + UTF-8 JSON, on stdin/stdout.
// Host -> browser messages are limited to 1 MB, so large replies are split into
// chunk messages that the extension reassembles (see sendReply).

const CHUNK_CHARS = 256 * 1024; // well under 1 MB even if every char needs escaping

export function readMessages(stream, onMessage) {
  let buf = Buffer.alloc(0);
  stream.on('data', (data) => {
    buf = Buffer.concat([buf, data]);
    while (buf.length >= 4) {
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) break;
      const body = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      let msg;
      try { msg = JSON.parse(body); } catch { continue; }
      onMessage(msg);
    }
  });
}

export function writeMessage(stream, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  stream.write(Buffer.concat([header, body]));
}

// Every reply is one or more {id, chunk, index, total} messages whose `chunk`
// strings concatenate to the JSON of {ok, result} or {ok:false, error}.
export function sendReply(stream, id, payload) {
  const json = JSON.stringify(payload);
  const total = Math.max(1, Math.ceil(json.length / CHUNK_CHARS));
  for (let i = 0; i < total; i++) {
    writeMessage(stream, { id, index: i, total, chunk: json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS) });
  }
}
