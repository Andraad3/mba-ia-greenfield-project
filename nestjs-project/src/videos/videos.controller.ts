import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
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
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { RequestPartUrlsDto } from './dto/request-part-urls.dto';
import {
  DraftVideoResponseDto,
  PartUrlsResponseDto,
  ProcessingVideoResponseDto,
  UploadStateResponseDto,
  VideoDetailsResponseDto,
} from './dto/video-response.dto';
import { VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

@ApiTags('videos')
// The global limit (10/min) targets credential endpoints; uploads poll and
// players reload far more often than that
@Throttle({ default: { ttl: 60000, limit: 120 } })
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Create a draft video and open its upload',
    description:
      'Registers the video as a draft and returns how to split the file into parts.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created',
    type: DraftVideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<DraftVideoResponseDto> {
    return DraftVideoResponseDto.from(
      await this.videosService.createDraft(user.sub, dto),
    );
  }

  @Get(':publicId/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get the upload and processing state',
    description:
      'Lists the parts already stored, so an interrupted upload can resume, and reports the processing status. Owner only.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current state',
    type: UploadStateResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getUploadState(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadStateResponseDto> {
    return UploadStateResponseDto.from(
      await this.videosService.getUploadState(user.sub, publicId),
    );
  }

  @Post(':publicId/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign URLs to send parts straight to the storage',
    description:
      'Each URL receives the bytes of one part in a PUT. Owner only.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs',
    type: PartUrlsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number above the part count',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The video is no longer a draft',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signPartUrls(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: RequestPartUrlsDto,
  ): Promise<PartUrlsResponseDto> {
    return PartUrlsResponseDto.from(
      await this.videosService.signPartUrls(
        user.sub,
        publicId,
        dto.part_numbers,
      ),
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Finish the upload and start processing',
    description:
      'Assembles the stored parts and enqueues the video. May be repeated safely. Owner only.',
  })
  @ApiResponse({
    status: 202,
    description: 'Processing scheduled',
    type: ProcessingVideoResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found in the channel of the user',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Parts missing, size mismatch or upload already closed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'Queue unavailable; repeat the request',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<ProcessingVideoResponseDto> {
    await this.videosService.completeUpload(user.sub, publicId);
    return { public_id: publicId, status: VideoStatus.PROCESSING };
  }

  @Public()
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a ready video',
    description: 'Details of the video for anyone holding its URL.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video details',
    type: VideoDetailsResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getDetails(
    @Param('publicId') publicId: string,
  ): Promise<VideoDetailsResponseDto> {
    return VideoDetailsResponseDto.from(
      await this.videosService.findReady(publicId),
    );
  }

  @Public()
  @Get(':publicId/stream')
  @Redirect()
  @ApiOperation({
    summary: 'Play a video',
    description:
      'Redirects to a signed storage URL that answers Range requests with 206.',
  })
  @ApiResponse({
    status: 302,
    description: 'Signed playback URL in the Location header',
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(@Param('publicId') publicId: string): Promise<{ url: string }> {
    return { url: await this.videosService.getStreamUrl(publicId) };
  }

  @Public()
  @Get(':publicId/download')
  @Redirect()
  @ApiOperation({
    summary: 'Download the original file',
    description:
      'Redirects to a signed storage URL that forces the download with the original filename.',
  })
  @ApiResponse({
    status: 302,
    description: 'Signed download URL in the Location header',
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videosService.getDownloadUrl(publicId) };
  }

  @Public()
  @Get(':publicId/thumbnail')
  @Redirect()
  @ApiOperation({
    summary: 'Get the thumbnail',
    description: 'Redirects to a signed storage URL of the JPEG image.',
  })
  @ApiResponse({
    status: 302,
    description: 'Signed image URL in the Location header',
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async thumbnail(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videosService.getThumbnailUrl(publicId) };
  }
}
