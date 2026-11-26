// Kept self-contained so the standalone HTML can run the search in a Blob worker.
export function solveProof({ size, blocks, relay, marks, minLength }) {
  const count = size ** 2
  const bits = Array.from({ length: count }, (_, cell) => 1n << BigInt(cell))
  const neighbors = bits.map((_, cell) => [
    cell % size > 0 ? cell - 1 : -1,
    cell % size < size - 1 ? cell + 1 : -1,
    cell >= size ? cell - size : -1,
    cell < count - size ? cell + size : -1,
  ].filter(next => next !== -1))
  const unavailable = new Set([...blocks, ...marks.map(mark => mark.cell)])
  const initialFree = bits.reduce((mask, bit, cell) => unavailable.has(cell) ? mask : mask | bit, 0n)
  const relayBit = relay === null ? 0n : bits[relay]
  const colors = new Map()
  for (const { color, cell } of marks) {
    if (!colors.has(color)) colors.set(color, [])
    colors.get(color).push(cell)
  }
  const jobs = [...colors].map(([color, cells], index) => ({
    color, id: 1 << index, start: cells[0], end: cells[1],
    waypoint: color === 'R' ? relay : null, endpoints: cells.length,
  }))
  const routes = {}

  function flood(start, allowed) {
    const distance = new Int16Array(count).fill(-1)
    const queue = [start]
    distance[start] = 0
    for (let i = 0; i < queue.length; i++) {
      const cell = queue[i]
      for (const next of neighbors[cell]) {
        if (distance[next] !== -1 || !(allowed & bits[next])) continue
        distance[next] = distance[cell] + 1
        queue.push(next)
      }
    }
    return { distance, reach: queue.length }
  }

  function assess(job, free) {
    const { start, end, waypoint } = job
    const lone = end === undefined
    const usable = waypoint === null ? free & ~relayBit : free
    const allowed = usable | bits[start] | (lone ? 0n : bits[end])
    const exits = neighbors[start].filter(cell => usable & bits[cell])
    const entries = lone ? [] : neighbors[end].filter(cell => usable & bits[cell])
    if (!exits.length || (!lone && !entries.length)) return null

    const { distance, reach } = flood(lone ? start : end, allowed)
    if (reach < minLength || (!lone && distance[start] < 0)) return null
    const toWaypoint = waypoint === null ? null : flood(waypoint, allowed).distance
    if (toWaypoint && (distance[waypoint] < 0 || toWaypoint[start] < 0)) return null
    const shortest = toWaypoint ? toWaypoint[start] + distance[waypoint] + 1 : distance[start] + 1
    let min = Math.max(minLength, shortest)
    if (!lone && (min - shortest) % 2) min++
    if (min > reach) return null

    // Prefer a pair with fewer entrances or little room to detour.
    const priority = exits.length * (lone ? 4 : entries.length) + (lone ? 8 : 0) + (reach - min) / count
    const forced = (exits.length === 1 ? bits[exits[0]] : 0n) |
      (entries.length === 1 ? bits[entries[0]] : 0n)
    return { job, lone, allowed, distance, toWaypoint, min, reach, priority, forced }
  }

  function search(pending, free, freeCount, detour, dead) {
    if (!pending) return true
    const key = `${pending}:${free.toString(36)}`
    if (dead.has(key)) return false

    let best = null
    let required = 0
    let forced = 0n
    for (const job of jobs) {
      if (!(pending & job.id)) continue
      const options = assess(job, free)
      if (!options || (options.forced & forced)) return false
      forced |= options.forced
      required += options.min - job.endpoints
      if (!best || options.priority < best.priority) best = options
    }
    if (required > freeCount) return false

    const { job, lone, min, reach, allowed, distance, toWaypoint } = best
    const { color, start, end, waypoint } = job
    const path = [start]
    const usable = allowed & ~(forced & ~best.forced)
    const max = lone ? min : Math.min(reach, min + freeCount - required, min + detour)
    const considered = new Set()

    function trace(cell, used, left, visitedWaypoint) {
      if (cell === end && left !== 0) return false
      if (!lone && !visitedWaypoint) {
        if (toWaypoint[cell] < 0 || toWaypoint[cell] + distance[waypoint] > left) return false
      } else if (!lone && (distance[cell] < 0 || distance[cell] > left)) return false
      if (!left) {
        if (!lone && (cell !== end || !visitedWaypoint)) return false
        const consumed = used & free
        if (considered.has(consumed)) return false
        if (considered.size < 20_000) considered.add(consumed)
        if (!search(pending ^ job.id, free ^ consumed, freeCount - path.length + job.endpoints, detour, dead)) {
          return false
        }
        routes[color] = path.slice()
        return true
      }
      for (const next of neighbors[cell]) {
        const bit = bits[next]
        if (!(usable & bit) || (used & bit)) continue
        path.push(next)
        if (trace(next, used | bit, left - 1, visitedWaypoint || next === waypoint)) return true
        path.pop()
      }
      return false
    }

    for (let length = min; length <= max; length += 2) {
      if (trace(start, bits[start], length - 1, waypoint === null)) return true
    }
    if (dead.size < 65_000) dead.add(key)
    return false
  }

  // Try short routes first, then exhaust longer alternatives before reporting impossibility.
  for (const detour of [2, 6, Infinity]) {
    if (search((1 << jobs.length) - 1, initialFree, count - unavailable.size, detour, new Set())) return routes
  }
  return null
}
