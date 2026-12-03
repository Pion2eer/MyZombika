// 3D-герой (проба): модель «Спецназ» (Mixamo-скелет) рисуется three.js в свой холст,
// холст отдаётся Phaser как текстура и стоит в контейнере героя вместо стопки срезов.
// Проекция та же, что у игры: x вправо, y вниз, высота z поднимает картинку на 0.8 px за px.
// Логика позы перенесена из просмотрщика «Проверка в деле»: ноги по ходу, корпус к прицелу,
// оружие держится от тела (приклад в правом плече, стойка «наготове»), руки — IK, кисти обхватывают оружие.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as skClone } from "three/examples/jsm/utils/SkeletonUtils.js";
import glbUrl from "./vanguard.glb?url";

/** px мира на метр (рост 1.8 м ≈ 47 px высоты) */
export const PX_PER_M = 36;
/** окно холста в px мира и где в нём ступни героя */
const BOX = 140, FOOT_X = 70, FOOT_Y = 92;
/** во сколько раз холст детальнее мира: камера игры приближает до ×2.3, плюс плотность пикселей экрана —
 *  иначе картинку растягивают и она мылится */
const RES = Math.max(3, Math.min(5, Math.round(2.3 * (window.devicePixelRatio || 1))));

type Hold = "rifle" | "shotgun" | "pistol" | "launcher";
type Model = "rifle" | "shotgun" | "pistol" | "grenade" | "bazooka" | "flamer" | "saw";
const HOLD: Record<string, Hold> = { rifle: "rifle", shotgun: "shotgun", pistol: "pistol", grenade: "pistol", bazooka: "launcher", flamer: "rifle", saw: "rifle" };
/** где кисти на оружии (единицы модели оружия, +Z — ствол): [правая, левая] */
const HANDS: Record<Hold, [number[], number[]]> = { pistol: [[-.1, -.14, -.12], [.1, -.2, -.02]], rifle: [[-.2, -.08, -.17], [.13, -.24, .38]], shotgun: [[-.2, -.08, -.19], [.1, -.15, .56]], launcher: [[-.14, -.16, .02], [.12, -.14, .42]] };
const B = { spine: "mixamorigSpine1", chest: "mixamorigSpine2", head: "mixamorigHead", ual: "mixamorigLeftArm", uar: "mixamorigRightArm", lal: "mixamorigLeftForeArm", lar: "mixamorigRightForeArm", fl: "mixamorigLeftFoot", fr: "mixamorigRightFoot", handL: "mixamorigLeftHand", handR: "mixamorigRightHand" };
const UPPER = /^mixamorig(Spine|Neck|Head|Left(Shoulder|Arm|ForeArm|Hand)|Right(Shoulder|Arm|ForeArm|Hand))/;
const UP = new THREE.Vector3(0, 1, 0);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

// ───────── общее: один WebGL-рендерер на всех героев, модель грузится один раз ─────────
let renderer: THREE.WebGLRenderer | null = null;
let template: Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }> | null = null;
let noGL = false;
function getRenderer() {
  if (noGL) throw new Error("no WebGL");
  if (!renderer) {
    noGL = true;
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: false });
    renderer.setPixelRatio(1);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    noGL = false;
  }
  return renderer;
}
function getModel() {
  if (!template) template = new Promise((ok, fail) => {
    const loader = new GLTFLoader();
    if (!glbUrl.startsWith("data:")) { loader.load(glbUrl, (g) => ok(g), undefined, fail); return; }
    // одиночный html: модель вшита как data:. Страницы-песочницы (артефакты) запрещают fetch, поэтому
    // разбираем base64 сами, а картинки грузим через <img> (ImageBitmapLoader ходит через fetch)
    try {
      const bin = atob(glbUrl.slice(glbUrl.indexOf(",") + 1)), buf = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      const w = window as any, cib = w.createImageBitmap;
      w.createImageBitmap = undefined;
      try { loader.parse(buf.buffer, "", (g) => ok(g), fail); } finally { w.createImageBitmap = cib; }
    } catch (e) { fail(e); }
  });
  return template;
}

