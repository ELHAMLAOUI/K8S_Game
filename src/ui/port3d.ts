import {
  BoxGeometry, CanvasTexture, Color, ColorManagement, CylinderGeometry, DirectionalLight, EdgesGeometry, ExtrudeGeometry, Fog, Group, HemisphereLight,
  LinearSRGBColorSpace, LineBasicMaterial, LineSegments, type Material, Mesh, MeshBasicMaterial, MeshLambertMaterial, type Object3D, PCFShadowMap, PerspectiveCamera,
  PlaneGeometry, Raycaster, Scene, Shape, ShapeGeometry, SphereGeometry, Sprite, SpriteMaterial, Vector2, Vector3, WebGLRenderer,
} from 'three'
import type { PortState, Tone } from '../game/visite'

/** Le port en 3D. Ce module ne fait que montrer un état : aucune règle de Kubernetes ici. Chargé à la demande. */
export type PortView = 'place' | 'net' | 'dep'
export type Target = { t: 'cluster' | 'quay' | 'tower' } | { t: 'node' | 'pod' | 'box' | 'svc' | 'dep'; name: string } | { t: 'rs'; name: string; app: string; version: string }
export interface Port { update(s: PortState): void; look(view: PortView, sel: Target): void; zoom(k: number): void; dispose(): void }

type PodState = PortState['pods'][number]
interface Ship { g: Group; up: boolean; x: number; y: number; z: number; tilt: number }
interface Crate { p: PodState; m: Mesh<BoxGeometry, Material[]>; edge: LineSegments; band: Group; inner: Group; beam: Mesh<CylinderGeometry, MeshBasicMaterial>; dot: Mesh; landed: boolean; key: string; look: number; lag: number }
interface Board { m: Mesh<BoxGeometry, Material[]>; key: string }

const DECK = 2.2, BAY = 2.45, TOP = 15.5, HIGH = 10.6
const shipX = (i: number) => -21 + 14 * i, boardX = (i: number) => -14 + 14 * i
const TONES: Record<Tone, [string, string, string]> = { ok: ['#167048', '#136440', '#fff'], wait: ['#ffe9cc', '#f6d9ae', '#6b3600'], bad: ['#b02a1e', '#9d2419', '#fff'], end: ['#5b4a50', '#504147', '#fff'] }
const SET_COLORS: Record<string, string> = { '1.0': '#ffd45e', '1.1': '#6fd8ff', '9.9': '#ff9ecb' }
const setColor = (version: string) => SET_COLORS[version] ?? '#ffffff'
const LAMPS = ['#ffd45e', '#ff9ecb', '#8fe3ff']
const FONT = '"Barlow Condensed","Arial Narrow",sans-serif'
const bay = (slot: number, places: number) => -4.1 + BAY * (slot + (places - 1) / 2)

