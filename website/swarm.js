// 背景里的光点。每个带 data-form 的章节有一种形状；滚动时，同一批光点从上一种形状飞到下一种。
// 形状画在章节里的 .stage 上，跟着页面一起滚动。没有 WebGL 时，页面照常能读。
{
  const canvas = document.querySelector('canvas.swarm')
  const gl = canvas?.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' })
  const scenes = [...document.querySelectorAll('[data-form]')].map(el => ({ el, stage: el.querySelector('.stage') ?? el, form: el.dataset.form }))
  if (gl && scenes.length) start()

  function start() {
    const COUNT = matchMedia('(max-width: 48rem)').matches ? 7000 : 14000
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    for (const el of document.querySelectorAll('[data-count]')) el.textContent = COUNT.toLocaleString('en')

    // 固定的随机数，每次打开都是同一个样子。
    let s = 20261229
    const rnd = () => { s = Math.imul(s ^ s >>> 15, s | 1); s ^= s + Math.imul(s ^ s >>> 7, s | 61); return ((s ^ s >>> 14) >>> 0) / 4294967296 }
    const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5
    const { PI, sin, cos, sqrt, floor } = Math

    /** 目标地图上的八块：位置和依赖，与“工作方式”页的演示一致。 */
    const NODES = [[-.9, .62], [-.9, 0], [-.9, -.62], [-.3, .31], [-.3, -.62], [.3, .62], [.3, 0], [.9, 0]]
    const EDGES = [[0, 3], [1, 3], [1, 4], [2, 4], [3, 5], [3, 6], [5, 7], [6, 7], [4, 7]]
    const HALF = .19

    // 每个形状返回一个函数：第 i 个点的 [x, y, z, 亮度, 强调色 0~1, 光在线上走的相位（-1 是不走）]
    const FORMS = {
      /** 巢：许多根弯曲的线绕成一圈，光沿着线走。 */
      nest(core) {
        const threads = Array.from({ length: 150 }, () => ({ tilt: gauss() * .5, turn: rnd() * PI * 2, r: .72 + gauss() * .24, lift: gauss() * .16, wave: 2 + floor(rnd() * 3), amp: .03 + rnd() * .09, off: rnd() }))
        const inside = core ? floor(COUNT * .09) : 0
        return i => {
          if (i < inside) { const r = .13 * Math.cbrt(rnd()), a = rnd() * PI * 2, c = rnd() * 2 - 1, q = sqrt(1 - c * c); return [r * q * cos(a), r * c, r * q * sin(a), 1, 1, -1] }
          const t = threads[i % threads.length], u = rnd(), a = u * PI * 2
          const r = t.r + t.amp * sin(a * t.wave + t.turn), y = t.lift + t.tilt * .55 * sin(a + t.turn) + t.amp * cos(a * (t.wave + 1))
          return [r * cos(a) + gauss() * .006, y - .28 * (1 - r) + gauss() * .006, r * sin(a) + gauss() * .006, .6, 0, (u + t.off) % 1]
        }
      },
      /** 一个点：几乎所有光点落进一粒，剩下的绕着它。 */
      dot() {
        return i => {
          if (i % 5) { const r = .075 * Math.cbrt(rnd()), a = rnd() * PI * 2, c = rnd() * 2 - 1, q = sqrt(1 - c * c); return [r * q * cos(a), r * c, r * q * sin(a), .16, 1, -1] }
          const ring = floor(rnd() * 4), u = rnd(), a = u * PI * 2, r = .3 + ring * .2
          return [r * cos(a), gauss() * .003, r * sin(a), .55, 0, (u + ring * .27) % 1]
        }
      },
      /** 地图：八块平板，用线连着。done 块已经填满，working 块是强调色。 */
      map(done = 0, working = []) {
        return i => {
          if (i % 7 === 0) {
            const [a, b] = EDGES[floor(rnd() * EDGES.length)].map(n => NODES[n]), u = rnd(), e = u * u * (3 - 2 * u)
            return [a[0] + HALF + (b[0] - a[0] - 2 * HALF) * u, a[1] + (b[1] - a[1]) * e, gauss() * .004, .34, 0, u]
          }
          const n = i % NODES.length, [x, y] = NODES[n], full = n < done, busy = working.includes(n)
          if (full || busy) { const g = 21, k = floor(rnd() * g * g); return [x + ((k % g) / (g - 1) - .5) * 2 * HALF, y + (floor(k / g) / (g - 1) - .5) * 2 * HALF, busy ? gauss() * .12 : 0, busy ? 1 : .72, busy ? 1 : 0, -1] }
          const side = floor(rnd() * 4), v = (rnd() * 2 - 1) * HALF, w = side % 2 ? HALF : -HALF
          return [x + (side < 2 ? v : w), y + (side < 2 ? w : v), 0, .3, 0, -1]
        }
      },
      /** 分裂：中间一个，周围五个一模一样的分身，光从中间流向它们。 */
      split() {
        const small = FORMS.dot(), at = Array.from({ length: 5 }, (_, n) => [.88 * cos((n + .2) / 5 * PI * 2), .88 * sin((n + .2) / 5 * PI * 2)])
        return i => {
          if (i % 9 === 0) { const [x, z] = at[floor(rnd() * 5)], u = rnd(); return [x * u, .16 * sin(u * PI) + gauss() * .004, z * u, .5, 0, u] }
          const n = i % 6, [x, z] = n === 5 ? [0, 0] : at[n], k = n === 5 ? .42 : .34, [a, b, c, light, accent, u] = small(floor(i / 6))
          return [x + a * k, b * k, z + c * k, light * .9 + .1, accent, u]
        }
      },
      /** 合并：所有小块严丝合缝，成为一个立方体。 */
      cube() {
        const g = Math.round(Math.cbrt(COUNT * 1.02)), h = .56
        return i => { const k = i % (g * g * g), p = [k % g, floor(k / g) % g, floor(k / g / g)].map(v => (v / (g - 1) - .5) * 2 * h), rim = p.filter(v => Math.abs(v) > h - .001).length; return [...p, rim > 1 ? 1 : rim ? .6 : .14, 0, -1] }
      },
      /** 共享记忆：四层水面，各自起伏，中间有线贯穿。 */
      layers() {
        return i => {
          if (i % 11 === 0) { const a = floor(rnd() * 26) / 26 * PI * 2, r = .3 + .5 * ((floor(a * 41) % 7) / 7), u = rnd(); return [r * cos(a), (u - .5) * 1.2, r * sin(a), .8, 1, u] }
          const l = i % 4, r = sqrt(rnd()) * .95, a = rnd() * PI * 2, x = r * cos(a), z = r * sin(a)
          return [x, .6 - l * .4 + .05 * sin(x * 6 + l * 2) * cos(z * 5 - l), z, .62, 0, -1]
        }
      },
      /** 两根柱子：高度就是实测的秒数。 */
      bars() {
        const top = 1.55, high = [top, top * 439 / 1034], total = high[0] + high[1]
        return i => { const b = rnd() * total < high[0] ? 0 : 1, y = rnd() * high[b]; return [(b ? .42 : -.42) + (rnd() - .5) * .4, -.78 + floor(y / .022) * .022, (rnd() - .5) * .4, b ? .95 : .62, b, -1] }
      },
    }
    const make = { nest: () => FORMS.nest(false), core: () => FORMS.nest(true), dot: FORMS.dot, map: () => FORMS.map(), claim: () => FORMS.map(4, [4, 5, 6]), split: FORMS.split, cube: FORMS.cube, layers: FORMS.layers, bars: FORMS.bars }
    // 形状的转动：spin 每秒转多少，yaw 起始角，tilt 俯视角。
    const POSE = { nest: [.1, 0, .5], core: [.1, 0, .5], dot: [.25, 0, .42], map: [0, -.42, .3], claim: [0, .36, .3], split: [.1, 0, .62], cube: [.22, .6, .42], layers: [.12, 0, .3], bars: [0, -.3, .12] }

    const VERT = `
      attribute vec3 a, b; attribute vec3 la, lb; attribute vec4 seed;
      uniform vec2 size, ca, cb, mouse; uniform float sa, sb, mixAt, time, dpr, live; uniform vec2 ra, rb;
      varying vec4 color;
      vec3 turn(vec3 p, vec2 r) {
        p.xz = mat2(cos(r.x), sin(r.x), -sin(r.x), cos(r.x)) * p.xz;
        p.yz = mat2(cos(r.y), sin(r.y), -sin(r.y), cos(r.y)) * p.yz;
        return p;
      }
      vec3 place(vec3 p, vec2 c, float s) { float k = 3.4 / (3.4 - p.z); return vec3(c + vec2(p.x, -p.y) * s * k, k); }
      float glow(vec3 l) { return l.x + (l.z < 0. ? 0. : live * pow(fract(l.z - time * .09), 26.) * .9); }
      void main() {
        float wait = seed.x * .45, t = clamp((mixAt - wait) / .55, 0., 1.), e = t * t * (3. - 2. * t), fly = sin(3.14159 * e);
        vec3 drift = live * .006 * sin(time * (.5 + seed.yzw) + seed.wyz * 40.);
        vec3 p = mix(place(turn(a + drift, ra), ca, sa), place(turn(b + drift, rb), cb, sb), e);
        float s = mix(sa, sb, e);
        p.xy += fly * s * .55 * vec2(sin(seed.y * 19. + time * .3), cos(seed.z * 23. + time * .25)) * seed.w;
        vec2 away = p.xy - mouse; float d = length(away) / (s * .34 + 1.);
        p.xy += normalize(away + .001) * s * .13 * exp(-d * d * 3.);
        vec2 l = mix(vec2(glow(la), la.y), vec2(glow(lb), lb.y), e);
        gl_Position = vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., 0., 1.);
        gl_PointSize = clamp(dpr * p.z * p.z * (1.6 + seed.y * 1.1) * clamp(s / 330., .75, 1.4), 1., 9.);
        color = vec4(mix(vec3(.93, .95, 1.), vec3(1., .3, .1), l.y), clamp(l.x * (.55 + .6 * seed.z) * mix(1., p.z * p.z, .6) * (1. - .45 * fly), 0., 1.));
      }`
    const FRAG = `precision mediump float; varying vec4 color;
      void main() { float d = length(gl_PointCoord - .5) * 2., k = color.a * smoothstep(1., .35, d); gl_FragColor = vec4(color.rgb * k, k); }`
    const program = gl.createProgram()
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)

    const upload = data => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b }
    const bind = (name, buffer, n, stride = 0, offset = 0) => { const at = gl.getAttribLocation(program, name); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, n, gl.FLOAT, false, stride, offset) }
    const at = Object.fromEntries(['size', 'ca', 'cb', 'mouse', 'sa', 'sb', 'mixAt', 'time', 'dpr', 'live', 'ra', 'rb'].map(n => [n, gl.getUniformLocation(program, n)]))
    bind('seed', upload(Float32Array.from({ length: COUNT * 4 }, rnd)), 4)
    const made = new Map()
    const shape = form => {
      if (!made.has(form)) { const point = make[form](), data = new Float32Array(COUNT * 6); for (let i = 0; i < COUNT; i++) data.set(point(i), i * 6); made.set(form, upload(data)) }
      return made.get(form)
    }

    let width, height, dpr, bound = -1, now = 0, last = 0, asked = 0, here = null, paused = still.matches
    const mouse = [-9999, -9999]
    function measure() {
      dpr = Math.min(devicePixelRatio || 1, 2)
      width = canvas.clientWidth; height = canvas.clientHeight
      canvas.width = width * dpr; canvas.height = height * dpr
      gl.viewport(0, 0, canvas.width, canvas.height)
      for (const scene of scenes) {
        const r = scene.stage.getBoundingClientRect(), box = scene.el.getBoundingClientRect()
        scene.x = r.left + r.width / 2; scene.y = r.top + scrollY + r.height / 2
        scene.scale = Math.min(r.width / 2.35, r.height / 2.05)
        scene.middle = box.top + scrollY + box.height / 2
      }
      ask()
    }
    function draw(ms) {
      asked = 0
      const step = Math.min(.05, (ms - last) / 1000); last = ms
      if (!paused) now += step
      // 滚到了哪两个章节之间
      const eye = scrollY + height / 2
      let i = scenes.findIndex(x => x.middle > eye)
      if (i < 0) i = scenes.length
      const a = scenes[i - 1], b = scenes[i]
      let goal = !a ? 0 : !b ? scenes.length - 1 : i - 1 + Math.min(1, Math.max(0, ((eye - a.middle) / (b.middle - a.middle) - .12) / .76))
      if (still.matches) goal = Math.round(goal)
      here = here === null || paused ? goal : here + (goal - here) * (1 - Math.exp(-step * 7))
      if (Math.abs(goal - here) < .0005) here = goal
      const n = Math.min(floor(here), Math.max(0, scenes.length - 2)), from = scenes[n], to = scenes[n + 1] ?? from
      if (bound !== n) {
        bound = n
        for (const [p, l, x] of [['a', 'la', from], ['b', 'lb', to]]) { const buffer = shape(x.form); bind(p, buffer, 3, 24, 0); bind(l, buffer, 3, 24, 12) }
      }
      const pose = x => { const [spin, yaw, tilt] = POSE[x.form]; return [yaw + spin * now + (spin ? 0 : .07 * sin(now * .35)), tilt] }
      gl.uniform2f(at.size, width, height)
      gl.uniform2f(at.ca, from.x, from.y - scrollY); gl.uniform2f(at.cb, to.x, to.y - scrollY)
      gl.uniform1f(at.sa, from.scale); gl.uniform1f(at.sb, to.scale)
      gl.uniform2f(at.ra, ...pose(from)); gl.uniform2f(at.rb, ...pose(to))
      gl.uniform2f(at.mouse, ...mouse)
      gl.uniform1f(at.mixAt, here - n); gl.uniform1f(at.time, now); gl.uniform1f(at.dpr, dpr); gl.uniform1f(at.live, still.matches ? 0 : 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.POINTS, 0, COUNT)
      if (!paused) ask()
    }
    function ask() { asked ||= requestAnimationFrame(draw) }

    addEventListener('scroll', ask, { passive: true })
    addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { mouse[0] = e.clientX; mouse[1] = e.clientY } }, { passive: true })
    document.documentElement.addEventListener('pointerleave', () => { mouse[0] = mouse[1] = -9999 })
    new ResizeObserver(measure).observe(document.body)
    addEventListener('resize', measure)
    canvas.addEventListener('webglcontextlost', () => { canvas.hidden = true })

    // 会一直动的画面要能停下来。
    const button = document.querySelector('.motion')
    if (button) {
      const show = () => { button.textContent = document.documentElement.lang === 'en' ? (paused ? 'Play motion' : 'Pause motion') : (paused ? '播放动画' : '暂停动画') }
      button.hidden = false; show()
      button.addEventListener('click', () => { paused = !paused; show(); last = performance.now(); ask() })
    }
    measure()
  }
}