// ───────── оружие из кубиков (в стиле просмотрщика); +Z — ствол, рукоять в нуле ─────────
const MS = (c: number, r = .6, m = .2) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, flatShading: true });
const MAT = { metal: MS(0x33373d, .45, .6), dark: MS(0x1f2226, .5, .5), wood: MS(0x8a5a2b, .8, 0), woodD: MS(0x5a3a22, .8, 0), green: MS(0x5a6a30, .7, .1), greenD: MS(0x3a4420, .7, .1), red: MS(0xb02a1a, .6, .1), steel: MS(0x9aa0a8, .35, .8), olive: MS(0x5e6e2c, .7, .1) };
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const tube = (r: number, l: number, n = 10) => new THREE.CylinderGeometry(r, r, l, n).rotateX(Math.PI / 2);
function part(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0) { const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.position.set(x, y, z); m.rotation.x = rx; g.add(m); return m; }
function flashTex() {
  const c = document.createElement("canvas"), n = 64; c.width = c.height = n; const x = c.getContext("2d")!;
  x.translate(n / 2, n / 2);
  for (let i = 0; i < 7; i++) { x.rotate(Math.PI * 2 / 7); const g = x.createLinearGradient(0, 0, n / 2, 0); g.addColorStop(0, "rgba(255,255,230,1)"); g.addColorStop(1, "rgba(255,170,40,0)"); x.fillStyle = g; x.beginPath(); x.moveTo(0, -n * .05); x.lineTo(n * (.3 + (i % 3) * .07), 0); x.lineTo(0, n * .05); x.fill(); }
  return new THREE.CanvasTexture(c);
}
let FLASH: THREE.Texture | null = null;
interface Gun { mount: THREE.Group; kick: THREE.Group; muzzle: THREE.Vector3; pump: THREE.Mesh | null; flash: THREE.Sprite; handPt: THREE.Vector3; grip: THREE.Vector3; buttT: number; handT: number }
function buildGun(type: Model, hold: Hold): Gun {
  const g = new THREE.Group(); let muzzle: THREE.Vector3, pump: THREE.Mesh | null = null;
  if (type === "pistol") {
    part(g, box(.14, .38, .2), MAT.woodD, 0, -.17, -.04, .25); part(g, box(.14, .09, .5), MAT.metal, 0, -.03, .15);
    part(g, box(.16, .16, .62), MAT.dark, 0, .07, .17); part(g, box(.05, .05, .06), MAT.dark, 0, .17, .42);
    muzzle = new THREE.Vector3(0, .07, .5);
  } else if (type === "grenade") {
    const s = new THREE.Mesh(new THREE.SphereGeometry(.16, 10, 8), MAT.olive); s.frustumCulled = false; s.position.set(0, .02, .08); g.add(s);
    part(g, box(.06, .1, .08), MAT.steel, 0, .2, .08);
    muzzle = new THREE.Vector3(0, .02, .25);
  } else if (type === "rifle") {
    part(g, box(.13, .22, .5), MAT.wood, 0, -.06, -.44, -.12); part(g, box(.16, .2, .62), MAT.metal, 0, .04, .1);
    part(g, box(.11, .3, .14), MAT.woodD, 0, -.17, -.04, .3); part(g, box(.12, .38, .17), MAT.dark, 0, -.22, .27, -.35);
    part(g, box(.15, .15, .42), MAT.wood, 0, .03, .62); part(g, tube(.035, .5), MAT.dark, 0, .06, 1.0);
    part(g, box(.04, .09, .04), MAT.dark, 0, .13, 1.16); part(g, tube(.05, .1), MAT.dark, 0, .06, 1.25);
    muzzle = new THREE.Vector3(0, .06, 1.32);
  } else if (type === "shotgun") {
    part(g, box(.14, .25, .56), MAT.wood, 0, -.07, -.45, -.1); part(g, box(.16, .21, .46), MAT.metal, 0, .03, .05);
    part(g, tube(.048, 1.0), MAT.dark, 0, .08, .75); part(g, tube(.036, .75), MAT.metal, 0, -.02, .62);
    pump = part(g, box(.16, .15, .32), MAT.woodD, 0, -.02, .56);
    muzzle = new THREE.Vector3(0, .08, 1.28);
  } else if (type === "bazooka") {
    part(g, tube(.13, 1.6, 12), MAT.green, 0, .12, .3); part(g, tube(.16, .2, 12), MAT.greenD, 0, .12, 1.1); part(g, tube(.16, .16, 12), MAT.greenD, 0, .12, -.48);
    part(g, box(.1, .28, .14), MAT.dark, 0, -.1, 0, .25); part(g, box(.1, .24, .12), MAT.dark, 0, -.08, .4, .2); part(g, box(.06, .1, .1), MAT.dark, -.12, .22, .3);
    muzzle = new THREE.Vector3(0, .12, 1.2);
  } else if (type === "flamer") {
    part(g, box(.13, .22, .45), MAT.dark, 0, -.04, -.4, -.1); part(g, box(.15, .18, .5), MAT.metal, 0, .04, .1);
    part(g, box(.11, .28, .14), MAT.woodD, 0, -.16, -.04, .3); part(g, tube(.11, .55, 12), MAT.red, 0, -.2, .3);
    part(g, tube(.04, .7, 8), MAT.dark, 0, .06, .7); part(g, tube(.06, .12, 8), MAT.steel, 0, .06, 1.06);
    muzzle = new THREE.Vector3(0, .06, 1.14);
  } else {
    // бензопила: корпус, рукоять сверху, полотно с цепью
    part(g, box(.24, .3, .5), MAT.red, 0, .0, .05); part(g, box(.06, .06, .3), MAT.dark, 0, .22, .1); part(g, box(.11, .26, .14), MAT.dark, 0, -.16, -.12, .3);
    part(g, box(.03, .16, .85), MAT.steel, 0, -.02, .7); part(g, box(.05, .2, .85), MAT.dark, 0, -.02, .7).scale.set(1, 1.1, 1.02);
    muzzle = new THREE.Vector3(0, -.02, 1.1);
  }
  if (!FLASH) FLASH = flashTex();
  const flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: FLASH, color: 0xffd27a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flash.frustumCulled = false; flash.position.copy(muzzle); flash.scale.setScalar(type === "shotgun" ? .9 : .6); flash.visible = false; g.add(flash);
  const kick = new THREE.Group(); kick.add(g);
  const mount = new THREE.Group(); mount.add(kick);
  const H = HANDS[hold], handPt = new THREE.Vector3(...H[0]), grip = new THREE.Vector3(...H[1]);
  // вдоль ствола: где кончается приклад и где правая кисть (для упора в плечо)
  let mn = Infinity; const v = new THREE.Vector3();
  g.updateMatrixWorld(true);
  g.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const pa = m.geometry.attributes.position; for (let q = 0; q < pa.count; q++) { v.fromBufferAttribute(pa, q).applyMatrix4(m.matrix); mn = Math.min(mn, v.z); } });
  return { mount, kick, muzzle, pump, flash, handPt, grip, buttT: mn, handT: handPt.z };
}

