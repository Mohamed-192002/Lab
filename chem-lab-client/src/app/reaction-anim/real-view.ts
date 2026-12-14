import { AfterViewInit, Component, DestroyRef, ElementRef, NgZone, computed, inject, input, signal, viewChild } from '@angular/core';
import type * as ThreeNS from 'three';
import { AnalysisResult, SpeciesResult } from '../core/models';
import { Conditions } from './conditions';
import { rnd } from './inside-scene';
import { CLEAR, Look, colorWord, flameOf, lookOf, stateWord } from './real-look';
import { Phase, compKey, parse, phaseOf, pretty } from './substances';
import { T, clamp, progress, smooth } from './timeline';

type Three = typeof ThreeNS;
type V3 = [number, number, number];

interface Sub {
  sp: SpeciesResult;
  n: number;
  phase: Phase;
  look: Look;
  label: string;
}

/** Which bench set-up shows the reaction best. */
type Scenario = 'beaker' | 'tube' | 'burn' | 'jet' | 'jar';

const K = (f: string) => compKey(parse(f));
const ALKALI = new Set(['Li', 'Na', 'K', 'Rb', 'Cs'].map(K));

/** Reaction window helpers (all pure functions of the clock). */
const act = (t: number) => smooth((t - T.shake) / 0.6) * (1 - 0.85 * smooth((t - T.done + 0.6) / 1.8));
const showReact = (t: number) => 1 - smooth((t - T.shake + 0.3) / 0.5);
const showObs = (t: number) => smooth((t - T.shake - 0.6) / 0.5) * (1 - smooth((t - T.done + 0.5) / 0.5));
const showProd = (t: number) => smooth((t - T.done + 0.3) / 0.5);

/**
 * "Real substances": the reaction on a lab bench with the actual materials — shiny zinc granules, blue copper sulfate
 * solution, a magnesium ribbon burning with a white flame — and what students really observe (bubbles, precipitate,
 * color change, droplets, smoke, heat). Every position is a function of the shared clock, like the other views.
 */
@Component({
  selector: 'chem-real-view',
  templateUrl: './real-view.html',
  styleUrls: ['./views.scss', './inside-view.scss', './real-view.scss'],
})
export class RealView implements AfterViewInit {
  readonly time = input.required<number>();
  readonly analysis = input.required<AnalysisResult>();
  readonly rc = input.required<number[]>();
  readonly pc = input.required<number[]>();
  readonly cond = input.required<Conditions>();
  readonly deltaH = input<number | null>(null);

  private host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private tagBox = viewChild.required<ElementRef<HTMLDivElement>>('tags');
  private zone = inject(NgZone);
  private destroyed = false;
  private cleanup: (() => void)[] = [];

  readonly loading = signal(true);
  readonly failed = signal<string | null>(null);

  readonly setup = computed(() => {
    const a = this.analysis();
    const inWater = a.reactants.some((s) => s.state === 'aq' || s.state === 'l' || s.formula === 'H2O');
    const side = (list: SpeciesResult[], n: number[]): Sub[] => list
      .filter((sp) => Object.keys(sp.atoms).length)
      .map((sp) => {
        const phase = phaseOf(sp, inWater);
        return { sp, n: n[list.indexOf(sp)] ?? 1, phase, look: lookOf(sp, phase), label: pretty(sp.formula, sp.charge) };
      });
    const r = side(a.reactants, this.rc());
    const p = side(a.products, this.pc());
    const isO2 = (x: Sub) => compKey(x.sp.atoms) === K('O2');
    const liquids = r.filter((x) => x.look.form === 'solution' || x.look.form === 'liquid');
    const solids = r.filter((x) => x.phase === 's');
    const gases = r.filter((x) => x.phase === 'g');

    let scenario: Scenario = 'jar';
    if (liquids.length) scenario = 'beaker';
    else if (gases.some(isO2) && gases.length >= 2) scenario = 'jet';
    else if (gases.some(isO2) && solids.length) scenario = 'burn';
    else if (solids.length) scenario = 'tube';

    const water = p.find((x) => compKey(x.sp.atoms) === K('H2O'));
    return {
      r, p, scenario, liquids, solids, gases,
      fuel: scenario === 'jet' ? gases.find((x) => !isO2(x))! : scenario === 'burn' ? solids[0] : null,
      gasOut: p.filter((x) => x.phase === 'g'),
      ppt: p.filter((x) => x.phase === 's' && !x.look.metal),
      metalOut: p.filter((x) => x.phase === 's' && x.look.metal),
      liqOut: p.filter((x) => (x.phase === 'aq' || x.phase === 'l') && x !== water),
      solidOut: p.filter((x) => x.phase === 's'),
      water: scenario !== 'beaker' ? water ?? null : null,
      alkali: scenario === 'beaker' && solids.some((x) => ALKALI.has(compKey(x.sp.atoms))),
    };
  });

  readonly heated = computed(() => this.cond().heat || (this.cond().temp ?? 0) > 40);

  /** Thermometer reading for the HUD. */
  readonly hud = computed(() => {
    const t = this.time();
    const c = this.cond();
    const h = this.deltaH();
    let target = c.temp ?? (c.heat ? 150 : 25);
    if (!c.heat && c.temp === null && h !== null && Math.abs(h) > 5) target = h < 0 ? 25 + Math.min(55, -h / 8) : Math.max(4, 25 - Math.min(18, h / 8));
    const sc = this.setup().scenario;
    if (sc === 'burn' || sc === 'jet') target = Math.max(target, 600);
    return { temp: Math.round(25 + (target - 25) * smooth((t - T.approach) / (T.done - T.approach))), target };
  });

