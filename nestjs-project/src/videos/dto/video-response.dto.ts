import { ApiProperty } from '@nestjs/swagger';
import {
  type Video,
  VideoProcessingError,
  VideoStatus,
} from '../entities/video.entity';
import type { SignedPartUrls, UploadState } from '../videos.service';

export class UploadPlanDto {
  @ApiProperty({ example: 67108864 })
  part_size_bytes: number;

  @ApiProperty({ example: 11 })
  part_count: number;
}

export class DraftVideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minhas férias' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ type: UploadPlanDto })
  upload: UploadPlanDto;

  static from({ video, partCount }: UploadState): DraftVideoResponseDto {
    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      upload: { part_size_bytes: video.part_size_bytes, part_count: partCount },
    };
  }
}

export class UploadStateResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ enum: VideoStatus })
  status: VideoStatus;

  @ApiProperty({ example: 67108864 })
  part_size_bytes: number;

  @ApiProperty({ example: 11 })
  part_count: number;

  @ApiProperty({
    type: [Number],
    example: [1, 2],
    description: 'Parts already stored; empty once the upload is closed',
  })
  uploaded_parts: number[];

  @ApiProperty({ enum: VideoProcessingError, nullable: true, example: null })
  processing_error: VideoProcessingError | null;

  static from(state: UploadState): UploadStateResponseDto {
    const { video, partCount, uploadedParts } = state;
    return {
      public_id: video.public_id,
      status: video.status,
      part_size_bytes: video.part_size_bytes,
      part_count: partCount,
      uploaded_parts: uploadedParts,
      processing_error: video.processing_error,
    };
  }
}

export class PartUrlDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({ description: 'Send the bytes of the part here with PUT' })
  url: string;
}

export class PartUrlsResponseDto {
  @ApiProperty({ type: [PartUrlDto] })
  urls: PartUrlDto[];

  @ApiProperty({ example: 3600, description: 'Validity in seconds' })
  expires_in: number;

  static from({ urls, expiresIn }: SignedPartUrls): PartUrlsResponseDto {
    return {
      urls: urls.map(({ partNumber, url }) => ({
        part_number: partNumber,
        url,
      })),
      expires_in: expiresIn,
    };
  }
}

export class ProcessingVideoResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.PROCESSING })
  status: VideoStatus;
}

export class VideoChannelDto {
  @ApiProperty({ example: 'joana' })
  name: string;

  @ApiProperty({ example: 'joana' })
  nickname: string;
}

export class VideoDetailsResponseDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  public_id: string;

  @ApiProperty({ example: 'Minhas férias' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.READY })
  status: VideoStatus;

  @ApiProperty({ type: Number, nullable: true, example: 213.4 })
  duration_seconds: number | null;

  @ApiProperty({ example: 734003200 })
  size_bytes: number;

  @ApiProperty({ type: Number, nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: string;

  static from(video: Video): VideoDetailsResponseDto {
    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      duration_seconds: video.duration_seconds,
      size_bytes: video.size_bytes,
      width: video.metadata?.width ?? null,
      height: video.metadata?.height ?? null,
      channel: { name: video.channel.name, nickname: video.channel.nickname },
      created_at: video.created_at.toISOString(),
    };
  }
}
