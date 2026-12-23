import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { ProcessingQueueUnavailableException } from './videos.exceptions';

export const VIDEO_PROCESSING_QUEUE = 'video-processing';
export const PROCESS_VIDEO_JOB = 'process-video';

const ENQUEUE_TIMEOUT_MS = 3000;

export interface ProcessVideoJobData {
  videoId: string;
}

@Injectable()
export class VideoProcessingQueue {
  private readonly logger = new Logger(VideoProcessingQueue.name);

  constructor(
    @InjectQueue(VIDEO_PROCESSING_QUEUE)
    private readonly queue: Queue<ProcessVideoJobData>,
  ) {}

  /** Safe to repeat: the video id is the job id, so duplicates are ignored. */
  async enqueue(videoId: string): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    // BullMQ waits for the connection indefinitely when Redis is down
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error('Timed out waiting for the queue')),
        ENQUEUE_TIMEOUT_MS,
      );
    });
    try {
      await Promise.race([this.add(videoId), timeout]);
    } catch (error) {
      this.logger.error(`Could not enqueue video ${videoId}`, error);
      throw new ProcessingQueueUnavailableException();
    } finally {
      clearTimeout(timer);
    }
  }

  private async add(videoId: string): Promise<void> {
    const job = await this.queue.add(
      PROCESS_VIDEO_JOB,
      { videoId },
      {
        jobId: videoId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    );
    // A job that failed without its video being updated would block the id
    if (await job.isFailed()) await job.retry();
  }
}
