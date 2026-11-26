import {
  COLORS, MIN_PATH, PLACE_MS, PROOF_MS, mapFor, move, roundState, quota,
  supplyLeft, proofColors, endpoints, validProof,
} from './rules.mjs'
import { MAPS, FIXED_OPTIONS, configureMap } from './catalog.mjs'
import { solveProof } from './solver.mjs'

const $ = id => document.getElementById(id)
const players = ['Player 1', 'Player 2']
const playerColors = ['#d6f982', '#8cddec']
const board = $('board')
const canvas = $('lines')
const dialog = $('dialog')
const columnName = index => String.fromCharCode(65 + index)
const cellName = (cell, size) => `${columnName(cell % size)}${Math.floor(cell / size) + 1}`
const colorName = color => COLORS[color][0]
let game = roundState()
let selected = null
let messageTimer
let gesture
let suppressClick = false
let secondaryKey = ''
let reveal = { status: 'idle' }
let searchTask = null
let cells = []

function resizeBoard(size) {
  if (cells.length === size ** 2) return
  cells = Array.from({ length: size ** 2 }, (_, cell) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.cell = cell
    button.tabIndex = cell === 0 ? 0 : -1
    return button
  })
  $('frame').style.setProperty('--size', size)
  $('column-labels').innerHTML = Array.from({ length: size }, (_, index) => `<span>${columnName(index)}</span>`).join('')
  $('row-labels').innerHTML = Array.from({ length: size }, (_, index) => `<span>${index + 1}</span>`).join('')
  board.setAttribute('aria-label', `${size} by ${size} routing grid`)
  board.replaceChildren(...cells)
}

const chips = new Map(Object.keys(COLORS).map(color => {
  const chip = document.createElement('button')
  chip.type = 'button'
  chip.className = 'chip'
  chip.style.setProperty('--piece', COLORS[color][1])
  chip.innerHTML = `<span class="swatch" aria-hidden="true">${color}</span><span class="chip-count" aria-hidden="true"></span>`
  chip.addEventListener('click', () => chooseColor(color))
  $('tray').append(chip)
  return [color, chip]
}))

function say(message = '', error = false) {
  clearTimeout(messageTimer)
  $('status').textContent = message
  $('status').classList.toggle('error', error)
  if (message) messageTimer = setTimeout(say, error ? 4500 : 3200)
}

function dispatch(type, data = {}, quiet = false) {
  const previous = game
  try {
    game = move(game, { type, ...data })
  } catch (error) {
    if (!quiet) say(error.message, true)
    return false
  }
  if (game === previous) return false
  const changedTurn = previous.phase !== game.phase || previous.turn !== game.turn
  if (previous.outcome && previous.outcome !== game.outcome) {
    stopSearch()
    reveal = { status: 'idle' }
  }
  if (changedTurn || ['stage', 'partner', 'undo'].includes(type)) selected = null
  if (changedTurn && dialog.open && dialog.dataset.confirm === 'true') dialog.close()
  if (changedTurn || !quiet) say()
  render()
  if (changedTurn) {
    if (game.outcome) say(`${players[game.outcome.winner]} wins the ${game.phase === 'matchOver' ? 'match' : 'round'}.`)
    else if (game.phase === 'place') say(`${players[game.active]} to place ${quota(game)}.`)
    else if (game.phase === 'proof') say(`${players[game.active]} has five minutes to prove the board.`)
    if (['conceded', 'proofTimeout'].includes(game.outcome?.reason)) findProof()
  }
  return true
}

function chooseColor(color) {
  if (chips.get(color).getAttribute('aria-disabled') === 'true') return
  if (dispatch('tick')) return
  const previous = selected
  selected = null
  if (game.phase === 'proof' && endpoints(game, color).length === 2) {
    if (game.trail.length) dispatch('clearTrail')
    dispatch('step', { cell: endpoints(game, color)[0].cell })
    return
  }
  if (previous !== color) selected = color
  say()
  render()
}

