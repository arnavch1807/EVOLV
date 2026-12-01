/**
 * Selects chronologically ordered indices for X-axis labels so they never
 * overlap or collide with adjacent labels or chart edges.
 */
export function pickReadableLabelIndices(
  totalCount: number,
  xPositions: number[],
  containerWidthPx: number,
  viewWidthSvg: number,
  minPixelGap = 62
): Set<number> {
  const result = new Set<number>()
  if (totalCount <= 0 || xPositions.length !== totalCount) {
    return result
  }
  if (totalCount === 1) {
    result.add(0)
    return result
  }

  const safeWidth = containerWidthPx > 0 ? containerWidthPx : viewWidthSvg
  const pxPerSvgUnit = safeWidth / viewWidthSvg
  const minSvgGap = minPixelGap / Math.max(0.4, pxPerSvgUnit)

  const maxLabels = Math.max(
    2,
    Math.min(totalCount, Math.floor((xPositions[totalCount - 1] - xPositions[0]) / minSvgGap) + 1)
  )

  if (maxLabels >= totalCount) {
    for (let i = 0; i < totalCount; i += 1) {
      result.add(i)
    }
    return result
  }

  const step = (totalCount - 1) / (maxLabels - 1)
  let lastAddedX = -Infinity

  for (let k = 0; k < maxLabels - 1; k += 1) {
    const idx = Math.round(k * step)
    const x = xPositions[idx]
    const distToLast = xPositions[totalCount - 1] - x
    if (x - lastAddedX >= minSvgGap && distToLast >= minSvgGap) {
      result.add(idx)
      lastAddedX = x
    }
  }

  result.add(totalCount - 1)
  return result
}
