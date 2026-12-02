#!/usr/bin/env bash
# Generates the committed media fixtures used by the video tests.
#
# Run inside the nestjs-api container (it ships ffmpeg):
#   docker compose exec -T nestjs-api bash scripts/generate-video-fixtures.sh
#
# Tests never generate fixtures at runtime; re-run this script only when the
# fixture set changes, then commit test/fixtures/video/.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT_DIR="${SCRIPT_DIR}/../test/fixtures/video"
mkdir -p "${OUT_DIR}"

FFMPEG=(ffmpeg -hide_banner -loglevel error -y)
DURATION=2
SIZE=320x180
VIDEO_SRC="testsrc2=size=${SIZE}:rate=25:duration=${DURATION}"
AUDIO_SRC="sine=frequency=440:sample_rate=48000:duration=${DURATION}"
# Strip encoder/creation metadata so regenerating produces stable files.
NO_META=(-map_metadata -1 -fflags +bitexact -flags:v +bitexact -flags:a +bitexact)

# H.264 + AAC in MP4, WITHOUT faststart (moov atom at the end) -> remux path.
"${FFMPEG[@]}" -f lavfi -i "${VIDEO_SRC}" -f lavfi -i "${AUDIO_SRC}" \
  -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -b:a 64k \
  -t "${DURATION}" "${NO_META[@]}" "${OUT_DIR}/h264-aac.mp4"

# VP9 + Opus in WebM -> transcode path.
"${FFMPEG[@]}" -f lavfi -i "${VIDEO_SRC}" -f lavfi -i "${AUDIO_SRC}" \
  -c:v libvpx-vp9 -b:v 200k -deadline realtime -cpu-used 8 -c:a libopus -b:a 48k \
  -t "${DURATION}" "${NO_META[@]}" "${OUT_DIR}/vp9-opus.webm"

# Audio only in an MP4-family container: passes the container signature check,
# fails the probe analysis (no video stream).
"${FFMPEG[@]}" -f lavfi -i "${AUDIO_SRC}" -c:a aac -b:a 64k \
  -t "${DURATION}" "${NO_META[@]}" "${OUT_DIR}/audio-only.m4a"

# Single JPEG frame (also used as the cover art below).
"${FFMPEG[@]}" -f lavfi -i "${VIDEO_SRC}" -frames:v 1 -q:v 5 \
  "${NO_META[@]}" "${OUT_DIR}/image.jpg"

# Audio with an attached_pic cover: the only video stream has
# disposition.attached_pic = 1 (revision IC-10 -> NO_VIDEO_STREAM).
"${FFMPEG[@]}" -f lavfi -i "${AUDIO_SRC}" -i "${OUT_DIR}/image.jpg" \
  -map 0:a -map 1:v -c:a aac -b:a 64k -c:v copy -disposition:v:0 attached_pic \
  -t "${DURATION}" "${NO_META[@]}" "${OUT_DIR}/cover-art-only.m4a"

# Corrupted MP4: the first 16 KiB of the valid file (ftyp present, moov missing).
head -c 16384 "${OUT_DIR}/h264-aac.mp4" > "${OUT_DIR}/truncated.mp4"

# Not a video: a minimal PDF (fails the container signature check).
cat > "${OUT_DIR}/not-video.pdf" <<'PDF'
%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj
trailer << /Root 1 0 R >>
%%EOF
PDF

echo "Fixtures written to ${OUT_DIR}:"
ls -l "${OUT_DIR}"
