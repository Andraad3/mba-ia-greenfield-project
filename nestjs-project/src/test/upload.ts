/** Sends each part to its signed URL, as a browser would. */
export async function putParts(
  file: Buffer,
  partSizeBytes: number,
  urls: { partNumber: number; url: string }[],
): Promise<void> {
  for (const { partNumber, url } of urls) {
    const start = (partNumber - 1) * partSizeBytes;
    const response = await fetch(url, {
      method: 'PUT',
      body: new Uint8Array(file.subarray(start, start + partSizeBytes)),
    });
    if (!response.ok) {
      throw new Error(`Part ${partNumber} failed: ${response.status}`);
    }
  }
}
