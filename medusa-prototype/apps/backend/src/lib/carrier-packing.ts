import { z } from "@medusajs/framework/zod";

// Both providers use centimetres and grams. A shared shipping box must fit
// the stricter of the two carrier limits, including the weight of the carton.
const side = z.number().int().positive().max(120);
const size = z.tuple([side, side, side]);
const boxSchema = z.object({
  inner: size,
  outer: size,
  tareGrams: z.number().int().positive(),
  maxGrossGrams: z.number().int().positive().max(30_000),
}).strict().refine(box =>
  box.inner.every((value, i) => value <= box.outer[i]) &&
  box.outer.reduce((sum, value) => sum + value, 0) <= 150 &&
  box.tareGrams < box.maxGrossGrams);

export type PackingBox = z.infer<typeof boxSchema>;
export type Dimensions = { weight: number; length: number; width: number; height: number };
export type PackingRow = Dimensions & { variants: string[] };

export function checkoutBox(): PackingBox | undefined {
  const setting = process.env.CARRIER_PACKING_BOX?.trim();
  if (!setting) return undefined;
  try { return boxSchema.parse(JSON.parse(setting)); }
  catch { throw new Error("Invalid CARRIER_PACKING_BOX configuration"); }
}

// Missing on legacy orders. Never substitute today's carton for a paid order.
export function savedBox(data: Record<string, unknown>): PackingBox | undefined {
  return boxSchema.optional().parse(data.packing_box_v1);
}

export function packUnits<T>(units: readonly T[], measure: (unit: T) => Dimensions, box?: PackingBox) {
  type Bin = { units: T[]; remainingHeight: number; gross: number };
  const bins: Bin[] = [];
  // The provider supplies units in stable manifest order. Stack flat layers
  // without compression. Rotation in the horizontal plane is permitted.
  for (const unit of units) {
    const { weight, length, width, height } = measure(unit);
    const fits = box && ((length <= box.inner[0] && width <= box.inner[1]) ||
      (length <= box.inner[1] && width <= box.inner[0])) &&
      height <= box.inner[2] && weight + box.tareGrams <= box.maxGrossGrams;
    const bin = fits && bins.find(b => b.remainingHeight >= height && b.gross + weight <= box.maxGrossGrams);
    if (bin) {
      bin.units.push(unit);
      bin.remainingHeight -= height;
      bin.gross += weight;
    } else {
      bins.push({ units: [unit], remainingHeight: fits ? box.inner[2] - height : 0,
        gross: weight + (fits ? box.tareGrams : 0) });
    }
  }
  return bins.map(({ units, gross }) => {
    // A single item already has measured, packed dimensions in the catalog.
    if (!box || units.length === 1) return { units, dimensions: measure(units[0]) };
    const [length, width, height] = box.outer;
    return { units, dimensions: { weight: gross, length, width, height } };
  });
}
