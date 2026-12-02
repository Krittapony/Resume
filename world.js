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
  uniform float uType, uSeed, uReveal, uOpacity, uFar, uMist, uTime;
  uniform vec3 uC1, uC2, uC3, uPaper;
  uniform vec2 uSize, uPeak;
  uniform vec4 uP, uX;
  varying vec2 vUv; varying float vDepth;
  ${NOISE}
  void main(){
    vec2 uv = vUv;
    vec2 p = uv * uSize * .25;
    vec2 s = vec2(uSeed*17.13, uSeed*9.71);
    float w1 = fbm(p*1.3 + s) - .5;
    float w2 = fbm(p*7. + s*1.7) - .5;

    float sd, trunk = 0., a, part = 0., hole = 0., wv = 1.;
    vec2 q = vec2(0.);
    if (uType < .5 || (uType > 6.5 && uType < 7.5)) {
      // silhouette that tapers at both ends, with a grassy top edge
      // (type 7 is the same shape, painted later as terraced paddies)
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
    } else if (uType < 4.5) {
      // arched bridge
      sd = uP.x - uv.y + (noise(vec2(uv.x*uSize.x*2., s.x)) - .5)*.03;
      sd = min(sd, min(uv.x, 1. - uv.x)*.4 + w1*.05);
      float fx = fract(uv.x*uP.y) - .5;
      if (abs(fx) < .32) sd = min(sd, uv.y - uP.z*(.62 + .38*sqrt(max(0., 1. - pow(fx/.32, 2.)))));
    } else if (uType < 5.5) {
      // Thai house: raised on posts, leaning walls, steep concave gable with flared eaves
      float dpost = abs(fract((uv.x - .2)/.2 + .5) - .5) * .2;
      float postSd = min(.011 - dpost, min(.29 - uv.y, min(uv.x - .18, .82 - uv.x)));
      float deckSd = min(min(uv.x - .1, .9 - uv.x), min(uv.y - .27, .31 - uv.y));
      float yb = uv.y - .3;
      float bodySd = min(min(.3 - yb*.1 - abs(uv.x - .5), yb), .58 - uv.y);
      float ry = uv.y - .55;
      float k = clamp(ry/.42, 0., 1.);
      float rhw = .43*pow(1. - k, 1.35) + .05*smoothstep(.05, 0., ry);
      float roofSd = min(min(rhw - abs(uv.x - .5), ry + .015*smoothstep(.3, .46, abs(uv.x - .5))), .985 - uv.y);
      sd = max(max(postSd, deckSd), max(bodySd, roofSd));
      if (roofSd >= sd - .0001) part = 1.;
      else if (bodySd < max(postSd, deckSd)) part = 3.;
      if (part < .5 && abs(abs(uv.x - .5) - .13) < .045 && abs(uv.y - .44) < .065) part = 2.;
    } else if (uType < 6.5) {
      // lighthouse: striped tower, gallery, glowing lantern room, cap
      float y = uv.y, cx = abs(uv.x - .5);
      float tower = min(min(mix(.15, .09, clamp(y/.74, 0., 1.)) - cx, .74 - y), y);
      float gallery = min(min(.13 - cx, y - .72), .765 - y);
      float lantern = min(min(.072 - cx, y - .765), .87 - y);
      float cy = y - .87;
      float cap = min(min(.1*(1. - cy/.1) - cx, cy), .975 - y);
      sd = max(max(tower, gallery), max(lantern, cap));
      if (cap >= sd - .0001) part = 1.;
      else if (lantern >= sd - .0001) part = 2.;
      else if (gallery >= sd - .0001) part = 3.;
      else if (fract(y*5.2) < .38 && y < .7) part = 4.;
    } else if (uType < 8.5) {
      // windmill: tapered tower, domed cap, four turning sails
      vec2 c = vec2((uv.x - .5) * uSize.x/uSize.y, uv.y);
      float tower = min(min(mix(.12, .065, clamp(c.y/.55, 0., 1.)) - abs(c.x), .56 - c.y), c.y);
      float cap = max(.075 - length(vec2(c.x, (c.y - .55)*1.25)), -1.) ;
      cap = min(cap, c.y - .545);
      vec2 r = c - vec2(0., .57);
      float ang = uTime*.45 + uSeed;
      float blades = -1.;
      float lat = 0.;
      for (int i = 0; i < 4; i++) {
        float aa = ang + float(i)*1.5708;
        vec2 rr = mat2(cos(aa), -sin(aa), sin(aa), cos(aa)) * r;
        float spar = min(.006 - abs(rr.x), min(rr.y, .4 - rr.y));
        float sail = min(min(rr.x - .005, .07 - rr.x), min(rr.y - .08, .39 - rr.y));
        if (sail > blades && sail > spar) {
          lat = step(.42, abs(fract(rr.y*11.) - .5)) + step(.4, abs(fract(rr.x*14.) - .5));
        }
        blades = max(blades, max(spar, sail));
      }
      sd = max(max(tower, cap), blades);
      if (blades >= sd - .0001 && blades > tower) part = lat > .5 ? 3. : 5.;
      else if (cap >= sd - .0001) part = 1.;
      else if (abs(c.x) < .022 && c.y < .1) part = 2.;
    } else if (uType < 9.5) {
      // garden gate standing open between two posts, picket fence either side
      float y = uv.y;
      float posts = max(min(.016 - abs(uv.x - .41), .8 - y), min(.016 - abs(uv.x - .59), .8 - y));
      float fx = fract(uv.x*26.);
      float pickTop = .58 + .035*(1. - abs(fx - .5)*2.);
      float picket = min(.3/26. - abs(fx - .5)/26., pickTop - y);
      float rails = max(.022 - abs(y - .2), .022 - abs(y - .45));
      float fence = (uv.x < .4 || uv.x > .6) ? max(picket, rails) : -1.;
      // the open leaf, foreshortened as it swings toward us from the right post
      float lx = (uv.x - .6)/.1;
      float leaf = -1.;
      if (lx > 0. && lx < 1.) {
        float lift = lx*.12;
        float lp = min(.3/70. - abs(fract(uv.x*70.) - .5)/70., .6 + lift - y);
        float lr = max(.025 - abs(y - .2 - lift*.4), .025 - abs(y - .46 - lift*.8));
        leaf = min(max(lp, lr), y - lift*.15);
      }
      sd = max(max(posts, fence), leaf);
      if (leaf >= sd - .0001 && leaf > 0.) part = 1.;
    } else if (uType < 10.5) {
      // Thai Life HQ: white slab tower with ribbon windows, recessed slot, sign panel, columned podium
      // (coordinates wobble a little, like a hand-drawn line)
      float x = uv.x + (noise(vec2(uv.y*7. + s.x, s.y)) - .5)*.014;
      float y = uv.y + (noise(vec2(uv.x*7., s.x)) - .5)*.008;
      float podium = min(min(x - .04, .96 - x), min(y, .13 - y));
      float wing = min(min(x - .7, .93 - x), min(y, .34 - y));
      float tower = min(min(x - .24, .76 - x), min(y, .95 - y));
      float crown = min(min(x - .3, .7 - x), min(y - .9, .975 - y));
      sd = max(max(podium, wing), max(tower, crown));
      if (max(tower, crown) >= sd - .0001) {
        float fl = floor(y*34.);
        float th = .24 + .18*hash(vec2(fl, uSeed));            // each floor's band differs a little
        float brk = noise(vec2(x*14., fl*3.1 + s.x));          // dry-brush breaks along a band
        if (fract(y*34.) < th && y > .16 && y < .93 && abs(x - .5) < .222 && brk > .2) {
          part = 2.; wv = .5 + .5*hash(vec2(fl*1.3, 7.));
        }
        if (x > .6 && x < .645 && y > .16 && y < .95) part = 3.;
        if (x > .27 && x < .36 && y > .905 && y < .96) part = 4.;
      } else if (wing >= sd - .0001) {
        if (fract(y*30.) < .3 && y > .15 && noise(vec2(x*20., y*30.)) > .25) { part = 2.; wv = .6; }
      } else if (y < .1 && fract(x*18.) < .28) {
        part = 3.;
      }
    } else if (uType < 11.5) {
      // UOB Plaza: slim two-faceted glass tower, top cut on a diagonal, low glass lobby
      float x = uv.x + (noise(vec2(uv.y*6. + s.x, s.y)) - .5)*.012;
      float y = uv.y;
      float topY = mix(.8, .985, clamp((x - .32)/.36, 0., 1.));
      float tower = min(min(x - .32, .68 - x), min(y - .05, topY - y));
      float lobby = min(min(x - .22, .78 - x), min(y, .075 - y));
      sd = max(tower, lobby);
      if (lobby >= sd - .0001 && y < .075) part = 3.;
      if (x > .6 && x < .655 && y > topY - .055 && y < topY - .03) part = 2.;
    } else {
      // distant city skyline: blocks of random heights, some stepped, loosely painted
      float n = uP.x;
      float cell = floor(uv.x*n);
      float fx = fract(uv.x*n);
      float h = .2 + .75*hash(vec2(cell, uSeed))*hash(vec2(cell*1.7, uSeed + 3.));
      if (hash(vec2(cell, uSeed + 11.)) > .6 && fx > .25 && fx < .75) h += .07;
      h += (noise(vec2(uv.x*40., s.x)) - .5)*.02;
      sd = h - uv.y;
      if (fx < .06 || fx > .94) sd = min(sd, -.01);
      sd = min(sd, min(uv.x, 1. - uv.x)*.6);
    }
    // torn edges; gentler on thin built things (posts, pickets, sails, towers)
    float thin = (uType > 4.5 && (uType < 6.5 || uType > 7.5)) ? 1. : 0.;
    sd += w2 * mix(.035, uType > 9.5 ? .014 : .007, thin);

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
    } else if (uType > 4.5 && uType < 5.5) {
      // Thai house: teak walls with plank lines, tiled roof, dark posts
      if (part > 2.5) col = uC3*.95;
      else if (part > 1.5) col = uC3*.7;
      else if (part > .5) col = mix(uC2, uC2*.78, fbm(vec2(p.x*3., p.y*16.) + s)) * (.95 + .05*step(.5, fract(uv.y*40.)));
      else col = mix(uC1, uC1*.85, smoothstep(.3, .7, t)) * (.9 + .1*step(.18, fract(uv.x*34.)));
    } else if (uType > 5.5 && uType < 6.5) {
      // lighthouse: whitewash with rust bands, a warm lit lantern
      vec3 white = mix(uPaper, uC1, .35);
      if (part > 3.5) col = mix(uC2, uC2*.82, t);
      else if (part > 2.5) col = uC3*.9;
      else if (part > 1.5) col = mix(vec3(.99, .86, .6), vec3(1., .95, .8), noise(p*20.));
      else if (part > .5) col = uC3;
      else col = white * (.94 + st*.1);
      col = mix(col, col*.82, smoothstep(.0, .1, uv.x - .5)*.5); // shade the right side
    } else if (uType > 6.5 && uType < 7.5) {
      // terraced paddies: wavy contour bands, water catching light at each step
      float wave = uv.y*uX.x + sin(uv.x*uX.z + s.x)*uX.y + w1*.6;
      float f = fract(wave);
      col = mix(col, mix(uC1, uC2, .5), step(.5, fract(floor(wave)*.5))*.35);
      col = mix(col, uC3*.7, (1. - smoothstep(.0, .09, f))*.85);
      col = mix(col, uPaper, smoothstep(.09, .13, f)*(1. - smoothstep(.13, .24, f))*.6);
    } else if (uType > 7.5 && uType < 8.5) {
      // windmill: limewashed tower, dark cap, timber sails
      if (part > 4.5) col = mix(uPaper, uC1, .25);
      else if (part > 2.5) col = uC3*.85;
      else if (part > 1.5) col = uC3*.6;
      else if (part > .5) col = uC2;
      else col = mix(uC1, uC1*.86, t) * (.94 + st*.1);
    } else if (uType > 8.5 && uType < 9.5) {
      col = part > .5 ? uC2 : mix(uC1, uC1*.85, t);
    } else if (uType > 9.5 && uType < 10.5) {
      // lit face left mostly as bare paper with a faint warm wash; shaded face in a cool grey wash
      float face = smoothstep(.47, .53, uv.x);
      vec3 warm = mix(uPaper, vec3(.92, .86, .76), .55);
      vec3 cool = mix(uPaper, uC3, .34);
      col = mix(mix(uPaper, warm, (1. - uv.y)*.7), cool, face);
      float drip = fbm(vec2(p.x*5., p.y*.6) + s);               // wet-in-wet vertical bleeding
      col = mix(col, col*.88, smoothstep(.5, .75, drip)*.6);
      col *= .97 + st*.05;
      if (part > 3.5) col = mix(uC2, uC2*1.18, noise(p*8.));
      else if (part > 2.5) col = mix(cool, uC3*.9, .55);
      else if (part > 1.5) col = mix(col, mix(uC3, uC3*.72, fbm(p*4. + s)), .8*wv);
      col = mix(col, col*.82, edge*.5);
      col = mix(col, col*.9, (1. - smoothstep(.0, .14, uv.y))*.5); // street shadow
    } else if (uType > 10.5 && uType < 11.5) {
      // glass painted wet-in-wet: deep blue pooling low, sky blooming high, a warm city reflection
      float wet = fbm(vec2(p.x*2.5, p.y*.9) + s*2.);
      col = mix(uC2, uC1, smoothstep(.15, .95, uv.y*.8 + wet*.5));
      col = mix(col, vec3(.87, .79, .67), smoothstep(.55, .8, fbm(p*1.5 + s*4.))*(1. - smoothstep(.2, .6, uv.y))*.55);
      col *= mix(1., .8, smoothstep(.48, .52, uv.x));
      col = mix(col, uPaper, smoothstep(.035, .0, abs(uv.x - .385 - uv.y*.02))*.75);   // paper-white glint
      float ml = step(fract(uv.x*40.), .1)*step(.35, noise(vec2(uv.x*40., uv.y*20.)));
      col *= 1. - ml*.12;
      col = mix(col, col*.8, edge*.5);
      if (part > 2.5) col = uC3*.85;
      else if (part > 1.5) col = vec3(.76, .24, .2);
    } else if (uType > 11.5) {
      float cell = floor(uv.x*uP.x);
      col = mix(uC1, uC2, hash(vec2(cell, 2.)));
      col = mix(col, uC3, hash(vec2(cell, 5.))*.5);
      col *= .92 + fbm(vec2(p.x*3., p.y*.5) + s)*.14;
      col = mix(col, uPaper, (1. - smoothstep(0., .6, uv.y))*.5);
      a *= .4 + .5*hash(vec2(cell, 9.));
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
const timed = [];   // every painted material, for animated shapes (windmill sails)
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
      uX: { value: new THREE.Vector4(...(o.x4 ?? [0, 0, 0, 0])) }, // terraces: bands, waviness, wave freq
      uTime: { value: 0 },
    },
  });
  timed.push(mat);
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
  add.picture = (o) => { mats.push(picture(g, { ...o, z: z + (o.dz ?? 0) })); };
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


