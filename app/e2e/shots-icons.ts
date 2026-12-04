import { CHAINS } from "../shared/chains.ts";
import { iconSheet, type Vision } from "../render/icon-sheet.tsx";
import assets from "../render/assets.json" with { type: "json" };
import registry from "../pipeline/fixtures/cinemas.json" with { type: "json" };

/** The icon sheet's HTML under each vision, with every cinema in the registry. */
export function iconSheets(): { name: string; html: string }[] {
  const cinemas = Object.values(registry).map(({ name, code, chain: listed }) => {
    const chain = CHAINS.find((c) => c === listed);
    if (chain === undefined) throw new Error(`${name}: no icon for the chain ${listed}`);
    return { name, code, chain };
  });
  const visions: (Vision | undefined)[] = [undefined, "deuteranopia", "protanopia"];
  return visions.map((vision) => ({
    name: vision ? `icons-${vision}` : "icons",
    html: iconSheet(assets, cinemas, vision),
  }));
}
