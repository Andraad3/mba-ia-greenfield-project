import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import videoConfig from '../config/video.config';
import { StorageService, type StoredPart } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideoProcessingQueue } from './video-processing.queue';
import {
  ChannelNotFoundException,
  InvalidPartNumberException,
  VideoNotFoundException,
  VideoUploadIncompleteException,
  VideoUploadNotOpenException,
} from './videos.exceptions';

const MAX_PUBLIC_ID_ATTEMPTS = 5;

export interface UploadState {
  video: Video;
  partCount: number;
  uploadedParts: number[];
}

export interface SignedPartUrls {
  urls: { partNumber: number; url: string }[];
  expiresIn: number;
}

function isPublicIdCollision(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const { code, detail } = error.driverError as {
    code?: string;
    detail?: string;
  };
  return code === '23505' && !!detail?.includes('(public_id)');
}

function countParts(video: Pick<Video, 'size_bytes' | 'part_size_bytes'>) {
  return Math.ceil(video.size_bytes / video.part_size_bytes);
}

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly channelsService: ChannelsService,
    private readonly storage: StorageService,
    private readonly processingQueue: VideoProcessingQueue,
    @Inject(videoConfig.KEY)
    private readonly config: ConfigType<typeof videoConfig>,
  ) {}

  async createDraft(userId: string, dto: CreateVideoDto): Promise<UploadState> {
    const channel = await this.channelsService.findByUserId(userId);
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const storageKey = `videos/${id}/source`;
    const uploadId = await this.storage.createMultipartUpload(
      storageKey,
      dto.content_type,
    );
    const draft = this.videos.create({
      id,
      channel_id: channel.id,
      title: dto.title,
      status: VideoStatus.DRAFT,
      original_filename: dto.filename,
      content_type: dto.content_type,
      size_bytes: dto.size_bytes,
      part_size_bytes: this.config.uploadPartSizeBytes,
      storage_key: storageKey,
      upload_id: uploadId,
    });

    try {
      await this.insertWithPublicId(draft);
    } catch (error) {
      await this.discardUpload(storageKey, uploadId);
      throw error;
    }
    return { video: draft, partCount: countParts(draft), uploadedParts: [] };
  }

  async getUploadState(userId: string, publicId: string): Promise<UploadState> {
    const video = await this.findOwned(userId, publicId);
    const parts =
      video.status === VideoStatus.DRAFT && video.upload_id
        ? await this.storage.listParts(video.storage_key, video.upload_id)
        : null;
    return {
      video,
      partCount: countParts(video),
      uploadedParts: (parts ?? []).map((part) => part.partNumber),
    };
  }

  async signPartUrls(
    userId: string,
    publicId: string,
    partNumbers: number[],
  ): Promise<SignedPartUrls> {
    const video = await this.findOwned(userId, publicId);
    const { upload_id: uploadId, storage_key: key } = video;
    if (video.status !== VideoStatus.DRAFT || !uploadId) {
      throw new VideoUploadNotOpenException();
    }
    const partCount = countParts(video);
    if (partNumbers.some((number) => number > partCount)) {
      throw new InvalidPartNumberException(partCount);
    }

    const expiresIn = this.config.uploadUrlTtlSeconds;
    const urls = await Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.signPartUrl(
          key,
          uploadId,
          partNumber,
          expiresIn,
        ),
      })),
    );
    return { urls, expiresIn };
  }

  /**
   * Each step may be repeated, so a request that failed halfway (storage
   * completed but row not updated, or row updated but job not enqueued) is
   * recovered by calling this again.
   */
  async completeUpload(userId: string, publicId: string): Promise<void> {
    const video = await this.findOwned(userId, publicId);

    if (video.status === VideoStatus.DRAFT) {
      await this.assembleSource(video);
      await this.videos.update(
        { id: video.id, status: VideoStatus.DRAFT },
        { status: VideoStatus.PROCESSING, upload_id: null },
      );
    } else if (video.status !== VideoStatus.PROCESSING) {
      throw new VideoUploadNotOpenException();
    }
    await this.processingQueue.enqueue(video.id);
  }

  /** Videos in any other status are indistinguishable from missing ones. */
  async findReady(publicId: string): Promise<Video> {
    const video = await this.videos.findOne({
      where: { public_id: publicId, status: VideoStatus.READY },
      relations: { channel: true },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getStreamUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.storage.signPublicReadUrl(video.storage_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
    });
  }

  async getDownloadUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    return this.storage.signPublicReadUrl(video.storage_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
      downloadFilename: video.original_filename,
    });
  }

  async getThumbnailUrl(publicId: string): Promise<string> {
    const video = await this.findReady(publicId);
    if (!video.thumbnail_key) throw new VideoNotFoundException();
    return this.storage.signPublicReadUrl(video.thumbnail_key, {
      expiresIn: this.config.playbackUrlTtlSeconds,
    });
  }

  private async assembleSource(video: Video): Promise<void> {
    const key = video.storage_key;
    const parts =
      video.upload_id && (await this.storage.listParts(key, video.upload_id));

    if (video.upload_id && parts) {
      if (!this.matchesDeclaredFile(video, parts)) {
        throw new VideoUploadIncompleteException();
      }
      if (
        await this.storage.completeMultipartUpload(key, video.upload_id, parts)
      ) {
        return;
      }
    }
    // The upload is closed: either an earlier request assembled it or it expired
    if ((await this.storage.getObjectSize(key)) !== video.size_bytes) {
      throw new VideoUploadIncompleteException();
    }
  }

  private matchesDeclaredFile(video: Video, parts: StoredPart[]): boolean {
    const total = parts.reduce((sum, part) => sum + part.sizeBytes, 0);
    return (
      parts.length === countParts(video) &&
      parts.every((part, index) => part.partNumber === index + 1) &&
      total === video.size_bytes
    );
  }

  private async findOwned(userId: string, publicId: string): Promise<Video> {
    const video = await this.videos
      .createQueryBuilder('video')
      .addSelect('video.upload_id')
      .innerJoin('video.channel', 'channel')
      .where('video.public_id = :publicId', { publicId })
      .andWhere('channel.user_id = :userId', { userId })
      .getOne();
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private async insertWithPublicId(draft: Video): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      draft.public_id = generatePublicId();
      try {
        await this.videos.insert(draft);
        return;
      } catch (error) {
        if (!isPublicIdCollision(error) || attempt === MAX_PUBLIC_ID_ATTEMPTS) {
          throw error;
        }
      }
    }
  }

  private async discardUpload(key: string, uploadId: string): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (error) {
      // Storage discards abandoned uploads by itself; keep the original error
      this.logger.warn(`Could not abort upload of ${key}: ${String(error)}`);
    }
  }
}