// Painted illustrations (images). Paper-white becomes transparent so the painting
// sits on the page like a real watercolour; it dissolves in and out like the rest.
const PICTURE_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uReveal, uFar, uSeed;
  uniform vec3 uPaper;
  uniform vec2 uSize;
  varying vec2 vUv; varying float vDepth;
  ${NOISE}
  void main(){
    vec3 c = texture2D(uMap, vUv).rgb;
    float white = min(min(c.r, c.g), c.b);
    float a = 1. - smoothstep(.84, .965, white);
    float border = min(min(vUv.x, 1. - vUv.x), min(vUv.y, 1. - vUv.y));
    a *= smoothstep(0., .05, border);
    vec2 p = vUv * uSize * .25;
    float fog = smoothstep(10., uFar, vDepth);
    c = mix(c, uPaper, fog*.8);
    a *= 1. - smoothstep(uFar*.8, uFar, vDepth);
    a *= smoothstep(1.2, 5., vDepth);
    float dn = fbm(p*1.4 + uSeed*5.);
    float th = 1. - uReveal*1.3;
    a *= smoothstep(th, th + .07, dn);
    if (a < .003) discard;
    gl_FragColor = vec4(c, a);
  }
`;
const loader = new THREE.TextureLoader();
function picture(group, o) {
  const tex = loader.load(o.src);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const geo = new THREE.PlaneGeometry(o.w, o.h);
  geo.translate(0, o.h / 2, 0);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: PICTURE_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uMap: { value: tex },
      uReveal: { value: 0 },
      uFar: { value: FAR },
      uSeed: { value: o.seed ?? 1 },
      uPaper: { value: PAPER },
      uSize: { value: new THREE.Vector2(o.w, o.h) },
    },
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.set(o.x, o.y ?? 0, o.z);
  group.add(m);
  return mat;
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
  teak: ['#a3805f', '#b8956f', '#4a3a2e'],
  chalk: ['#e9e4da', '#f2eee6', '#cfc8bb'],
  glow: ['#f6d79a', '#fbe7bd', '#f0c27a'],
  sea: ['#8fa9b8', '#b9cbd3', '#7590a3'],
  paddy: ['#a9bd6a', '#c8d27e', '#7f9a4c'],
  paddyGold: ['#c8b25c', '#d9c57a', '#9c8a45'],
  timber: ['#a8957d', '#bba88f', '#7d6c58'],
  glass: ['#c6d3dd', '#7f98ae', '#4a5560'],
  city: ['#b4bbc6', '#cdd0d6', '#9aa3b1'],
  street: ['#d6cbb6', '#e4dbc9', '#b7a98f'],
};

// ---------------------------------------------------------------- the journey
// Each station is one resume section. Camera stops ~18 units before it.
const STATION_Z = [-20, -70, -120, -170, -220, -270, -320, -370];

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

// 1 · About — home: a Thai house on stilts by a canal, banana and mango trees
island(STATION_Z[1], (add, sh) => {
  add({ type: 0, w: 34, h: 5, x: 7, dz: -6, c: P.meadow, p: [0.6, 0.18, 2.5, 0.15], peak: [0.3, 0.2], mist: 0.7 });
  add({ type: 1, w: 4.6, h: 5.6, x: 2, dz: -1.6, c: P.leafDeep, p: [0.34, 1, 0, 0], mist: 0.3, seed: 21 });
  add({ type: 5, w: 6, h: 5.6, x: 6.8, dz: -1.2, c: P.teak, extra: ['#8e4f38', '#a8664c', '#4a3a2e'], mist: 0.1, seed: 3 });
  add({ type: 1, w: 3.4, h: 4.6, x: 11.4, dz: -1.6, c: P.leaf, p: [0.33, 1, 0, 0], mist: 0.3, seed: 22 });
  add({ type: 1, w: 2.6, h: 3.4, x: 13.6, dz: -0.9, c: P.autumn, p: [0.32, 1, 0, 0], mist: 0.3, seed: 23 });
  add({ type: 0, w: 26, h: 0.8, x: 7, dz: 0.6, c: P.lake, p: [0.7, 0.06, 2, 0], mist: 0 });
  add({ type: 0, w: 14, h: 1.2, x: 1.5, dz: 1.3, c: P.reed, p: [0.55, 0.28, 9, 0] });
  sh(7, -1, 24, 7);
}, { text: 'Home, Bangkok', x: 6.8, y: 6.4, dz: -1.2 });

// 2 · Experience, Thai Life — a watercolour of the Thai Life Insurance head office, Ratchadaphisek
island(STATION_Z[2], (add, sh) => {
  add.picture({ src: 'img/thailife.jpg', w: 8.3, h: 11, x: 10.4, y: -1.7, dz: -3, seed: 2 });
  sh(10.4, -2, 14, 5);
}, { text: 'Thai Life Insurance', x: 10.4, y: 9.5, dz: -3 });

// 3 · Experience, UOB — a watercolour of UOB Plaza Bangkok, Sukhumvit
island(STATION_Z[3], (add, sh) => {
  add.picture({ src: 'img/uob.jpg', w: 8.3, h: 11, x: 10.6, y: -1.9, dz: -3, seed: 4 });
  sh(10.6, -2, 14, 5);
}, { text: 'UOB', x: 11.4, y: 9.4, dz: -3 });

// 4 · Projects — a windmill: tools that keep working on their own, with a cottage and orchard
island(STATION_Z[4], (add, sh) => {
  add({ type: 0, w: 34, h: 5, x: 8, dz: -6, c: P.meadow, p: [0.55, 0.2, 2.4, 0.2], peak: [0.7, 0.2] });
  add({ type: 8, w: 7.4, h: 8.5, x: 8.4, dz: -2, c: P.chalk, extra: ['#5d5a55', '#6f6b66', '#6a5848'], mist: 0.1, seed: 1 });
  add({ type: 3, w: 3.6, h: 3.1, x: 3.4, dz: -1.2, c: P.stone, extra: ['#b0674a', '#c98a6a', '#4c4a46'], mist: 0.15, seed: 2 });
  add({ type: 1, w: 3.2, h: 4, x: 0.4, dz: -0.6, c: P.leaf, p: [0.33, 1, 0, 0], mist: 0.3, seed: 11 });
  add({ type: 1, w: 2.8, h: 3.4, x: 13.6, dz: -0.4, c: P.autumn, p: [0.32, 1, 0, 0], mist: 0.3, seed: 12 });
  add({ type: 1, w: 2.6, h: 3.2, x: 16, dz: -1, c: P.leafDeep, p: [0.32, 1, 0, 0], mist: 0.3, seed: 13 });
  add({ type: 0, w: 22, h: 1.4, x: 7, dz: 1, c: P.reed, p: [0.55, 0.25, 6, 0] });
  sh(8, -1, 26, 7);
}, { text: 'Projects', x: 8.4, y: 9.2, dz: -2 });

// 5 · Skills — a wood of many different trees
island(STATION_Z[5], (add, sh) => {
  const trees = [
    [1.5, -1, 3.4, 4.6, P.leafDeep], [4.5, -2.4, 4.6, 6.4, P.leaf], [7.6, -1.6, 3.6, 5, P.autumn],
    [10.3, -2.8, 5, 7, P.leafDeep], [13.4, -1.4, 3.2, 4.2, P.leaf], [16, -2.2, 3.8, 5.4, P.autumn],
  ];
  add({ type: 0, w: 28, h: 2.2, x: 8.5, dz: 0.5, c: P.autumn, p: [0.6, 0.12, 4, 0] });
  trees.forEach(([x, dz, w, h, c], i) => add({ type: 1, w, h, x, dz, c, p: [0.34, 1, 0, 0], mist: 0.3, seed: i * 3.1 }));
  sh(9, -1, 28, 7);
}, { text: 'Skills', x: 10.3, y: 8, dz: -2.8 });

// 6 · Education — Kasetsart: flat rice paddies, a wooden farmhouse, sugar palms
island(STATION_Z[6], (add, sh) => {
  add({ type: 0, w: 46, h: 5, x: 8, dz: -12, c: P.distant, p: [0.45, 0.2, 2, 0.2], peak: [0.35, 0.18], mist: 0.8 });
  add({ type: 7, w: 34, h: 1.8, x: 8, dz: -1, c: P.paddy, p: [0.7, 0.04, 2, 0], x4: [7, 0.08, 3, 0], mist: 0.2, seed: 41 });
  add({ type: 5, w: 4.2, h: 3.9, x: 12.4, y: 0.4, dz: -2.4, c: P.teak, extra: ['#7a6450', '#8f7860', '#45382c'], mist: 0.1, seed: 6 });
  add({ type: 1, w: 2.2, h: 7.5, x: 4.4, dz: -1.6, c: P.leafDeep, p: [0.27, 1, 0, 0], mist: 0.15, seed: 42 });
  add({ type: 1, w: 2, h: 6.6, x: 6.2, dz: -2, c: P.leaf, p: [0.26, 1, 0, 0], mist: 0.15, seed: 43 });
  add({ type: 1, w: 1.9, h: 7.2, x: 16.4, dz: -1.8, c: P.leafDeep, p: [0.26, 1, 0, 0], mist: 0.15, seed: 44 });
  sh(9, 0, 30, 6);
}, { text: 'Kasetsart University', x: 12.4, y: 5.4, dz: -2.4 });

// 7 · Contact — open sky, a lone tree, and a garden gate left open
island(STATION_Z[7], (add, sh) => {
  add({ type: 2, w: 46, h: 20, x: 8, y: 3, dz: -18, c: P.sky, opacity: 0.9, mist: 0 });
  add({ type: 2, w: 30, h: 12, x: -4, y: 6, dz: -22, c: P.sky, opacity: 0.7, mist: 0 });
  add({ type: 0, w: 40, h: 4, x: 5, dz: -6, c: P.distant, p: [0.45, 0.2, 2.4, 0.15], peak: [0.7, 0.2] });
  add({ type: 0, w: 20, h: 1.8, x: 4, dz: -0.5, c: P.meadow, p: [0.55, 0.15, 4, 0] });
  add({ type: 1, w: 6, h: 7.5, x: 9, dz: -1.2, c: P.leaf, p: [0.35, 1, 0, 0], mist: 0.25 });
  add({ type: 9, w: 9, h: 2.2, x: 4.6, dz: 1.2, c: P.timber, extra: ['#8b7a66', '#8b7a66', '#5a4d40'], mist: 0, seed: 5 });
  sh(6, 0, 20, 5);
}, { text: 'Come in', x: 4.6, y: 2.9, dz: 1.2 });

// Clouds high up along the way
for (let i = 0; i < 13; i++) {
  const z = -30 - i * 30 - Math.random() * 10;
  island(z, (add) => {
    add({ type: 2, w: 22 + Math.random() * 14, h: 8 + Math.random() * 4, x: -6 + Math.random() * 24, y: 7 + Math.random() * 4, dz: -20, c: P.sky, opacity: 0.45, mist: 0 });
  });
}

// Drifting mist banks low to the ground, between the stations
for (let i = 0; i < 20; i++) {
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
  for (const m of timed) m.uniforms.uTime.value = reduceMotion ? 0 : time;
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
