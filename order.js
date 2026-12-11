// Frame order: put shuffled video frames back in order.
//
// Idea: consecutive frames in a video look almost the same. So:
//   1. Shrink every frame to a small thumbnail.
//   2. Measure how different every pair of thumbnails is.
//   3. Find a path through all frames that keeps neighbours as similar as possible
//      (an open "travelling salesman" path): build it greedily, then improve it.

import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decodePng} from './png.js';

const THUMB = 32; // thumbnail is THUMB x THUMB pixels, RGB

// ---- 1. Load frames as thumbnails -------------------------------------------------

function thumbnail({width, height, rgb}) {
  // Box-average the image down to THUMB x THUMB.
  const out = new Float32Array(THUMB * THUMB * 3);
  const counts = new Float32Array(THUMB * THUMB);
  for (let y = 0; y < height; y++) {
    const ty = Math.floor((y * THUMB) / height);
    for (let x = 0; x < width; x++) {
      const tx = Math.floor((x * THUMB) / width);
      const t = ty * THUMB + tx;
      const i = (y * width + x) * 3;
      out[t * 3] += rgb[i];
      out[t * 3 + 1] += rgb[i + 1];
      out[t * 3 + 2] += rgb[i + 2];
      counts[t]++;
    }
  }
  for (let t = 0; t < counts.length; t++) {
    const n = counts[t] || 1;
    out[t * 3] /= n; out[t * 3 + 1] /= n; out[t * 3 + 2] /= n;
  }
  return out;
}

// ---- 2. Pairwise differences ------------------------------------------------------

function distanceMatrix(thumbs) {
  // Mean absolute difference between thumbnails. Symmetric, stored as a flat array.
  const n = thumbs.length;
  const d = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const a = thumbs[i];
    for (let j = i + 1; j < n; j++) {
      const b = thumbs[j];
      let sum = 0;
      for (let k = 0; k < a.length; k++) sum += Math.abs(a[k] - b[k]);
      d[i * n + j] = d[j * n + i] = sum / a.length;
    }
  }
  return d;
}

// ---- 3a. Greedy path: join the most similar pairs first ---------------------------

function greedyPath(n, d) {
  // Sort every pair by distance, then link frames like puzzle pieces:
  // a frame can have at most 2 neighbours, and we never close a loop.
  // This is the "greedy edge" heuristic for the travelling salesman problem.
  if (n === 1) return [0];
  const pairs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) pairs.push(i * n + j);
  pairs.sort((p, q) => d[p] - d[q]);

  const degree = new Uint8Array(n);
  const links = Array.from({length: n}, () => []);
  const group = Array.from({length: n}, (_, i) => i); // union-find to detect loops
  const find = (x) => (group[x] === x ? x : (group[x] = find(group[x])));

  let added = 0;
  for (const p of pairs) {
    const i = Math.floor(p / n), j = p % n;
    if (degree[i] >= 2 || degree[j] >= 2) continue;
    const gi = find(i), gj = find(j);
    if (gi === gj) continue; // would make a loop
    group[gi] = gj;
    degree[i]++; degree[j]++;
    links[i].push(j); links[j].push(i);
    if (++added === n - 1) break;
  }

  // Walk the chain from one of its two ends.
  let start = degree.findIndex((deg) => deg <= 1);
  const path = [start];
  let prev = -1, cur = start;
  while (path.length < n) {
    const next = links[cur].find((x) => x !== prev);
    path.push(next);
    prev = cur; cur = next;
  }
  return path;
}

// ---- 3b. Improve the path with 2-opt and moving single frames ---------------------

function pathCost(path, d, n) {
  let c = 0;
  for (let i = 0; i + 1 < path.length; i++) c += d[path[i] * n + path[i + 1]];
  return c;
}

function twoOpt(path, d, n, deadline) {
  // Reverse a section path[i..j] if that makes the two edges at its ends cheaper.
  // Ends of the path have no outer edge, so reversing a prefix or suffix is allowed.
  const m = path.length;
  const dist = (a, b) => (a < 0 || b < 0 ? 0 : d[a * n + b]);
  let improved = true;
  while (improved && Date.now() < deadline) {
    improved = false;
    for (let i = 0; i < m - 1; i++) {
      const before = i > 0 ? path[i - 1] : -1;
      for (let j = i + 1; j < m; j++) {
        const after = j + 1 < m ? path[j + 1] : -1;
        const oldCost = dist(before, path[i]) + dist(path[j], after);
        const newCost = dist(before, path[j]) + dist(path[i], after);
        if (newCost < oldCost - 1e-9) {
          reverse(path, i, j);
          improved = true;
        }
      }
    }
  }
}

function reverse(arr, i, j) {
  while (i < j) { [arr[i], arr[j]] = [arr[j], arr[i]]; i++; j--; }
}

function moveSingles(path, d, n, deadline) {
  // Take one frame out and put it back wherever it fits best ("or-opt" with length 1).
  // Fixes stray frames that greedy placed in the wrong spot.
  const dist = (a, b) => (a === undefined || b === undefined ? 0 : d[a * n + b]);
  let improved = true;
  while (improved && Date.now() < deadline) {
    improved = false;
    for (let i = 0; i < path.length && Date.now() < deadline; i++) {
      const f = path[i];
      const removeGain =
        dist(path[i - 1], f) + dist(f, path[i + 1]) - dist(path[i - 1], path[i + 1]);
      const rest = path.slice(0, i).concat(path.slice(i + 1));
      let best = -1, bestCost = removeGain - 1e-9;
      for (let k = 0; k <= rest.length; k++) {
        const cost = dist(rest[k - 1], f) + dist(f, rest[k]) - dist(rest[k - 1], rest[k]);
        if (cost < bestCost) { bestCost = cost; best = k; }
      }
      if (best >= 0) {
        rest.splice(best, 0, f);
        path.splice(0, path.length, ...rest);
        improved = true;
      }
    }
  }
}

// ---- Main -------------------------------------------------------------------------

function main() {
  const dir = process.argv[2] ?? '/frames';
  const names = readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.png')).sort();
  const n = names.length;
  if (n === 0) return;

  const thumbs = names.map((name) => thumbnail(decodePng(readFileSync(join(dir, name)))));
  const d = distanceMatrix(thumbs);

  const path = greedyPath(n, d);
  const deadline = Date.now() + 60_000; // keep 2-opt from running forever on huge videos
  let cost = pathCost(path, d, n);
  for (;;) {
    twoOpt(path, d, n, deadline);
    moveSingles(path, d, n, deadline);
    const newCost = pathCost(path, d, n);
    if (newCost >= cost - 1e-9 || Date.now() >= deadline) break;
    cost = newCost;
  }

  console.log(path.map((i) => names[i]).join('\n'));
}

main();
