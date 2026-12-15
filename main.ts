const fs = require('fs');

// POW32[i] = 32^i. Ten base-32 digits (5 bits each, values 1..26 for
// 'a'..'z', 0 for right padding) fit exactly in a JS number (< 2^50).
const POW32 = [
  1,
  32,
  1024,
  32768,
  1048576,
  33554432,
  1073741824,
  34359738368,
  1099511627776,
  35184372088832,
  1125899906842624,
];

function joinPath(dir, name) {
  return dir.endsWith('/') ? dir + name : dir + '/' + name;
}

// Decode a 1-3 letter word from its direct-table index.
// Index encoding: idx = ((v0) * 32 + v1) * 32 + v2 style accumulation,
// so length ranges are disjoint: 1..26 (len 1), 33..858 (len 2),
// 1057..27482 (len 3).
function decodeShort(idx) {
  if (idx <= 26) {
    return String.fromCharCode(96 + idx);
  }
  if (idx <= 858) {
    const v1 = idx % 32;
    const v0 = (idx - v1) / 32;
    return String.fromCharCode(96 + v0, 96 + v1);
  }
  const v2 = idx % 32;
  const rest = (idx - v2) / 32;
  const v1 = rest % 32;
  const v0 = (rest - v1) / 32;
  return String.fromCharCode(96 + v0, 96 + v1, 96 + v2);
}

// Reconstruct a word of length >= 4 from its packed keys. Words longer
// than 20 letters are read back from the input buffer at their stored
// start offset (the packed keys only cover the first 20 letters).
function decodeLong(k1, k2, len, buf, start) {
  if (len > 20) {
    return buf.toString('ascii', start, start + len);
  }
  let word = '';
  const firstCount = len < 10 ? len : 10;
  for (let p = 0; p < firstCount; p++) {
    const digit = Math.floor(k1 / POW32[9 - p]) % 32;
    word += String.fromCharCode(96 + digit);
  }
  for (let p = 10; p < len; p++) {
    const digit = Math.floor(k2 / POW32[19 - p]) % 32;
    word += String.fromCharCode(96 + digit);
  }
  return word;
}

