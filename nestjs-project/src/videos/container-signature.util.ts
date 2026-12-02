/** Container families accepted by the signature check of the complete. */
export const VideoContainer = {
  MATROSKA_WEBM: 'matroska-webm',
  ISO_BMFF: 'iso-bmff',
  QUICKTIME_LEGACY: 'quicktime-legacy',
} as const;

export type VideoContainer =
  (typeof VideoContainer)[keyof typeof VideoContainer];

/** Bytes read from the start of the object for the signature check. */
export const CONTAINER_SIGNATURE_HEAD_BYTES = 4096;

const EBML_MAGIC = Buffer.from([0x1a, 0x45, 0xdf, 0xa3]);
const BOX_TYPE_OFFSET = 4;
const BOX_TYPE_LENGTH = 4;
const MIN_HEAD_BYTES = BOX_TYPE_OFFSET + BOX_TYPE_LENGTH;
const ISO_BMFF_BOX = 'ftyp';
const QUICKTIME_LEGACY_BOXES: ReadonlySet<string> = new Set([
  'moov',
  'mdat',
  'wide',
  'free',
  'skip',
]);

/**
 * Identifies the container from the first bytes of the file. Any allowed
 * family is accepted regardless of the declared content type; anything else
 * (including a head shorter than 8 bytes) returns `null`.
 */
export function detectContainer(head: Buffer): VideoContainer | null {
  if (head.length < MIN_HEAD_BYTES) return null;

  if (head.subarray(0, EBML_MAGIC.length).equals(EBML_MAGIC)) {
    return VideoContainer.MATROSKA_WEBM;
  }

  const boxType = head
    .subarray(BOX_TYPE_OFFSET, BOX_TYPE_OFFSET + BOX_TYPE_LENGTH)
    .toString('latin1');
  if (boxType === ISO_BMFF_BOX) return VideoContainer.ISO_BMFF;
  if (QUICKTIME_LEGACY_BOXES.has(boxType)) {
    return VideoContainer.QUICKTIME_LEGACY;
  }
  return null;
}
