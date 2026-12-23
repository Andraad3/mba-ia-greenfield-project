import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function render(filename: string, args: string[]): Buffer {
  const directory = mkdtempSync(join(tmpdir(), 'media-'));
  const output = join(directory, filename);
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args, output]);
    return readFileSync(output);
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const TONE = ['-f', 'lavfi', '-i', 'sine=duration=2'];

/** 2 seconds, H.264 + AAC, 10 fps. */
export function sampleVideo(size = '320x240'): Buffer {
  return render('video.mp4', [
    ...['-f', 'lavfi', '-i', `testsrc=duration=2:size=${size}:rate=10`],
    ...TONE,
    ...['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
  ]);
}

export function sampleAudio(): Buffer {
  return render('audio.mp4', [...TONE, '-c:a', 'aac']);
}
