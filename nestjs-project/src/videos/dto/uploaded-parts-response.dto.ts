import { ApiProperty } from '@nestjs/swagger';

export class UploadedPartResponse {
  @ApiProperty({ example: 1 })
  partNumber: number;

  @ApiProperty({ example: '"9b2cf535f27731c974343645a3985328"' })
  etag: string;

  @ApiProperty({ example: 67108864 })
  sizeBytes: number;
}

/** `200` of `GET /videos/:slug/upload/parts`: parts already in storage. */
export class UploadedPartsResponse {
  @ApiProperty({ type: [UploadedPartResponse] })
  parts: UploadedPartResponse[];
}
