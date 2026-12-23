import { HttpStatus } from '@nestjs/common';
import { DomainException } from '../common/exceptions/domain.exception';

export class ChannelNotFoundException extends DomainException {
  constructor() {
    super('CHANNEL_NOT_FOUND', HttpStatus.NOT_FOUND, 'Channel not found');
  }
}

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', HttpStatus.NOT_FOUND, 'Video not found');
  }
}

export class InvalidPartNumberException extends DomainException {
  constructor(partCount: number) {
    super(
      'INVALID_PART_NUMBER',
      HttpStatus.BAD_REQUEST,
      `Part numbers must be between 1 and ${partCount}`,
    );
  }
}

export class VideoUploadNotOpenException extends DomainException {
  constructor() {
    super(
      'VIDEO_UPLOAD_NOT_OPEN',
      HttpStatus.CONFLICT,
      'The upload of this video is no longer open',
    );
  }
}

export class VideoUploadIncompleteException extends DomainException {
  constructor() {
    super(
      'VIDEO_UPLOAD_INCOMPLETE',
      HttpStatus.CONFLICT,
      'The stored parts do not match the declared file size',
    );
  }
}

export class ProcessingQueueUnavailableException extends DomainException {
  constructor() {
    super(
      'PROCESSING_QUEUE_UNAVAILABLE',
      HttpStatus.SERVICE_UNAVAILABLE,
      'Video processing is temporarily unavailable, try again',
    );
  }
}
