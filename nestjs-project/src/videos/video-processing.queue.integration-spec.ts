import { randomUUID } from 'node:crypto';
import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Queue, UnrecoverableError, Worker } from 'bullmq';
import queueConfig from '../config/queue.config';
import { QueueModule } from '../queue/queue.module';
import {
  PROCESS_VIDEO_JOB,
  VIDEO_PROCESSING_QUEUE,
  VideoProcessingQueue,
} from './video-processing.queue';
import { ProcessingQueueUnavailableException } from './videos.exceptions';

async function compile(port: number): Promise<TestingModule> {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, load: [queueConfig] }),
      QueueModule,
      BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE }),
    ],
    providers: [VideoProcessingQueue],
  })
    .overrideProvider(queueConfig.KEY)
    .useValue({ ...queueConfig(), port })
    .compile();
}

describe('VideoProcessingQueue (integration)', () => {
  let module: TestingModule;
  let producer: VideoProcessingQueue;
  let queue: Queue;

  beforeAll(async () => {
    module = await compile(queueConfig().port);
    producer = module.get(VideoProcessingQueue);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  beforeEach(() => queue.obliterate({ force: true }));

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await module.close();
  });

  it('should add a job identified by the video with the retry policy', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(job).toMatchObject({ name: PROCESS_VIDEO_JOB, data: { videoId } });
    expect(job?.opts).toMatchObject({
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    });
  });

  it('should ignore a video that is already queued', async () => {
    const videoId = randomUUID();

    await producer.enqueue(videoId);
    await producer.enqueue(videoId);

    expect(await queue.getJobs()).toHaveLength(1);
  });

  it('should put a failed job back in the queue', async () => {
    const videoId = randomUUID();
    await producer.enqueue(videoId);
    const { host, port, prefix } = queueConfig();
    const worker = new Worker(
      VIDEO_PROCESSING_QUEUE,
      () => Promise.reject(new UnrecoverableError('no')),
      { connection: { host, port }, prefix },
    );
    await new Promise((resolve) => worker.once('failed', resolve));
    await worker.close();

    await producer.enqueue(videoId);

    const job = await queue.getJob(videoId);
    expect(await job?.getState()).toBe('waiting');
  });

  it('should report the queue as unavailable instead of hanging', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
    const offline = await compile(1);

    await expect(
      offline.get(VideoProcessingQueue).enqueue(randomUUID()),
    ).rejects.toThrow(ProcessingQueueUnavailableException);

    await offline.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE)).close();
  }, 10000);
});
