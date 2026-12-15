// Top-10 word frequency: one byte scan, exact packed keys, own hash table.
//
// Input:  the only file in $MAKEFUN_INPUT_DIR (default /input), named <id>.in,
//         lowercase a-z words separated by space/tab/CR/LF runs.
// Output: $MAKEFUN_OUTPUT_DIR (default /output)/<id>.out, up to ten lines
//         "<word> <count>", count descending, then word ascending bytewise.
//
// Words of up to 3 letters are counted in a direct array indexed by their
// base-32 code (digits 1..26). Longer words go into an open-addressing
// table. A word's first ten letters and next ten letters are each packed
// into one exact integer (10 base-32 digits < 2^50), zero-padded on the
// right, so numeric order of the packed keys is lexicographic order for
// words up to 20 letters. Equality is exact: packed keys up to 20 letters,
// a full byte comparison beyond that (the rolling hash only picks a bucket,
// it never decides equality, so hash-colliding words stay distinct).

const fs = require('fs');

const POW32 = [1, 32, 1024, 32768, 1048576, 33554432, 1073741824,
  34359738368, 1099511627776, 35184372088832, 1125899906842624];

function solve(buf) {
  const n = buf.length;
  let cap = 1024;
  while (cap < n / 8 && cap < 131072) cap <<= 1;
  let mask = cap - 1;
  let keys1 = new Float64Array(cap); // packed first 10 letters; 0 = empty slot
  let keys2 = null;                  // packed letters 11..20, allocated lazily
  let counts = new Uint32Array(cap);
  let starts = new Int32Array(cap);  // first occurrence offset
  let lens = new Int32Array(cap);
  const slots = [];                  // occupied slot indices, insertion order
  const shortCounts = new Uint32Array(32768); // words of 1..3 letters
  const shortSeen = [];              // code, length, start triples

  let i = 0;
  while (i < n) {
    const c0 = buf[i];
    if (c0 < 97 || c0 > 122) { i++; continue; }
    const start = i;
    let code1 = 0;
    let code2 = 0;
    let len = 0;
    let h = 0;
    while (i < n) {
      const v = buf[i] - 96;
      if (v < 1 || v > 26) break;
      len++;
      if (len <= 10) code1 = code1 * 32 + v;
      else if (len <= 20) code2 = code2 * 32 + v;
      h = Math.imul(h, 31) + v;
      i++;
    }
    if (len <= 3) {
      if (shortCounts[code1] === 0) shortSeen.push(code1, len, start);
      shortCounts[code1]++;
      continue;
    }
    // Table words have len >= 4 here, so the padding shift fits in 30 bits.
    const k1 = len <= 10 ? code1 * (1 << (5 * (10 - len))) : code1;
    const k2 = len <= 10 ? 0 : (len <= 20 ? code2 * POW32[20 - len] : code2);
    if (len > 10 && keys2 === null) keys2 = new Float64Array(cap);
    let idx = Math.imul(h ^ len, 2654435761) & mask;
    for (;;) {
      const existing = keys1[idx];
      if (existing === 0) {
        keys1[idx] = k1;
        if (keys2 !== null) keys2[idx] = k2;
        counts[idx] = 1;
        starts[idx] = start;
        lens[idx] = len;
        slots.push(idx);
        if (slots.length > cap * 0.7) {
          // Grow and rehash; recompute each bucket hash from its bytes.
          const oldKeys1 = keys1, oldKeys2 = keys2, oldCounts = counts;
          const oldStarts = starts, oldLens = lens;
          const oldSlots = slots.slice();
          cap <<= 1;
          mask = cap - 1;
          keys1 = new Float64Array(cap);
          keys2 = oldKeys2 === null ? null : new Float64Array(cap);
          counts = new Uint32Array(cap);
          starts = new Int32Array(cap);
          lens = new Int32Array(cap);
          slots.length = 0;
          for (let s = 0; s < oldSlots.length; s++) {
            const oi = oldSlots[s];
            const st = oldStarts[oi];
            const ln = oldLens[oi];
            let hh = 0;
            for (let j = 0; j < ln; j++) hh = Math.imul(hh, 31) + (buf[st + j] - 96);
            let ni = Math.imul(hh ^ ln, 2654435761) & mask;
            while (keys1[ni] !== 0) ni = (ni + 1) & mask;
            keys1[ni] = oldKeys1[oi];
            if (keys2 !== null) keys2[ni] = oldKeys2[oi];
            counts[ni] = oldCounts[oi];
            starts[ni] = st;
            lens[ni] = ln;
            slots.push(ni);
          }
        }
        break;
      }
      if (existing === k1) {
        if (len <= 10) { counts[idx]++; break; }
        if (keys2[idx] === k2 && lens[idx] === len) {
          if (len <= 20) { counts[idx]++; break; }
          if (buf.compare(buf, starts[idx], starts[idx] + len, start, start + len) === 0) {
            counts[idx]++;
            break;
          }
        }
      }
      idx = (idx + 1) & mask;
    }
  }

  // Keep the best ten, sorted by count descending then word ascending.
  const topCounts = new Int32Array(10);
  const topLens = new Int32Array(10);
  const topStarts = new Int32Array(10);
  const topKeys1 = new Float64Array(10);
  const topKeys2 = new Float64Array(10);
  let topCount = 0;

  function compareToTop(k1, k2, len, start, j) {
    if (len <= 20 && topLens[j] <= 20) {
      if (k1 !== topKeys1[j]) return k1 < topKeys1[j] ? -1 : 1;
      if (k2 !== topKeys2[j]) return k2 < topKeys2[j] ? -1 : 1;
      return 0;
    }
    const m = len < topLens[j] ? len : topLens[j];
    for (let x = 0; x < m; x++) {
      const d = buf[start + x] - buf[topStarts[j] + x];
      if (d !== 0) return d;
    }
    return len - topLens[j];
  }

  function consider(count, k1, k2, len, start) {
    if (topCount === 10) {
      if (count < topCounts[9]) return;
      if (count === topCounts[9] && compareToTop(k1, k2, len, start, 9) >= 0) return;
    }
    let j = topCount < 10 ? topCount : 9;
    while (j > 0) {
      if (topCounts[j - 1] > count) break;
      if (topCounts[j - 1] === count && compareToTop(k1, k2, len, start, j - 1) > 0) break;
      if (j < 10) {
        topCounts[j] = topCounts[j - 1];
        topKeys1[j] = topKeys1[j - 1];
        topKeys2[j] = topKeys2[j - 1];
        topLens[j] = topLens[j - 1];
        topStarts[j] = topStarts[j - 1];
      }
      j--;
    }
    topCounts[j] = count;
    topKeys1[j] = k1;
    topKeys2[j] = k2;
    topLens[j] = len;
    topStarts[j] = start;
    if (topCount < 10) topCount++;
  }

  for (let s = 0; s < slots.length; s++) {
    const idx = slots[s];
    const count = counts[idx];
    if (topCount === 10 && count < topCounts[9]) continue;
    consider(count, keys1[idx], keys2 === null ? 0 : keys2[idx], lens[idx], starts[idx]);
  }
  for (let s = 0; s < shortSeen.length; s += 3) {
    const code = shortSeen[s];
    const len = shortSeen[s + 1];
    const count = shortCounts[code];
    if (topCount === 10 && count < topCounts[9]) continue;
    consider(count, code * POW32[10 - len], 0, len, shortSeen[s + 2]);
  }

  let out = '';
  for (let j = 0; j < topCount; j++) {
    out += buf.toString('latin1', topStarts[j], topStarts[j] + topLens[j]) +
      ' ' + topCounts[j] + '\n';
  }
  return out;
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const names = fs.readdirSync(inputDir);
const name = names.find((entry) => entry.endsWith('.in')) || names[0];
if (name !== undefined) {
  const id = name.endsWith('.in') ? name.slice(0, -3) : name;
  const buf = fs.readFileSync(inputDir + '/' + name);
  fs.writeFileSync(outputDir + '/' + id + '.out', solve(buf));
}
