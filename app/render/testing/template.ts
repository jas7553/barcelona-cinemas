/** template.yaml, read the way the tests need it: raw resource blocks and SAM's esbuild settings. */
import { readFileSync } from "node:fs";

const TEMPLATE = readFileSync(new URL("../../../template.yaml", import.meta.url), "utf8");

/** Each top-level resource of the given type, by logical id, as its raw YAML block. */
export function resourcesOfType(type: string): Map<string, string> {
  const blocks = TEMPLATE.split(/^(?= {2}\w+:\n)/m);
  return new Map(
    blocks.flatMap((block) => {
      const head = /^ {2}(\w+):\n {4}Type: (\S+)/.exec(block);
      return head?.[2] === type && head[1] ? [[head[1], block] as const] : [];
    }),
  );
}

/** A function's `Metadata.BuildProperties`: each key's scalar, or its list's items. */
export function buildProperties(logicalId: string): Record<string, string | string[]> {
  const block = resourcesOfType("AWS::Serverless::Function").get(logicalId);
  const section = block && /^ {6}BuildProperties:\n((?: {8}.*\n| *#.*\n)+)/m.exec(block)?.[1];
  if (!section) throw new Error(`${logicalId} has no BuildProperties`);
  const properties: Record<string, string | string[]> = {};
  let list: string[] | undefined;
  for (const line of section.split("\n")) {
    const key = /^ {8}(\w+):(?: (.+))?$/.exec(line);
    const item = /^ {10}- (.+)$/.exec(line);
    if (key?.[1]) {
      list = key[2] === undefined ? [] : undefined;
      properties[key[1]] = list ?? unquote(key[2] ?? "");
    } else if (item?.[1] && list) {
      list.push(unquote(item[1]));
    }
  }
  return properties;
}

function unquote(value: string): string {
  return /^"(.*)"$/.exec(value)?.[1] ?? value;
}
