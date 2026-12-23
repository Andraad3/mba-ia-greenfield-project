import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { InvalidMediaError } from '../media/media.service';
import { VideoProcessor } from './video.processor';

function setup() {
  const processing = {
    process: jest.fn().mockResolvedValue(undefined),
    markAsFailed: jest.fn().mockResolvedValue(undefined),
  };
  const isFailed = jest.fn().mockResolvedValue(false);
  const job = { data: { videoId: 'video-id' }, attemptsMade: 1, isFailed };
  return {
    processor: new VideoProcessor(processing as any),
    processing,
    job: job as any,
    isFailed,
  };
}

describe('VideoProcessor', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  it('records invalid media and stops the retries', async () => {
    const { processor, processing, job } = setup();
    processing.process.mockRejectedValue(new InvalidMediaError('bad file'));

    await expect(processor.process(job)).rejects.toThrow(UnrecoverableError);

    expect(processing.markAsFailed).toHaveBeenCalledWith(
      'video-id',
      'INVALID_MEDIA',
    );
  });

  it('lets other failures be retried without touching the video', async () => {
    const { processor, processing, job } = setup();
    const failure = new Error('storage down');
    processing.process.mockRejectedValue(failure);

    await expect(processor.process(job)).rejects.toBe(failure);
    await processor.onFailed(job, failure);

    expect(processing.markAsFailed).not.toHaveBeenCalled();
  });

  it('records the failure once no attempt is left', async () => {
    const { processor, processing, job, isFailed } = setup();
    isFailed.mockResolvedValue(true);

    await processor.onFailed(job, new Error('storage down'));

    expect(processing.markAsFailed).toHaveBeenCalledWith(
      'video-id',
      'PROCESSING_FAILED',
    );
  });

  it('does not throw from the event when the database is down', async () => {
    const { processor, processing, job, isFailed } = setup();
    isFailed.mockResolvedValue(true);
    processing.markAsFailed.mockRejectedValue(new Error('database down'));

    await expect(
      processor.onFailed(job, new Error('storage down')),
    ).resolves.toBeUndefined();
  });
});