// ───────── другая форма: та же текстура со сдвигом оттенка (одна на каждый оттенок) ─────────
const recolored = new Map<string, THREE.Texture>();
function recolor(root: THREE.Object3D, hue: number) {
  root.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mt) => {
      const src = (mt as THREE.MeshStandardMaterial).map; if (!src || !src.image) return mt;
      const key = src.uuid + ":" + hue;
      let tex = recolored.get(key);
      if (!tex) {
        const img = src.image as CanvasImageSource & { width: number; height: number }, c = document.createElement("canvas");
        c.width = img.width; c.height = img.height; const x = c.getContext("2d")!;
        x.filter = `hue-rotate(${hue}deg) saturate(1.25)`; x.drawImage(img, 0, 0);
        tex = src.clone(); tex.source = new THREE.Source(c); tex.needsUpdate = true; // clone делит Source с оригиналом — свой обязателен recolored.set(key, tex);
      }
      const n = (mt as THREE.MeshStandardMaterial).clone(); n.map = tex; return n;
    });
    m.material = Array.isArray(m.material) ? mats : mats[0];
  });
}

// ───────── сам герой ─────────
export class Hero3D {
  /** холст, который Phaser берёт как текстуру */
  readonly canvas: HTMLCanvasElement;
  readonly footX = FOOT_X / BOX; readonly footY = FOOT_Y / BOX; readonly scale = 1 / RES;
  ready = false;
  /** модель не загрузилась — игра оставит старого героя */
  failed = false;
  private ctx: CanvasRenderingContext2D;
  /** силуэт для обводки (как у остальной графики игры) */
  private sil: HTMLCanvasElement; private silCtx: CanvasRenderingContext2D;
  private scene = new THREE.Scene();
  private cam = new THREE.Camera();
  private hero = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private clips: Record<string, THREE.AnimationClip> = {};
  private bones: Record<string, THREE.Object3D> = {};
  private speeds: Record<string, number> = {};
  private legs: THREE.AnimationAction | null = null; private legsName = "";
  private up: THREE.AnimationAction | null = null;
  private twisted = new Map<THREE.Object3D, [THREE.Quaternion, THREE.Vector3, THREE.Vector3]>();
  private gun: Gun | null = null; private model: Model | "" = ""; private hold: Hold = "rifle";
  // состояние позы
  private legsYaw = 0; private aimYaw = 0; private twistCur = 0; private backward = false; private turning = false;
  private headYaw = 0; private readyW = 1; private sinceShot = 9; private recoil = 0; private recoilV = 0;
  private pumpT = -1; private pumpZ = 0; private breathT = 0; private idleW = 1; private wasMuzzle = false; private flashT = 0;
  private last = 0; private lx = NaN; private ly = NaN;
  private poleR = new THREE.Vector3(); private poleL = new THREE.Vector3(); private leftT = new THREE.Vector3();

