# Media service benchmark

Generated 2026-12-20T04:21:32+00:00 · ffmpeg: /usr/local/bin/ffmpeg

## Processing correctness (ground truth from generated inputs)

| Input | Result | Extracted | Median ms (3 runs) |
|---|---|---|---|
| h264_360p_5s.mp4 | PASS | 5.0s 640x360 h264 | 164 |
| h264_720p_10s.mp4 | PASS | 10.0s 1280x720 h264 +360p | 1446 |
| vp9_480p_4s.webm | PASS | 4.008s 854x480 vp9 | 260 |
| corrupt.mp4 | PASS | ffprobe failed: [mov,mp4,m4a,3gp,3g2,mj2 @ 0x563eb77ab6c0] m | 62 |

Duplicate job replay: first 170 ms, replay 6.3 ms → PASS (cached, not re-processed)

## Recommendations

Precision@10 for single-genre synthetic users (500 candidates): **1.00** · 8.6 ms per request

**Overall: PASS**