export async function createPort(canvas: HTMLCanvasElement, pick: (s: Target) => void): Promise<Port> {
  // Les étiquettes sont dessinées une fois : la police doit être prête avant.
  await Promise.race([Promise.all([document.fonts.load(`700 40px ${FONT}`), document.fonts.load(`600 40px ${FONT}`)]), new Promise(r => setTimeout(r, 2500))])
  // Couleurs telles qu'écrites, comme dans le reste du jeu.
  ColorManagement.enabled = false
  const gl = new WebGLRenderer({ canvas, antialias: true })
  gl.outputColorSpace = LinearSRGBColorSpace
  gl.setPixelRatio(Math.min(devicePixelRatio, 2))
  gl.shadowMap.enabled = true
  gl.shadowMap.type = PCFShadowMap
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches
  const scene = new Scene(), camera = new PerspectiveCamera(38, 1, .5, 400), fog = new Fog(0, 70, 190)
  scene.fog = fog
  const sky = new HemisphereLight(0xffffff, 0x5b7f8f, 2), sun = new DirectionalLight(0xfff1d0, 1.9)
  sun.position.set(-26, 38, 24)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -.0006
  Object.assign(sun.shadow.camera, { left: -46, right: 46, top: 36, bottom: -36, near: 5, far: 110 })
  scene.add(sky, sun)

  // Sans carte graphique, ou si elle peine : pas d'ombres, moins de points et des images espacées, pour ne pas accaparer la machine.
  let light = false, slow = 0, drawn = 0
  const lighten = () => { light = true; sun.castShadow = false; gl.setPixelRatio(1); resize() }

  const targets = new Map<Object3D, () => Target>()
  const mat = (color: string, flatShading = false) => new MeshLambertMaterial({ color, flatShading })
  const place = <T extends Mesh>(m: T, x: number, y: number, z: number, parent: Object3D = scene) => { m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m }
  const box = (w: number, h: number, d: number, m: Material, x = 0, y = 0, z = 0, parent?: Object3D) => place(new Mesh(new BoxGeometry(w, h, d), m), x, y, z, parent)
  const tube = (a: number, b: number, h: number, m: Material, y: number, parent: Object3D) => place(new Mesh(new CylinderGeometry(a, b, h, 20), m), 0, y, 0, parent)
  const paint = (w: number, h: number, f: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    f(c.getContext('2d')!)
    const x = new CanvasTexture(c)
    x.anisotropy = 4
    return x
  }
  const label = (text: string, size = 2, bg = '#fff', ink = '#10242e') => {
    const map = paint(512, 128, g => {
      g.font = `700 76px ${FONT}`
      const l = Math.min(504, g.measureText(text).width + 56)
      g.fillStyle = bg
      g.beginPath(); g.roundRect((512 - l) / 2, 8, l, 112, 26); g.fill()
      g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.fillText(text, 256, 68, 472)
    })
    const s = new Sprite(new SpriteMaterial({ map, depthTest: false, fog: false }))
    s.scale.set(size * 4, size, 1)
    s.renderOrder = 5
    return s
  }
  const drop = (o: Object3D) => {
    o.removeFromParent()
    o.traverse(x => {
      targets.delete(x)
      const m = x as Partial<Mesh>
      m.geometry?.dispose()
      for (const k of m.material ? [m.material].flat() : []) { (k as MeshBasicMaterial).map?.dispose(); k.dispose() }
    })
  }

  // --- Décor -----------------------------------------------------------------------
  const sea = new Mesh(new PlaneGeometry(420, 300, 70, 50), mat('#0f6284', true))
  sea.rotation.x = -Math.PI / 2
  sea.position.z = 40
  sea.receiveShadow = true
  scene.add(sea)
  const wave = sea.geometry.attributes.position!, rest = Float32Array.from(wave.array)
  const dark = mat('#24424f'), white = mat('#f6f1e4'), orange = mat('#e4572e')
  targets.set(box(150, 4, 40, mat('#d9c9a3'), 0, -.7, -30), () => ({ t: 'quay' }))
  box(150, .5, .8, dark, 0, 1.5, -10.4)
  for (let x = -34; x <= 34; x += 4) box(.7, 1, .7, dark, x, 1.9, -11.2)
  const zone = new Mesh(new PlaneGeometry(26, 6), new MeshLambertMaterial({ map: paint(832, 192, g => { g.fillStyle = '#e8dcbc'; g.fillRect(0, 0, 832, 192); g.strokeStyle = '#e4572e'; g.lineWidth = 12; g.setLineDash([44, 26]); g.strokeRect(14, 14, 804, 164) }) }))
  zone.rotation.x = -Math.PI / 2
  zone.position.set(0, 1.33, -14.4)
  zone.receiveShadow = true
  scene.add(zone)
  targets.set(zone, () => ({ t: 'quay' }))
  const pending = label('Pending', 1.7, '#ffe9cc', '#6b3600')
  pending.position.set(-16.6, 2.8, -14.4)
  scene.add(pending)
  for (const [x, w, h, c] of [[-46, 18, 8, '#c98d4c'], [-8, 16, 7, '#e0a95b'], [11, 14, 9, '#c98d4c'], [30, 18, 7, '#e0a95b'], [52, 16, 10, '#c98d4c']] as const) {
    box(w, h, 10, mat(c), x, h / 2 + 1.3, -36)
    const roof = new Mesh(new CylinderGeometry(5.4, 5.4, w + .6, 3, 1), mat('#8d4a2f'))
    roof.rotation.set(Math.PI / 2, 0, Math.PI / 2)
    roof.scale.set(.45, 1, 1.1)
    place(roof, x, h + 2.4, -36)
  }
  const tower = new Group()
  tower.position.set(-27, 1.3, -22)
  scene.add(tower)
  targets.set(tower, () => ({ t: 'tower' }))
  tube(1.7, 2.5, 13, white, 6.5, tower); tube(4, 3, 3, mat('#0b4f6c'), 14.4, tower); tube(4.3, 4.3, .7, orange, 16.2, tower); tube(.12, .12, 4, dark, 18.4, tower)
  const towerName = label('control plane', 2)
  towerName.position.set(0, 9.5, 2.4)
  tower.add(towerName)

  const crane = new Group()
  scene.add(crane)
  for (const x of [-4, 4]) { for (const z of [-11.8, -17.4]) box(.7, TOP, .7, white, x, TOP / 2 + 1, z, crane); box(.6, .6, 6, white, x, 8, -14.6, crane) }
  for (const z of [-11.8, -17.4]) box(8.6, .8, .8, white, 0, TOP + .6, z, crane)
  for (const x of [-1, 1]) box(.55, .8, 31, orange, x, TOP + 1.4, -7, crane)
  box(3.4, 2, 3, dark, 0, TOP + 2.4, -20, crane)
  const cart = box(3, .8, 2.2, dark, 0, TOP + .5, -14, crane), rope = box(.14, 1, .14, dark, 0, TOP, -14, crane), hook = box(3.4, .35, 1.2, dark, 0, TOP - 2, -14, crane)
  crane.position.x = 14

  // --- Objets du cluster -------------------------------------------------------------
  const ships = new Map<string, Ship>(), crates = new Map<string, Crate>(), lamps = new Map<string, { g: Group; lamp: MeshBasicMaterial; color: string }>(), boards = new Map<string, Board>()
  const net = new Group(), plans = new Group()
  scene.add(net, plans)
  const rod = new CylinderGeometry(1, 1, 1, 8), ball = new SphereGeometry(.42, 12, 10), UP = new Vector3(0, 1, 0)
  let state: PortState = { nodes: [], pods: [], services: [], boards: [] }, view: PortView = 'place', sel: Target = { t: 'cluster' }, first = true

  const outline = (k = 1) => { const s = new Shape(), w = 3.7 * k; s.moveTo(-w, 8.4); s.lineTo(w, 8.4); s.lineTo(w, -4.6); s.quadraticCurveTo(w * .92, -8.2, 0, -10.6); s.quadraticCurveTo(-w * .92, -8.2, -w, -4.6); s.lineTo(-w, 8.4); return s }
  function addShip(name: string, places: number, i: number) {
    const g = new Group(), x = shipX(i)
    const shape = new ExtrudeGeometry(outline(), { depth: 3.4, bevelEnabled: false, curveSegments: 10 }), a = shape.attributes.position!
    for (let k = 0; k < a.count; k++) if (a.getZ(k) < .01) { a.setX(k, a.getX(k) * .74); a.setY(k, a.getY(k) * .9) } // la coque se resserre vers l'eau
    shape.rotateX(-Math.PI / 2)
    shape.computeVertexNormals()
    place(new Mesh(shape, mat('#e4572e')), 0, -1.2, 0, g)
    const deck = place(new Mesh(new ShapeGeometry(outline(.93), 10), mat('#9c3a1c')), 0, DECK + .02, 0, g)
    deck.rotation.x = -Math.PI / 2
    deck.castShadow = false
    for (let k = 0; k < Math.min(places, 4); k++) {
      const slot = new Mesh(new PlaneGeometry(5.3, 2.3), new MeshBasicMaterial({ transparent: true, map: paint(256, 128, c => { c.strokeStyle = '#ffd45e'; c.lineWidth = 7; c.setLineDash([22, 14]); c.strokeRect(8, 8, 240, 112) }) }))
      slot.rotation.x = -Math.PI / 2
      slot.position.set(0, DECK + .05, bay(k, 1))
      g.add(slot)
    }
    box(5.4, 2.6, 1.9, mat('#f6f1e4'), 0, DECK + 1.3, -6.9, g); box(4.4, 1.5, 1.5, mat('#f6f1e4'), 0, DECK + 3.3, -6.9, g); box(4.5, .55, 1.56, mat('#24424f'), 0, DECK + 3.5, -6.9, g)
    place(new Mesh(new CylinderGeometry(.5, .6, 1.8, 14), mat('#0b4f6c')), 1.2, DECK + 4.8, -7, g)
    const tag = label(name, 1.9)
    tag.position.set(0, 2.1, 11.4)
    g.add(tag)
    scene.add(g)
    targets.set(g, () => ({ t: 'node', name }))
    ships.set(name, { g, up: true, x, y: 0, z: first || calm ? 0 : 60, tilt: 0 })
  }

  function skin(c: Crate) {
    const { p } = c, [a, b, ink] = TONES[shown(c)], status = !c.landed && p.node && p.tone !== 'end' ? 'Creating' : p.status
    const face = (h: number) => paint(512, h, g => {
      g.fillStyle = a; g.fillRect(0, 0, 512, h)
      g.fillStyle = b; for (let x = 0; x < 512; x += 32) g.fillRect(x, 0, 12, h)
      g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.font = `700 96px ${FONT}`; g.fillText(p.app, 256, h / 2 - 28, 490)
      g.font = `600 46px ${FONT}`; g.fillText(status + (view === 'dep' ? `  ${p.version}` : ''), 256, h / 2 + 52, 490)
    })
    for (const m of c.m.material) { (m as MeshLambertMaterial).map?.dispose(); m.dispose() }
    const plain = () => mat(a), top = new MeshLambertMaterial({ map: face(224 * Math.min(p.places, 2)) }), side = () => new MeshLambertMaterial({ map: face(224) })
    c.m.material = [plain(), plain(), top, plain(), side(), side()]
    c.look = -1
  }
  /** Une caisse n'est montrée en service qu'une fois posée sur le navire. */
  const shown = (c: Crate): Tone => c.landed || c.p.tone === 'end' ? c.p.tone : 'wait'
  function addCrate(p: PodState) {
    const L = BAY * p.places - .3
    const m = place(new Mesh(new BoxGeometry(5, 2.2, L), [] as Material[]), -9.6, 2.42, -14.4)
    const edge = new LineSegments(new EdgesGeometry(m.geometry), new LineBasicMaterial({ color: '#ffd45e' }))
    edge.scale.setScalar(1.015)
    const band = new Group(), stripe = new MeshBasicMaterial({ color: setColor(p.version) })
    for (const y of [-.86, .92]) for (const [w, d, x, z] of [[5.3, .16, 0, L / 2 + .06], [5.3, .16, 0, -L / 2 - .06], [.16, L + .2, 2.56, 0], [.16, L + .2, -2.56, 0]] as const) {
      const s = new Mesh(new BoxGeometry(w, y > 0 ? .4 : .28, d), stripe)
      s.position.set(x, y, z)
      band.add(s)
    }
    const inner = new Group()
    const name = new MeshLambertMaterial({ map: paint(384, 224, g => { g.fillStyle = '#0b4f6c'; g.fillRect(0, 0, 384, 224); g.strokeStyle = '#ffffff66'; g.lineWidth = 8; g.strokeRect(10, 10, 364, 204); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 70px ${FONT}`; g.fillText(p.image, 192, 112, 344) }) }), plain = mat('#0b4f6c')
    const core = new Mesh(new BoxGeometry(3, 1.35, 1.35), [plain, plain, name, plain, name, name])
    core.position.y = -.35
    inner.add(core)
    m.add(edge, band, inner)
    const beam = new Mesh(rod, new MeshBasicMaterial({ transparent: true })), dot = new Mesh(ball, new MeshBasicMaterial({ color: '#ffffff' }))
    scene.add(beam, dot)
    const c: Crate = { p, m, edge, band, inner, beam, dot, landed: false, key: '', look: -1, lag: Math.random() }
    targets.set(m, () => ({ t: 'pod', name: p.name }))
    targets.set(inner, () => ({ t: 'box', name: p.name }))
    crates.set(p.name, c)
    if (first && p.node) land(c)
  }
  function land(c: Crate) {
    const ship = ships.get(c.p.node!)!, z = berth(c)
    c.landed = true
    ship.g.add(c.m)
    c.m.position.set(0, DECK + 1.12, z)
  }
  /** Position d'une caisse sur le pont : après celles qui la précèdent. */
  function berth(c: Crate) {
    let slot = 0
    for (const o of crates.values()) { if (o === c) break; if (o.landed && o.p.node === c.p.node) slot += o.p.places }
    if (!c.landed) { slot = 0; for (const o of crates.values()) if (o.landed && o.p.node === c.p.node) slot += o.p.places }
    return bay(slot, c.p.places)
  }
  function removeCrate(c: Crate) {
    crates.delete(c.p.name)
    if (job?.c === c) job = null
    c.beam.removeFromParent(); c.beam.material.dispose() // la géométrie est commune à tous les rayons
    c.dot.removeFromParent(); (c.dot.material as Material).dispose()
    drop(c.m)
  }
  function addLamp(name: string, i: number) {
    const g = new Group(), color = LAMPS[i % LAMPS.length]!, lamp = new MeshBasicMaterial({ color })
    g.position.set(boardX(i), 0, 22)
    tube(2.6, 3.4, 1.6, mat('#8b8f94', true), .3, g); tube(1, 1.6, 6, white, 4, g); tube(1.36, 1.46, 1.1, mat(color), 3, g); tube(1.16, 1.26, 1.1, mat(color), 5.2, g)
    tube(.95, .95, 1.3, lamp, 7.7, g); tube(.1, 1.35, 1, orange, 8.9, g)
    const l = label(`Service ${name}`, 1.7, color)
    l.position.set(0, -.4, 4.2)
    g.add(l)
    net.add(g)
    targets.set(g, () => ({ t: 'svc', name }))
    lamps.set(name, { g, lamp, color })
  }
  function drawBoard(d: PortState['boards'][number], i: number) {
    let b = boards.get(d.name)
    if (!b) {
      const g = new Group()
      g.position.set(boardX(i), 1.3, -20)
      for (const x of [-4, 4]) box(.5, 6, .5, dark, x, 3, -.4, g)
      const m = box(12, 7, .5, dark, 0, 8.6, 0, g) as unknown as Board['m']
      m.material = [dark, dark, dark, dark, new MeshBasicMaterial(), dark]
      plans.add(g)
      targets.set(g, () => ({ t: 'dep', name: d.name }))
      boards.set(d.name, b = { m, key: '' })
    }
    b.m.parent!.position.x = boardX(i)
    const key = JSON.stringify(d)
    if (b.key === key) return
    b.key = key
    const face = b.m.material[4] as MeshBasicMaterial
    face.map?.dispose()
    face.map = paint(768, 448, g => {
      g.fillStyle = '#fff'; g.fillRect(0, 0, 768, 448)
      g.fillStyle = '#0b4f6c'; g.fillRect(0, 0, 768, 120)
      g.textBaseline = 'middle'
      g.fillStyle = '#fff'; g.font = `700 88px ${FONT}`; g.fillText(d.name, 32, 64, 704)
      g.fillStyle = '#10242e'; g.font = `600 70px ${FONT}`; g.fillText(d.lines.join('   '), 32, 176, 704)
      d.sets.slice(-3).forEach((s, k) => {
        const y = 256 + k * 70
        g.fillStyle = setColor(s.version); g.fillRect(32, y - 25, 50, 50)
        g.strokeStyle = '#10242e'; g.lineWidth = 3; g.strokeRect(32, y - 25, 50, 50)
        g.fillStyle = '#10242e'; g.font = `600 56px ${FONT}`; g.fillText(s.text, 104, y + 3, 630)
      })
    })
    face.needsUpdate = true
  }

  // --- Grue : une caisse à la fois, plus vite si d'autres attendent --------------------
  let job: { c: Crate; at: number; from: Vector3; x: number } | null = null
  const queue = () => [...crates.values()].filter(c => !c.landed && c.p.node)
  const smooth = (at: number, a: number, b: number) => { const k = Math.min(1, Math.max(0, (at - a) / (b - a))); return k * k * (3 - 2 * k) }
  function carry(dt: number) {
    const all = queue()
    if (!job && all[0]) job = { c: all[0], at: 0, from: all[0].m.position.clone(), x: crane.position.x }
    if (!job) { const home = view === 'dep' ? boardX(boards.size) + 1 : 14; crane.position.x += (home - crane.position.x) * (calm ? 1 : 1 - Math.exp(-dt * 1.2)); return }
    const { c, from, x } = job, ship = ships.get(c.p.node!)!, m = c.m.position
    job.at = calm ? 1 : Math.min(1, job.at + dt / 1.9 * all.length)
    const go = smooth(job.at, .42, .78), z = berth(c)
    m.set(from.x + (ship.x - from.x) * go, from.y + (HIGH - from.y) * smooth(job.at, .2, .42) + (DECK + 1.12 - HIGH) * smooth(job.at, .78, 1), from.z + (z - from.z) * go)
    crane.position.x = job.at < .2 ? x + (from.x - x) * smooth(job.at, 0, .2) : m.x
    if (job.at === 1) { land(c); job = null; repaint() }
  }

  function repaint() {
    for (const c of crates.values()) {
      const key = [shown(c), c.p.status, c.landed, view === 'dep'].join()
      if (c.key !== key) { c.key = key; skin(c) }
    }
  }
  function update(s: PortState) {
    state = s
    s.nodes.forEach((n, i) => { if (!ships.has(n.name)) addShip(n.name, n.places, i); ships.get(n.name)!.up = n.up })
    for (const c of [...crates.values()]) if (!s.pods.some(p => p.name === c.p.name)) removeCrate(c)
    for (const p of s.pods) { const c = crates.get(p.name); if (c) c.p = p; else addCrate(p) }
    s.services.forEach((v, i) => { if (!lamps.has(v.name)) addLamp(v.name, i); const l = lamps.get(v.name)!; l.lamp.color.set(v.targets.length ? l.color : '#5b4a50') })
    for (const [name, b] of boards) if (!s.boards.some(d => d.name === name)) { drop(b.m.parent!); boards.delete(name) }
    s.boards.forEach(drawBoard)
    let x = -9.6
    for (const c of crates.values()) if (!c.landed && !c.p.node) { c.m.position.set(x, 2.42, c.p.places > 1 ? -15.4 : -14.4); x += 6.2 }
    repaint()
    first = false
  }

  // --- Caméra --------------------------------------------------------------------------
  const now = { x: 0, y: 3, z: -3, r: 90, a: .8, b: .95 }, want = { ...now }
  const fit = () => Math.max(1, 1.5 / camera.aspect)
  function aim() {
    const set = (x: number, y: number, z: number, r: number, a: number, b: number) => { Object.assign(want, { x, y, z, r, a, b }) }
    const wide = fit(), near = Math.sqrt(wide), at = (l: { name: string }[], name: string) => Math.max(0, l.findIndex(o => o.name === name))
    if (sel.t === 'cluster') {
      if (view === 'net') set(0, 0, 8, 64 * wide, .1, .82)
      else if (view === 'dep') set(state.boards.length > 3 ? 6 : -1, 3, -7, (state.boards.length > 3 ? 70 : 60) * wide, .06, 1.05)
      else set(state.nodes.length > 3 ? 0 : -5, 3, -9, (state.nodes.length > 3 ? 64 : 58) * wide, .22, 1)
    } else if (sel.t === 'quay') set(-7, 2.5, -13, 30 * near, -.12, .85)
    else if (sel.t === 'tower') set(-20, 8, -18, 46 * near, .35, 1.2)
    else if (sel.t === 'node') set(shipX(at(state.nodes, sel.name)), 2.4, 1, 30 * near, .62, 1)
    else if (sel.t === 'svc') set(-8 + 8 * at(state.services, sel.name), 0, 11, 52 * wide, .12, .8)
    else if (sel.t === 'dep' || sel.t === 'rs') set(-9 + 9 * at(state.boards, sel.t === 'rs' ? sel.app : sel.name), 2.5, -8, 52 * wide, .05, 1.05)
    else if ('name' in sel) {
      const v = crates.get(sel.name)?.m.getWorldPosition(new Vector3()), inside = sel.t === 'box'
      if (v) set(v.x, v.y, v.z, (inside ? 9.5 : 16) * near, inside ? .3 : .5, inside ? .72 : .85)
    }
  }
  const turn = (a: number, b: number) => { want.a += a; want.b = Math.max(.25, Math.min(1.42, want.b + b)) }
  const zoom = (k: number) => { want.r = Math.max(7, Math.min(120 * fit(), want.r * k)) }

  const fingers = new Map<number, [number, number]>()
  let moved = 0, gap = 0
  const ray = new Raycaster()
  function hit(e: PointerEvent): Target | null {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), camera)
    const open = sel.t === 'box' ? crates.get(sel.name)?.m : undefined
    for (const { object } of ray.intersectObjects(scene.children, true)) {
      if (object === sea || object === open || object instanceof LineSegments) continue
      let visible = true, found: Target | null = null
      for (let o: Object3D | null = object; o; o = o.parent) { visible &&= o.visible; found ??= targets.get(o)?.() ?? null }
      if (visible) return found
    }
    return null
  }
  const down = (e: PointerEvent) => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 1) moved = 0; gap = 0 }
  const move = (e: PointerEvent) => {
    const from = fingers.get(e.pointerId)
    if (!from) return
    const dx = e.clientX - from[0], dy = e.clientY - from[1]
    fingers.set(e.pointerId, [e.clientX, e.clientY])
    moved += Math.abs(dx) + Math.abs(dy)
    if (fingers.size === 2) {
      const [p, q] = [...fingers.values()], d = Math.hypot(p![0] - q![0], p![1] - q![1])
      if (gap) zoom(gap / d)
      gap = d
      moved = 99
    } else turn(-dx * .006, -dy * .005)
  }
  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId) || e.type !== 'pointerup' || moved > 8) return
    const s = hit(e)
    // Toucher une deuxième fois le même pod l'ouvre.
    if (s) pick(s.t === 'pod' && sel.t === 'pod' && sel.name === s.name ? { t: 'box', name: s.name } : s)
  }
  const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(e.deltaY * .0012)) }
  const key = (e: KeyboardEvent) => {
    const k = ({ ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, -.1], ArrowDown: [0, .1] } as Record<string, [number, number]>)[e.key]
    if (k) { turn(...k); e.preventDefault() } else if (e.key === '+') zoom(.85); else if (e.key === '-') zoom(1.18)
  }
  canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('wheel', wheel, { passive: false }); canvas.addEventListener('keydown', key)

  // --- Thème, taille, animation ----------------------------------------------------------
  const scheme = matchMedia('(prefers-color-scheme:dark)')
  function theme() {
    const bg = getComputedStyle(document.body).backgroundColor, forced = document.documentElement.dataset.theme, night = forced ? forced === 'dark' : scheme.matches
    scene.background = new Color(bg)
    fog.color.set(bg)
    sea.material.color.set(night ? '#0a3a50' : '#0f6284')
    sky.intensity = night ? 1.57 : 2.07
    sun.intensity = night ? 1.32 : 1.88
    sun.color.set(night ? '#cfd8ff' : '#fff1d0')
  }
  scheme.addEventListener('change', theme)
  theme()
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement!
    if (!w || !h) return
    gl.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    aim()
  }
  const size = new ResizeObserver(resize)
  const info = gl.getContext().getExtension('WEBGL_debug_renderer_info')
  if (info && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL)))) lighten()
  size.observe(canvas.parentElement!)

  const faded = (c: Crate) => sel.t === 'svc' || sel.t === 'dep' ? c.p.app !== sel.name : sel.t === 'rs' ? c.p.app !== sel.app || c.p.version !== sel.version : false
  const from = new Vector3(), to = new Vector3()
  let last = performance.now(), loop = 0
  function frame(ms: number) {
    loop = requestAnimationFrame(frame)
    if (light && ms - drawn < 95) return
    drawn = ms
    const real = Math.max(0, (ms - last) / 1000), dt = Math.min(light ? .15 : .05, real), s = ms / 1000, ease = (k: number) => calm ? 1 : 1 - Math.exp(-dt * k)
    last = ms
    // Une seconde d'images à moins de 20 par seconde ; une longue pause est un onglet masqué, pas une lenteur.
    if (!light && real < 1) { slow = real > .05 ? slow + real : Math.max(0, slow - real); if (slow > 1) lighten() }
    for (const q of Object.keys(now) as (keyof typeof now)[]) now[q] += (want[q] - now[q]) * ease(4.2)
    camera.position.set(now.x + now.r * Math.sin(now.b) * Math.sin(now.a), Math.max(1.4, now.y + now.r * Math.cos(now.b)), now.z + now.r * Math.sin(now.b) * Math.cos(now.a))
    camera.lookAt(now.x, now.y, now.z)
    if (!calm) { for (let i = 0; i < wave.count; i++) wave.setZ(i, Math.sin(rest[i * 3]! * .32 + s * .9) * .16 + Math.cos(rest[i * 3 + 1]! * .41 + s * .7) * .16); wave.needsUpdate = true }
    let i = 0
    for (const n of ships.values()) {
      n.y += ((n.up ? 0 : -3.1) - n.y) * ease(n.up ? 1.8 : .55)
      n.tilt += ((n.up ? 0 : .3) - n.tilt) * ease(n.up ? 1.8 : .55)
      n.z -= n.z * ease(2)
      n.g.position.set(n.x, n.y + (calm ? 0 : Math.sin(s * .9 + i * 1.7) * .07), n.z)
      n.g.rotation.set(n.tilt * .5, 0, n.tilt + (calm ? 0 : Math.sin(s * .7 + i++) * .008))
    }
    carry(Math.min(.25, real))
    net.visible = view === 'net'
    plans.visible = view === 'dep'
    for (const c of crates.values()) {
      if (c.landed) c.m.position.z += (berth(c) - c.m.position.z) * ease(6)
      const open = sel.t === 'box' && sel.name === c.p.name, look = open ? 1 : faded(c) ? 2 : 0
      c.edge.visible = open || (sel.t === 'pod' && sel.name === c.p.name)
      c.band.visible = view === 'dep' && !look
      if (c.look !== look) {
        c.look = look
        c.inner.visible = open
        for (const m of c.m.material) { m.transparent = look > 0; m.opacity = [1, .16, .5][look]!; m.depthWrite = !open; m.needsUpdate = true }
      }
      const svc = view === 'net' && c.landed ? state.services.find(v => v.targets.includes(c.p.name)) : undefined, lamp = svc && lamps.get(svc.name)
      c.beam.visible = !!lamp
      c.dot.visible = !!lamp && !calm && !look
      if (!lamp) continue
      from.set(lamp.g.position.x, 7.7, 22)
      c.m.getWorldPosition(to).y += 1.1
      const L = from.distanceTo(to), w = look ? .05 : .15
      c.dot.position.lerpVectors(from, to, (s * .45 + c.lag) % 1)
      c.beam.position.lerpVectors(from, to, .5)
      c.beam.quaternion.setFromUnitVectors(UP, to.sub(from).normalize())
      c.beam.scale.set(w, L, w)
      c.beam.material.color.set(lamp.color)
      c.beam.material.opacity = look ? .3 : .8
    }
    const load = job && job.at >= .2 ? job.c.m.position : null, y = load ? load.y + 1.3 : TOP - 2.4
    if (load) cart.position.z = load.z
    hook.position.set(0, y, cart.position.z)
    rope.position.set(0, (y + TOP) / 2, cart.position.z)
    rope.scale.y = Math.max(.1, TOP - y)
    gl.render(scene, camera)
  }
  loop = requestAnimationFrame(frame)

  return {
    update, zoom,
    look(v, s) { view = v; sel = s; repaint(); aim() },
    dispose() {
      cancelAnimationFrame(loop)
      size.disconnect()
      scheme.removeEventListener('change', theme)
      canvas.removeEventListener('pointerdown', down); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerup', up); canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('wheel', wheel); canvas.removeEventListener('keydown', key)
      drop(scene)
      rod.dispose(); ball.dispose()
      gl.dispose()
      gl.forceContextLoss()
    },
  }
}
