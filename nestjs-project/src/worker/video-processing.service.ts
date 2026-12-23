import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MediaService } from '../media/media.service';
import { StorageService } from '../storage/storage.service';
import {
  Video,
  VideoProcessingError,
  VideoStatus,
} from '../videos/entities/video.entity';

const SOURCE_URL_TTL_SECONDS = 3600;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly storage: StorageService,
    private readonly media: MediaService,
  ) {}

  /** The queue delivers at least once, so settled videos are left untouched. */
  async process(videoId: string): Promise<void> {
    const video = await this.videos.findOneBy({ id: videoId });
    if (video?.status !== VideoStatus.PROCESSING) {
      this.logger.warn(
        `Skipping video ${videoId}: ${video?.status ?? 'not found'}`,
      );
      return;
    }

    const url = await this.storage.signInternalReadUrl(
      video.storage_key,
      SOURCE_URL_TTL_SECONDS,
    );
    const { durationSeconds, metadata } = await this.media.probe(url);
    const thumbnail = await this.media.captureThumbnail(url, durationSeconds);
    const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
    await this.storage.putObject(thumbnailKey, thumbnail, 'image/jpeg');

    await this.videos.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      {
        status: VideoStatus.READY,
        duration_seconds: durationSeconds,
        metadata,
        thumbnail_key: thumbnailKey,
      },
    );
    this.logger.log(`Video ${videoId} is ready`);
  }

  async markAsFailed(
    videoId: string,
    reason: VideoProcessingError,
  ): Promise<void> {
    await this.videos.update(
      { id: videoId, status: VideoStatus.PROCESSING },
      { status: VideoStatus.ERROR, processing_error: reason },
    );
  }
}