function activateCell(cell) {
  if (game.phase === 'place') {
    if (!selected) {
      say(game.draft.length === quota(game) ? 'Commit your staged markers to finish the turn.' : 'Select a marker from the supply first.', true)
      return
    }
    dispatch('stage', { cell, color: selected })
  } else if (game.phase === 'proof') {
    if (selected) dispatch('partner', { cell, color: selected })
    else dispatch('step', { cell })
  }
}

function renderBoard() {
  const map = mapFor(game)
  const { size } = map
  const solutionShown = reveal.status === 'found' && reveal.visible
  const partners = solutionShown ? reveal.partners : game.partners
  const marks = new Map(game.marks.concat(game.draft, partners).map(mark => [mark.cell, mark]))
  const routeCells = new Map(Object.entries(solutionShown ? reveal.routes : game.routes).flatMap(([color, path]) =>
    path.map(cell => [cell, color])))
  resizeBoard(size)
  board.classList.toggle('is-proof', game.phase === 'proof')
  $('map-name').textContent = map.name
  $('map-size').textContent = `${size} × ${size} GRID`
  $('board-label').innerHTML = `<i aria-hidden="true"></i> ${solutionShown ? 'Revealed proof' : {
    ready: game.marks.length ? 'Route preview' : 'Empty board', place: 'Placement', proof: 'Route proof',
    roundOver: 'Round complete', matchOver: 'Match complete',
  }[game.phase]}`
  $('relay-note').hidden = map.relay === null
  $('relay-legend').hidden = map.relay === null
  $('fixed-legend').hidden = !game.marks.some(mark => mark.fixed)
  $('closed-legend').hidden = map.blocks.length === 0
  $('partner-legend').hidden = partners.length === 0

  for (const [cell, button] of cells.entries()) {
    const mark = marks.get(cell)
    const blocked = map.blocks.includes(cell)
    const relay = cell === map.relay
    const kind = mark?.fixed ? 'fixed' : partners.includes(mark) ? 'partner'
      : game.draft.includes(mark) ? 'draft' : ''
    const origin = game.trail[0] === cell
    const active = (game.phase === 'place' && !mark && !relay && !blocked) || (game.phase === 'proof' && !blocked)
    button.className = [
      'cell', (cell + Math.floor(cell / size)) % 2 ? 'alternate' : '', blocked ? 'is-closed' : '',
      relay ? 'is-relay' : '', mark ? 'has-marker' : '',
    ].filter(Boolean).join(' ')
    const routeColor = routeCells.get(cell)
    const description = blocked ? 'closed square' : relay ? 'lime relay' :
      mark ? `${kind ? kind + ' ' : ''}${colorName(mark.color)} ${mark.color} marker`
        : routeColor ? `${colorName(routeColor)} route`
          : game.trail.includes(cell) ? 'draft route' : 'open square'
    button.setAttribute('aria-label', `${cellName(cell, size)}, ${description}`)
    button.setAttribute('aria-disabled', String(!active))
    const contents = mark
      ? `<span aria-hidden="true" class="marker ${kind}${origin ? ' origin' : ''}" style="--piece:${COLORS[mark.color][1]}">${mark.color}</span>`
      : relay ? '<span class="relay-mark" aria-hidden="true"></span>' : ''
    if (button.dataset.contents !== contents) {
      button.innerHTML = contents
      button.dataset.contents = contents
    }
  }
  paintRoutes()
}

