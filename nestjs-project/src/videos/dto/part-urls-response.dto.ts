import { ApiProperty } from '@nestjs/swagger';

export class PartUrlResponse {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({
    description: 'Presigned `UploadPart` URL; PUT the part bytes to it.',
  })
  url: string;
}

/** `200` of `POST /videos/:slug/upload/part-urls`. */
export class PartUrlsResponse {
  @ApiProperty({ type: [PartUrlResponse] })
  parts: PartUrlResponse[];

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Now + `UPLOAD_PART_URL_TTL_SECONDS`.',
  })
  expiresAt: Date;
}
