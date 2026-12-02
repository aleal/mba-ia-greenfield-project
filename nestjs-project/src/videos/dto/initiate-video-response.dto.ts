import { ApiProperty } from '@nestjs/swagger';
import { VideoResponse } from './video-response.dto';

export class UploadSessionResponse {
  @ApiProperty({ example: 67108864 })
  partSizeBytes: number;

  @ApiProperty({ example: 3 })
  totalParts: number;
}

/** `201` of `POST /videos`. The multipart `uploadId` is never exposed. */
export class InitiateVideoResponse {
  @ApiProperty({ type: VideoResponse })
  video: VideoResponse;

  @ApiProperty({ type: UploadSessionResponse })
  upload: UploadSessionResponse;
}