function paintRoutes() {
  const { width, height } = canvas.getBoundingClientRect()
  const scale = window.devicePixelRatio || 1
  const pixelWidth = Math.round(width * scale)
  const pixelHeight = Math.round(height * scale)
  if (!pixelWidth || !pixelHeight) return
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, pixelWidth, pixelHeight)
  const { size, guides } = mapFor(game)
  const w = pixelWidth / size
  const h = pixelHeight / size
  const ready = game.phase === 'ready'
  const lines = Object.entries(ready ? guides : reveal.visible ? reveal.routes : game.routes)
  if (game.trail.length > 1) {
    const start = game.marks.concat(game.partners).find(mark => mark.cell === game.trail[0])
    lines.push([start.color, game.trail, true])
  }
  for (const [color, route, draft] of lines) {
    ctx.beginPath()
    route.forEach((cell, index) => {
      const x = (cell % size + .5) * w
      const y = (Math.floor(cell / size) + .5) * h
      if (index === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = w * (draft ? .16 : .21)
    ctx.setLineDash(draft ? [w * .16, w * .13] : [])
    ctx.strokeStyle = COLORS[color][1]
    ctx.shadowColor = COLORS[color][1] + '77'
    ctx.shadowBlur = w * .22
    ctx.globalAlpha = ready ? .87 : 1
    ctx.stroke()
    ctx.shadowBlur = 0
  }
}

function renderScore() {
  $('round-counter').textContent = `Round ${game.round + 1}/3`
  $('scorecard').innerHTML = players.map((name, index) => {
    const turn = game.deadline !== null && game.active === index
    const won = game.outcome?.winner === index
    const label = turn ? game.phase === 'proof' ? 'Proving' : 'Placing'
      : won ? game.phase === 'matchOver' ? 'Match winner' : 'Round winner'
      : game.phase === 'ready' && game.starter === index ? 'Opens next' : 'Round wins'
    return `<div class="player${turn || won ? ' is-active' : ''}" style="--player:${playerColors[index]}">
      <span class="player-icon" aria-hidden="true">${index === 0 ? '◆' : '■'}</span>
      <div><div class="player-name">${name}</div><div class="player-state">${label}</div></div>
      <span class="player-score" aria-label="${game.scores[index]} round wins">${game.scores[index]}</span>
    </div>`
  }).join('')
}

function renderTray() {
  const isProof = game.phase === 'proof'
  const { supply } = mapFor(game)
  const colors = isProof ? proofColors(game) : supply
  $('tray-section').hidden = !!game.outcome
  $('tray-label').textContent = isProof ? 'Proof routes' : 'Marker supply'
  $('tray-label').toggleAttribute('data-proof', isProof)
  $('tray-count').textContent = isProof ? `${Object.keys(game.routes).length}/${colors.length} routed`
    : `${supply.reduce((total, color) => total + supplyLeft(game, color), 0)} left`
  $('tray-help').textContent = isProof
    ? selected ? `Tap an open square for the temporary ${selected} marker.`
      : 'Add missing partners, then tap or drag between matching markers.'
    : game.phase === 'ready' ? 'Two markers of each color are shared by both players.'
      : selected ? `${colorName(selected)} ${selected} selected. Choose an open square.`
        : 'Select a marker, then choose an open square.'

  for (const [color, chip] of chips) {
    chip.hidden = !colors.includes(color)
    if (chip.hidden) continue
    const remaining = isProof ? 0 : supplyLeft(game, color)
    const unavailable = !isProof && (game.phase !== 'place' || remaining < 1 ||
      game.draft.length >= quota(game) || game.draft.some(mark => mark.color === color))
    const routed = !!game.routes[color]
    const needsPartner = isProof && endpoints(game, color).length === 1
    chip.classList.toggle('selected', selected === color)
    chip.classList.toggle('spent', !isProof && remaining === 0)
    chip.classList.toggle('unavailable', unavailable && game.phase === 'place')
    chip.setAttribute('aria-disabled', String(unavailable))
    chip.setAttribute('aria-pressed', String(selected === color))
    chip.setAttribute('aria-label', `${colorName(color)} ${color}, ${isProof
      ? routed ? 'redraw route' : needsPartner ? 'place temporary partner' : 'start route'
      : `${remaining} remaining`}`)
    const status = chip.querySelector('.chip-count')
    if (isProof) status.textContent = routed ? '✓' : needsPartner ? '+ mate' : 'route'
    else status.innerHTML = `<i class="${remaining >= 1 ? 'available' : ''}"></i><i class="${remaining === 2 ? 'available' : ''}"></i>`
  }
}

function renderPanel() {
  const { phase, turn, active, outcome, draft, trail } = game
  const inProof = phase === 'proof'
  const inPlace = phase === 'place'
  let title, label, hint, action
  const secondary = []
  if (phase === 'ready') {
    label = 'Round setup'
    title = game.starter === null ? 'Who goes first?' : `${players[game.starter]} opens`
    hint = game.starter === null ? 'Toss a coin to pick the opening player.' : 'The opening player places one marker.'
    action = game.starter === null ? 'Toss coin' : 'Start round'
  } else if (inPlace) {
    label = 'Placement'
    title = `${players[active]}’s turn`
    hint = quota(game) === 1 ? 'Place one marker.' : 'Place two markers of different colors.'
    action = `Commit ${draft.length}/${quota(game)}`
    if (draft.length) secondary.push(['undo', 'Undo placement'])
    if (turn > 1 && !draft.length) secondary.push(['challenge', 'Challenge board'])
  } else if (inProof) {
    label = game.proofType === 'final' ? 'Final proof' : 'Challenge'
    title = `${players[active]} must prove it`
    hint = trail.length ? `Tracing a route · ${trail.length} ${trail.length === 1 ? 'square' : 'squares'}`
      : 'Connect every pair, including temporary partners.'
    action = 'Submit proof'
    if (trail.length) {
      secondary.push(['undo', 'Undo last step'], ['clearTrail', 'Cancel current route'])
      const start = game.marks.concat(game.partners).find(mark => mark.cell === trail[0])
      const partner = game.partners.find(mark => mark.color === start.color)
      if (partner) secondary.push([`remove:${partner.cell}`, `Remove ${partner.color} partner`])
    }
    secondary.push(['concede', 'Concede proof'])
  } else {
    label = phase === 'matchOver' ? 'Match complete' : 'Round complete'
    title = `${players[outcome.winner]} wins`
    hint = {
      proved: 'Every pair has a valid route.',
      placementTimeout: 'The other player ran out of placement time.',
      proofTimeout: 'The other player ran out of proof time.',
      conceded: 'The other player conceded the proof.',
    }[outcome.reason]
    action = phase === 'matchOver' ? 'Play again' : 'Next round'
  }

  $('phase-label').textContent = label
  $('turn-label').textContent = inPlace ? `Turn ${turn}` : ''
  $('turn-title').textContent = title
  $('turn-hint').textContent = hint
  $('clock-caption').textContent = inProof ? 'Proof clock' : 'Turn clock'
  $('clock-block').hidden = !!outcome
  $('primary').textContent = action
  $('primary').disabled = (inPlace && draft.length !== quota(game)) || (inProof && !validProof(game))
  $('map-setup').hidden = phase !== 'ready' || game.round !== 0

  const key = JSON.stringify(secondary)
  if (key !== secondaryKey) {
    $('secondary').innerHTML = secondary.map(([id, label]) =>
      `<button class="quiet" type="button" data-action="${id}">${label}</button>`).join('')
    secondaryKey = key
  }
  paintClock()
}

function paintClock() {
  const duration = game.phase === 'proof' ? PROOF_MS : PLACE_MS
  const left = game.deadline === null ? duration : Math.max(0, game.deadline - Date.now())
  const seconds = Math.ceil(left / 1000)
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  if ($('clock').textContent !== time) {
    $('clock').textContent = time
    $('mobile-clock').textContent = time
  }
  $('mobile-clock').hidden = game.deadline === null
  $('time-fill').style.transform = `scaleX(${left / duration})`
  $('clock-block').classList.toggle('urgent', seconds <= 20)
}

function render() {
  renderScore()
  renderBoard()
  renderPanel()
  renderTray()
  renderReveal()
}

function renderReveal() {
  const panel = $('reveal-panel')
  panel.hidden = !game.outcome || game.outcome.reason === 'proved' || !game.marks.length
  if (panel.hidden) return
  const { status, visible, partners } = reveal
  const messages = {
    idle: 'Check whether the committed markers can all be connected.',
    searching: 'Searching the board for a valid proof…',
    found: partners?.length
      ? 'A valid proof exists. Dashed markers are temporary partners.'
      : 'A valid proof exists for this board.',
    impossible: 'Every route combination was checked. This board has no valid proof.',
    stopped: 'Search stopped. The board has not been resolved.',
    error: 'The proof search could not run in this browser.',
  }
  $('reveal-status').textContent = messages[status]
  const button = $('reveal-action')
  button.hidden = status === 'impossible'
  button.textContent = {
    idle: 'Find a proof', searching: 'Stop search', found: visible ? 'Hide proof' : 'Show proof',
    stopped: 'Search again', error: 'Retry search',
  }[status] ?? ''
}

function stopSearch() {
  if (!searchTask) return
  searchTask.worker.terminate()
  URL.revokeObjectURL(searchTask.url)
  searchTask = null
}

function findProof() {
  if (!game.outcome || game.outcome.reason === 'proved' || searchTask) return
  const { size, blocks, relay } = mapFor(game)
  const marks = game.marks
  let url
  try {
    const workerCode = `${solveProof.toString()}\nself.onmessage = ({data}) => self.postMessage(solveProof(data))`
    url = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }))
    const worker = new Worker(url)
    searchTask = { worker, url }
    reveal = { status: 'searching' }
    renderReveal()
    worker.onmessage = ({ data: routes }) => {
      if (searchTask?.worker !== worker) return
      stopSearch()
      if (routes) {
        const partners = proofColors(game).flatMap(color => marks.filter(mark => mark.color === color).length === 1
          ? [{ color, cell: routes[color].at(-1) }] : [])
        reveal = { status: 'found', visible: true, routes, partners }
      } else {
        reveal = { status: 'impossible' }
      }
      renderBoard()
      renderReveal()
    }
    worker.onerror = event => {
      if (searchTask?.worker !== worker) return
      event.preventDefault()
      stopSearch()
      reveal = { status: 'error' }
      renderReveal()
    }
    worker.postMessage({ size, blocks, relay, marks, minLength: MIN_PATH })
  } catch {
    if (searchTask) stopSearch()
    else if (url) URL.revokeObjectURL(url)
    reveal = { status: 'error' }
    renderReveal()
  }
}

