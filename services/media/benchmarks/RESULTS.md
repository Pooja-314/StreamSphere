# Media service benchmark

Generated 2026-12-19T20:02:47+00:00 · ffmpeg: /usr/local/bin/ffmpeg

## Processing correctness (ground truth from generated inputs)

| Input | Result | Extracted | Median ms (3 runs) |
|---|---|---|---|
| h264_360p_5s.mp4 | PASS | 5.0s 640x360 h264 | 138 |
| h264_720p_10s.mp4 | PASS | 10.0s 1280x720 h264 +360p | 1184 |
| vp9_480p_4s.webm | PASS | 4.008s 854x480 vp9 | 192 |
| corrupt.mp4 | PASS | ffprobe failed: [mov,mp4,m4a,3gp,3g2,mj2 @ 0x55e90c6206c0] m | 52 |

Duplicate job replay: first 122 ms, replay 2.9 ms → PASS (cached, not re-processed)

## Recommendations

Precision@10 for single-genre synthetic users (500 candidates): **1.00** · 5.0 ms per request

**Overall: PASS**
