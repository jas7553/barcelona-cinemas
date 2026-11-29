import { NoSuchKey, type S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { s3DocumentReader } from "./handler.ts";

function client(reply: () => Promise<unknown>) {
  const send = vi.fn(reply);
  return { s3: { send } as unknown as S3Client, send };
}

function s3Error(name: string, status: number) {
  return new S3ServiceException({ name, $fault: "client", $metadata: { httpStatusCode: status } });
}

describe("reading the document from S3", () => {
  it("reads v2/listings.json from the bucket", async () => {
    const { s3, send } = client(() => Promise.resolve({ Body: { transformToString: () => "{}" } }));
    await expect(s3DocumentReader(s3, "the-bucket")()).resolves.toBe("{}");
    expect((send.mock.calls[0] as unknown as [{ input: unknown }])[0].input).toEqual({
      Bucket: "the-bucket",
      Key: "v2/listings.json",
    });
  });

  it.each([
    ["NoSuchKey", new NoSuchKey({ message: "missing", $metadata: { httpStatusCode: 404 } })],
    [
      "AccessDenied, which a GetObject-only role gets for a missing key",
      s3Error("AccessDenied", 403),
    ],
  ])("%s reads as no document", async (_, error) => {
    const { s3 } = client(() => Promise.reject(error));
    await expect(s3DocumentReader(s3, "the-bucket")()).resolves.toBeUndefined();
  });

  it("any other failure throws, for the loader to log", async () => {
    const error = s3Error("SlowDown", 503);
    const { s3 } = client(() => Promise.reject(error));
    await expect(s3DocumentReader(s3, "the-bucket")()).rejects.toBe(error);
  });

  it("throws without a bucket", async () => {
    const { s3, send } = client(() => Promise.resolve({}));
    await expect(s3DocumentReader(s3, undefined)()).rejects.toThrow(/CACHE_BUCKET/);
    expect(send).not.toHaveBeenCalled();
  });
});