function showMapSetup() {
  const mapCards = MAPS.map((map, index) => {
    const tiles = Array.from({ length: map.size ** 2 }, (_, cell) => map.blocks.includes(cell)
      ? '<i class="mini-closed"></i>' : '<i></i>').join('')
    return `<label class="map-choice">
      <input type="radio" name="opening-map" value="${index}" ${game.setup.mapIndex === index ? 'checked' : ''}>
      <span class="mini-map" aria-hidden="true" style="--size:${map.size}">${tiles}</span>
      <span><b>${map.name}</b><small>${map.size} × ${map.size}</small></span>
    </label>`
  }).join('')
  const options = Object.entries(FIXED_OPTIONS).map(([value, label]) =>
    `<option value="${value}" ${game.setup.fixed === value ? 'selected' : ''}>${label}</option>`).join('')

  function readSetup() {
    return {
      mapIndex: Number(dialog.querySelector('[name="opening-map"]:checked').value),
      relay: $('relay-setting').checked, fixed: $('fixed-setting').value,
    }
  }
  openDialog('Maps & rules', `
    <fieldset class="map-library" aria-describedby="map-description">
      <legend>Opening map <span>${MAPS.length} layouts</span></legend>
      <div class="map-gallery">${mapCards}</div>
    </fieldset>
    <p class="map-description" id="map-description"></p>
    <div class="rule-settings">
      <label class="relay-setting">
        <input type="checkbox" id="relay-setting" ${game.setup.relay ? 'checked' : ''}>
        <span><b>Relay</b><small>Add the lime R pair and a square its route must use.</small></span>
      </label>
      <label class="fixed-setting"><b>Fixed X and Y markers</b>
        <select id="fixed-setting">${options}</select>
      </label>
    </div>
    <p class="settings-summary" id="settings-summary"></p>
    <p class="settings-rotation">Later rounds use the next maps in this list.</p>`,
  { label: 'Apply settings', action: () => dispatch('setup', { setup: readSetup() }) })
  const preview = () => {
    const map = configureMap(readSetup())
    $('map-description').textContent = map.description
    const fixed = { none: 'No fixed X or Y pairs', x: 'Fixed X pair', y: 'Fixed Y pair', xy: 'Fixed X and Y pairs' }[map.fixed]
    $('settings-summary').textContent = `${fixed} · ${map.supply.length} playable pairs`
  }
  $('dialog-body').onchange = preview
  preview()
}

