import { execFile } from 'node:child_process';
import { Injectable } from '@nestjs/common';
import type { VideoMetadata } from '../videos/entities/video.entity';

const TIMEOUT_MS = 2 * 60 * 1000;
const MAX_OUTPUT_BYTES = 20 * 1024 * 1024;
const THUMBNAIL_MAX_WIDTH = 1280;

// Uploads are untrusted: playlist-like formats could make ffmpeg read other
// addresses or local files, so only self-contained containers are accepted.
const INPUT_RESTRICTIONS = [
  '-protocol_whitelist',
  'http,https,tcp,tls,crypto',
  '-format_whitelist',
  'mov,matroska,webm,avi,flv,mpegts,mpeg,asf,ogg',
];

const INVALID_MEDIA_OUTPUT =
  /Invalid data found when processing input|moov atom not found|Format not on whitelist/;

/** The file itself is the problem, so trying again cannot help. */
export class InvalidMediaError extends Error {}

export interface MediaInfo {
  durationSeconds: number | null;
  metadata: VideoMetadata;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { format_name?: string; duration?: string; bit_rate?: string };
}

function toPositiveNumber(value: string | undefined): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function parseFrameRate(value: string | undefined): number | null {
  const [numerator, denominator] = (value ?? '').split('/').map(Number);
  const rate = numerator / denominator;
  return Number.isFinite(rate) && rate > 0
    ? Math.round(rate * 1000) / 1000
    : null;
}

@Injectable()
export class MediaService {
  async probe(url: string): Promise<MediaInfo> {
    const output = await this.run('ffprobe', url, [
      '-v',
      'error',
      ...INPUT_RESTRICTIONS,
      '-show_format',
      '-show_streams',
      '-of',
      'json',
      url,
    ]);
    const { streams = [], format = {} } = JSON.parse(
      output.toString('utf8'),
    ) as ProbeOutput;

    // Cover art is reported as a video stream
    const video = streams.find(
      (stream) =>
        stream.codec_type === 'video' && !stream.disposition?.attached_pic,
    );
    if (!video?.width || !video.height || !video.codec_name) {
      throw new InvalidMediaError('The file has no video stream');
    }
    const audio = streams.find((stream) => stream.codec_type === 'audio');
    const rotation = video.side_data_list?.find((data) => data.rotation);
    const isSideways = Math.abs(rotation?.rotation ?? 0) % 180 === 90;

    return {
      durationSeconds:
        toPositiveNumber(format.duration) ?? toPositiveNumber(video.duration),
      metadata: {
        width: isSideways ? video.height : video.width,
        height: isSideways ? video.width : video.height,
        video_codec: video.codec_name,
        audio_codec: audio?.codec_name ?? null,
        frame_rate: parseFrameRate(video.avg_frame_rate),
        bit_rate: toPositiveNumber(format.bit_rate),
        format: format.format_name ?? 'unknown',
      },
    };
  }

  /** Captures a JPEG at 10% of the duration, past most opening black frames. */
  async captureThumbnail(
    url: string,
    durationSeconds: number | null,
  ): Promise<Buffer> {
    const position = (durationSeconds ?? 0) * 0.1;
    let image = await this.captureFrame(url, position);
    if (image.length === 0 && position > 0) {
      image = await this.captureFrame(url, 0);
    }
    if (image.length === 0) {
      throw new InvalidMediaError('No frame could be decoded');
    }
    return image;
  }

  private captureFrame(url: string, seconds: number): Promise<Buffer> {
    return this.run('ffmpeg', url, [
      '-v',
      'error',
      '-nostdin',
      ...INPUT_RESTRICTIONS,
      '-ss',
      seconds.toFixed(3),
      '-i',
      url,
      '-map',
      '0:V:0',
      '-frames:v',
      '1',
      '-vf',
      `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2,format=yuvj420p`,
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ]);
  }

  private run(binary: string, url: string, args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      execFile(
        binary,
        args,
        {
          encoding: 'buffer',
          timeout: TIMEOUT_MS,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
        },
        (error, stdout, stderr) => {
          if (!error) return resolve(stdout);
          // The default message carries the signed URL, which must not be logged
          const reason = error.killed
            ? 'timed out or exceeded the output limit'
            : stderr.toString('utf8').replaceAll(url, '<source>').trim() ||
              String(error.code);
          const message = `${binary} failed: ${reason}`;
          reject(
            INVALID_MEDIA_OUTPUT.test(reason)
              ? new InvalidMediaError(message)
              : new Error(message),
          );
        },
      );
    });
  }
}
