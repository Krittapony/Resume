// A watercolour landscape painted entirely in shaders.
// Scrolling dollies the camera forward; painted fragments dissolve in as you
// approach them and dissolve away once you pass.
import * as THREE from 'three';

THREE.ColorManagement.enabled = false; // colours below are used as written

const root = document.documentElement;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isSmall = innerWidth < 760;

const canvas = document.getElementById('world');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (err) {
  root.classList.add('no-webgl');
  throw err;
}
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setPixelRatio(Math.min(devicePixelRatio, isSmall ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 400);

const PAPER = new THREE.Color('#ecebe7');
const FAR = 78;

// ---------------------------------------------------------------- shaders
const NOISE = /* glsl */ `
  float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
  }
  float fbm(vec2 p){ float v = 0., a = .5; for(int i=0;i<5;i++){ v += a*noise(p); p = p*2.03 + 17.1; a *= .5; } return v; }
`;

const VERT = /* glsl */ `
  varying vec2 vUv; varying float vDepth;
  void main(){
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(position, 1.);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;

// type 0: silhouette (hill, mountain, field strip)   uP = (top, roughness, frequency, peak height)
// type 1: tree crown                                  uP = (radius, trunk on/off, -, -)
// type 2: cloud / mist wash
const PAINT_FRAG = /* glsl */ `
  uniform float uType, uSeed, uReveal, uOpacity, uFar, uMist;
  uniform vec3 uC1, uC2, uC3, uPaper;
  uniform vec2 uSize, uPeak;
  uniform vec4 uP;
  varying vec2 vUv; varying float vDepth;
  ${NOISE}
  void main(){
    vec2 uv = vUv;
    vec2 p = uv * uSize * .25;
    vec2 s = vec2(uSeed*17.13, uSeed*9.71);
    float w1 = fbm(p*1.3 + s) - .5;
    float w2 = fbm(p*7. + s*1.7) - .5;

    float sd, trunk = 0., a, part = 0., hole = 0.;
    vec2 q = vec2(0.);
    if (uType < .5) {
      // silhouette that tapers at both ends, with a grassy top edge
      float env = smoothstep(0., .32, min(uv.x, 1. - uv.x) + w1*.1);
      float top = uP.x + uP.y*(fbm(vec2(uv.x*uP.z, s.y)) - .5)*2. + uP.w*exp(-pow((uv.x - uPeak.x)/uPeak.y, 2.));
      top += (noise(vec2(uv.x*uSize.x*2.5, s.x)) - .5)*.05;
      top *= mix(.12, 1., env);
      sd = top - uv.y;
    } else if (uType < 1.5) {
      // lobed tree crown with gaps of light
      q = (uv - vec2(.5, .6)) * vec2(1., 1.1);
      float ang = atan(q.y, q.x);
      float R = uP.x * (1. + .13*sin(ang*5. + uSeed) + .07*sin(ang*11. + uSeed*2.));
      sd = R - length(q) + w1*.16 + (fbm(p*16. + s) - .5)*.06;
      hole = smoothstep(.69, .72, fbm(p*3.2 + s*3.)) * step(.05, sd);
      if (uP.y > .5) {
        float tx = abs(uv.x - .5 + (uv.y - .3)*.08);
        trunk = step(tx, .016 + w2*.012) * step(uv.y, .5);
      }
    } else if (uType < 2.5) {
      q = (uv - .5) * vec2(1., 1.7);
      sd = .42 - length(q) + w1*.38;
    } else if (uType < 3.5) {
      // cottage: stone body and a pitched roof
      float body = min(min(uv.x - .14, .86 - uv.x), .56 - uv.y);
      float ry = uv.y - .5;
      float roof = min(min(.42*(1. - ry/.42) - abs(uv.x - .5), ry), .93 - uv.y);
      sd = max(body, roof);
      part = step(body, roof);
      float wx = abs(fract((uv.x - .14)/.72*3.) - .5);
      if (part < .5 && wx < .11 && abs(uv.y - .3) < .08) part = 2.;
    } else {
      // arched bridge
      sd = uP.x - uv.y + (noise(vec2(uv.x*uSize.x*2., s.x)) - .5)*.03;
      sd = min(sd, min(uv.x, 1. - uv.x)*.4 + w1*.05);
      float fx = fract(uv.x*uP.y) - .5;
      if (abs(fx) < .32) sd = min(sd, uv.y - uP.z*(.62 + .38*sqrt(max(0., 1. - pow(fx/.32, 2.)))));
    }
    sd += w2*.035;

    if (uType < 1.5 || uType > 2.5) {
      // painted fragments have a rough, flat bottom edge
      float cut = uv.y - .012 - fbm(vec2(uv.x*uSize.x*.35, s.x))*.045;
      sd = min(sd, cut);
      trunk *= step(0., cut);
      a = max(smoothstep(0., .006, sd), trunk);
    } else {
      a = smoothstep(0., .22, sd) * .75;
    }
    if (a < .002) discard;

    // washes of two or three pigments
    float t = fbm(p*.7 + s*3.);
    vec3 col = mix(uC1, uC2, smoothstep(.35, .65, t));
    col = mix(col, uC3, smoothstep(.55, .78, fbm(p*1.9 + s + 3.)) * .85);
    // horizontal brush strokes
    float st = fbm(vec2(p.x*.8, p.y*9.) + s*2.);
    col *= .9 + st*.18;
    // pigment pools at the wet edge
    float edge = 1. - smoothstep(0., .05, sd);
    col = mix(col, col*.74, edge*.55*(1. - trunk));
    // blooms where water pushed pigment away
    float bl = smoothstep(.6, .72, fbm(p*2.6 + s*4.));
    col = mix(col, uPaper, bl*.4);
    // granulation (only on small painted pieces; mist stays smooth)
    if (uType < 1.5 || uType > 2.5) col *= .96 + noise(p*55. + s)*.06;

    if (uType < .5) {
      // soft darker dabs: hedges and far trees within fields
      float dab = smoothstep(.6, .75, fbm(p*3. + s*7.));
      col = mix(col, uC3*.88, dab*.35);
    } else if (uType < 1.5) {
      // light from the upper left, shadow underneath, gently dappled leaves
      col = mix(col, uC3*.92, smoothstep(-.3, .35, -q.y + q.x*.35)*.55);
      col = mix(col, uC2*1.06, smoothstep(.5, .7, fbm(p*9. + s))*.25);
      a *= 1. - hole*.85;
    } else if (uType > 2.5 && uType < 3.5) {
      if (part > 1.5) col = uC3*.7;
      else if (part > .5) col = mix(uC2, uC2*.8, fbm(vec2(p.x*2., p.y*14.) + s));
      else col = mix(uC1, uC1*.86, smoothstep(.3, .7, t)) * (.92 + st*.14);
    }
    if (trunk > .5 && sd < .0) col = vec3(.36, .33, .29);

    // lighter towards the base, as if standing in mist
    float mist = (1. - smoothstep(0., .5, uv.y)) * uMist;
    col = mix(col, uPaper, mist*.55);
    a *= 1. - mist*.45;

    // atmosphere: far things fade into the paper; very near things vanish
    float fog = smoothstep(10., uFar, vDepth);
    col = mix(col, uPaper, fog*.8);
    a *= 1. - smoothstep(uFar*.8, uFar, vDepth);
    a *= smoothstep(1.2, 5., vDepth);

    // brushy dissolve in / out
    float dn = fbm(p*1.4 + s*5.);
    float th = 1. - uReveal*1.3;
    a *= smoothstep(th, th + .07, dn);
    a *= uOpacity;
    if (a < .002) discard;
    gl_FragColor = vec4(col, a);
  }
`;

const SHADOW_FRAG = /* glsl */ `
  uniform float uReveal, uFar, uSeed;
  varying vec2 vUv; varying float vDepth;
  ${NOISE}
  void main(){
    vec2 q = (vUv - .5) * 2.;
    float d = length(q * vec2(1., 1.)) + (fbm(vUv*6. + uSeed) - .5)*.5;
    float a = (1. - smoothstep(.15, 1., d)) * .16;
    a *= 1. - smoothstep(uFar*.7, uFar, vDepth);
    a *= smoothstep(1., 4., vDepth) * uReveal;
    if (a < .002) discard;
    gl_FragColor = vec4(.42, .41, .38, a);
  }
`;

// ---------------------------------------------------------------- building blocks
const islands = []; // { z, layers: [material], label }
const mists = [];

function paint(group, o) {
  const w = o.w, h = o.h;
  const geo = new THREE.PlaneGeometry(w, h);
  geo.translate(0, h / 2, 0);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: PAINT_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uType: { value: o.type ?? 0 },
      uSeed: { value: o.seed ?? Math.random() * 10 },
      uReveal: { value: 0 },
      uOpacity: { value: o.opacity ?? 1 },
      uFar: { value: FAR },
      uMist: { value: o.mist ?? 0.6 },
      // for the cottage, c = walls and extra = [roof, roof light, windows]
      uC1: { value: new THREE.Color(o.c[0]) },
      uC2: { value: new THREE.Color(o.extra ? o.extra[0] : o.c[1]) },
      uC3: { value: new THREE.Color(o.extra ? o.extra[2] : (o.c[2] ?? o.c[1])) },
      uPaper: { value: PAPER },
      uSize: { value: new THREE.Vector2(w, h) },
      uPeak: { value: new THREE.Vector2(...(o.peak ?? [0.5, 0.2])) },
      uP: { value: new THREE.Vector4(...(o.p ?? [0.6, 0.12, 3, 0])) },
    },
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(o.x, o.y ?? 0, o.z);
  m.rotation.y = o.ry ?? 0;
  group.add(m);
  return mat;
}

function shadow(group, x, z, w, d) {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: SHADOW_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: { uReveal: { value: 0 }, uFar: { value: FAR }, uSeed: { value: Math.random() * 10 } },
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, 0.01, z);
  group.add(m);
  return mat;
}

function island(z, build, label) {
  const g = new THREE.Group();
  const mats = [];
  const add = (o) => { mats.push(paint(g, { ...o, z: z + (o.dz ?? 0) })); };
  const sh = (x, dz, w, d) => { mats.push(shadow(g, x, z + dz, w, d)); };
  build(add, sh);
  scene.add(g);
  const it = { z, mats, label: null, anchor: null };
  if (label) {
    const el = document.createElement('span');
    el.className = 'tag';
    el.textContent = label.text;
    document.getElementById('labels').appendChild(el);
    it.label = el;
    it.anchor = new THREE.Vector3(label.x, label.y, z + (label.dz ?? 0));
  }
  islands.push(it);
}

// ---------------------------------------------------------------- palettes
const P = {
  leaf: ['#7f9a5a', '#a9b874', '#56703f'],
  leafDeep: ['#5e7a46', '#8ea566', '#3f5533'],
  autumn: ['#b8a253', '#d1b36a', '#8e7a3c'],
  meadow: ['#b7c38a', '#d6d39a', '#8fa767'],
  heather: ['#ae918c', '#c7b3ab', '#8f7570'],
  moor: ['#a68b6a', '#c3a985', '#7e8a5e'],
  slate: ['#8b93a6', '#a9a6b8', '#6c7589'],
  distant: ['#b3b7bf', '#c9c8cc', '#9da5b0'],
  lake: ['#9db3c2', '#c3d2d8', '#7f9cb0'],
  reed: ['#a6a36a', '#c4b67e', '#7d8a55'],
  sky: ['#a9bccb', '#d3dce2', '#8aa1b6'],
  stone: ['#a9a49a', '#c4beb2', '#8a857c'],
  mist: ['#f4f3f0', '#ffffff', '#e8e7e3'],
};

// ---------------------------------------------------------------- the journey
// Each station is one resume section. Camera stops ~18 units before it.
const STATION_Z = [-20, -70, -120, -170, -220, -270, -320];

// 0 · Hero — one old tree on a meadow, soft hills far behind
island(STATION_Z[0], (add, sh) => {
  add({ type: 0, w: 48, h: 7, x: 6, dz: -16, c: P.distant, p: [0.55, 0.2, 2.2, 0.25], peak: [0.62, 0.18], opacity: 0.75 });
  add({ type: 0, w: 24, h: 2.6, x: 7, dz: 0, c: P.meadow, p: [0.6, 0.2, 4, 0.1], peak: [0.6, 0.2] });
  add({ type: 1, w: 7.5, h: 8.5, x: 8.5, dz: -1, c: P.leaf, p: [0.35, 1, 0, 0], mist: 0.25 });
  add({ type: 1, w: 3, h: 3.2, x: 13.2, dz: 0.4, c: P.leafDeep, p: [0.33, 0, 0, 0], mist: 0.3 });
  add({ type: 1, w: 2.2, h: 2.3, x: 15, dz: 0.8, c: P.autumn, p: [0.32, 0, 0, 0], mist: 0.3 });
  add({ type: 0, w: 11, h: 1.3, x: 4, dz: 1.5, c: P.heather, p: [0.6, 0.25, 6, 0] });
  sh(8, 0, 22, 6);
}, { text: 'Begin the walk', x: 5.5, y: 8, dz: -1 });

// 1 · About — home: a cottage among fields and a small grove
island(STATION_Z[1], (add, sh) => {
  add({ type: 0, w: 32, h: 6, x: 7, dz: -5, c: P.meadow, p: [0.62, 0.18, 2.5, 0.15], peak: [0.3, 0.2] });
  add({ type: 3, w: 4.2, h: 3.6, x: 5, dz: -1.5, c: P.stone, extra: ['#b0674a', '#c98a6a', '#4c4a46'], mist: 0.15 });
  add({ type: 1, w: 4.5, h: 5.5, x: 1.6, dz: -1, c: P.leafDeep, p: [0.34, 1, 0, 0], mist: 0.3 });
  add({ type: 1, w: 6, h: 7, x: 9.5, dz: -2.2, c: P.leaf, p: [0.35, 1, 0, 0], mist: 0.3 });
  add({ type: 1, w: 3.6, h: 4.2, x: 12.6, dz: -1.2, c: P.autumn, p: [0.33, 1, 0, 0], mist: 0.3 });
  add({ type: 0, w: 20, h: 1.7, x: 5, dz: 1.2, c: P.heather, p: [0.55, 0.25, 5, 0] });
  sh(6, -1, 24, 7);
}, { text: 'About', x: 5, y: 5, dz: -1.5 });

// 2 · Experience — a bridge below a mountain: the long climb, the connections made
island(STATION_Z[2], (add, sh) => {
  add({ type: 0, w: 42, h: 11, x: 9, dz: -9, c: P.slate, p: [0.3, 0.12, 2.5, 0.55], peak: [0.6, 0.16], mist: 0.8 });
  add({ type: 0, w: 36, h: 3.2, x: 7, dz: -3, c: P.moor, p: [0.6, 0.18, 3.5, 0.1], peak: [0.25, 0.2] });
  add({ type: 4, w: 16, h: 3.4, x: 8, dz: -1.5, c: P.stone, p: [0.82, 7, 0.62, 0], mist: 0.4 });
  add({ type: 0, w: 14, h: 1.4, x: 2, dz: 1, c: P.heather, p: [0.6, 0.25, 6, 0] });
  add({ type: 1, w: 2.6, h: 3, x: 16.5, dz: 0.5, c: P.leafDeep, p: [0.33, 1, 0, 0], mist: 0.3 });
  sh(8, -2, 30, 7);
}, { text: 'Experience', x: 11, y: 10.5, dz: -9 });

// 3 · Projects — a small hamlet of things built, with an orchard
island(STATION_Z[3], (add, sh) => {
  add({ type: 0, w: 34, h: 5, x: 8, dz: -6, c: P.meadow, p: [0.55, 0.2, 2.4, 0.2], peak: [0.7, 0.2] });
  add({ type: 3, w: 3.6, h: 3.1, x: 3.5, dz: -1.2, c: P.stone, extra: ['#8f7a6a', '#a8927f', '#4c4a46'], mist: 0.15, seed: 2 });
  add({ type: 3, w: 4.6, h: 3.9, x: 8.2, dz: -2, c: P.stone, extra: ['#b0674a', '#c98a6a', '#4c4a46'], mist: 0.15, seed: 5 });
  add({ type: 3, w: 3.2, h: 2.8, x: 12.4, dz: -0.8, c: P.stone, extra: ['#6f7a86', '#8a94a0', '#4c4a46'], mist: 0.15, seed: 8 });
  add({ type: 1, w: 3.2, h: 4, x: 0.5, dz: -0.6, c: P.leaf, p: [0.33, 1, 0, 0], mist: 0.3, seed: 11 });
  add({ type: 1, w: 2.8, h: 3.4, x: 15.2, dz: -0.4, c: P.autumn, p: [0.32, 1, 0, 0], mist: 0.3, seed: 12 });
  add({ type: 1, w: 2.6, h: 3.2, x: 17.4, dz: -1, c: P.leafDeep, p: [0.32, 1, 0, 0], mist: 0.3, seed: 13 });
  add({ type: 0, w: 22, h: 1.4, x: 7, dz: 1, c: P.reed, p: [0.55, 0.25, 6, 0] });
  sh(8, -1, 26, 7);
}, { text: 'Projects', x: 8.2, y: 5, dz: -2 });

// 4 · Skills — a wood of many different trees
island(STATION_Z[4], (add, sh) => {
  const trees = [
    [1.5, -1, 3.4, 4.6, P.leafDeep], [4.5, -2.4, 4.6, 6.4, P.leaf], [7.6, -1.6, 3.6, 5, P.autumn],
    [10.3, -2.8, 5, 7, P.leafDeep], [13.4, -1.4, 3.2, 4.2, P.leaf], [16, -2.2, 3.8, 5.4, P.autumn],
  ];
  add({ type: 0, w: 28, h: 2.2, x: 8.5, dz: 0.5, c: P.autumn, p: [0.6, 0.12, 4, 0] });
  trees.forEach(([x, dz, w, h, c], i) => add({ type: 1, w, h, x, dz, c, p: [0.34, 1, 0, 0], mist: 0.3, seed: i * 3.1 }));
  sh(9, -1, 28, 7);
}, { text: 'Skills', x: 10.3, y: 8, dz: -2.8 });

// 5 · Education — a still lake with reeds and far hills
island(STATION_Z[5], (add, sh) => {
  add({ type: 0, w: 44, h: 6, x: 8, dz: -10, c: P.distant, p: [0.5, 0.2, 2, 0.25], peak: [0.35, 0.18], mist: 0.8 });
  add({ type: 0, w: 30, h: 0.9, x: 7, dz: -1, c: P.lake, p: [0.75, 0.05, 2, 0], mist: 0 });
  add({ type: 0, w: 24, h: 1.6, x: 6, dz: 1, c: P.reed, p: [0.5, 0.3, 9, 0] });
  add({ type: 1, w: 2.6, h: 7.5, x: 13, dz: -0.5, c: P.leafDeep, p: [0.3, 1, 0, 0], mist: 0.2 });
  add({ type: 1, w: 2.2, h: 6.2, x: 15, dz: -0.8, c: P.leaf, p: [0.3, 1, 0, 0], mist: 0.2 });
  sh(8, 0, 28, 6);
}, { text: 'Education', x: 7, y: 5, dz: -1 });

// 6 · Contact — open sky, a lone tree, the path ahead
island(STATION_Z[6], (add, sh) => {
  add({ type: 2, w: 46, h: 20, x: 8, y: 3, dz: -18, c: P.sky, opacity: 0.9, mist: 0 });
  add({ type: 2, w: 30, h: 12, x: -4, y: 6, dz: -22, c: P.sky, opacity: 0.7, mist: 0 });
  add({ type: 0, w: 40, h: 4, x: 5, dz: -6, c: P.distant, p: [0.45, 0.2, 2.4, 0.15], peak: [0.7, 0.2] });
  add({ type: 0, w: 20, h: 1.8, x: 4, dz: 0, c: P.meadow, p: [0.55, 0.15, 4, 0] });
  add({ type: 1, w: 6, h: 7.5, x: 9, dz: -0.6, c: P.leaf, p: [0.35, 1, 0, 0], mist: 0.25 });
  sh(6, 0, 20, 5);
}, { text: 'Say hello', x: 9, y: 8, dz: -0.6 });

// Clouds high up along the way
for (let i = 0; i < 11; i++) {
  const z = -30 - i * 30 - Math.random() * 10;
  island(z, (add) => {
    add({ type: 2, w: 22 + Math.random() * 14, h: 8 + Math.random() * 4, x: -6 + Math.random() * 24, y: 7 + Math.random() * 4, dz: -20, c: P.sky, opacity: 0.45, mist: 0 });
  });
}

// Drifting mist banks low to the ground, between the stations
for (let i = 0; i < 17; i++) {
  const z = -8 - i * 20 - Math.random() * 8;
  const g = new THREE.Group();
  const mat = paint(g, { type: 2, w: 34 + Math.random() * 20, h: 7, x: -4 + Math.random() * 18, y: -1.5, z, c: P.mist, opacity: 0.85, mist: 0 });
  scene.add(g);
  mists.push({ mesh: g.children[0], mat, speed: (Math.random() - 0.5) * 0.4, x0: g.children[0].position.x });
}

// ---------------------------------------------------------------- scroll → camera
const sections = [...document.querySelectorAll('[data-station]')];
let anchors = [];
function measure() {
  const max = document.documentElement.scrollHeight - innerHeight;
  anchors = sections.map((el) => {
    const r = el.getBoundingClientRect();
    return Math.min(Math.max(r.top + scrollY + r.height / 2 - innerHeight / 2, 0), max);
  });
  anchors[0] = 0;
  anchors[anchors.length - 1] = max;
}
function scrollToStation() {
  const y = scrollY;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (y <= anchors[i + 1]) {
      const span = anchors[i + 1] - anchors[i] || 1;
      return i + Math.min(Math.max((y - anchors[i]) / span, 0), 1);
    }
  }
  return anchors.length - 1;
}
const CAM_Z = STATION_Z.map((z) => z + 19);
function camZ(t) {
  const i = Math.min(Math.floor(t), CAM_Z.length - 2);
  let f = Math.min(t - i, 1);
  f = f * f * (3 - 2 * f);
  return CAM_Z[i] + (CAM_Z[i + 1] - CAM_Z[i]) * f;
}

const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
addEventListener('pointermove', (e) => {
  mouse.x = (e.clientX / innerWidth - 0.5) * 2;
  mouse.y = (e.clientY / innerHeight - 0.5) * 2;
});

// ---------------------------------------------------------------- loop
const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const ring = document.querySelector('.ring circle.on');
const RING_LEN = ring ? ring.getTotalLength() : 0;
const v = new THREE.Vector3();
let current = 0;
const clock = new THREE.Clock();

function frame() {
  const time = clock.getElapsedTime();
  const target = scrollToStation();
  current = reduceMotion ? target : current + (target - current) * 0.055;
  const z = camZ(current);

  mouse.sx += (mouse.x - mouse.sx) * 0.04;
  mouse.sy += (mouse.y - mouse.sy) * 0.04;
  const xOff = isSmall ? 4 : 0;
  camera.position.set(xOff + mouse.sx * 0.6, 2.1 - mouse.sy * 0.25, z);
  camera.lookAt(xOff + 3 + mouse.sx * 0.3, 2.1, z - 20);

  // reveal each painted fragment as we near it, dissolve once passed
  for (const it of islands) {
    const d = camera.position.z - it.z; // distance ahead
    const r = smooth(64, 40, d) * smooth(-3, 7, d);
    for (const m of it.mats) m.uniforms.uReveal.value = r;
    if (it.label) {
      v.copy(it.anchor).project(camera);
      const visible = r > 0.6 && v.z < 1;
      it.label.style.opacity = visible ? Math.min((r - 0.6) / 0.3, 1) : 0;
      it.label.style.transform = `translate(${((v.x + 1) / 2) * innerWidth}px, ${((1 - v.y) / 2) * innerHeight}px)`;
    }
  }
  for (const m of mists) {
    m.mesh.position.x = m.x0 + Math.sin(time * 0.05 + m.x0) * 4 + time * m.speed;
    const d = camera.position.z - m.mesh.position.z;
    m.mat.uniforms.uReveal.value = smooth(70, 45, d) * smooth(-2, 6, d);
  }

  if (ring) ring.style.strokeDashoffset = RING_LEN * (1 - current / (CAM_Z.length - 1));
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.fov = innerWidth < 760 ? 60 : 42;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  measure();
}
addEventListener('resize', resize);
addEventListener('load', measure);
resize();
current = scrollToStation();
requestAnimationFrame(frame);
root.classList.add('world-ready');