function openDialog(title, body, confirmation) {
  $('dialog-title').textContent = title
  $('dialog-body').innerHTML = body
  $('dialog-body').onchange = null
  $('dialog-actions').innerHTML = confirmation
    ? `<button class="quiet" type="button" value="cancel">Cancel</button><button class="primary-button" type="button" value="confirm">${confirmation.label}</button>`
    : '<button class="primary-button" type="button" value="cancel">Got it</button>'
  $('dialog-actions').onclick = event => {
    if (!(event.target instanceof HTMLButtonElement)) return
    dialog.close()
    if (event.target.value === 'confirm') confirmation.action()
  }
  dialog.dataset.confirm = String(!!confirmation)
  dialog.classList.toggle('map-dialog', title === 'Maps & rules')
  dialog.showModal()
}

$('open-rules').addEventListener('click', () => openDialog('How to play', `<ol>
  <li><strong>Take turns placing markers.</strong> A coin toss decides the first opener. Place one marker on the opening turn, then two of different colors on each turn. If the supply has only one color left, place one. You have three minutes to commit a turn.</li>
  <li><strong>Challenge a board you think is impossible.</strong> Before staging markers, you can challenge the other player’s last move. The last placement also triggers a proof.</li>
  <li><strong>Prove it in five minutes.</strong> Add a temporary mate for each lone marker, then tap or drag from each marker to its match. Paths use at least six squares, including both ends. Keep routes separate and go around closed squares. When the relay is on, the lime R path must use it.</li>
  <li><strong>Win two rounds.</strong> A valid proof wins the round. If the defender concedes or either clock runs out, the other player wins the round. Openers alternate after round one.</li>
</ol>`))
$('close-dialog').addEventListener('click', () => dialog.close())
$('map-setup').addEventListener('click', showMapSetup)
$('reveal-action').addEventListener('click', () => {
  if (reveal.status === 'searching') {
    stopSearch()
    reveal = { status: 'stopped' }
  } else if (reveal.status === 'found') {
    reveal.visible = !reveal.visible
    renderBoard()
  } else {
    findProof()
  }
  renderReveal()
})
$('reset').addEventListener('click', () => {
  if (game.phase === 'ready' && game.round === 0) return
  openDialog('Reset match?', '<p>The board and both scores will start over.</p>', {
    label: 'Reset match', action: () => dispatch('reset'),
  })
})
$('primary').addEventListener('click', () => {
  if (game.phase === 'ready') dispatch('start', { player: Math.random() < .5 ? 0 : 1 })
  else dispatch({ place: 'commit', proof: 'submit', roundOver: 'next', matchOver: 'reset' }[game.phase])
})
$('secondary').addEventListener('click', event => {
  const action = event.target.closest('button')?.dataset.action
  if (!action) return
  if (action === 'challenge') {
    openDialog('Challenge this board?', `<p>${players[1 - game.active]} will have five minutes to prove the routes. The proof decides who wins the round.</p>`, {
      label: 'Challenge', action: () => dispatch('challenge'),
    })
  } else if (action === 'concede') {
    openDialog('Concede the proof?', `<p>${players[1 - game.active]} will win the round.</p>`, {
      label: 'Concede', action: () => dispatch('concede'),
    })
  } else if (action.startsWith('remove:')) dispatch('removePartner', { cell: Number(action.slice(7)) })
  else dispatch(action)
})

