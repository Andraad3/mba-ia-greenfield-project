import 'dotenv/config';

// Keeps test jobs away from the video-worker container, which listens on the
// default prefix, and from suites running against another database.
process.env.QUEUE_PREFIX = `test-${process.env.DB_NAME ?? 'streamtube'}`;

// Tests run inside Compose, where the public endpoint (localhost) is the
// container itself.
process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://minio:9000';

// Smallest part S3 accepts, so multipart uploads stay cheap to exercise.
process.env.UPLOAD_PART_SIZE_BYTES = String(5 * 1024 * 1024);