function processBuffer(buf) {
  // 1-3 letter words: direct-indexed counts, no hashing at all.
  const shortCounts = new Uint32Array(32768);

  // Longer words: own open-addressing hash table (linear probing).
  // Keys are the first 10 and next 10 letters packed base-32 and
  // right-padded with zeros; starts/lens locate the word in buf so
  // words over 20 letters can be verified by full byte comparison.
  // Size the table from the input length up front: roughly
  // inputBytes/8 slots, clamped to [1024, 131072] (benchmarked in
  // PREP-LOG.md); grow() still handles denser distinct-word counts.
  let cap = 1024;
  while (cap < 131072 && cap * 8 < buf.length) {
    cap *= 2;
  }
  let mask = cap - 1;
  let keys1 = new Float64Array(cap);
  let keys2 = new Float64Array(cap);
  let counts = new Uint32Array(cap);
  let starts = new Uint32Array(cap);
  let lens = new Uint32Array(cap);
  let distinct = 0;

  function hash(k1, k2, len) {
    let h = Math.imul(
      (k1 % 4294967296) ^ Math.floor(k1 / 4294967296),
      2654435761
    );
    h ^= Math.imul(
      (k2 % 4294967296) ^ Math.floor(k2 / 4294967296) ^ len,
      1597334677
    );
    h ^= h >>> 16;
    return h & mask;
  }

  function grow() {
    const oldKeys1 = keys1;
    const oldKeys2 = keys2;
    const oldCounts = counts;
    const oldStarts = starts;
    const oldLens = lens;
    const oldCap = cap;
    cap *= 2;
    mask = cap - 1;
    keys1 = new Float64Array(cap);
    keys2 = new Float64Array(cap);
    counts = new Uint32Array(cap);
    starts = new Uint32Array(cap);
    lens = new Uint32Array(cap);
    for (let i = 0; i < oldCap; i++) {
      if (oldCounts[i] === 0) continue;
      let slot = hash(oldKeys1[i], oldKeys2[i], oldLens[i]);
      while (counts[slot] !== 0) {
        slot = (slot + 1) & mask;
      }
      keys1[slot] = oldKeys1[i];
      keys2[slot] = oldKeys2[i];
      counts[slot] = oldCounts[i];
      starts[slot] = oldStarts[i];
      lens[slot] = oldLens[i];
    }
  }

  function addLong(k1, k2, len, start) {
    let slot = hash(k1, k2, len);
    for (;;) {
      if (counts[slot] === 0) break;
      if (keys1[slot] === k1 && keys2[slot] === k2 && lens[slot] === len) {
        if (len <= 20) {
          counts[slot]++;
          return;
        }
        // Over 20 letters the packed keys are not the whole word:
        // verify with a full byte comparison against the stored copy.
        const storedStart = starts[slot];
        let equal = true;
        for (let j = 0; j < len; j++) {
          if (buf[storedStart + j] !== buf[start + j]) {
            equal = false;
            break;
          }
        }
        if (equal) {
          counts[slot]++;
          return;
        }
      }
      slot = (slot + 1) & mask;
    }
    // New distinct word. Grow first if the load factor would pass 0.7,
    // then find a fresh empty slot (the word is known to be absent).
    if ((distinct + 1) * 10 > cap * 7) {
      grow();
      slot = hash(k1, k2, len);
      while (counts[slot] !== 0) {
        slot = (slot + 1) & mask;
      }
    }
    keys1[slot] = k1;
    keys2[slot] = k2;
    counts[slot] = 1;
    starts[slot] = start;
    lens[slot] = len;
    distinct++;
  }

  // Single byte scan. Word state (length, short code, packed keys) is
  // accumulated letter by letter; a sentinel separator at i == length
  // flushes a trailing word with no terminator.
  let start = -1;
  let len = 0;
  let code = 0;
  let k1 = 0;
  let k2 = 0;
  for (let i = 0; i <= buf.length; i++) {
    const b = i < buf.length ? buf[i] : 32;
    if (b >= 97 && b <= 122) {
      if (start < 0) {
        start = i;
        len = 0;
        code = 0;
        k1 = 0;
        k2 = 0;
      }
      const v = b - 96;
      if (len < 3) code = code * 32 + v;
      if (len < 10) k1 = k1 * 32 + v;
      else if (len < 20) k2 = k2 * 32 + v;
      len++;
    } else if (start >= 0) {
      if (len <= 3) {
        shortCounts[code]++;
      } else {
        let pk1 = k1;
        let pk2 = k2;
        if (len < 10) pk1 *= POW32[10 - len];
        else if (len < 20) pk2 *= POW32[20 - len];
        addLong(pk1, pk2, len, start);
      }
      start = -1;
    }
  }

  // Sorted top-10 insertion: count descending, then word ascending.
  const topWords = [];
  const topCounts = [];
  function consider(word, count) {
    let pos = topWords.length;
    for (let i = 0; i < topWords.length; i++) {
      if (
        count > topCounts[i] ||
        (count === topCounts[i] && word < topWords[i])
      ) {
        pos = i;
        break;
      }
    }
    if (pos >= 10) return;
    topWords.splice(pos, 0, word);
    topCounts.splice(pos, 0, count);
    if (topWords.length > 10) {
      topWords.pop();
      topCounts.pop();
    }
  }

  for (let idx = 1; idx < 32768; idx++) {
    const count = shortCounts[idx];
    if (count === 0) continue;
    if (topWords.length === 10 && count < topCounts[9]) continue;
    consider(decodeShort(idx), count);
  }
  for (let slot = 0; slot < cap; slot++) {
    const count = counts[slot];
    if (count === 0) continue;
    if (topWords.length === 10 && count < topCounts[9]) continue;
    consider(
      decodeLong(keys1[slot], keys2[slot], lens[slot], buf, starts[slot]),
      count
    );
  }

  let out = '';
  for (let i = 0; i < topWords.length; i++) {
    out += topWords[i] + ' ' + topCounts[i] + '\n';
  }
  return out;
}

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  fs.mkdirSync(outputDir, { recursive: true });
  const names = fs.readdirSync(inputDir);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (!name.endsWith('.in')) continue;
    const buf = fs.readFileSync(joinPath(inputDir, name));
    const out = processBuffer(buf);
    const outName = name.slice(0, name.length - 3) + '.out';
    fs.writeFileSync(joinPath(outputDir, outName), out);
  }
}

main();
