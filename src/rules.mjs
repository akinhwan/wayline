import { DEFAULT_SETUP, configureMap } from './catalog.mjs'

export const MIN_PATH = 6
export const PLACE_MS = 180_000
export const PROOF_MS = 300_000
export const COLORS = {
  A: ['Coral', '#ff907a'], B: ['Amber', '#ffc075'], C: ['Gold', '#f6df79'],
  D: ['Jade', '#79e7ad'], E: ['Blue', '#91b3ff'], F: ['Lilac', '#c59af7'],
  G: ['Rose', '#f69dce'], R: ['Lime', '#d6f982'], X: ['Glacier', '#8cddec'], Y: ['Ivory', '#f1e7c0'],
}

export const rival = player => 1 - player
export const mapFor = state => state.map
export const adjacent = (a, b, size) =>
  Math.abs(Math.floor(a / size) - Math.floor(b / size)) + Math.abs(a % size - b % size) === 1
export const supplyLeft = (state, color) =>
  2 - state.marks.concat(state.draft).filter(mark => mark.color === color).length
export const quota = state => state.turn === 1 ? 1
  : Math.min(2, state.map.supply.filter(color => state.marks.filter(mark => mark.color === color).length < 2).length)
export const proofColors = state => [...new Set(state.marks.map(mark => mark.color))]
export const endpoints = (state, color) =>
  state.marks.concat(state.partners).filter(mark => mark.color === color)
export const validProof = state =>
  state.phase === 'proof' && proofColors(state).every(color => state.routes[color])

export function roundState(round = 0, scores = [0, 0], starter = null, setup = DEFAULT_SETUP) {
  const map = configureMap(setup, round)
  const marks = Object.entries(map.guides).flatMap(([color, path]) =>
    [path[0], path.at(-1)].map(cell => ({ cell, color, fixed: true })))
  return {
    round, scores, starter, marks, map, setup, turn: 0, active: null, phase: 'ready', deadline: null,
    draft: [], partners: [], trail: [], routes: {}, outcome: null, proofType: null,
  }
}

function point(state, winner, reason) {
  const scores = state.scores.map((score, player) => score + Number(player === winner))
  return {
    ...state, scores, phase: scores[winner] === 2 ? 'matchOver' : 'roundOver',
    outcome: { winner, reason }, deadline: null, draft: [], trail: [],
  }
}

function proof(state, defender, type, now) {
  return { ...state, active: defender, phase: 'proof', deadline: now + PROOF_MS, draft: [], proofType: type }
}

function routeStep(state, cell) {
  const mark = state.marks.concat(state.partners).find(item => item.cell === cell)
  const { trail } = state
  if (!trail.length) {
    if (!mark) throw new Error('Start at a marker, then trace through adjacent squares.')
    if (endpoints(state, mark.color).length !== 2) {
      throw new Error('Place a temporary partner for this marker first.')
    }
    const routes = { ...state.routes }
    delete routes[mark.color]
    return { ...state, routes, trail: [cell] }
  }

  if (cell === trail.at(-1)) return state
  const earlier = trail.indexOf(cell)
  if (earlier !== -1) return { ...state, trail: trail.slice(0, earlier + 1) }
  if (!adjacent(trail.at(-1), cell, state.map.size)) throw new Error('Move one square horizontally or vertically.')
  const { color } = state.marks.concat(state.partners).find(item => item.cell === trail[0])
  const { blocks, relay } = mapFor(state)
  if (blocks.includes(cell)) throw new Error('Routes must go around closed squares.')
  if (cell === relay && color !== 'R') throw new Error('The relay square is reserved for the lime R route.')
  if (Object.values(state.routes).some(path => path.includes(cell))) {
    throw new Error('Routes cannot share a square.')
  }
  if (mark && mark.color !== color) throw new Error('Route around markers of other colors.')
  const path = [...trail, cell]
  if (!mark) return { ...state, trail: path }
  if (path.length < MIN_PATH) throw new Error('Use at least six squares, counting both markers.')
  if (color === 'R' && !path.includes(relay)) throw new Error('Take the lime R route through the relay square.')
  return { ...state, trail: [], routes: { ...state.routes, [color]: path } }
}

