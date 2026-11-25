import {
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3ServiceException,
  type S3Client,
} from "@aws-sdk/client-s3";
import { describe, expect, it, vi } from "vitest";
import { DOCUMENT_KEY, LEGACY_KEY, s3Store, STATE_KEY } from "./store.ts";

function fakeS3(respond: (command: unknown) => unknown) {
  const send = vi.fn((command: unknown) => Promise.resolve().then(() => respond(command)));
  return { client: { send } as unknown as Pick<S3Client, "send">, send };
}

const body = (text: string) => ({ Body: { transformToString: () => Promise.resolve(text) } });

describe("s3Store", () => {
  it("reads an object's text from the bucket", async () => {
    const { client, send } = fakeS3(() => body('{"a":1}'));
    await expect(s3Store(client, "cache").read(STATE_KEY)).resolves.toBe('{"a":1}');
    const [command] = send.mock.calls[0] ?? [];
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect((command as GetObjectCommand).input).toEqual({ Bucket: "cache", Key: STATE_KEY });
  });

  it("reads a missing key as undefined, and lets any other failure throw", async () => {
    const missing = fakeS3(() => {
      throw new NoSuchKey({ message: "no such key", $metadata: {} });
    });
    await expect(s3Store(missing.client, "cache").read(STATE_KEY)).resolves.toBeUndefined();

    const denied = fakeS3(() => {
      throw new S3ServiceException({
        name: "AccessDenied",
        $fault: "client",
        $metadata: {},
        message: "denied",
      });
    });
    await expect(s3Store(denied.client, "cache").read(STATE_KEY)).rejects.toThrow("denied");
  });

  it("writes JSON under v2/", async () => {
    const { client, send } = fakeS3(() => ({}));
    await s3Store(client, "cache").write(DOCUMENT_KEY, "{}");
    const [command] = send.mock.calls[0] ?? [];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect((command as PutObjectCommand).input).toEqual({
      Bucket: "cache",
      Key: DOCUMENT_KEY,
      Body: "{}",
      ContentType: "application/json",
    });
  });

  it("refuses to write the Python pipeline's cache, or anything outside v2/", async () => {
    const { client, send } = fakeS3(() => ({}));
    const store = s3Store(client, "cache");
    await expect(store.write(LEGACY_KEY, "{}")).rejects.toThrow(/refusing/);
    await expect(store.write("v2", "{}")).rejects.toThrow(/refusing/);
    expect(send).not.toHaveBeenCalled();
  });
});
