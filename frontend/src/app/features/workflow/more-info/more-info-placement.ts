import type { MoreInfoField, MoreInfoPlacement } from './more-info.models';

export const columns = 6;
export const lastRow = 250;

type PlacedField = MoreInfoField & { placement: MoreInfoPlacement };
interface SectionGrid {
  positioned: PlacedField[];
  cells: Map<number, Map<number, string>>;
}
const grids = new WeakMap<MoreInfoField[], SectionGrid>();

// Editor changes replace the fields array, so each immutable revision needs one index.
function grid(fields: MoreInfoField[]): SectionGrid {
  const cached = grids.get(fields);
  if (cached) return cached;
  const cells = new Map<number, Map<number, string>>();
  const positioned = fields.map((field, i) => {
    const placement = field.placement ?? {
      row: Math.floor(i / 2) + 1,
      column: (i % 2) * 3 + 1,
      span: 3,
    };
    const row = cells.get(placement.row) ?? new Map<number, string>();
    cells.set(placement.row, row);
    for (let c = placement.column; c < placement.column + placement.span && c <= columns; c++)
      row.set(c, field.id);
    return { ...field, placement };
  });
  const result = { positioned, cells };
  grids.set(fields, result);
  return result;
}

export function positionFields(fields: MoreInfoField[]) {
  return grid(fields).positioned;
}

export function fits(
  fields: MoreInfoField[],
  place: MoreInfoPlacement,
  movingId?: string,
): boolean {
  if (
    place.row < 1 ||
    place.row > lastRow ||
    place.column < 1 ||
    place.span < 1 ||
    place.column + place.span > columns + 1
  )
    return false;
  const row = grid(fields).cells.get(place.row);
  for (let column = place.column; column < place.column + place.span; column++) {
    const owner = row?.get(column);
    if (owner && owner !== movingId) return false;
  }
  return true;
}

export function placeField(
  fields: MoreInfoField[],
  field: MoreInfoField,
  placement: MoreInfoPlacement,
) {
  if (!fits(fields, placement, field.id)) return fields;
  return [...positionFields(fields).filter((f) => f.id !== field.id), { ...field, placement }].sort(
    (a, b) => a.placement.row - b.placement.row || a.placement.column - b.placement.column,
  );
}