board.addEventListener('click', event => {
  const button = event.target.closest('.cell')
  if (suppressClick && event.detail) {
    suppressClick = false
    return
  }
  if (button) activateCell(Number(button.dataset.cell))
})
board.addEventListener('focusin', event => {
  const button = event.target.closest('.cell')
  if (!button) return
  board.querySelector('[tabindex="0"]')?.setAttribute('tabindex', '-1')
  button.tabIndex = 0
})
board.addEventListener('keydown', event => {
  const button = event.target.closest('.cell')
  if (!button) return
  const index = Number(button.dataset.cell)
  const { size } = mapFor(game)
  if (event.key === 'Escape' && game.phase === 'proof') {
    if (selected) {
      selected = null
      renderTray()
    } else dispatch('clearTrail')
    return
  }
  if (event.key === 'Delete' && game.phase === 'proof') {
    dispatch('removePartner', { cell: index })
    return
  }
  const steps = {
    ArrowLeft: index % size ? -1 : 0, ArrowRight: index % size < size - 1 ? 1 : 0,
    ArrowUp: index >= size ? -size : 0, ArrowDown: index < size * (size - 1) ? size : 0,
  }
  if (!(event.key in steps)) return
  event.preventDefault()
  cells[index + steps[event.key]].focus()
})
board.addEventListener('pointerdown', event => {
  suppressClick = false
  if (game.phase !== 'proof' || selected || event.button !== 0 || !event.isPrimary) return
  const button = event.target.closest('.cell')
  if (!button) return
  const cell = Number(button.dataset.cell)
  const start = game.marks.concat(game.partners).find(mark => mark.cell === cell)
  const canStart = game.trail.length ? game.trail.at(-1) === cell : start && endpoints(game, start.color).length === 2
  if (canStart) gesture = { id: event.pointerId, start: cell, drawing: false }
})
board.addEventListener('pointermove', event => {
  if (!gesture || event.pointerId !== gesture.id || game.phase !== 'proof') return
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.cell')
  if (!target || !board.contains(target)) return
  const cell = Number(target.dataset.cell)
  if (!gesture.drawing) {
    if (gesture.start === cell) return
    if (!game.trail.length && !dispatch('step', { cell: gesture.start }, true)) return
    if (game.phase !== 'proof') return
    gesture.drawing = true
    board.setPointerCapture(event.pointerId)
  }
  if (!game.trail.length) return
  const tail = game.trail.at(-1)
  const { size } = mapFor(game)
  if (tail === cell) return
  const sameRow = Math.floor(cell / size) === Math.floor(tail / size)
  const sameColumn = cell % size === tail % size
  if (!sameRow && !sameColumn) return
  const step = Math.sign(cell - tail) * (sameRow ? 1 : size)
  for (let point = tail + step; point !== cell + step; point += step) {
    if (!dispatch('step', { cell: point }, point !== cell) || !game.trail.length) break
  }
})
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  window.addEventListener(type, event => {
    if (gesture?.id !== event.pointerId) return
    suppressClick = gesture.drawing
    gesture = null
  })
}

new ResizeObserver(paintRoutes).observe(canvas)
setInterval(() => {
  if (game.deadline !== null && Date.now() >= game.deadline) dispatch('tick')
  else if (game.deadline !== null) paintClock()
}, 180)
render()