  private yaw = 0;
  private pitch = 0;
  private zoom = 1;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.cleanup.forEach((f) => f());
    });
  }

  ngAfterViewInit() {
    this.zone.runOutsideAngular(() => {
      this.start().catch((e) => {
        console.error(e);
        this.failed.set('المتصفح ده مش بيدعم الرسم ثلاثي الأبعاد (WebGL)');
        this.loading.set(false);
      });
    });
  }

  resetView() {
    this.yaw = 0;
    this.pitch = 0;
    this.zoom = 1;
  }

  private async start() {
    const THREE = await import('three');
    const { RoomEnvironment } = await import('three/examples/jsm/environments/RoomEnvironment.js');
    const { EffectComposer } = await import('three/examples/jsm/postprocessing/EffectComposer.js');
    const { RenderPass } = await import('three/examples/jsm/postprocessing/RenderPass.js');
    const { UnrealBloomPass } = await import('three/examples/jsm/postprocessing/UnrealBloomPass.js');
    const { OutputPass } = await import('three/examples/jsm/postprocessing/OutputPass.js');
    if (this.destroyed) return;

    const S = this.setup();
    const c = this.cond();
    const dH = this.deltaH();
    const heat = this.heated();
    const host = this.host().nativeElement;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.prepend(renderer.domElement);
    this.cleanup.push(() => { renderer.dispose(); renderer.domElement.remove(); });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#1d2127');
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.55;

    const camera = new THREE.PerspectiveCamera(34, 2, 0.05, 60);
    scene.add(new THREE.HemisphereLight('#e8eef7', '#3a3430', 0.5));
    const key = new THREE.DirectionalLight('#fff6ea', 1.4);
    key.position.set(2.5, 5, 3);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -3;
    key.shadow.camera.right = key.shadow.camera.top = 3;
    key.shadow.radius = 4;
    key.shadow.bias = -0.0008;
    scene.add(key);
    const fill = new THREE.DirectionalLight('#cfe0ff', 0.5);
    fill.position.set(-3, 2.5, 2);
    scene.add(fill);

    const ups: ((t: number) => void)[] = [];
    const textures: ThreeNS.Texture[] = [envTex];
    const add = <O extends ThreeNS.Object3D>(o: O, parent: ThreeNS.Object3D = scene): O => { parent.add(o); return o; };
    const shadow = <O extends ThreeNS.Object3D>(o: O): O => { o.traverse((x) => { x.castShadow = true; x.receiveShadow = true; }); return o; };

    // ---------- materials ----------
    const glassMat = () => new THREE.MeshPhysicalMaterial({
      // glass has almost no diffuse color: a white one makes it look frosted
      color: '#5f6b78', roughness: 0.14, metalness: 0, transparent: true, opacity: 0.1, clearcoat: 0.4,
      clearcoatRoughness: 0.16, envMapIntensity: 1.3, side: THREE.DoubleSide, depthWrite: false,
    });
    const steel = new THREE.MeshStandardMaterial({ color: '#b8bcc2', metalness: 1, roughness: 0.28 });
    const darkSteel = new THREE.MeshStandardMaterial({ color: '#3b3f45', metalness: 0.8, roughness: 0.45 });
    const solidMat = (l: Look) => l.metal
      ? new THREE.MeshStandardMaterial({ color: l.color ?? '#a1a1aa', metalness: 1, roughness: 0.3 })
      : l.form === 'crystals'
        ? new THREE.MeshPhysicalMaterial({ color: l.color ?? '#f1f5f9', roughness: 0.15, clearcoat: 1, envMapIntensity: 1.4 })
        : new THREE.MeshStandardMaterial({ color: l.color ?? '#f1f5f9', roughness: 0.92 });
    const glowTex = canvasTex(THREE, 64, (g) => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.25, 'rgba(255,255,255,0.6)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    });
    const smokeTex = canvasTex(THREE, 128, (g) => {
      for (let i = 0; i < 18; i++) {
        const x = 64 + (rnd(i, 1) - 0.5) * 50;
        const y = 64 + (rnd(i, 2) - 0.5) * 50;
        const r = 20 + rnd(i, 3) * 30;
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, 'rgba(255,255,255,0.22)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, 128, 128);
      }
    });
    textures.push(glowTex, smokeTex);

    // ---------- the room: tiled wall + bench ----------
    const tiles = canvasTex(THREE, 256, (g) => {
      g.fillStyle = '#6f7672';
      g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#4f5552';
      g.lineWidth = 4;
      for (let i = 0; i <= 256; i += 64) {
        g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
        g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
      }
    });
    tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
    tiles.repeat.set(10, 5);
    textures.push(tiles);
    const wall = add(new THREE.Mesh(new THREE.PlaneGeometry(16, 8), new THREE.MeshStandardMaterial({ map: tiles, roughness: 0.6 })));
    wall.position.set(0, 3, -2.6);
    wall.receiveShadow = true;
    const bench = add(new THREE.Mesh(new THREE.BoxGeometry(16, 0.3, 5.4), new THREE.MeshStandardMaterial({ color: '#25292e', roughness: 0.42, metalness: 0.05 })));
    bench.position.set(0, -0.15, 0);
    bench.receiveShadow = true;

    // ---------- reusable lab pieces ----------
    const lathe = (pts: [number, number][], seg = 48) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
    const glass = (geo: ThreeNS.BufferGeometry, parent: ThreeNS.Object3D = scene) => {
      const m = add(new THREE.Mesh(geo, glassMat()), parent);
      m.renderOrder = 10;
      return m;
    };
    /** A flat disc of glass (bottoms / lids): a separate mesh keeps the wall's normals clean (no glare, no spokes). */
    const disc = (r: number, y: number, parent: ThreeNS.Object3D) => {
      const m = glass(new THREE.CircleGeometry(r, 56), parent);
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      return m;
    };
    /** Volume marks printed on a beaker (white lines + ml numbers), like real lab glass. */
    const marks = (r: number, h: number, parent: ThreeNS.Object3D) => {
      const tex = canvasTex(THREE, 256, (g) => {
        g.clearRect(0, 0, 256, 256);
        g.strokeStyle = 'rgba(255,255,255,0.9)';
        g.fillStyle = 'rgba(255,255,255,0.9)';
        g.font = 'bold 20px sans-serif';
        g.lineWidth = 3;
        for (let i = 1; i <= 9; i++) {
          const y = 256 - i * 25;
          const big = i % 2 === 0;
          g.beginPath(); g.moveTo(150, y); g.lineTo(big ? 210 : 185, y); g.stroke();
          if (big) g.fillText(String(i * 50), 150, y - 5);
        }
      });
      textures.push(tex);
      const geo = new THREE.CylinderGeometry(r + 0.003, r + 0.003, h * 0.85, 48, 1, true, -0.9, 1.1);
      geo.translate(0, h * 0.425 + 0.05, 0);
      const m = add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.75 })), parent);
      m.renderOrder = 11;
    };
    /** A beaker: walls with a pouring lip + a separate bottom. */
    const vessel = (r: number, h: number, parent: ThreeNS.Object3D, withMarks = false) => {
      glass(lathe([[r - 0.03, 0], [r, 0.03], [r, h], [r + 0.03, h + 0.02], [r + 0.035, h + 0.03]], 56), parent);
      disc(r - 0.03, 0.001, parent);
      add(new THREE.Mesh(new THREE.TorusGeometry(r + 0.02, 0.012, 8, 56), glassMat()), parent).rotation.x = Math.PI / 2;
      parent.children[parent.children.length - 1].position.y = h + 0.02;
      if (withMarks) marks(r, h, parent);
    };

    /**
     * A liquid filling a cylinder from y=0 up to the level. It refracts what is behind it (transmission) and takes
     * its color from absorption, so a blue solution looks deep blue in the middle and clear water looks like water.
     * `op` keeps the old meaning: ~0.16 clear, ~0.75 colored, > 0.8 turns cloudy (precipitate).
     */
    const liquid = (r: number, parent: ThreeNS.Object3D = scene) => {
      const geo = new THREE.CylinderGeometry(r, r, 1, 56);
      geo.translate(0, 0.5, 0);
      const mat = new THREE.MeshPhysicalMaterial({
        color: '#ffffff', transmission: 1, thickness: 1.2, ior: 1.33, roughness: 0.03, attenuationColor: '#ffffff',
        attenuationDistance: 0.5, envMapIntensity: 1, depthWrite: false, specularIntensity: 1,
      });
      const m = add(new THREE.Mesh(geo, mat), parent);
      m.renderOrder = 2;
      const white = new THREE.Color('#ffffff');
      return { m, mat, set: (level: number, color: ThreeNS.Color, op: number) => {
        m.visible = level > 0.005;
        m.scale.set(1, Math.max(level, 0.001), 1);
        const cloud = clamp((op - 0.8) / 0.12);
        const strength = clamp((op - 0.16) / 0.6);
        // transmission alone looks grey on a dark bench: part of the color comes from the lit surface + a little glow
        mat.attenuationColor.copy(white).lerp(color, strength);
        mat.attenuationDistance = 0.15 + 1.3 * (1 - strength);
        mat.color.copy(white).lerp(color, Math.min(1, strength + 0.8 * cloud));
        mat.emissive.copy(color);
        mat.emissiveIntensity = 0.35 * strength + 0.12 * cloud;
        mat.envMapIntensity = 1 - 0.5 * strength;
        mat.transmission = 1 - 0.5 * strength - 0.45 * cloud;
        mat.roughness = 0.04 + 0.5 * cloud;
      } };
    };

    const burner = (x: number, z: number) => {
      const g = shadow(add(new THREE.Group()));
      g.position.set(x, 0, z);
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.05, 32), darkSteel), g).position.y = 0.025;
      const barrel = add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.42, 24), steel), g);
      barrel.position.y = 0.26;
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 24), darkSteel), g).position.y = 0.12;
      const outerGeo = new THREE.ConeGeometry(0.075, 0.55, 24, 1, true);
      outerGeo.translate(0, 0.275, 0);
      const innerGeo = new THREE.ConeGeometry(0.04, 0.22, 24, 1, true);
      innerGeo.translate(0, 0.11, 0);
      const fm = (col: string, o: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2.2), transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const outer = add(new THREE.Mesh(outerGeo, fm('#3d63ff', 0.4)), g);
      const inner = add(new THREE.Mesh(innerGeo, fm('#9fd0ff', 0.85)), g);
      outer.position.y = inner.position.y = 0.47;
      outer.castShadow = inner.castShadow = false;
      const light = add(new THREE.PointLight('#6f8dff', 0, 2.5), g);
      light.position.y = 0.5;
      return (level: number, t: number) => {
        const f = level * (1 + 0.05 * Math.sin(t * 6.3) + 0.03 * Math.sin(t * 9.7));
        outer.visible = inner.visible = level > 0.01;
        outer.scale.set(level, f, level);
        inner.scale.set(level, f, level);
        // kept low and under the flame: a strong light right under a glass tube makes a huge glare streak
        light.intensity = 0.35 * level;
      };
    };

    /** A clamp stand holding something at (x, y, z) from the back-left. */
    const stand = (x: number, y: number, z: number) => {
      const g = shadow(add(new THREE.Group()));
      const bx = x - 1.0;
      const bz = z - 0.55;
      const base = add(new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.05, 0.45), darkSteel), g);
      base.position.set(bx, 0.025, bz);
      const rod = add(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, y + 0.6, 16), steel), g);
      rod.position.set(bx, (y + 0.6) / 2, bz);
      const dx = x - bx;
      const dz = z - bz;
      const len = Math.hypot(dx, dz);
      const arm = add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, len, 12), steel), g);
      arm.position.set(bx + dx / 2, y, bz + dz / 2);
      arm.rotation.set(0, -Math.atan2(dz, dx), Math.PI / 2);
      add(new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.08), darkSteel), g).position.set(bx, y, bz);
      return g;
    };

    /** A steel gas cylinder with a valve and a rubber hose to `to`. Returns the point above its valve (for the label). */
    const hoseMat = new THREE.MeshStandardMaterial({ color: '#b4532a', roughness: 0.7 });
    const gasBottle = (x: number, z: number, body: string, to: V3): V3 => {
      const g = shadow(add(new THREE.Group()));
      g.position.set(x, 0, z);
      const paint = new THREE.MeshStandardMaterial({ color: body, metalness: 0.35, roughness: 0.4 });
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 1.0, 32), paint), g).position.y = 0.5;
      add(new THREE.Mesh(new THREE.SphereGeometry(0.15, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), paint), g).position.y = 1.0;
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.12, 16), steel), g).position.y = 1.18;
      const knob = add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 20), darkSteel), g);
      knob.position.y = 1.26;
      const valve: V3 = [x + 0.06, 1.18, z];
      const mid: V3 = [(valve[0] + to[0]) / 2, Math.max(valve[1], to[1]) + 0.15, (valve[2] + to[2]) / 2];
      const hose = add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([valve, mid, to].map((p) => new THREE.Vector3(...p))), 40, 0.025, 10), hoseMat));
      hose.castShadow = true;
      return [x, 1.45, z];
    };
    /** Usual paint of lab gas cylinders. */
    const bottleColor = (s: Sub) => ({ [K('O2')]: '#e8e8e8', [K('H2')]: '#b3261e', [K('N2')]: '#2b2b2b', [K('Cl2')]: '#d4c21a', [K('CO2')]: '#5f6b73', [K('NH3')]: '#d8d2a8', [K('CH4')]: '#a33b2b' } as Record<string, string>)[compKey(s.sp.atoms)] ?? '#4b6a88';

    /** Soft sprites rising from a point: gas, steam, smoke. */
    const wisps = (count: number, color: string, opacity: number, from: (i: number) => V3, rate: (t: number) => number,
      o: { rise?: number; size?: number; life?: number; spread?: number; fall?: boolean } = {}) => {
      const { rise = 0.9, size = 0.35, life = 2.2, spread = 0.35, fall = false } = o;
      const list = Array.from({ length: count }, () => {
        const sp = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, color, transparent: true, depthWrite: false, opacity: 0 })));
        sp.renderOrder = 12;
        return sp;
      });
      ups.push((t) => list.forEach((sp, i) => {
        const age = (t + rnd(i, 31) * life) % life;
        const born = t - age;
        const k = age / life;
        const on = born > 0 ? rate(born) : 0;
        const [x, y, z] = from(i);
        const dir = fall ? -0.35 : 1;
        sp.position.set(x + (rnd(i, 32) - 0.5) * spread * k + Math.sin(t * 0.9 + i) * 0.05 * k, y + dir * rise * k, z + (rnd(i, 33) - 0.5) * spread * k);
        const s = size * (0.5 + 1.3 * k);
        sp.scale.set(s, s, s);
        sp.material.opacity = opacity * on * Math.sin(Math.PI * k);
        sp.material.rotation = rnd(i, 34) * 6 + k * 0.6;
      }));
    };

    /** Bubbles rising from sources to a surface. */
    const sphere = new THREE.SphereGeometry(1, 12, 10);
    const bubbleMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0, transparent: true, opacity: 0.4, envMapIntensity: 2.5, clearcoat: 1, depthWrite: false });
    const bubbles = (count: number, size: number, sources: () => V3[], top: () => number, rate: (t: number) => number, spread = 0.05) => {
      const mesh = add(new THREE.InstancedMesh(sphere, bubbleMat, count));
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      const mtx = new THREE.Matrix4();
      ups.push((t) => {
        const src = sources();
        const yTop = top();
        for (let i = 0; i < count; i++) {
          const life = 0.55 + rnd(i, 71) * 0.7;
          const age = (t + rnd(i, 72) * life) % life;
          const born = t - age;
          const s0 = src[i % src.length];
          const k = age / life;
          const on = src.length && born > 0 && rate(born) > rnd(i, 73) && yTop - s0[1] > 0.03;
          const r = on ? size * (0.5 + rnd(i, 74)) * (0.7 + 0.6 * k) : 0;
          mtx.makeScale(r, r, r).setPosition(
            s0[0] + (rnd(i, 75) - 0.5) * spread * 2 + Math.sin(t * 4 + i) * 0.008,
            s0[1] + (yTop - s0[1]) * k,
            s0[2] + (rnd(i, 76) - 0.5) * spread * 2,
          );
          mesh.setMatrixAt(i, mtx);
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
    };

    /** Fire made of glowing sprites + a light (burning solid, gas jet). */
    const fire = (color: string, at: () => V3, height: number, width: number, strength = 1) => {
      const col = new THREE.Color(color);
      const list = Array.from({ length: 9 }, (_, i) => {
        const sp = add(new THREE.Sprite(new THREE.SpriteMaterial({
          map: glowTex, color: col.clone().multiplyScalar((i < 3 ? 2.6 : 1.6) * strength), transparent: true, blending: THREE.AdditiveBlending,
          depthWrite: false, toneMapped: false,
        })));
        sp.renderOrder = 14;
        return sp;
      });
      const light = add(new THREE.PointLight(color, 0, 6, 1.6));
      return (level: number, t: number) => {
        const [x, y, z] = at();
        list.forEach((sp, i) => {
          const k = ((t * 1.3 + i / list.length) % 1);
          const core = i < 3;
          const hh = core ? 0.15 + i * 0.08 : k * height;
          sp.position.set(x + Math.sin(t * 2.3 + i * 2) * width * 0.15 * (core ? 0.3 : k), y + hh, z + Math.cos(t * 1.9 + i) * width * 0.1);
          const s = (core ? width * 1.4 : width * (1.3 - 0.8 * k)) * level;
          sp.scale.set(s, s * 1.3, s);
          sp.material.opacity = (core ? 0.9 : 0.7 * (1 - k)) * Math.min(1, strength);
          sp.visible = level > 0.01;
        });
        light.position.set(x, y + height * 0.4, z);
        light.intensity = 9 * strength * level * (1 + 0.08 * Math.sin(t * 7));
      };
    };

    const dropletMat = new THREE.MeshPhysicalMaterial({ color: '#eef6ff', roughness: 0, transparent: true, opacity: 0.7, envMapIntensity: 2.5, clearcoat: 1, depthWrite: false });
    /** Water droplets that condense on cold glass. */
    const droplets = (count: number, spot: (i: number) => V3, grow: (t: number) => number) => {
      const mesh = add(new THREE.InstancedMesh(sphere, dropletMat, count));
      mesh.renderOrder = 11;
      mesh.frustumCulled = false;
      const mtx = new THREE.Matrix4();
      ups.push((t) => {
        const gk = grow(t);
        for (let i = 0; i < count; i++) {
          const k = clamp((gk - rnd(i, 81) * 0.7) / 0.3);
          const r = 0.012 + rnd(i, 82) * 0.022;
          mtx.makeScale(r * k, r * k * 1.2, r * k * 0.6).setPosition(...spot(i));
          mesh.setMatrixAt(i, mtx);
        }
        mesh.instanceMatrix.needsUpdate = true;
      });
    };

    /** Pieces of a solid (granules, chips, crystals, pellets, powder, lump). */
    const pieceGeo = (l: Look, i: number): ThreeNS.BufferGeometry => {
      switch (l.form) {
        case 'chips': return new THREE.DodecahedronGeometry(0.075, 0).scale(1, 0.55, 0.8);
        case 'crystals': return new THREE.OctahedronGeometry(0.055, 0).scale(1, 1.5, 0.8);
        case 'pellets': return new THREE.SphereGeometry(0.05, 16, 10).scale(1, 0.45, 1);
        case 'powder': return new THREE.IcosahedronGeometry(0.028, 0);
        case 'lump': return new THREE.DodecahedronGeometry(i === 0 ? 0.11 : 0.08, 1).scale(1, 0.75, 0.9);
        case 'ribbon': return new THREE.BoxGeometry(0.35, 0.012, 0.05);
        default: return new THREE.IcosahedronGeometry(0.055, 0).scale(1, 0.8, 1.1);
      }
    };
    const pieceCount = (l: Look) => (l.form === 'powder' ? 26 : l.form === 'lump' ? 2 : l.form === 'ribbon' ? 3 : 9);

    // ---------- tags (HTML labels that follow 3D points) ----------
    const tagBox = this.tagBox().nativeElement;
    interface Tag { el: HTMLElement; at: () => V3; show: (t: number) => number }
    const tagsList: Tag[] = [];
    const tag = (kind: 'react' | 'obs' | 'prod', title: string, sub: string, at: () => V3, show: (t: number) => number) => {
      const el = document.createElement('div');
      el.className = `rtag ${kind}`;
      const b = document.createElement('b');
      b.textContent = title;
      el.appendChild(b);
      if (sub) {
        const s = document.createElement('small');
        s.textContent = sub;
        el.appendChild(s);
      }
      tagBox.appendChild(el);
      tagsList.push({ el, at, show });
    };
    this.cleanup.push(() => tagsList.forEach((x) => x.el.remove()));
    const nameLine = (x: Sub) => `${x.label}${x.look.ar ? ' · ' + x.look.ar : ''}`;
    const lookLine = (x: Sub) => `${stateWord(x.look)} ${colorWord(x.look.color)}`;
    const reactTag = (x: Sub, at: () => V3) => tag('react', nameLine(x), lookLine(x), at, showReact);
    const prodTag = (x: Sub, at: () => V3, extra = '') => tag('prod', nameLine(x), extra || lookLine(x), at, showProd);
    const obsTag = (text: string, at: () => V3) => tag('obs', text, '', at, showObs);

    const exo = dH !== null && dH < -20;
    const endo = dH !== null && dH > 20;
    const rx = (t: number) => progress(t);
    const col = new THREE.Color();
    const colA = new THREE.Color();
    const colB = new THREE.Color();
    let target: V3 = [0, 0.8, 0];
    let camDist = 4.3;

    // =====================================================================================
    if (S.scenario === 'beaker') {
      const R = 0.55;
      const H = 1.3;
      const by = heat ? 0.78 : 0;
      target = [0, by + 0.6, 0];
      camDist = heat ? 4.0 : 3.4;
      const beaker = new THREE.Group();
      beaker.position.y = by;
      add(beaker);
      vessel(R, H, beaker, true);
      const liq = liquid(R - 0.012, beaker);
      liq.m.position.y = 0.006;

      if (heat) {
        const flame = burner(0, 0);
        const tri = shadow(add(new THREE.Group()));
        for (let i = 0; i < 3; i++) {
          const a = (i / 3) * Math.PI * 2 + 0.5;
          const leg = add(new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, by, 10), darkSteel), tri);
          leg.position.set(Math.cos(a) * 0.5, by / 2, Math.sin(a) * 0.5);
        }
        const ring = add(new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.02, 8, 40), darkSteel), tri);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = by - 0.01;
        const gauze = add(new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.01, 0.95), new THREE.MeshStandardMaterial({ color: '#6b6f75', metalness: 0.6, roughness: 0.6 })), tri);
        gauze.position.y = by - 0.005;
        ups.push((t) => flame(smooth((t - T.approach) / 0.5), t));
      }

      // thermometer leaning in the beaker
      const thermo = new THREE.Group();
      add(thermo, beaker);
      thermo.position.set(R * 0.5, 0.04, -0.12);
      thermo.rotation.z = -0.2;
      const tube = glass(new THREE.CylinderGeometry(0.022, 0.022, 1.55, 16), thermo);
      tube.position.y = 0.775;
      const red = new THREE.MeshStandardMaterial({ color: '#d1202f', roughness: 0.3, emissive: '#5a0008' });
      add(new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), red), thermo).position.y = 0.035;
      const colGeo = new THREE.CylinderGeometry(0.009, 0.009, 1, 8);
      colGeo.translate(0, 0.5, 0);
      const column = add(new THREE.Mesh(colGeo, red), thermo);
      column.position.y = 0.05;
      const tMax = Math.max(120, this.hud().target + 30);
      ups.push(() => { column.scale.y = 0.05 + 1.35 * clamp((this.hud().temp + 10) / (tMax + 10)); });

      const main = S.liquids[0];
      const poured = S.liquids[1] ?? null;
      const tint = (l: Look | null, out: ThreeNS.Color) => { out.set(l?.color ?? CLEAR); return l?.color ? 0.78 : 0.16; };
      const mainVol = poured ? 0.42 : 0.55;
      const pourVol = poured ? 0.3 : 0;
      const afterLook = S.liqOut.find((x) => x.look.color)?.look ?? null;
      const pptLook = S.ppt[0]?.look ?? null;
      const pourAt = (t: number) => clamp((t - 2.35) / 0.7);
      const level = (t: number) => mainVol + pourVol * pourAt(t);

      // second solution in a small beaker that is poured in
      if (poured) {
        const r2 = 0.3;
        const h2 = 0.72;
        const small = new THREE.Group();
        add(small);
        vessel(r2, h2, small);
        const l2 = liquid(r2 - 0.01, small);
        const home: V3 = [1.35, 0, 0.35];
        const spot: V3 = [R + r2 + 0.02, by + H + 0.12, 0];
        const streamMat = new THREE.MeshPhysicalMaterial({ color: poured.look.color ?? CLEAR, transparent: true, opacity: poured.look.color ? 0.85 : 0.45, roughness: 0, envMapIntensity: 2, depthWrite: false });
        const streamGeo = new THREE.CylinderGeometry(0.022, 0.028, 1, 12);
        streamGeo.translate(0, -0.5, 0);
        const stream = add(new THREE.Mesh(streamGeo, streamMat));
        stream.renderOrder = 4;
        const spout = new THREE.Vector3();
        reactTag(poured, () => [small.position.x, small.position.y + h2 + 0.15, small.position.z]);
        ups.push((t) => {
          const go = smooth((t - 1.6) / 0.5) * (1 - smooth((t - 3.35) / 0.5));
          const tilt = smooth((t - 2.05) / 0.35) * (1 - smooth((t - 3.0) / 0.35));
          small.position.set(home[0] + (spot[0] - home[0]) * go, home[1] + (spot[1] - home[1]) * go + Math.sin(go * Math.PI) * 0.15, home[2] + (spot[2] - home[2]) * go);
          small.rotation.z = tilt * 1.85;
          const f = pourAt(t);
          const c2 = tint(poured.look, col);
          l2.set(0.5 * (1 - f) * (1 - 0.6 * tilt), col, c2);
          small.updateMatrixWorld();
          spout.set(-r2 - 0.02, h2, 0).applyMatrix4(small.matrixWorld);
          const surf = by + level(t) * H;
          stream.visible = tilt > 0.85 && f > 0 && f < 1;
          stream.position.copy(spout);
          stream.scale.y = Math.max(0.01, spout.y - surf);
        });
      }

      // solids that are dropped in from a watch glass
      const dish: V3 = [-1.3, 0, 0.45];
      const dishMesh = shadow(add(new THREE.Mesh(lathe([[0.001, 0.012], [0.2, 0.02], [0.32, 0.06]], 40), glassMat())));
      dishMesh.position.set(...dish);
      dishMesh.visible = S.solids.length > 0;
      interface Piece { m: ThreeNS.Mesh; mat: ThreeNS.MeshStandardMaterial; from: V3; rest: V3; ts: number; alkali: boolean; sub: Sub }
      const pieces: Piece[] = [];
      S.solids.forEach((sb, si) => {
        const alkali = ALKALI.has(compKey(sb.sp.atoms));
        const n = alkali ? 1 : pieceCount(sb.look);
        const mat = solidMat(sb.look) as ThreeNS.MeshStandardMaterial;
        for (let i = 0; i < n; i++) {
          const m = shadow(add(new THREE.Mesh(alkali ? new THREE.SphereGeometry(0.07, 20, 14).scale(1.2, 0.7, 1) : pieceGeo(sb.look, i), mat)));
          m.rotation.set(rnd(i, 11 + si) * 6, rnd(i, 12 + si) * 6, rnd(i, 13 + si) * 6);
          const a = rnd(i, 14 + si) * Math.PI * 2;
          const d = Math.sqrt(rnd(i, 15 + si)) * (alkali ? 0 : R * 0.6);
          pieces.push({
            m, mat, alkali, sub: sb,
            from: [dish[0] + Math.cos(a) * d * 0.25, 0.05 + rnd(i, 16) * 0.03, dish[2] + Math.sin(a) * d * 0.25],
            rest: [Math.cos(a) * d, by + 0.04 + rnd(i, 17) * 0.02, Math.sin(a) * d],
            ts: T.approach + 0.2 + si * 0.25 + i * 0.035,
          });
        }
        reactTag(sb, () => [dish[0], 0.45, dish[2]]);
      });
      const coat = S.metalOut[0]?.look.color ?? null;
      const ringMesh = add(new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })));
      ringMesh.rotation.x = -Math.PI / 2;
      const restPos = (p: Piece, t: number): V3 => {
        if (!p.alkali) return p.rest;
        const a = (t - p.ts) * 2.4;
        return [Math.cos(a) * 0.22, by + level(t) * H - 0.01, Math.sin(a * 1.3) * 0.18];
      };
      const startColors = pieces.map((p) => p.mat.color.clone());
      ups.push((t) => {
        const r = rx(t);
        pieces.forEach((p, i) => {
          const u1 = smooth((t - p.ts) / 0.4);
          const u2 = clamp((t - p.ts - 0.4) / 0.45);
          const top: V3 = [p.rest[0] * 0.4, by + H + 0.35, p.rest[2] * 0.4];
          let pos: V3;
          if (u2 <= 0) pos = [p.from[0] + (top[0] - p.from[0]) * u1, p.from[1] + (top[1] - p.from[1]) * u1 + Math.sin(u1 * Math.PI) * 0.3, p.from[2] + (top[2] - p.from[2]) * u1];
          else {
            const end = restPos(p, t);
            const k = 1 - (1 - u2) * (1 - u2);
            pos = [top[0] + (end[0] - top[0]) * k, top[1] + (end[1] - top[1]) * k, top[2] + (end[2] - top[2]) * k];
          }
          p.m.position.set(...pos);
          const used = p.alkali ? 1 - 0.95 * r : 1 - 0.85 * r;
          const sc = coat ? 1 : used;
          p.m.scale.setScalar(Math.max(0.02, sc));
          if (coat) {
            p.mat.color.copy(startColors[i]).lerp(col.set(coat), r);
            p.mat.roughness = 0.3 + 0.5 * r;
          }
        });
        const tr = (pieces[0]?.ts ?? 99) + 0.55;
        const rk = clamp((t - tr) / 0.6);
        ringMesh.visible = rk > 0 && rk < 1;
        ringMesh.position.y = by + level(t) * H + 0.004;
        ringMesh.scale.setScalar(0.05 + rk * 0.42);
        (ringMesh.material as ThreeNS.MeshBasicMaterial).opacity = 0.5 * (1 - rk);
      });

      // gas reactants bubble in through a delivery tube
      if (S.gases.length) {
        const pts = [new THREE.Vector3(-1.6, 1.4 + by, -0.2), new THREE.Vector3(-0.6, by + H + 0.3, -0.2), new THREE.Vector3(-0.15, by + H * 0.6, -0.15), new THREE.Vector3(-0.15, by + 0.08, -0.15)];
        glass(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.03, 10));
        bubbles(40, 0.03, () => [[-0.15, by + 0.08, -0.15]], () => by + level(0) * H, (t) => smooth((t - T.approach) / 0.4) * (1 - smooth((t - T.done) / 0.8)), 0.02);
        reactTag(S.gases[0], () => [-1.2, by + 1.6, -0.2]);
      }

      // product gas: bubbles rising from the solid (or all over)
      if (S.gasOut.length) {
        const src = () => {
          const live = pieces.filter((p) => p.m.position.y < by + level(this.time()) * H);
          return live.length ? live.map((p) => [p.m.position.x, p.m.position.y + 0.03, p.m.position.z] as V3)
            : Array.from({ length: 12 }, (_, i) => [Math.cos(i * 2.4) * R * 0.6 * rnd(i, 3), by + 0.03, Math.sin(i * 2.4) * R * 0.6 * rnd(i, 4)] as V3);
        };
        bubbles(170, S.alkali ? 0.018 : 0.026, src, () => by + level(this.time()) * H, act);
        const g0 = S.gasOut[0];
        if (g0.look.color) wisps(10, g0.look.color, 0.5, () => [0, by + H, 0], act, { rise: 0.9 });
        obsTag(`🫧 فقاعات ${g0.look.ar || 'غاز'} ${g0.label}`, () => [R * 0.15, by + H * 0.55, R]);
        prodTag(g0, () => [0, by + H + 0.45, 0], `غاز ${colorWord(g0.look.color)} بيطلع فقاعات`);
      }

      // precipitate: the liquid turns cloudy, then grains settle on the bottom
      if (pptLook) {
        const grains = add(new THREE.InstancedMesh(sphere, new THREE.MeshStandardMaterial({ color: new THREE.Color(pptLook.color ?? '#f8fafc').multiplyScalar(0.8), roughness: 0.95 }), 260));
        grains.frustumCulled = false;
        const layerGeo = new THREE.CylinderGeometry(R - 0.015, R - 0.015, 1, 48);
        layerGeo.translate(0, 0.5, 0);
        const layer = add(new THREE.Mesh(layerGeo, new THREE.MeshStandardMaterial({ color: new THREE.Color(pptLook.color ?? '#f8fafc').multiplyScalar(0.8), roughness: 1 })));
        layer.position.y = by + 0.004;
        const mtx = new THREE.Matrix4();
        ups.push((t) => {
          const surf = level(t) * H;
          for (let i = 0; i < 260; i++) {
            const t0 = T.shake + rnd(i, 41) * 2.2;
            const y0 = by + 0.05 + rnd(i, 42) * (surf - 0.08);
            const a = rnd(i, 43) * Math.PI * 2;
            const d = Math.sqrt(rnd(i, 44)) * (R - 0.06);
            const y = Math.max(by + 0.02 + rnd(i, 45) * 0.03, y0 - Math.max(0, t - t0) * (0.12 + rnd(i, 46) * 0.2));
            const s = t > t0 ? 0.008 + rnd(i, 47) * 0.012 : 0;
            mtx.makeScale(s, s, s).setPosition(Math.cos(a) * d + Math.sin(t * 0.8 + i) * 0.01, y, Math.sin(a) * d);
            grains.setMatrixAt(i, mtx);
          }
          grains.instanceMatrix.needsUpdate = true;
          layer.scale.y = 0.001 + 0.07 * smooth((t - T.rearr) / (T.end - T.rearr));
        });
        obsTag(`⬇ راسب ${colorWord(pptLook.color)} بيتكوّن`, () => [-R * 0.3, by + 0.25, R]);
        prodTag(S.ppt[0], () => [-R * 0.2, by + 0.05, R * 0.9], `راسب ${colorWord(pptLook.color)} في القاع`);
      }

      // liquid color: main → mixed with the poured one → products (cloudy while a precipitate forms)
      const startOp = tint(main.look, colA);
      const mixOp = poured ? tint(poured.look, colB) : startOp;
      const mixColor = new THREE.Color().copy(colA);
      if (poured) {
        if (main.look.color && poured.look.color) mixColor.lerp(colB, 0.4);
        else if (poured.look.color) mixColor.copy(colB);
      }
      const mixedOp = poured ? Math.max(startOp, mixOp) * (main.look.color && poured.look.color ? 1 : 0.85) : startOp;
      const endColor = new THREE.Color(afterLook?.color ?? CLEAR);
      const endOp = afterLook?.color ? 0.72 : 0.16;
      const startColor = colA.clone();
      ups.push((t) => {
        const f = pourAt(t);
        const r = rx(t);
        col.copy(startColor).lerp(mixColor, f).lerp(endColor, r);
        let op = startOp + (mixedOp - startOp) * f;
        op += (endOp - op) * r;
        if (pptLook) {
          const cloud = smooth((t - T.shake) / 1.0) * (1 - smooth((t - T.rearr - 0.3) / 2.6));
          col.lerp(colB.set(pptLook.color ?? '#f8fafc'), 0.75 * cloud);
          op = op + (0.92 - op) * cloud;
        }
        liq.set(level(t) * H, col, op);
      });

      reactTag(main, () => [-R * 0.9, by + H * 0.45, R * 0.4]);
      const changed = (main.look.color ?? '') !== (afterLook?.color ?? '') || (poured?.look.color && !afterLook?.color);
      if (changed && !pptLook && colorWord(poured?.look.color ?? main.look.color) !== colorWord(afterLook?.color ?? null)) obsTag(`🎨 لون المحلول بيتغير: ${colorWord(poured?.look.color ?? main.look.color)} ← ${colorWord(afterLook?.color ?? null)}`, () => [-R, by + H * 0.4, 0.3]);
      if (coat) obsTag(`طبقة ${colorWord(coat)} بتترسب على ${S.solids[0].look.ar || 'الفلز'}`, () => [0, by + 0.12, R]);
      else if (S.solids.length && !S.alkali) obsTag(`${S.solids[0].look.ar || S.solids[0].label} بيدوب ويختفي`, () => [0.25, by + 0.1, R]);
      if (S.alkali) obsTag('بيجري على سطح المية ويفوّر', () => [0, by + level(9) * H + 0.15, 0.2]);
      if (exo && !heat) obsTag('🌡️ الكاس بيسخن', () => [R * 0.9, by + H * 0.85, 0]);
      if (endo && !heat) obsTag('❄️ الكاس بيبرد', () => [R * 0.9, by + H * 0.85, 0]);
      const sol = S.liqOut.find((x) => x.phase === 'aq') ?? S.liqOut[0];
      if (sol) prodTag(sol, () => [-R * 0.85, by + H * 0.3, R * 0.3], `فاضل في ${afterLook?.color ? 'المحلول ' + colorWord(afterLook.color) : 'المحلول الشفاف'}`);
      if (S.metalOut[0]) prodTag(S.metalOut[0], () => [0.2, by + 0.08, R * 0.7], `طبقة ${colorWord(coat)} على القطع`);

      // steam over a hot liquid
      if (this.hud().target >= 70) {
        wisps(14, '#ffffff', 0.35, (i) => [(rnd(i, 51) - 0.5) * R, by + level(9) * H + 0.05, (rnd(i, 52) - 0.5) * R], (t) => smooth((t - T.brk) / 1.2), { rise: 1.1, size: 0.4 });
      }
    }

    // =====================================================================================
    else if (S.scenario === 'tube') {
      target = [0, 0.95, 0];
      const tube = shadow(new THREE.Group());
      add(tube);
      tube.position.set(0.12, 0.82, 0);
      tube.rotation.z = 0.5;
      // test tube: an open cylinder + a round bottom (separate meshes keep the normals clean)
      const wallGeo = new THREE.CylinderGeometry(0.11, 0.11, 1.2, 40, 1, true);
      wallGeo.translate(0, 0.71, 0);
      const tubeWall = glass(wallGeo, tube);
      // the fill light glints along a tilted tube and turns it into a white bar: keep its specular low
      // nothing liquid inside, so the tube can be real refracting glass (transmission)
      const tubeMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', transmission: 1, thickness: 0.03, ior: 1.5, roughness: 0.04, envMapIntensity: 1.2, side: THREE.DoubleSide });
      (tubeWall.material as ThreeNS.Material).dispose();
      tubeWall.material = tubeMat;
      const bottomGeo = new THREE.SphereGeometry(0.11, 40, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
      bottomGeo.translate(0, 0.11, 0);
      const tubeBottom = glass(bottomGeo, tube);
      (tubeBottom.material as ThreeNS.Material).dispose();
      tubeBottom.material = tubeMat;
      const lip = add(new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.01, 8, 40), glassMat()), tube);
      lip.rotation.x = Math.PI / 2;
      lip.position.y = 1.31;
      stand(-0.35, 1.35, 0);
      const flame = burner(0.12, 0);
      const solid = S.solids[0];
      const outSolid = S.solidOut[0] ?? null;
      const mats = S.solids.map((x) => solidMat(x.look) as ThreeNS.MeshStandardMaterial);
      const grains = S.solids.flatMap((sb, si) => Array.from({ length: 36 }, (_, i) => {
        const m = add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.03 + rnd(i, 3) * 0.016, 0), mats[si]), tube);
        const a = rnd(i, 4 + si) * Math.PI * 2;
        const d = Math.sqrt(rnd(i, 5 + si)) * 0.075;
        m.position.set(Math.cos(a) * d, 0.035 + rnd(i, 6 + si) * 0.11 + (Math.abs(Math.cos(a) * d) > 0.06 ? 0.03 : 0), Math.sin(a) * d);
        return { m, si };
      }));
      const startCols = mats.map((m) => m.color.clone());
      const endCol = new THREE.Color(outSolid?.look.color ?? '#e5e7eb');
      const glowC = new THREE.Color('#ff4a0a');
      const mouth = new THREE.Vector3();
      ups.push((t) => {
        flame(smooth((t - T.approach) / 0.5), t);
        const r = rx(t);
        mats.forEach((m, i) => {
          if (outSolid) m.color.copy(startCols[i]).lerp(endCol, r);
          m.emissive.copy(glowC);
          m.emissiveIntensity = (exo ? 1.4 : 0.5) * act(t) * Math.max(0.3, 1 - r * 0.6);
        });
        const left = outSolid ? 1 : 1 - 0.9 * r;
        grains.forEach((g) => g.m.scale.setScalar(left));
      });
      tube.updateMatrixWorld();
      mouth.set(0, 1.32, 0).applyMatrix4(tube.matrixWorld);
      const bottom = new THREE.Vector3(0, 0.08, 0).applyMatrix4(tube.matrixWorld);
      reactTag(solid, () => [bottom.x - 0.2, bottom.y + 0.35, 0.1]);
      for (const gOut of S.gasOut.slice(0, 2)) {
        wisps(14, gOut.look.color ?? '#f1f5f9', gOut.look.color ? 0.55 : 0.16, () => [mouth.x, mouth.y, mouth.z], act, { rise: 0.9 });
        prodTag(gOut, () => [mouth.x - 0.1, mouth.y + 0.5, 0], `غاز ${colorWord(gOut.look.color)} بيطلع من فوهة الأنبوبة`);
      }
      if (S.water) {
        droplets(40, (i) => {
          const p = new THREE.Vector3(Math.cos(rnd(i, 61) * 6.28) * 0.105, 0.85 + rnd(i, 62) * 0.4, Math.sin(rnd(i, 61) * 6.28) * 0.105);
          return p.applyMatrix4(tube.matrixWorld).toArray() as V3;
        }, (t) => smooth((t - T.brk) / (T.done - T.brk)));
        obsTag('💧 قطرات مية على الجزء البارد من الأنبوبة', () => [mouth.x + 0.2, mouth.y - 0.1, 0.2]);
      }
      if (outSolid && colorWord(solid.look.color) !== colorWord(outSolid.look.color)) obsTag(`🎨 اللون بيتغير: ${colorWord(solid.look.color)} ← ${colorWord(outSolid.look.color)}`, () => [bottom.x + 0.3, bottom.y + 0.1, 0.2]);
      if (outSolid) {
        prodTag(outSolid, () => [bottom.x - 0.2, bottom.y + 0.3, 0.1]);
      }
      if (exo) obsTag('🔥 الخليط بيتوهج أحمر', () => [bottom.x - 0.45, bottom.y - 0.05, 0.2]);
    }

    // =====================================================================================
    else if (S.scenario === 'burn') {
      const fuel = S.fuel!;
      const ribbon = fuel.look.form === 'ribbon';
      target = [0, 0.75, 0];
      camDist = 3.6;
      const flame = burner(0, 0);
      // a white heat-proof tile under everything (the ash falls on it)
      const tile = shadow(add(new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.025, 1.0), new THREE.MeshStandardMaterial({ color: '#e7e2d6', roughness: 0.85 }))));
      tile.position.set(-0.15, 0.0125, 0.05);
      const mat = solidMat(fuel.look) as ThreeNS.MeshStandardMaterial;
      const fl = flameOf(fuel.sp);
      const dazzle = fl === '#ffffff';
      const ignite = T.brk - 0.4;
      const burning = (t: number) => smooth((t - ignite) / 0.35) * (1 - smooth((t - T.done) / 0.6));
      const burnt = (t: number) => clamp((t - ignite) / (T.done - ignite));
      const glowC = new THREE.Color('#ff5a10');
      const ash = S.solidOut[0] ?? null;
      let burnAt: (t: number) => V3;
      let holder: V3;
      const parts: ThreeNS.Mesh[] = [];

      if (ribbon) {
        // crucible tongs hold the ribbon from the right; its free end sits in the hottest part of the flame
        const tip: V3 = [0.28, 0.96, 0.02];
        const handle: V3 = [1.25, 1.12, 0.35];
        const tongs = shadow(add(new THREE.Group()));
        for (const dz of [-0.018, 0.018]) {
          const a = new THREE.Vector3(...tip).add(new THREE.Vector3(0, 0, dz * 0.4));
          const b = new THREE.Vector3(...handle).add(new THREE.Vector3(0, 0, dz * 3));
          const len = a.distanceTo(b);
          const rod = add(new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, len, 10), steel), tongs);
          rod.position.copy(a).add(b).multiplyScalar(0.5);
          rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        }
        const ringGeo = new THREE.TorusGeometry(0.06, 0.011, 8, 24);
        for (const dz of [-0.07, 0.07]) {
          const ring = add(new THREE.Mesh(ringGeo, steel), tongs);
          ring.position.set(handle[0] + 0.05, handle[1] + 0.02, handle[2] + dz);
          ring.rotation.y = Math.PI / 2;
        }
        const LEN = 0.5;
        const geo = new THREE.BoxGeometry(LEN, 0.006, 0.07);
        geo.translate(-LEN / 2, 0, 0);
        const strip = shadow(add(new THREE.Mesh(geo, mat)));
        strip.position.set(...tip);
        strip.rotation.z = -0.12;
        strip.rotation.x = -1.2; // show the flat side of the ribbon, not its edge
        parts.push(strip);
        burnAt = (t) => {
          const left = LEN * (1 - burnt(t));
          return [tip[0] - Math.cos(0.12) * left, tip[1] + Math.sin(0.12) * left, tip[2]];
        };
        holder = [handle[0] - 0.1, handle[1] + 0.15, handle[2]];
        ups.push((t) => { strip.scale.x = Math.max(0.01, 1 - burnt(t)); });
      } else {
        // a deflagrating spoon on a stand, over the burner
        const cupY = 0.98;
        stand(0, cupY + 0.5, 0);
        const rod = shadow(add(new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 10), steel)));
        rod.position.set(0, cupY + 0.25, 0);
        const cup = shadow(add(new THREE.Mesh(lathe([[0.001, -0.04], [0.13, -0.025], [0.16, 0.04]], 28), steel)));
        cup.position.set(0, cupY, 0);
        for (let i = 0; i < pieceCount(fuel.look); i++) {
          const m = shadow(add(new THREE.Mesh(pieceGeo(fuel.look, i), mat)));
          const a = rnd(i, 21) * 6.28;
          const d = Math.sqrt(rnd(i, 22)) * 0.09;
          m.position.set(Math.cos(a) * d, cupY + 0.01 + rnd(i, 23) * 0.04, Math.sin(a) * d);
          parts.push(m);
        }
        burnAt = () => [0, cupY, 0];
        holder = [0.3, cupY + 0.3, 0.1];
        ups.push((t) => parts.forEach((p) => p.scale.setScalar(Math.max(0.02, 1 - 0.95 * burnt(t)))));
      }

      // the solid product: white ash that drops onto the tile (or stays in the spoon)
      if (ash) {
        const ashMat = solidMat(ash.look);
        const pile = shadow(add(new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.06, 20, 3), ashMat)));
        const pileAt: V3 = ribbon ? [0.05, 0.055, 0.02] : [0, 0.98 + 0.02, 0];
        pile.position.set(...pileAt);
        const bits = add(new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), ashMat, 40));
        bits.frustumCulled = false;
        const mtx = new THREE.Matrix4();
        ups.push((t) => {
          pile.scale.setScalar(0.03 + 0.97 * burnt(t));
          for (let i = 0; i < 40; i++) {
            const t0 = ignite + rnd(i, 24) * (T.done - ignite);
            const k = clamp((t - t0) / 0.7);
            const from = burnAt(t0);
            const y = from[1] + (pileAt[1] - from[1]) * k * k;
            const s = ribbon && t > t0 && k < 1 ? 0.012 + rnd(i, 25) * 0.01 : 0;
            mtx.makeScale(s, s, s).setPosition(from[0] + (pileAt[0] - from[0]) * k + (rnd(i, 26) - 0.5) * 0.08, y, from[2] + (rnd(i, 27) - 0.5) * 0.08);
            bits.setMatrixAt(i, mtx);
          }
          bits.instanceMatrix.needsUpdate = true;
        });
        prodTag(ash, () => [pileAt[0] - 0.35, pileAt[1] + 0.12, 0.3], `${stateWord(ash.look)} ${colorWord(ash.look.color)} — ${ribbon ? 'بيقع على البلاطة' : 'فاضل في المعلقة'}`);
      }

      const burnFire = fire(fl, () => burnAt(this.time()), dazzle ? 0.3 : 0.45, dazzle ? 0.22 : 0.24, dazzle ? 0.85 : 0.9);
      ups.push((t) => {
        flame(smooth((t - T.approach) / 0.5), t);
        burnFire(burning(t), t);
        mat.emissive.copy(glowC);
        mat.emissiveIntensity = 0.8 * smooth((t - T.shake) / 1) * (1 - burnt(t));
      });
      reactTag(fuel, () => holder);
      const o2 = S.gases.find((x) => compKey(x.sp.atoms) === K('O2'));
      if (o2) reactTag(o2, () => [-0.75, 1.15, 0.3]);
      obsTag(`🔥 بيولّع بلهب ${colorWord(fl)}${dazzle ? ' ساطع جداً' : ''}`, () => [-0.45, 1.3, 0.2]);
      for (const gOut of S.gasOut.slice(0, 1)) {
        wisps(14, gOut.look.color ?? '#e5e7eb', gOut.look.color ? 0.5 : 0.2, (i) => burnAt(ignite + rnd(i, 29) * 3), burning, { rise: 1.1 });
        prodTag(gOut, () => [0, 1.8, 0], `غاز ${colorWord(gOut.look.color)} بيطلع`);
      }
      if (ash) {
        wisps(12, '#f5f5f5', 0.45, () => burnAt(this.time()), burning, { rise: 1.0 });
        obsTag('💨 دخان أبيض', () => [0.1, 1.55, 0.1]);
      }
    }


    // =====================================================================================
    else if (S.scenario === 'jet') {
      const fuel = S.fuel!;
      target = [0, 1.1, 0];
      camDist = 4.6;
      // a glass jet nozzle on a stand, fed by a rubber hose
      const nozzle = shadow(add(new THREE.Group()));
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.05, 28), darkSteel), nozzle).position.y = 0.025;
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.5, 16), steel), nozzle).position.y = 0.3;
      const fuelBottle = gasBottle(-1.45, -0.35, bottleColor(fuel), [0, 0.15, 0]);
      const fl = flameOf(fuel.sp);
      const jetFire = fire(fl, () => [0, 0.55, 0], 0.5, 0.2, fl === '#a8ccff' ? 0.35 : 0.55);
      const lit = (t: number) => smooth((t - T.shake) / 0.3) * (1 - 0.4 * smooth((t - T.end + 0.3) / 0.3));
      // an inverted cold beaker held above the flame
      const R = 0.45;
      const inv = new THREE.Group();
      add(inv);
      inv.position.set(0, 2.3, 0);
      inv.rotation.x = Math.PI;
      vessel(R, 1.05, inv);
      stand(0, 1.85, 0);
      const fog = add(new THREE.Mesh(new THREE.CylinderGeometry(R - 0.01, R - 0.01, 1.0, 40, 1, true), new THREE.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, roughness: 1 })));
      fog.position.set(0, 1.8, 0);
      fog.renderOrder = 9;
      ups.push((t) => {
        jetFire(lit(t), t);
        (fog.material as ThreeNS.MeshStandardMaterial).opacity = S.water ? 0.22 * smooth((t - T.brk) / (T.done - T.brk)) : 0;
      });
      // spark of a match lighting it
      const match = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#ffcf70').multiplyScalar(3), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false })));
      ups.push((t) => {
        const k = smooth((t - T.approach - 0.6) / 0.4) * (1 - smooth((t - T.shake - 0.2) / 0.3));
        match.position.set(0.35 - 0.3 * smooth((t - T.approach) / 1.2), 0.62, 0.15);
        match.scale.setScalar(0.18 * k + 0.001);
        match.visible = k > 0.01;
      });
      reactTag(fuel, () => fuelBottle);
      obsTag(`🔥 الغاز بيولّع بلهب ${colorWord(fl)}`, () => [0.4, 0.95, 0.2]);
      if (S.water) {
        droplets(120, (i) => {
          const a = -Math.PI / 2 + (rnd(i, 61) - 0.5) * 2.6;
          return [Math.cos(a) * (R - 0.02), 1.35 + rnd(i, 62) * 0.85, -Math.sin(a) * (R - 0.02)];
        }, (t) => smooth((t - T.brk) / (T.done - T.brk)));
        obsTag('💧 قطرات مية على الكاس البارد', () => [R + 0.2, 1.75, 0.2]);
        prodTag(S.water, () => [R + 0.15, 1.95, 0.2], 'قطرات على جدار الكاس من جوه');
      }
      for (const gOut of S.gasOut.filter((x) => x !== S.water).slice(0, 1)) prodTag(gOut, () => [-R - 0.1, 2.45, 0], `غاز ${colorWord(gOut.look.color)} بيتجمع في الكاس`);
    }

    // =====================================================================================
    else {
      // gases in a closed jar
      const R = 0.6;
      const H = 1.55;
      const base = heat ? 0.12 : 0;
      target = [0, base + 0.8, 0];
      camDist = 4.9;
      const jar = new THREE.Group();
      add(jar);
      jar.position.y = base;
      glass(lathe([[R - 0.03, 0], [R, 0.03], [R, H], [R - 0.06, H + 0.02]], 56), jar);
      disc(R - 0.03, 0.001, jar);
      disc(R - 0.06, H + 0.02, jar);
      if (heat) {
        const plate = shadow(add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 1.5), darkSteel)));
        plate.position.y = 0.06;
        const coil = add(new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.025, 8, 48), new THREE.MeshStandardMaterial({ color: '#2a2a2a', emissive: '#ff3a0a', emissiveIntensity: 0 })));
        coil.rotation.x = Math.PI / 2;
        coil.position.y = 0.125;
        ups.push((t) => { (coil.material as ThreeNS.MeshStandardMaterial).emissiveIntensity = 2.2 * smooth((t - T.approach) / 0.8); });
      }
      if (c.catalysts.length) {
        const cat = new THREE.MeshStandardMaterial({ color: '#4a4a4a', metalness: 0.8, roughness: 0.5 });
        for (let i = 0; i < 18; i++) {
          const m = shadow(add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.04 + rnd(i, 91) * 0.02, 0), cat), jar));
          const a = rnd(i, 92) * 6.28;
          const d = Math.sqrt(rnd(i, 93)) * 0.25;
          m.position.set(Math.cos(a) * d, 0.04, Math.sin(a) * d);
        }
        tag('react', `${c.catalysts.map((x) => pretty(x)).join('، ')} · عامل حفاز`, 'حبيبات في قاع الإناء', () => [0, base + 0.15, R * 0.8], showReact);
      }
      if (c.spark || c.electric) {
        for (const x of [-0.06, 0.06]) {
          const rod = shadow(add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 8), steel), jar));
          rod.position.set(x * 2.2, H - 0.45, 0);
        }
        const spark = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#bfe1ff').multiplyScalar(3), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false })), jar);
        spark.position.set(0, H - 0.9, 0);
        ups.push((t) => {
          const k = smooth((t - T.approach) / 0.3) * (1 - smooth((t - T.brk) / 0.3)) * (0.75 + 0.25 * Math.sin(t * 5));
          spark.scale.setScalar(0.35 * k + 0.001);
        });
      }
      if (c.light) {
        const lamp = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#fff2b0').multiplyScalar(3), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false })));
        lamp.position.set(1.4, 1.6, 0.2);
        const pl = add(new THREE.PointLight('#fff2b0', 0, 6));
        pl.position.copy(lamp.position);
        ups.push((t) => { const k = smooth((t - T.approach) / 0.5); lamp.scale.setScalar(0.6 * k + 0.001); pl.intensity = 6 * k; });
      }
      const gIn = S.gases.find((x) => x.look.color)?.look.color ?? null;
      const gOut = S.gasOut.find((x) => x.look.color)?.look.color ?? null;
      const cIn = new THREE.Color(gIn ?? '#ffffff');
      const cOut = new THREE.Color(gOut ?? '#ffffff');
      const oIn = gIn ? 0.4 : 0.05;
      const oOut = gOut ? 0.4 : 0.05;
      const haze = Array.from({ length: 12 }, (_, i) => {
        const sp = add(new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false })), jar);
        sp.renderOrder = 5;
        sp.position.set((rnd(i, 1) - 0.5) * R * 1.1, 0.25 + rnd(i, 2) * (H - 0.5), (rnd(i, 3) - 0.5) * R * 1.1);
        sp.scale.setScalar(0.9 + rnd(i, 4) * 0.4);
        return sp;
      });
      const smoke = S.solidOut[0] ?? null;
      const cSmoke = new THREE.Color(smoke?.look.color ?? '#f5f5f5');
      ups.push((t) => {
        const r = rx(t);
        haze.forEach((sp, i) => {
          sp.material.color.copy(cIn).lerp(cOut, r);
          let o = oIn + (oOut - oIn) * r;
          if (smoke) {
            sp.material.color.lerp(cSmoke, r);
            o += 0.45 * r * (sp.position.y < H * 0.6 ? 1 : 0.6);
          }
          sp.material.opacity = o;
          sp.material.rotation = rnd(i, 5) * 6 + t * 0.05 * (i % 2 ? 1 : -1);
        });
      });
      // each gas comes from its own cylinder through a hose into the lid
      S.gases.slice(0, 2).forEach((g, i) => {
        const side = i ? 1 : -1;
        const top = gasBottle(side * 1.35, -0.45, bottleColor(g), [side * 0.2, base + H + 0.03, 0]);
        reactTag(g, () => top);
      });
      if (gIn !== gOut) obsTag(`🎨 لون الغاز بيتغير: ${colorWord(gIn)} ← ${colorWord(gOut)}`, () => [0, base + H * 0.8, R]);
      if (smoke) {
        obsTag(`💨 دخان ${colorWord(smoke.look.color)} بيتكوّن`, () => [0, base + H * 0.5, R]);
        prodTag(smoke, () => [0, base + H * 0.45, R], `دخان ${colorWord(smoke.look.color)} (حبيبات صلبة صغيرة)`);
      }
      if (S.water) {
        droplets(140, (i) => {
          const a = -Math.PI / 2 + (rnd(i, 61) - 0.5) * 2.8;
          return [Math.cos(a) * (R - 0.015), base + 0.15 + rnd(i, 62) * (H - 0.3), -Math.sin(a) * (R - 0.015)];
        }, (t) => smooth((t - T.brk) / (T.done - T.brk)));
        obsTag('💧 قطرات مية على جدار الإناء', () => [R, base + H * 0.4, 0.2]);
      }
      S.gasOut.slice(0, 2).forEach((g, i) => prodTag(g, () => [(i ? 1 : -1) * 0.25, base + H * (0.75 + i * 0.12), R], `غاز ${colorWord(g.look.color)}${c.pressure ? ' تحت ضغط' : ''}`));
      if (c.pressure) tag('react', `ضغط ${c.pressure}`, 'الإناء مقفول', () => [R + 0.35, base + H - 0.05, 0], () => 1);
    }

    // ---------- post-processing ----------
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(512, 256), 0.7, 0.5, 1.8);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // ---------- size + user camera ----------
    let width = 0;
    let height = 0;
    const resize = () => {
      width = host.clientWidth;
      height = Math.round(width * 0.5);
      renderer.setSize(width, height);
      composer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    this.cleanup.push(() => ro.disconnect());

    const canvas = renderer.domElement;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      this.yaw -= (e.clientX - drag.x) * 0.006;
      this.pitch = Math.max(-0.35, Math.min(0.9, this.pitch + (e.clientY - drag.y) * 0.004));
      drag = { x: e.clientX, y: e.clientY };
    };
    const upH = () => (drag = null);
    const wheel = (e: WheelEvent) => { e.preventDefault(); this.zoom = Math.max(0.45, Math.min(1.8, this.zoom * (1 + Math.sign(e.deltaY) * 0.1))); };
    const dbl = () => this.resetView();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', upH);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('dblclick', dbl);

    this.loading.set(false);

    const v = new THREE.Vector3();
    let raf = 0;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = this.time();
      for (const u of ups) u(t);

      // a slow drift around the bench, moving in a little while the reaction runs
      const yaw = -0.32 + 0.1 * Math.sin(t * 0.32) + this.yaw;
      const pitch = 0.2 + this.pitch;
      const dist = camDist * this.zoom * (1 - 0.1 * smooth((t - T.approach) / 2.5));
      camera.position.set(
        target[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
        target[1] + Math.sin(pitch) * dist,
        target[2] + Math.cos(yaw) * Math.cos(pitch) * dist,
      );
      camera.lookAt(target[0], target[1], target[2]);
      camera.updateMatrixWorld();

      for (const tg of tagsList) {
        v.set(...tg.at()).project(camera);
        const vis = tg.show(t);
        tg.el.style.opacity = String(v.z < 1 ? vis : 0);
        tg.el.style.transform = `translate(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height}px) translate(-50%, -100%)`;
      }
      composer.render();
    };
    raf = requestAnimationFrame(frame);

    this.cleanup.push(() => {
      cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', upH);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('dblclick', dbl);
      composer.dispose();
      scene.traverse((o) => {
        const m = o as ThreeNS.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as ThreeNS.Material | ThreeNS.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      textures.forEach((x) => x.dispose());
      pmrem.dispose();
    });
  }
}

function canvasTex(THREE: Three, size: number, draw: (g: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d')!);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
