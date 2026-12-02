import { ApiProperty } from '@nestjs/swagger';

/** `200` of `GET /videos/:slug/playback` and `GET /videos/:slug/download`. */
export class DeliveryUrlResponse {
  @ApiProperty({
    description:
      'Presigned `GET` URL of the normalized `playback.mp4`; supports `Range` requests. A `403` after `expiresAt` means the URL expired — request a new one.',
  })
  url: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Now + `DELIVERY_URL_TTL_SECONDS`.',
  })
  expiresAt: Date;
}
