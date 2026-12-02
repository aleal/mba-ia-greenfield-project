import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONTAINER_SIGNATURE_HEAD_BYTES,
  detectContainer,
  VideoContainer,
} from './container-signature.util';

const FIXTURES_DIR = join(__dirname, '..', '..', 'test', 'fixtures', 'video');

function fixtureHead(name: string): Buffer {
  return readFileSync(join(FIXTURES_DIR, name)).subarray(
    0,
    CONTAINER_SIGNATURE_HEAD_BYTES,
  );
}

/** 4-byte box size + 4-byte box type + padding, as in an ISO/QuickTime file. */
function boxHead(type: string): Buffer {
  return Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x20]),
    Buffer.from(type, 'latin1'),
    Buffer.alloc(24),
  ]);
}

describe('detectContainer', () => {
  describe('fixtures', () => {
    it.each([
      ['h264-aac.mp4', VideoContainer.ISO_BMFF],
      ['audio-only.m4a', VideoContainer.ISO_BMFF],
      ['vp9-opus.webm', VideoContainer.MATROSKA_WEBM],
    ])('should recognize %s as %s', (fixture, expected) => {
      expect(detectContainer(fixtureHead(fixture))).toBe(expected);
    });

    it.each(['not-video.pdf', 'image.jpg'])(
      'should return null for %s',
      (fixture) => {
        expect(detectContainer(fixtureHead(fixture))).toBeNull();
      },
    );
  });

  describe('synthetic buffers', () => {
    it('should recognize the EBML magic at offset 0 as Matroska/WebM', () => {
      const head = Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3]),
        Buffer.alloc(12),
      ]);

      expect(detectContainer(head)).toBe(VideoContainer.MATROSKA_WEBM);
    });

    it('should recognize an ftyp box at offset 4 as ISO-BMFF', () => {
      expect(detectContainer(boxHead('ftyp'))).toBe(VideoContainer.ISO_BMFF);
    });

    it.each(['moov', 'mdat', 'wide', 'free', 'skip'])(
      'should recognize a %s box at offset 4 as legacy QuickTime',
      (box) => {
        expect(detectContainer(boxHead(box))).toBe(
          VideoContainer.QUICKTIME_LEGACY,
        );
      },
    );

    it('should return null for an unknown box type at offset 4', () => {
      expect(detectContainer(boxHead('abcd'))).toBeNull();
    });

    it('should return null when ftyp is not at offset 4', () => {
      const head = Buffer.concat([
        Buffer.from('ftyp', 'latin1'),
        Buffer.alloc(12),
      ]);

      expect(detectContainer(head)).toBeNull();
    });

    it('should return null for an empty buffer', () => {
      expect(detectContainer(Buffer.alloc(0))).toBeNull();
    });

    it('should return null for a buffer shorter than 8 bytes', () => {
      expect(
        detectContainer(
          Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79]),
        ),
      ).toBeNull();
    });
  });
});
