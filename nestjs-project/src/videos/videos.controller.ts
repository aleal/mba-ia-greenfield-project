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
import { CreateVideoDto } from './dto/create-video.dto';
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
}