  /** hue — сдвиг цвета формы в градусах (напарники в другой форме), 0 — как у модели */
  constructor(private hue = 0) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = this.canvas.height = BOX * RES;
    this.ctx = this.canvas.getContext("2d")!;
    this.sil = document.createElement("canvas"); this.sil.width = this.sil.height = BOX * RES; this.silCtx = this.sil.getContext("2d")!;
    // косая проекция игры: экран x = X, экран y = Z − 0.8·Y (в px), глубина — ближе тот, кто южнее и выше
    const s = PX_PER_M, h = BOX / 2, oy = (FOOT_Y - h);
    this.cam.projectionMatrix.set(
      s / h, 0, 0, (FOOT_X - h) / h,
      0, .8 * s / h, -s / h, -oy / h,
      0, -1 / 6, -.8 / 6, 0,
      0, 0, 0, 1);
    this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    // свет нейтральный: день и ночь игра накладывает сама поверх всей сцены
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6a5f50, 1.7));
    const sun = new THREE.DirectionalLight(0xfff4e0, 3.0); sun.position.set(-2, 4, 3); this.scene.add(sun);
    this.scene.add(this.hero);
    getModel().then((g) => this.setup(g)).catch((e) => { this.failed = true; console.warn("hero3d: model failed", e); });
  }

  private setup(g: { scene: THREE.Object3D; animations: THREE.AnimationClip[] }) {
    const inner = skClone(g.scene); inner.rotation.y = Math.PI; // модель смотрит в −Z
    this.hero.add(inner);
    if (this.hue) recolor(inner, this.hue);
    inner.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; if ((o as THREE.Bone).isBone || o.name) this.bones[o.name] = this.bones[o.name] || o; });
    // рост 1.8 м по модели в позе связки
    this.hero.updateMatrixWorld(true);
    const bx = new THREE.Box3(), b = new THREE.Box3();
    inner.traverse((o) => { const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return; m.geometry.computeBoundingBox(); b.copy(m.geometry.boundingBox!).applyMatrix4(m.bindMatrix.clone().premultiply(m.parent!.matrixWorld)); bx.union(b); });
    const k = 1.8 / (bx.max.y - bx.min.y); inner.scale.multiplyScalar(k); inner.position.y = -bx.min.y * k;
    this.mixer = new THREE.AnimationMixer(this.hero);
    for (const cl of g.animations) {
      this.clips[cl.name] = cl;
      for (const upper of [false, true]) { const c = cl.clone(); c.tracks = c.tracks.filter((t) => UPPER.test(t.name.split(".")[0]) === upper); c.name = cl.name + (upper ? "_up" : "_low"); this.clips[c.name] = c; }
    }
    // куда смотрит лицо (в позе связки модель смотрит вдоль +Z)
    this.hero.updateMatrixWorld(true);
    const hb = this.bone("head"); if (hb) hb.userData.f = new THREE.Vector3(0, 0, 1).applyQuaternion(hb.getWorldQuaternion(new THREE.Quaternion()).invert());
    this.speeds.Run = this.measure("Run") || 3.5; this.speeds.Walk = this.measure("Walk") || 1.4;
    this.up = this.play(null, "Idle_up");
    this.ready = true;
  }
  private bone(k: keyof typeof B) { return this.bones[B[k]] || null; }
  private play(cur: THREE.AnimationAction | null, name: string, fade = .2) {
    const c = this.clips[name]; if (!c || !this.mixer) return cur;
    const a = this.mixer.clipAction(c); a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.fadeIn(fade).play();
    if (cur && cur !== a) cur.fadeOut(fade);
    return a;
  }
  private setLegs(n: string) { if (n !== this.legsName) { this.legs = this.play(this.legs, n + "_low"); this.legsName = n; } }
  /** скорость шага анимации, м/с: по следу опорной ступни */
  private measure(name: string) {
    const c = this.clips[name + "_low"], fl = this.bone("fl"), fr = this.bone("fr"); if (!c || !fl || !fr) return 0;
    const m2 = new THREE.AnimationMixer(this.hero), act = m2.clipAction(c); act.play();
    const N = 90, T = c.duration; let prev: { f: string; p: THREE.Vector3 } | null = null, dist = 0, time = 0;
    for (let i = 0; i <= N; i++) {
      m2.setTime(T * i / N); this.hero.updateMatrixWorld(true);
      const L = fl.getWorldPosition(new THREE.Vector3()), R = fr.getWorldPosition(new THREE.Vector3());
      const f = L.y < R.y ? "l" : "r", p = f === "l" ? L : R;
      if (prev && prev.f === f) { dist += Math.hypot(p.x - prev.p.x, p.z - prev.p.z); time += T / N; }
      prev = { f, p };
    }
    act.stop(); m2.uncacheRoot(this.hero);
    return time ? dist / time : 0;
  }
  // правки костей поверх анимации: микшер не перезаписывает неизменные значения, поэтому откатываем сами
  private keep(b: THREE.Object3D) { if (!this.twisted.has(b)) this.twisted.set(b, [b.quaternion.clone(), b.scale.clone(), b.position.clone()]); }
  private untwist() { for (const [b, [q, sc, ps]] of this.twisted) { b.quaternion.copy(q); b.scale.copy(sc); b.position.copy(ps); } this.twisted.clear(); }
  private twist(b: THREE.Object3D | null, ang: number, axis = UP) {
    if (!b || !ang) return;
    this.keep(b);
    const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion()), q = new THREE.Quaternion().setFromAxisAngle(axis, ang);
    b.quaternion.premultiply(pq.clone().invert().multiply(q).multiply(pq));
    b.updateMatrixWorld(true);
  }
  private aimBone(b: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) {
    const qa = new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
    const qb = b.getWorldQuaternion(new THREE.Quaternion()).premultiply(qa);
    const pq = b.parent!.getWorldQuaternion(new THREE.Quaternion()); b.quaternion.copy(pq.invert().multiply(qb));
    b.updateMatrixWorld(true);
  }
  /** две кости руки: плечо и предплечье поворачиваются так, чтобы кисть легла в цель; локоть — в сторону hint */
  private armIK(up: THREE.Object3D, lo: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, hint: THREE.Vector3) {
    this.keep(up); this.keep(lo); this.hero.updateMatrixWorld(true);
    const S = up.getWorldPosition(new THREE.Vector3()), E = lo.getWorldPosition(new THREE.Vector3()), W = end.getWorldPosition(new THREE.Vector3());
    const a = S.distanceTo(E), b = E.distanceTo(W);
    const toT = target.clone().sub(S), d = Math.min(Math.max(toT.length(), 1e-3), (a + b) * .999); toT.normalize();
    const cosA = (a * a + d * d - b * b) / (2 * a * d), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const pole = hint.clone(); pole.addScaledVector(toT, -pole.dot(toT));
    if (pole.lengthSq() < 1e-8) pole.set(0, -1, 0); pole.normalize();
    const elbow = S.clone().addScaledVector(toT, a * cosA).addScaledVector(pole, a * sinA);
    this.aimBone(up, E.clone().sub(S), elbow.clone().sub(S));
    lo.getWorldPosition(E); end.getWorldPosition(W);
    this.aimBone(lo, W.clone().sub(E), target.clone().sub(E));
  }
  /** повернуть кисть: пальцы и большой палец — куда сказано (оси берутся из костей пальцев) */
  private orientHand(hand: THREE.Object3D | null, fingersW: THREE.Vector3, thumbW: THREE.Vector3) {
    if (!hand) return;
    let U = hand.userData.ax as [THREE.Vector3, THREE.Vector3] | null | undefined;
    if (U === undefined) {
      const mid = hand.children.find((c) => /Middle1|Index1/.test(c.name)), th = hand.children.find((c) => /Thumb1/.test(c.name));
      U = hand.userData.ax = mid && th ? [mid.position.clone().normalize(), th.position.clone().normalize()] as [THREE.Vector3, THREE.Vector3] : null;
    }
    if (!U) return;
    const fl = U[0], tl = U[1].clone().addScaledVector(U[0], -U[1].dot(U[0])).normalize();
    const fw = fingersW.clone().normalize(), tw = thumbW.clone().addScaledVector(fw, -thumbW.dot(fw)).normalize();
    const ml = new THREE.Matrix4().makeBasis(fl, tl, fl.clone().cross(tl)), mw = new THREE.Matrix4().makeBasis(fw, tw, fw.clone().cross(tw));
    const qw = new THREE.Quaternion().setFromRotationMatrix(mw.multiply(ml.transpose()));
    this.keep(hand); const pq = hand.parent!.getWorldQuaternion(new THREE.Quaternion()); hand.quaternion.copy(pq.invert().multiply(qw)); hand.updateMatrixWorld(true);
  }
  /** кулак: пальцы Mixamo гнутся вокруг своей оси Z */
  private curl(hand: THREE.Object3D | null) {
    if (!hand) return;
    const ang = [1.25, 1.45, 1.0], Z = new THREE.Vector3(0, 0, 1);
    for (const c of hand.children) {
      if (!/Index1|Middle1|Ring1|Pinky1/.test(c.name)) continue;
      let b: THREE.Object3D | undefined = c;
      for (let j = 0; j < 3 && b; j++) { this.keep(b); b.quaternion.setFromAxisAngle(Z, ang[j]); b = b.children[0]; }
    }
    hand.updateMatrixWorld(true);
  }
  private setWeapon(w: string) {
    const model = (w in HOLD ? w : "rifle") as Model;
    if (model === this.model) return;
    if (this.gun) this.hero.remove(this.gun.mount);
    this.model = model; this.hold = HOLD[model];
    this.gun = buildGun(model, this.hold); this.hero.add(this.gun.mount);
    this.pumpT = -1; this.pumpZ = 0;
  }
  /** оружие от тела: стрельба — приклад в правом плече, ствол на цель; наготове — поперёк тела стволом вниз-влево */
  private placeGun() {
    const G = this.gun, sR = this.bone("uar"), eR = this.bone("lar"), hR = this.bone("handR"), sLb = this.bone("ual"); if (!G || !sR || !eR || !hR || !sLb) return;
    this.hero.updateMatrixWorld(true);
    const g = this.legsYaw + this.twistCur, f = new THREE.Vector3(Math.sin(g), 0, Math.cos(g)), right = new THREE.Vector3(-Math.cos(g), 0, Math.sin(g));
    const S = sR.getWorldPosition(new THREE.Vector3()), E = eR.getWorldPosition(new THREE.Vector3()), H = hR.getWorldPosition(new THREE.Vector3());
    const L = S.distanceTo(E) + E.distanceTo(H), w = this.readyW, sc = .5, stock = Math.max(.05, (G.handT - G.buttT) * sc);
    let hp: THREE.Vector3, fwdW: THREE.Vector3;
    if (this.hold === "pistol") {
      const C = S.clone().lerp(sLb.getWorldPosition(new THREE.Vector3()), .5);
      const pF = C.clone().addScaledVector(f, .88 * L).addScaledVector(right, .03).addScaledVector(UP, -.12 * L);
      const pR = C.clone().addScaledVector(f, .5 * L).addScaledVector(right, .02).addScaledVector(UP, -.72 * L);
      hp = pF.lerp(pR, w);
      fwdW = f.clone().lerp(f.clone().multiplyScalar(.55).addScaledVector(UP, -.85).normalize(), w).normalize();
    } else if (this.hold === "launcher") {
      // базука лежит трубой на правом плече: низ трубы чуть позади рукояти — на плечо; наготове ствол чуть опущен
      fwdW = f.clone().addScaledVector(UP, -.3 * w).normalize();
      const upL = UP.clone().addScaledVector(fwdW, -UP.dot(fwdW)).normalize();
      const qL = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fwdW.clone().cross(upL).negate(), upL, fwdW));
      const contact = new THREE.Vector3(0, -.01, -.12).multiplyScalar(sc).applyQuaternion(qL);
      const top = S.clone().addScaledVector(UP, .07).addScaledVector(right, .02);
      hp = top.sub(contact).add(G.handPt.clone().multiplyScalar(sc).applyQuaternion(qL));
    } else {
      const Bt = S.clone().addScaledVector(f, .04 * L).addScaledVector(right, .02 * L).addScaledVector(UP, -.04 * L);
      const hpF = Bt.addScaledVector(f, stock);
      const hpR = S.clone().addScaledVector(f, .38 * L).addScaledVector(right, -.2 * L).addScaledVector(UP, -.8 * L);
      const dR = f.clone().multiplyScalar(.6).addScaledVector(right, -.6).addScaledVector(UP, -.38).normalize();
      hp = hpF.lerp(hpR, w); fwdW = f.clone().lerp(dR, w).normalize();
    }
    const upW = UP.clone().lerp(f, this.hold === "launcher" ? 0 : w * .4); upW.addScaledVector(fwdW, -upW.dot(fwdW)).normalize();
    const gm = new THREE.Matrix4().makeBasis(fwdW, upW, fwdW.clone().cross(upW));
    const gb = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
    const q = new THREE.Quaternion().setFromRotationMatrix(gm.multiply(gb.transpose()));
    const pos = hp.sub(G.handPt.clone().multiplyScalar(sc).applyQuaternion(q));
    const m = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(sc, sc, sc)).premultiply(this.hero.matrixWorld.clone().invert());
    m.decompose(G.mount.position, G.mount.quaternion, G.mount.scale);
    G.mount.updateMatrixWorld(true);
    // локти: при стрельбе правый поднят в сторону, наготове оба вниз; левый всегда под оружием
    this.poleR.copy(right).multiplyScalar(1 - .5 * w).addScaledVector(UP, -.3 - .9 * w).addScaledVector(f, -.15);
    this.poleL.copy(UP).multiplyScalar(-1).addScaledVector(right, -.3);
    const kb = G.kick;
    if (this.hold === "pistol") {
      const gRt = fwdW.clone().cross(upW).normalize();
      this.leftT.copy(kb.localToWorld(G.handPt.clone())).addScaledVector(gRt, -.06).addScaledVector(upW, -.03).addScaledVector(fwdW, .01);
    } else if (G.pump) this.leftT.copy(G.pump.parent!.localToWorld(G.pump.position.clone().add(new THREE.Vector3(.1, -.15, 0))));
    else this.leftT.copy(kb.localToWorld(G.grip.clone()));
  }

  /** дуло в позе стрельбы, м: высота и сдвиг вбок от линии прицела (вправо) — откуда игра целится в курсор */
  aimH = 1.45; aimS = 0; aimF = .9;
  /** точка на экране (px от ступней), из которой ствол при стрельбе идёт ровно в курсор под углом a */
  aimFrom(a: number) {
    const s = PX_PER_M, rx = -Math.sin(a), ry = Math.cos(a);
    return { x: rx * this.aimS * s, y: ry * this.aimS * s - .8 * this.aimH * s, f: this.aimF * s };
  }
  /** где сейчас дуло на экране, px относительно ступней (x вправо, y вниз; высота уже поднята проекцией) */
  muzzleOff(): { x: number; y: number; dx: number; dy: number; k: number; reach: number } | null {
    const G = this.gun; if (!this.ready || !G) return null;
    const p = G.kick.localToWorld(G.muzzle.clone()), q = G.kick.localToWorld(G.muzzle.clone().add(new THREE.Vector3(0, 0, 1)));
    const x = p.x * PX_PER_M, y = (p.z - .8 * p.y) * PX_PER_M, dx = q.x * PX_PER_M - x, dy = (q.z - .8 * q.y) * PX_PER_M - y, d = Math.hypot(dx, dy);
    // dx, dy — куда смотрит ствол на экране (единичный; ствол прямо на зрителя даёт короткую проекцию — тогда d мало)
    // где луч ствола упрётся в землю (px по экрану вдоль dx, dy); ствол не вниз — бесконечно
    const down = p.y - q.y, reach = down > 1e-3 ? (p.y / down) * d : Infinity;
    return { x, y, dx: d > 1e-3 ? dx / d : 0, dy: d > 1e-3 ? dy / d : 0, k: d, reach };
  }
  /**
   * Кадр героя. a — куда целится (угол игры: 0 — вправо, π/2 — вниз), ma — куда идёт, moving 0..1,
   * muzzle — идёт выстрел, weapon — что в руках; x, y — где герой в мире (для скорости шага).
   */
  pose(a: number, ma: number, moving: number, muzzle: boolean, weapon: string, x: number, y: number) {
    if (!this.ready || !this.mixer) return;
    const now = performance.now(), dt = Math.min(.1, this.last ? (now - this.last) / 1000 : 1 / 60); this.last = now;
    const spdPx = isNaN(this.lx) ? 0 : Math.hypot(x - this.lx, y - this.ly) / Math.max(dt, 1e-3); this.lx = x; this.ly = y;
    this.setWeapon(weapon);
    // угол игры → поворот модели (вперёд модели = (sin, cos) в осях X,Z = x,y игры)
    this.aimYaw = Math.atan2(Math.cos(a), Math.sin(a));
    let target = this.legsYaw, clip = "Idle", rate = 1;
    if (moving > .1) {
      const moveYaw = Math.atan2(Math.cos(ma), Math.sin(ma)), off = Math.abs(wrap(this.aimYaw - moveYaw));
      this.backward = this.backward ? off > 1.45 : off > 2.0;
      const v = spdPx / PX_PER_M;
      if (!this.backward) { target = moveYaw; clip = "Run"; rate = Math.max(.6, Math.min(1.8, v / this.speeds.Run)); }
      else { target = moveYaw + Math.PI; clip = "Walk"; rate = -Math.max(.6, Math.min(2.2, v / this.speeds.Walk)); }
    } else {
      this.backward = false;
      const need = wrap(this.aimYaw - this.legsYaw);
      this.turning = this.turning ? Math.abs(need) > .05 : Math.abs(need) > .8;
      if (this.turning) target = this.aimYaw;
    }
    let d = wrap(target - this.legsYaw); const step = (Math.abs(d) > 1.5 ? 14 : 9) * dt;
    if (Math.abs(d) > 2.2) { const rel = wrap(this.aimYaw - this.legsYaw); if (rel * d < 0 && Math.abs(rel) > .15) d -= Math.sign(d) * Math.PI * 2; }
    this.legsYaw = wrap(this.legsYaw + Math.max(-step, Math.min(step, d)));
    if (this.fall) { this.fall = 0; this.hero.position.y = 0; if (this.gun) this.gun.mount.visible = true; }
    this.hero.quaternion.setFromAxisAngle(UP, this.legsYaw);
    this.setLegs(clip); if (this.legs) this.legs.timeScale = rate;
    this.idleW += ((moving > .1 ? 0 : 1) - this.idleW) * Math.min(1, dt * 3);
    // выстрел: отдача, вспышка, у дробовика — передёрнуть цевьё
    if (muzzle && !this.wasMuzzle) { this.recoilV += 9; this.sinceShot = 0; this.flashT = .06; if (this.model === "shotgun") this.pumpT = 0; }
    this.wasMuzzle = muzzle;
    if (muzzle) this.sinceShot = Math.min(this.sinceShot, .05);
    this.sinceShot += dt;
    const rt = this.sinceShot < .6 ? 0 : 1; this.readyW += (rt - this.readyW) * Math.min(1, dt * (rt ? 3 : 14));
    this.untwist();
    this.mixer.update(dt);
    this.hero.updateMatrixWorld(true);
    // корпус к прицелу (не больше ~80°, остальное доворачивают ноги), при стрельбе — левым плечом вперёд
    const err = this.twistCur + wrap(this.aimYaw - this.legsYaw - this.twistCur);
    const tw = Math.max(-1.4, Math.min(1.4, err)), tStep = 7 * dt;
    this.twistCur += Math.max(-tStep, Math.min(tStep, tw - this.twistCur));
    this.twist(this.bone("spine"), this.twistCur * .5); this.twist(this.bone("chest"), this.twistCur * .5);
    if (this.hold !== "pistol") { const bl = (this.model === "shotgun" ? .85 : .5) * (1 - this.readyW); this.twist(this.bone("spine"), -bl * .4); this.twist(this.bone("chest"), -bl * .6); }
    // дыхание: грудь поднимается, корпус оседает чуть позже ног
    this.breathT += dt;
    const ph = this.breathT * Math.PI * 2 / 3.4, br = Math.sin(ph), lag = Math.sin(ph - .9), wB = .35 + .65 * this.idleW;
    const ax = new THREE.Vector3(-Math.cos(this.aimYaw), 0, Math.sin(this.aimYaw));
    this.twist(this.bone("spine"), -.035 * lag * wB, ax);
    this.twist(this.bone("chest"), .03 * br * wB - this.recoil * .1, ax);
    // голова смотрит туда, куда стреляет (быстрее рук)
    const hb = this.bone("head");
    if (hb && hb.userData.f) {
      const hq = hb.getWorldQuaternion(new THREE.Quaternion());
      const fv = (hb.userData.f as THREE.Vector3).clone().applyQuaternion(hq), faceYaw = Math.atan2(fv.x, fv.z);
      this.headYaw += wrap(this.aimYaw - this.headYaw) * Math.min(1, dt * 18);
      this.twist(hb, Math.max(-1.3, Math.min(1.3, wrap(this.headYaw - faceYaw))));
    }
    // отдача (пружина) и цевьё
    // пружина устойчива только мелкими шагами: при низком fps (dt до 0.1 с) иначе раскачивается до бесконечности
    for (let t = dt; t > 1e-6; t -= 1 / 120) { const h = Math.min(t, 1 / 120); this.recoilV += (-260 * this.recoil - 26 * this.recoilV) * h; this.recoil += this.recoilV * h; }
    if (this.pumpT >= 0) { this.pumpT += dt; const k = this.pumpT - .25; this.pumpZ = k > 0 && k < .32 ? -Math.sin(k / .32 * Math.PI) * .16 : 0; if (k > .32) this.pumpT = -1; }
    const G = this.gun;
    if (G) {
      if (G.pump) G.pump.position.z = .56 + this.pumpZ;
      G.kick.position.set(0, 0, -this.recoil * .12);
      this.flashT -= dt; G.flash.visible = this.flashT > 0; if (G.flash.visible) G.flash.material.rotation = Math.random() * 6;
      this.placeGun();
      if (this.readyW < .15) {
        // запомнить, где дуло, когда оружие вскинуто (с этой точки игра строит угол на курсор)
        const m = G.kick.localToWorld(G.muzzle.clone()), ho = this.hero.position, ca = Math.sin(this.aimYaw), sa = Math.cos(this.aimYaw);
        this.aimH += (m.y - ho.y - this.aimH) * .2; this.aimS += (-(m.x - ho.x) * sa + (m.z - ho.z) * ca - this.aimS) * .2; this.aimF += ((m.x - ho.x) * ca + (m.z - ho.z) * sa - this.aimF) * .2;
      }
      const ur = this.bone("uar"), lr = this.bone("lar"), hr = this.bone("handR"), ua = this.bone("ual"), la = this.bone("lal"), hl = this.bone("handL");
      if (ur && lr && hr) this.armIK(ur, lr, hr, G.kick.localToWorld(G.handPt.clone()), this.poleR);
      if (ua && la && hl) this.armIK(ua, la, hl, this.leftT.clone(), this.poleL);
      // кисти обхватывают оружие
      G.kick.updateMatrixWorld(true);
      const gF = new THREE.Vector3(0, 0, 1).transformDirection(G.kick.matrixWorld), gU = new THREE.Vector3(0, 1, 0).transformDirection(G.kick.matrixWorld), gR = gF.clone().cross(gU).normalize();
      this.orientHand(hr, gR.clone().multiplyScalar(-.35).addScaledVector(gF, .7).addScaledVector(gU, -.45), gU.clone().addScaledVector(gF, .5));
      if (this.hold === "pistol") this.orientHand(hl, gR.clone().multiplyScalar(.75).addScaledVector(gU, .45).addScaledVector(gF, .1), gF.clone().addScaledVector(gU, .4));
      else if (this.model === "shotgun") this.orientHand(hl, gR.clone().multiplyScalar(.8).addScaledVector(gU, .35).addScaledVector(gF, .25), gF.clone().addScaledVector(gU, .2));
      else this.orientHand(hl, gR.clone().addScaledVector(gU, -.25).addScaledVector(gF, -.15), gU.clone().addScaledVector(gF, .2));
      this.curl(hl);
    }
    this.draw();
  }
  private fall = 0; private lastLie = 0;
  /** павший: валится на бок, спиной к тому, куда смотрел (вбок — чтобы на экране было видно, что лежит), оружие выпадает */
  lie() {
    if (!this.ready) return;
    const now = performance.now(), dt = Math.min(.1, this.lastLie && now - this.lastLie < 200 ? (now - this.lastLie) / 1000 : 1 / 60); this.lastLie = now;
    if (this.fall >= 1 && this.gun && !this.gun.mount.visible) return; // уже лежит — картинка не меняется
    this.fall = Math.min(1, this.fall + dt * 2.6);
    const e = 1 - (1 - this.fall) * (1 - this.fall);
    const side = Math.sin(this.legsYaw) > 0 ? 1 : -1; // смотрел на восток — падает на запад, и наоборот
    this.hero.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), side * e * Math.PI / 2 * .96).multiply(new THREE.Quaternion().setFromAxisAngle(UP, this.legsYaw));
    this.hero.position.y = .12 * e;
    if (this.gun) this.gun.mount.visible = this.fall < .35;
    this.hero.updateMatrixWorld(true);
    this.draw();
  }
  private draw() {
    let r: THREE.WebGLRenderer;
    try { r = getRenderer(); } catch (e) { this.failed = true; this.ready = false; console.warn("hero3d: no WebGL", e); return; }
    if (r.domElement.width !== this.canvas.width) r.setSize(this.canvas.width, this.canvas.height, false);
    r.render(this.scene, this.cam);
    const W = this.canvas.width, c = this.ctx, sc = this.silCtx;
    // тёмная обводка ~0.6 px мира: силуэт, сдвинутый во все стороны, под картинкой
    sc.globalCompositeOperation = "source-over"; sc.clearRect(0, 0, W, W); sc.drawImage(r.domElement, 0, 0);
    sc.globalCompositeOperation = "source-in"; sc.fillStyle = "#1e1610"; sc.fillRect(0, 0, W, W);
    c.clearRect(0, 0, W, W);
    const o = Math.max(1, Math.round(RES * .6));
    for (const [dx, dy] of [[-o, 0], [o, 0], [0, -o], [0, o], [-o, -o], [o, o], [-o, o], [o, -o]]) c.drawImage(this.sil, dx, dy);
    c.filter = "saturate(1.25) contrast(1.08)"; c.drawImage(r.domElement, 0, 0); c.filter = "none";
  }
}
