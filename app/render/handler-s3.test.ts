import { NoSuchKey, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { S3_CLIENT_CONFIG, s3DocumentReader } from "./handler.ts";

function client(reply: () => Promise<unknown>) {
  const send = vi.fn(reply);
  return { s3: { send } as unknown as S3Client, send };
}

function s3Error(name: string, status: number) {
  return new S3ServiceException({ name, $fault: "client", $metadata: { httpStatusCode: status } });
}

describe("reading the document from S3", () => {
  const object = { Body: { transformToString: () => "{}" }, ETag: '"abc"' };

  it("reads v2/listings.json from the bucket, with its ETag", async () => {
    const { s3, send } = client(() => Promise.resolve(object));
    await expect(s3DocumentReader(s3, "the-bucket")(undefined)).resolves.toEqual({
      text: "{}",
      etag: '"abc"',
    });
    expect((send.mock.calls[0] as unknown as [{ input: unknown }])[0].input).toStrictEqual({
      Bucket: "the-bucket",
      Key: "v2/listings.json",
      IfNoneMatch: undefined,
    });
  });

  it("sends the ETag it is given as If-None-Match", async () => {
    const { s3, send } = client(() => Promise.resolve(object));
    await s3DocumentReader(s3, "the-bucket")('"abc"');
    expect((send.mock.calls[0] as unknown as [{ input: unknown }])[0].input).toMatchObject({
      IfNoneMatch: '"abc"',
    });
  });

  it("a 304 reads as not modified", async () => {
    const { s3 } = client(() => Promise.reject(s3Error("Unknown", 304)));
    await expect(s3DocumentReader(s3, "the-bucket")('"abc"')).resolves.toBe("not-modified");
  });

  it("NoSuchKey reads as no document", async () => {
    const error = new NoSuchKey({ message: "missing", $metadata: { httpStatusCode: 404 } });
    const { s3 } = client(() => Promise.reject(error));
    await expect(s3DocumentReader(s3, "the-bucket")(undefined)).resolves.toBeUndefined();
  });

  it.each([
    ["AccessDenied: the role may list the key, so this is a permissions fault", 403],
    ["SlowDown", 503],
  ])("%s throws, for the loader to log", async (name, status) => {
    const error = s3Error(name.split(":")[0] ?? name, status);
    const { s3 } = client(() => Promise.reject(error));
    await expect(s3DocumentReader(s3, "the-bucket")(undefined)).rejects.toBe(error);
  });

  it("throws without a bucket", async () => {
    const { s3, send } = client(() => Promise.resolve({}));
    await expect(s3DocumentReader(s3, undefined)(undefined)).rejects.toThrow(/CACHE_BUCKET/);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("the S3 client", () => {
  it("connects within 1 s, waits 2 s for an answer and tries twice", async () => {
    expect(S3_CLIENT_CONFIG).toEqual({
      maxAttempts: 2,
      requestHandler: { connectionTimeout: 1_000, requestTimeout: 2_000 },
    });
    const s3 = new S3Client({ ...S3_CLIENT_CONFIG, region: "eu-west-1" });
    await expect(s3.config.maxAttempts()).resolves.toBe(2);
  });
});
