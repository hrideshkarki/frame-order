# Notes

## Approach

Consecutive frames of a video look almost the same, so I treat this as finding the
shortest path through all the frames, where the "distance" between two frames is how
different they look.

1. **Decode.** `png.js` is a small PNG decoder on top of Node's built-in `zlib`. The
   container runs with `--network none`, so I kept the image dependency-free.
2. **Thumbnails.** Every frame is box-averaged to 32×32 RGB. This removes most noise and
   compression artifacts and makes comparisons cheap.
3. **Distances.** Mean absolute pixel difference between every pair of thumbnails.
4. **Greedy path.** Sort all pairs by distance and link the most similar pairs first,
   never giving a frame more than two neighbours or closing a loop (greedy edge
   heuristic, union-find for loop detection).
5. **Improve.** Repeat 2-opt (reverse a section when it makes the joins cheaper) and
   single-frame moves (take a frame out and reinsert it where it fits best) until
   nothing improves, with a 60 s cap so huge videos still finish.

## How I tested it

`examples/digits` comes out as 1 2 3 4 5. I also generated clips with ffmpeg, shuffled
them under random names, and scored how many output neighbours are true neighbours:

| Clip (200 frames unless noted) | Correct neighbours |
| --- | --- |
| Moving test pattern (testsrc2) | 199/199 |
| Mandelbrot zoom | 199/199 |
| Slow pan across a still (1 px/frame) | 199/199 |
| Fast pan (6 px/frame) | 199/199 |
| Hard cut between two scenes | 199/199 |
| Game of Life | ~179/199 |
| Static image + random noise (100 frames) | ~3/99 |

A 1000-frame 1280×720 video takes about 35 s, mostly PNG decoding.

## Where it still goes wrong

- **Direction.** Similarity can't tell forwards from backwards, so about half the time
  the whole video comes out reversed. I didn't find a reliable "arrow of time" signal
  that works across real footage.
- **Static scenes.** If nothing moves, frames differ only by noise and the order is
  basically random.
- **Repeating content.** If a scene loops or returns (e.g. a 40 s test pattern that
  cycles), a frame can look more like a frame from the next cycle than its real
  neighbour. Bigger thumbnails didn't help; it needs a smarter feature for small
  details such as on-screen clocks.
- **Chaotic motion** (Game of Life): a few frames get misplaced where many cells change
  at once.
- **Scale.** The distance matrix is n², so tens of thousands of frames would need a
  nearest-neighbour index instead.
- Interlaced and low bit-depth PNGs aren't supported by the decoder.

## Tools

I used an AI assistant (Claude) while building this, and checked its results against
my own test videos.
