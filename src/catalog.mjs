export const SUPPLY = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
export const FIXED_OPTIONS = {
  map: 'Map defaults', none: 'None', x: 'X only', y: 'Y only', xy: 'X and Y',
}
export const DEFAULT_SETUP = { mapIndex: 0, relay: true, fixed: 'map' }

function coordinate(name, size) {
  return (Number(name.slice(1)) - 1) * size + name.charCodeAt(0) - 65
}

function expandRoute(waypoints, size) {
  const [start, ...ends] = waypoints.split(' ').map(name => coordinate(name, size))
  const route = [start]
  for (const end of ends) {
    const start = route.at(-1)
    const horizontal = Math.floor(start / size) === Math.floor(end / size)
    if (start === end || (!horizontal && start % size !== end % size)) {
      throw new Error('Map guide waypoints must form a straight segment.')
    }
    const stride = Math.sign(end - start) * (horizontal ? 1 : size)
    for (let cell = start + stride; cell !== end + stride; cell += stride) route.push(cell)
  }
  return route
}

function createMap({ name, description, size, rows, blocks = [], relay, fixed, paths, pairs = 10 }) {
  const closed = rows ? rows.join('').split('').flatMap((tile, cell) => tile === '#' ? [cell] : []) : blocks
  return {
    name, description, size, blocks: closed, relay: coordinate(relay, size), fixed, pairs,
    guides: Object.fromEntries(Object.entries(paths).map(([color, path]) => [color, expandRoute(path, size)])),
  }
}

export const MAPS = [
  createMap({ name: 'Switchyard', description: 'An open field with three scattered obstructions.',
    size: 8, blocks: [4, 32, 55], relay: 'D4', fixed: 'x', pairs: 9,
    paths: { R: 'B2 D2 D4 F4 F5', X: 'G2 G6 E6 E7', Y: 'A3 A1 D1' } }),
  createMap({ name: 'Causeway', description: 'An offset wall funnels routes through the middle.',
    size: 8, blocks: [11, 19, 35, 43, 51], relay: 'C4', fixed: 'x', pairs: 9,
    paths: { R: 'A2 A4 E4 E5', X: 'G1 G6', Y: 'H6 H1' } }),
  createMap({ name: 'Overpass', description: 'Small clusters reward routes that use the perimeter.',
    size: 8, blocks: [10, 18, 21, 42, 45, 53], relay: 'E5', fixed: 'x', pairs: 9,
    paths: { R: 'B8 E8 E5 G5', X: 'C1 H1', Y: 'F8 G8 G7 H7 H6 G6' } }),
  createMap({ name: 'Open Court', description: 'A wide 9×9 grid where early markers determine the whole shape of play.',
    size: 9, relay: 'D5', fixed: 'xy', paths: { R: 'B5 G5', X: 'B1 G1', Y: 'C9 H9' } }),
  createMap({ name: 'Double Loop', description: 'Nested corridors with offset bridges between the loops.',
    size: 11, relay: 'F3', fixed: 'y',
    rows: [
      '...........', '.#########.', '.#.......#.', '.#.##.##.#.', '...#...#.#.', '.#.#.#.#...',
      '.#.#...#.#.', '.#.#####.#.', '.#.......#.', '.###.#####.', '...........',
    ],
    paths: { R: 'C3 H3', X: 'A1 A8', Y: 'I9 C9' } }),
  createMap({ name: 'Switchback', description: 'A diagonal staircase with wide landings and a tapered foot.',
    size: 11, relay: 'E8', fixed: 'x', pairs: 9,
    rows: [
      '######.....', '#####......', '#####......', '####.......', '###......##', '##......###',
      '#......####', '.......####', '......#####', '.....######', '....#######',
    ],
    paths: { R: 'C8 F8 F6', X: 'F2 K2', Y: 'A11 A9 D9' } }),
  createMap({ name: 'Split Basin', description: 'Two chambers and a pair of narrow passages to contest.',
    size: 10, relay: 'B5', fixed: 'xy',
    rows: ['..........', '..........', '...#......', '....#.....', '#..####..#',
      '#..####..#', '.....#....', '......#...', '..........', '..........'],
    paths: { R: 'B3 B8', X: 'H3 H8', Y: 'A10 F10' } }),
  createMap({ name: 'Lockworks', description: 'Parallel lanes linked by narrow, staggered openings.',
    size: 9, relay: 'E5', fixed: 'none', pairs: 8,
    rows: ['.........', '.###.###.', '.........', '.##.#.##.', '.........',
      '.##.#.##.', '.........', '.###.###.', '.........'],
    paths: { R: 'A5 F5', X: 'B1 G1', Y: 'C9 H9' } }),
  createMap({ name: 'Pinwheel', description: 'Four bent arms leave tempting shortcuts around the center.',
    size: 9, relay: 'F5', fixed: 'y', pairs: 9,
    rows: ['.....#...', '....##...', '..#......', '..#....##', '.........',
      '##....#..', '......#..', '...##....', '...#.....'],
    paths: { R: 'C5 H5', X: 'A1 D1 D3', Y: 'E9 I9 I8' } }),
  createMap({ name: 'Archipelago', description: 'Four open islands linked by two causeways and two narrow straits.',
    size: 10, relay: 'E3', fixed: 'none', pairs: 9,
    rows: ['....##....', '....##....', '..........', '....##....', '##.####.##',
      '##.####.##', '....##....', '..........', '....##....', '....##....'],
    paths: { R: 'A3 F3', X: 'C5 C10', Y: 'H4 H9' } }),
]

export function configureMap(setup, round = 0) {
  const map = MAPS[(setup.mapIndex + round) % MAPS.length]
  const fixed = setup.fixed === 'map' ? map.fixed : setup.fixed
  const enabled = [setup.relay && 'R', fixed.includes('x') && 'X', fixed.includes('y') && 'Y'].filter(Boolean)
  const guides = Object.fromEntries(enabled.map(color => [color, map.guides[color]]))
  return {
    ...map, guides, relay: setup.relay ? map.relay : null, fixed,
    supply: SUPPLY.slice(0, map.pairs - enabled.length),
  }
}
