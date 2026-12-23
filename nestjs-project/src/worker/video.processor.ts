import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from '../media/media.service';
import { VideoProcessingError } from '../videos/entities/video.entity';
import {
  type ProcessVideoJobData,
  VIDEO_PROCESSING_QUEUE,
} from '../videos/video-processing.queue';
import { VideoProcessingService } from './video-processing.service';

@Processor(VIDEO_PROCESSING_QUEUE)
export class VideoProcessor extends WorkerHost {
  private readonly logger = new Logger(VideoProcessor.name);

  constructor(private readonly processing: VideoProcessingService) {
    super();
  }

  async process(job: Job<ProcessVideoJobData>): Promise<void> {
    const { videoId } = job.data;
    try {
      await this.processing.process(videoId);
    } catch (error) {
      if (!(error instanceof InvalidMediaError)) throw error;
      await this.processing.markAsFailed(
        videoId,
        VideoProcessingError.INVALID_MEDIA,
      );
      throw new UnrecoverableError(error.message);
    }
  }

  /** Also emitted for jobs abandoned by a worker that crashed repeatedly. */
  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<ProcessVideoJobData> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    const { videoId } = job.data;
    this.logger.error(
      `Attempt ${job.attemptsMade} failed for video ${videoId}: ${error.message}`,
    );
    try {
      // False while another attempt is still scheduled
      if (await job.isFailed()) {
        await this.processing.markAsFailed(
          videoId,
          VideoProcessingError.PROCESSING_FAILED,
        );
      }
    } catch (cause) {
      this.logger.error(`Could not record the failure of ${videoId}`, cause);
    }
  }
}
