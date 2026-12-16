/**
 * Ordningen på startsidans widgets.
 *
 * Ordningen sparas som en lista av widget-id:n. Listan kan vara äldre än
 * widgetkatalogen - en widget kan ha tagits bort och en ny kan ha tillkommit -
 * så den sparas aldrig som sanning om vilka widgets som finns, bara som
 * användarens prioritering av dem som finns just nu.
 */

/**
 * Lägger de sparade id:na i den ordning widgetarna ska visas.
 *
 * Id:n som inte längre finns bland widgetarna hoppas över, och widgets som
 * saknas i den sparade listan läggs sist i standardordningen. Sparade id:n
 * behåller alltså sin inbördes ordning även när katalogen ändras.
 */
export function normalizeWidgetOrder(
  saved: readonly string[] | null | undefined,
  available: readonly string[]
): string[] {
  const known = new Set(available)
  const placed = new Set<string>()
  const order: string[] = []

  for (const id of saved ?? []) {
    if (!known.has(id) || placed.has(id)) continue
    placed.add(id)
    order.push(id)
  }

  for (const id of available) {
    if (placed.has(id)) continue
    placed.add(id)
    order.push(id)
  }

  return order
}

/**
 * Flyttar en widget till den plats en annan widget har.
 *
 * Den dragna widgeten tar målwidgetens plats och resten skjuts åt sidan, så
 * att ingen widget tappas bort och listan behåller sin längd.
 */
export function moveWidget(
  order: readonly string[],
  draggedId: string,
  targetId: string
): string[] {
  const from = order.indexOf(draggedId)
  const to = order.indexOf(targetId)

  if (from === -1 || to === -1 || from === to) return [...order]

  const next = [...order]
  next.splice(from, 1)
  next.splice(to, 0, draggedId)
  return next
}

/**
 * Delar en ordnad lista i ett antal kolumner så jämnt som möjligt.
 *
 * Kolumnerna fylls i ordning (första kolumnen får de överblivande korten
 * först), så att ordningen är densamma som i den sparade listan och inget
 * kort hoppar mellan kolumner när antalet ändras.
 */
export function splitWidgetColumns<T>(
  items: readonly T[],
  columnCount: number
): T[][] {
  const columns = Math.max(1, Math.min(columnCount, items.length || 1))
  const base = Math.floor(items.length / columns)
  const extra = items.length % columns
  const result: T[][] = []
  let index = 0

  for (let column = 0; column < columns; column++) {
    const size = base + (column < extra ? 1 : 0)
    result.push(items.slice(index, index + size))
    index += size
  }

  return result
}
