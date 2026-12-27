/**
 * Sfondo: mercurio scuro e lento con un filo luminoso nella tinta scelta (WebGL, nessuna dipendenza).
 * Si ferma quando l'app è nascosta o con "riduci movimento"; senza WebGL resta il colore di fondo.
 * Vicino al filo il grigio diventa neutro: sommato a una base bluastra, l'alone rosso virava al viola.
 * In alto sfuma nel colore di fondo della tinta, lo stesso che iOS dà alla barra di stato: niente taglio sotto l'orologio.
 *   set(r)        luce del filo in base alla quota rimasta (0–1)
 *   ripple(x, y)  onda dopo una registrazione
 *   scene(v)      scena di Oggi (0 = cifra, 1 = schede): la luce si sposta piano
 */
import { TINT_COLORS } from "./theme.js";
const RM = () => matchMedia("(prefers-reduced-motion: reduce)").matches, NOOP = { ripple() {}, set() {}, scene() {}, frame() {} };
const F = `precision highp float;uniform vec2 r;uniform float t,s,d,k;uniform vec3 ac,bl,bd;uniform vec4 w;uniform vec2 m;
float h(vec2 p){float a=0.,q=.55;for(int i=0;i<4;i++){p+=vec2(sin(p.y*1.35+t*.11+float(i)*1.7),cos(p.x*1.15-t*.09+float(i)*2.3))*.62;a+=q*sin(p.x*1.1+p.y*.8);q*=.52;p=mat2(.8,.6,-.6,.8)*p*1.42;}return a;}
void main(){vec2 u=(gl_FragCoord.xy-.5*r)/r.x;vec2 q=u*1.1+vec2(s*.2,-s*.7);float e=.012,a=h(q);vec2 n=vec2(h(q+vec2(e,0.))-a,h(q+vec2(0.,e))-a)/e;
if(w.w>0.&&w.z<3.){vec2 o=u-w.xy;float l=length(o)+.0001,x=l-w.z*.42;n+=o/l*sin(x*46.)*exp(-x*x*90.)*exp(-w.z*1.3)*1.1*w.w;}
vec3 N=normalize(vec3(-n*1.05,1.));float b=.5+.5*sin(t*.698);float g=N.y*.75+N.x*.35;
float l=smoothstep(.16,.6,g)*.8*(1.-smoothstep(.72,.93,g)*.7)+smoothstep(-.35,-.75,g)*.3;
vec3 D=bd*.8+l*vec3(.82,.84,.92)*(.36+.3*b);vec3 L=bl*.945+(l-.18)*vec3(.27,.265,.25);
float f=abs(a+.62+u.y*.35);float R=(exp(-f*46.)*.42+exp(-f*7.)*.055)*mix(.55,1.,k);R*=smoothstep(.8,1.35,length((u-vec2(0.,.28))/vec2(.6,.5)));float n0=smoothstep(0.,.006,R);D=mix(D,vec3(dot(D,vec3(1./3.))),n0);L=mix(L,vec3(dot(L,vec3(1./3.))),n0);vec3 A=mix(ac*ac,ac,smoothstep(.1,.4,R));D+=A*R*(.55+.6*b)*.86;L=mix(L,A*.9,clamp(R*(.7+.5*b),0.,1.));
D*=mix(.36,1.,smoothstep(.08,.8,length(u*vec2(1.,.75))));float z=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5;float o=m.y>m.x?smoothstep(m.x,m.y,r.y-gl_FragCoord.y):1.;gl_FragColor=vec4(mix(mix(bl,bd,d),mix(L,pow(max(D,0.),vec3(.86)),d)+z/255.,o),1.);}`;
export function createPool(c) {
  let g = null;
  try { g = c && c.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" }); } catch (e) { g = null; }
  if (!g) { if (c) c.remove(); return NOOP; }
  const sh = (T, x) => { const s = g.createShader(T); g.shaderSource(s, x); g.compileShader(s); return s; }, G = g.createProgram();
  g.attachShader(G, sh(g.VERTEX_SHADER, "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}")); g.attachShader(G, sh(g.FRAGMENT_SHADER, F)); g.linkProgram(G);
  if (!g.getProgramParameter(G, g.LINK_STATUS)) { c.remove(); return NOOP; }
  g.useProgram(G); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const l = g.getAttribLocation(G, "p"); g.enableVertexAttribArray(l); g.vertexAttribPointer(l, 2, g.FLOAT, false, 0, 0);
  const U = Object.fromEntries(["r", "t", "s", "d", "k", "ac", "bl", "bd", "w", "m"].map((n) => [n, g.getUniformLocation(G, n)]));
  const root = document.documentElement, rgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) / 255), t0 = performance.now();
  const FADE = 150; /* px di sfumatura sotto la barra di stato */
  let bar = [0, 0], sc = 0, y = 0, last = 0, k = 1, kT = 1, dark = root.dataset.theme === "dark" ? 1 : 0, wave = [0, 0, -9, 0];
  const now = () => (performance.now() - t0) / 1000 + 3;
  /* bordo basso della barra di stato, misurato dall'alto del canvas (che parte una barra più su degli elementi fissi) */
  function barEdge() {
    const b = document.getElementById("sat-probe").getBoundingClientRect(), y0 = (2 * b.height - b.top) * .7;
    return b.height ? [y0, y0 + FADE * .7] : [0, 0];
  }
  function draw() {
    const rm = RM(), W = Math.round(c.clientWidth * .7), H = Math.round(c.clientHeight * .7), T = rm ? 3 : now(), tc = TINT_COLORS[root.dataset.tint] || TINT_COLORS.rosso;
    if (!W || !H) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; g.viewport(0, 0, W, H); bar = barEdge(); }
    y = rm ? 0 : y + (Math.min(scrollY / innerHeight, 4) + sc * .8 - y) * .045; k = rm ? kT : k + (kT - k) * .05;
    const dT = root.dataset.theme === "dark" ? 1 : 0; dark = rm ? dT : dark + (dT - dark) * .12;
    g.uniform2f(U.r, W, H); g.uniform1f(U.t, T); g.uniform1f(U.s, y * .35); g.uniform1f(U.d, dark); g.uniform1f(U.k, k);
    g.uniform3fv(U.ac, tc.acc); g.uniform3fv(U.bl, rgb(tc.light)); g.uniform3fv(U.bd, rgb(tc.dark)); g.uniform2f(U.m, bar[0], bar[1]); g.uniform4f(U.w, wave[0], wave[1], T - wave[2], rm ? 0 : wave[3]); g.drawArrays(g.TRIANGLES, 0, 3);
  }
  const loop = (n) => { requestAnimationFrame(loop); if (n - last < 33 || document.hidden || RM()) return; last = n; draw(); };
  addEventListener("resize", draw); draw(); requestAnimationFrame(loop);
  new MutationObserver(draw).observe(root, { attributes: true, attributeFilter: ["data-theme", "data-tint"] });
  return { scene(v) { sc = v; }, ripple(px, py) { const R = c.getBoundingClientRect(); wave = [(px - R.width / 2) / R.width, (R.height / 2 - (py - R.top)) / R.width, now(), 1]; }, set(v) { kT = v; if (RM()) draw(); }, frame: draw };
}
