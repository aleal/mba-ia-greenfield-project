import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { DeliveryUrlResponse } from './dto/delivery-url-response.dto';
import { InitiateVideoResponse } from './dto/initiate-video-response.dto';
import { PartUrlsResponse } from './dto/part-urls-response.dto';
import { RequestPartUrlsDto } from './dto/request-part-urls.dto';
import { UploadedPartsResponse } from './dto/uploaded-parts-response.dto';
import { VideoResponse } from './dto/video-response.dto';
import { VideosService } from './videos.service';
import { VIDEOS_THROTTLE } from './videos.throttle';

const ERROR_SCHEMA = { $ref: getSchemaPath(ApiErrorEnvelope) };

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Throttle(VIDEOS_THROTTLE)
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Initiate a video upload',
    description:
      'Pre-registers the video as a draft in the caller’s channel and opens a multipart upload session in storage. No video bytes go through the API.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload session opened',
    type: InitiateVideoResponse,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable (STORAGE_UNAVAILABLE); no video created',
    schema: ERROR_SCHEMA,
  })
  async initiate(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<InitiateVideoResponse> {
    return this.videosService.initiate(user.sub, dto);
  }

  @Get(':slug')
  @ApiOperation({
    summary: 'Get a video status',
    description:
      'Returns the processing status and, when ready, the metadata of one of the caller’s videos. Fields that do not apply to the current state are omitted.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video status',
    type: VideoResponse,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  async getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<VideoResponse> {
    return this.videosService.getStatus(user.sub, slug);
  }

  @Get(':slug/upload/parts')
  @ApiOperation({
    summary: 'List uploaded parts',
    description:
      'Lists the parts already stored for the draft’s multipart upload (all pages aggregated), so the client can resume the upload without local state.',
  })
  @ApiResponse({
    status: 200,
    description: 'Parts already stored',
    type: UploadedPartsResponse,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description:
      'Video is not in upload, or the upload was already consumed (VIDEO_NOT_IN_UPLOAD)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 410,
    description:
      'Upload session expired; the video stays draft (UPLOAD_EXPIRED)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable (STORAGE_UNAVAILABLE)',
    schema: ERROR_SCHEMA,
  })
  async listUploadedParts(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<UploadedPartsResponse> {
    const parts = await this.videosService.listUploadedParts(user.sub, slug);
    return { parts };
  }

  @Post(':slug/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get presigned part upload URLs',
    description:
      'Signs `UploadPart` URLs for the requested parts of the draft’s multipart upload, after checking in storage that the upload is still alive. The client PUTs each part directly to storage. Can be requested again to resume an upload.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned part URLs',
    type: PartUrlsResponse,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed, including a part number above totalParts (VALIDATION_ERROR)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description:
      'Video is not in upload, or the upload was already consumed (VIDEO_NOT_IN_UPLOAD)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 410,
    description:
      'Upload session expired; the video stays draft (UPLOAD_EXPIRED)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable (STORAGE_UNAVAILABLE)',
    schema: ERROR_SCHEMA,
  })
  async getPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
    @Body() dto: RequestPartUrlsDto,
  ): Promise<PartUrlsResponse> {
    return this.videosService.getPartUrls(user.sub, slug, dto.partNumbers);
  }

  @Post(':slug/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Assembles the multipart upload, checks the real size against the declared size and the container signature, then moves the video to processing and enqueues the processing job. If the upload was already assembled (a retried complete), resumes from the size check and ignores `parts`, which is still required. A rejected file moves the video to failed and its original is deleted.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload accepted; the video is processing',
    type: VideoResponse,
  })
  @ApiResponse({
    status: 400,
    description:
      'Validation failed (VALIDATION_ERROR), or storage rejected the parts list; the video stays draft (INVALID_UPLOAD_PARTS)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description:
      'Video is not in upload, or a concurrent complete won (VIDEO_NOT_IN_UPLOAD)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 410,
    description:
      'Upload session expired; the video stays draft (UPLOAD_EXPIRED)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 422,
    description:
      'Real size above 10 GiB or different from the declared size (INVALID_SIZE), or not a supported video container (INVALID_CONTENT); the video moves to failed',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description:
      'Storage unavailable, state unchanged (STORAGE_UNAVAILABLE), or the processing queue is unavailable; the video moves to failed with PROCESSING_ERROR and can be reprocessed (QUEUE_UNAVAILABLE)',
    schema: ERROR_SCHEMA,
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
    @Body() dto: CompleteUploadDto,
  ): Promise<VideoResponse> {
    return this.videosService.complete(user.sub, slug, dto.parts);
  }

  @Post(':slug/reprocess')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Reprocess a failed video',
    description:
      'Moves a video that failed with PROCESSING_ERROR (a transient processing failure) back to processing and enqueues a new processing attempt. Videos rejected for their content (INVALID_CONTENT, INVALID_SIZE, UNSUPPORTED_FORMAT, NO_VIDEO_STREAM) cannot be reprocessed.',
  })
  @ApiResponse({
    status: 202,
    description: 'Reprocessing accepted; the video is processing',
    type: VideoResponse,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description:
      'Video is not failed with PROCESSING_ERROR, or a concurrent reprocess won (VIDEO_NOT_REPROCESSABLE)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 503,
    description:
      'Processing queue unavailable; the video stays failed with PROCESSING_ERROR and can be reprocessed again (QUEUE_UNAVAILABLE)',
    schema: ERROR_SCHEMA,
  })
  async reprocess(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<VideoResponse> {
    return this.videosService.reprocess(user.sub, slug);
  }

  @Get(':slug/playback')
  @ApiOperation({
    summary: 'Get a streaming URL',
    description:
      'Returns a short-lived presigned URL of the normalized playback.mp4, served by storage with `Range` support for streaming without a full download. Only for the owner’s ready video. If the player gets a 403 because the URL expired (including on a `Range` seek after `expiresAt`), request a new URL from this route.',
  })
  @ApiResponse({
    status: 200,
    description: 'Streaming URL and its expiry',
    type: DeliveryUrlResponse,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready (VIDEO_NOT_READY)',
    schema: ERROR_SCHEMA,
  })
  async getPlaybackUrl(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<DeliveryUrlResponse> {
    return this.videosService.getPlaybackUrl(user.sub, slug);
  }

  @Get(':slug/download')
  @ApiOperation({
    summary: 'Get a download URL',
    description:
      'Returns a short-lived presigned URL that downloads the normalized playback.mp4 as an attachment named `{slug}.mp4` (the original upload is not served). Only for the owner’s ready video. A 403 after `expiresAt` means the URL expired — request a new one.',
  })
  @ApiResponse({
    status: 200,
    description: 'Download URL and its expiry',
    type: DeliveryUrlResponse,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found or owned by another channel (VIDEO_NOT_FOUND)',
    schema: ERROR_SCHEMA,
  })
  @ApiResponse({
    status: 409,
    description: 'Video is not ready (VIDEO_NOT_READY)',
    schema: ERROR_SCHEMA,
  })
  async getDownloadUrl(
    @CurrentUser() user: JwtPayload,
    @Param('slug') slug: string,
  ): Promise<DeliveryUrlResponse> {
    return this.videosService.getDownloadUrl(user.sub, slug);
  }
}