export function move(state, action, now = Date.now()) {
  if (state.deadline !== null && now >= state.deadline) {
    return point(state, rival(state.active), state.phase === 'proof' ? 'proofTimeout' : 'placementTimeout')
  }

  const { type, cell, color } = action
  if (type === 'reset') return roundState(0, [0, 0], null, state.setup)
  if (type === 'setup' && state.phase === 'ready' && state.round === 0) {
    return roundState(0, [0, 0], null, action.setup)
  }
  if (type === 'start' && state.phase === 'ready') {
    const starter = state.starter ?? action.player
    return { ...state, starter, active: starter, turn: 1, phase: 'place', deadline: now + PLACE_MS }
  }
  if (type === 'next' && state.phase === 'roundOver') {
    return roundState(state.round + 1, state.scores, rival(state.starter), state.setup)
  }

  if (state.phase === 'place') {
    if (type === 'stage') {
      if (state.draft.length >= quota(state)) throw new Error('Commit or undo your staged markers.')
      if (!state.map.supply.includes(color) || supplyLeft(state, color) < 1 ||
          state.draft.some(mark => mark.color === color)) {
        throw new Error('Choose a different marker from the supply.')
      }
      if (!emptyCell(state, cell)) throw new Error('Choose an open, unoccupied square.')
      return { ...state, draft: [...state.draft, { cell, color, player: state.active }] }
    }
    if (type === 'undo') return { ...state, draft: state.draft.slice(0, -1) }
    if (type === 'commit' && state.draft.length === quota(state)) {
      const next = { ...state, marks: state.marks.concat(state.draft), draft: [] }
      if (state.map.supply.every(key => supplyLeft(next, key) === 0)) return proof(next, state.active, 'final', now)
      return { ...next, active: rival(state.active), turn: state.turn + 1, deadline: now + PLACE_MS }
    }
    if (type === 'challenge' && state.turn > 1 && state.draft.length === 0) {
      return proof(state, rival(state.active), 'challenge', now)
    }
  }

  if (state.phase === 'proof') {
    if (type === 'partner' && proofColors(state).includes(color) && endpoints(state, color).length === 1) {
      if (!emptyCell(state, cell) || state.trail.includes(cell) ||
          Object.values(state.routes).some(path => path.includes(cell))) {
        throw new Error('Place the partner on a free square outside existing routes.')
      }
      return { ...state, partners: [...state.partners, { cell, color }] }
    }
    if (type === 'removePartner' && state.partners.some(mark => mark.cell === cell)) {
      const partner = state.partners.find(mark => mark.cell === cell)
      const routes = { ...state.routes }
      delete routes[partner.color]
      const oldStart = endpoints(state, partner.color).some(mark => mark.cell === state.trail[0])
      return { ...state, routes, trail: oldStart ? [] : state.trail,
        partners: state.partners.filter(mark => mark.cell !== cell) }
    }
    if (type === 'step' && Number.isInteger(cell) && cell >= 0 && cell < state.map.size ** 2) return routeStep(state, cell)
    if (type === 'undo') return { ...state, trail: state.trail.slice(0, -1) }
    if (type === 'clearTrail') return { ...state, trail: [] }
    if (type === 'submit' && validProof(state)) return point(state, state.active, 'proved')
    if (type === 'concede') return point(state, rival(state.active), 'conceded')
  }
  return state
}

function emptyCell(state, cell) {
  const map = mapFor(state)
  return Number.isInteger(cell) && cell >= 0 && cell < map.size ** 2 &&
    cell !== map.relay && !map.blocks.includes(cell) &&
    !state.marks.concat(state.draft, state.partners).some(mark => mark.cell === cell)
}
