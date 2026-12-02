import { ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  ALLOWED_VIDEO_CONTENT_TYPES,
  ALLOWED_VIDEO_EXTENSIONS,
  MAX_VIDEO_SIZE_BYTES,
  VIDEO_TITLE_MAX_LENGTH,
} from '../videos.constants';

const ALLOWED_EXTENSION_PATTERN = new RegExp(
  `(${ALLOWED_VIDEO_EXTENSIONS.map((ext) => ext.replace('.', '\\.')).join('|')})$`,
  'i',
);

export class CreateVideoDto {
  /** Video title (1–100 characters). */
  // The swagger plugin only reads literal bounds; the constant-based maximum
  // is declared here from the same constant the validator uses.
  @ApiProperty({ maxLength: VIDEO_TITLE_MAX_LENGTH })
  @IsString()
  @Length(1, VIDEO_TITLE_MAX_LENGTH)
  title: string;

  /**
   * Original file name; only its extension is validated (`.mp4`, `.mov`,
   * `.webm`, `.mkv`, case-insensitive). Not persisted.
   */
  @IsString()
  @Matches(ALLOWED_EXTENSION_PATTERN, {
    message: `fileName must end with one of ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}`,
  })
  fileName: string;

  /** MIME type of the file. Not persisted; it need not match the extension. */
  @IsIn(ALLOWED_VIDEO_CONTENT_TYPES)
  contentType: (typeof ALLOWED_VIDEO_CONTENT_TYPES)[number];

  /** File size in bytes (1 to 10737418240). */
  @ApiProperty({ maximum: MAX_VIDEO_SIZE_BYTES })
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  sizeBytes: number;
}
