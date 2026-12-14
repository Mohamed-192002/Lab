import { AfterViewInit, Component, DestroyRef, ElementRef, NgZone, computed, inject, input, signal, viewChild } from '@angular/core';
import type * as ThreeNS from 'three';
import { AnalysisResult, SpeciesResult } from '../core/models';
import { Conditions } from './conditions';
import {
  Template, V3, add, arrival, atomRadius, buildInside, buildTemplate, heroCenter, heroPos, mul, rnd, rndDir, sub,
  vibration,
} from './inside-scene';
import { atomColor } from './plan';
import { pretty } from './substances';
import { T, clamp, ease, smooth } from './timeline';

type Three = typeof ThreeNS;

/** Background molecule that reacts somewhere around the camera. */
interface BgItem {
  base: V3;
  vel: V3;
  axis: V3;
  spin: number;
  switchAt: number;
  before: ThreeNS.Group;
  after: ThreeNS.Group | null;
  flash: ThreeNS.Sprite | null;
}

const BG = '#040a12';
const WATER: SpeciesResult = { formula: 'H2O', coefficient: 1, charge: 0, state: 'l', atoms: { H: 2, O: 1 }, molarMass: 18 };

/**
 * "Inside the reaction": a 3D scene the student is in. Molecules tumble and fly around, the hero molecules collide in
 * front of the camera, bonds stretch and snap, atoms regroup into the products, and heat shows as glow and sparks.
 * Every position is a function of the shared clock, so pause / scrub / speed work like the other views.
 */
@Component({
  selector: 'chem-inside-view',
  templateUrl: './inside-view.html',
  styleUrls: ['./views.scss', './inside-view.scss'],
})
export class InsideView implements AfterViewInit {
  readonly time = input.required<number>();
  readonly step = input.required<number>();
  readonly analysis = input.required<AnalysisResult>();
  /** Coefficients actually shown (balanced). */
  readonly rc = input.required<number[]>();
  readonly pc = input.required<number[]>();
  readonly cond = input.required<Conditions>();
  readonly deltaH = input<number | null>(null);
  readonly inWater = input(false);
  readonly reactantText = input.required<string>();
  readonly productText = input.required<string>();

  private host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private tags = viewChild.required<ElementRef<HTMLDivElement>>('tags');
  private zone = inject(NgZone);
  private destroyed = false;
  private cleanup: (() => void)[] = [];

  readonly loading = signal(true);
  readonly failed = signal<string | null>(null);
  readonly plan = computed(() => buildInside(this.analysis(), this.rc(), this.pc()));

  readonly kind = computed(() => {
    const h = this.deltaH();
    return h === null || Math.abs(h) <= 5 ? 'unknown' : h < 0 ? 'exo' : 'endo';
  });
  readonly heated = computed(() => this.cond().heat || (this.cond().temp ?? 0) > 40);

  /** Thermometer + molecule speed for the HUD. */
  readonly hud = computed(() => {
    const t = this.time();
    const c = this.cond();
    const h = this.deltaH();
    let target = c.temp ?? (c.heat ? 150 : 25);
    if (!c.heat && c.temp === null && h !== null && Math.abs(h) > 5) target = h < 0 ? 25 + Math.min(55, -h / 8) : Math.max(4, 25 - Math.min(18, h / 8));
    const temp = 25 + (target - 25) * smooth((t - T.approach) / (T.done - T.approach));
    return { temp: Math.round(temp), speed: clamp(Math.sqrt((temp + 273) / 298) / Math.sqrt(800 / 298)) };
  });

  readonly elements = computed(() => {
    const seen = new Set<string>();
    for (const s of this.analysis().reactants) for (const el of Object.keys(s.atoms)) seen.add(el);
    return [...seen].map((el) => ({ el, color: hex(atomColor(el).color) }));
  });

  readonly catalystName = computed(() => this.cond().catalysts.map((x) => pretty(x)).join(' ، '));

  // camera control by the user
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
    const plan = this.plan();
    if (!plan) {
      this.failed.set('مش قادرين نبني التفاعل ده ثلاثي الأبعاد');
      this.loading.set(false);
      return;
    }
    const THREE = await import('three');
    const { EffectComposer } = await import('three/examples/jsm/postprocessing/EffectComposer.js');
    const { RenderPass } = await import('three/examples/jsm/postprocessing/RenderPass.js');
    const { UnrealBloomPass } = await import('three/examples/jsm/postprocessing/UnrealBloomPass.js');
    const { OutputPass } = await import('three/examples/jsm/postprocessing/OutputPass.js');
    if (this.destroyed) return;

    const host = this.host().nativeElement;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;
    host.prepend(renderer.domElement);
    this.cleanup.push(() => { renderer.dispose(); renderer.domElement.remove(); });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG);
    scene.fog = new THREE.FogExp2(BG, 0.042);
    const camera = new THREE.PerspectiveCamera(50, 2, 0.1, 200);

    scene.add(new THREE.HemisphereLight(0xa8c4ff, 0x15121f, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(6, 9, 7);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x5fd4ff, 0.9);
    rim.position.set(-7, -3, -6);
    scene.add(rim);
    const flash = new THREE.PointLight(0xffffff, 0, 40, 1.6);
    scene.add(flash);

    // ---------- shared geometry / materials ----------
    const sphere = new THREE.SphereGeometry(1, 32, 20);
    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
    const mats = new Map<string, ThreeNS.MeshStandardMaterial>();
    const matFor = (el: string) => {
      let m = mats.get(el);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color: hex(atomColor(el).color), roughness: 0.32, metalness: 0.08, emissive: 0xff5a00, emissiveIntensity: 0 });
        mats.set(el, m);
      }
      return m;
    };
    const bondMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.45 });
    const newBondMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.4, emissive: 0xffa020, emissiveIntensity: 0 });
    const up = new THREE.Vector3(0, 1, 0);
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();
    const placeBond = (mesh: ThreeNS.Mesh, a: V3, b: V3, r: number) => {
      tmpA.set(...a);
      tmpB.set(...b);
      const l = tmpA.distanceTo(tmpB);
      mesh.position.copy(tmpA).add(tmpB).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(up, tmpB.sub(tmpA).normalize());
      mesh.scale.set(r, l, r);
    };
    const glowTex = makeGlowTexture(THREE);
    const dotTex = makeGlowTexture(THREE, 0.35);

    /** A static molecule (for the background swarm). */
    const makeGroup = (tpl: Template, scale = 1) => {
      const g = new THREE.Group();
      for (const a of tpl.atoms) {
        const m = new THREE.Mesh(sphere, matFor(a.el));
        m.position.set(...a.p);
        m.scale.setScalar(atomRadius(a.el));
        g.add(m);
      }
      for (const [x, y] of tpl.bonds) {
        const m = new THREE.Mesh(cyl, bondMat);
        placeBond(m, tpl.atoms[x].p, tpl.atoms[y].p, 0.1);
        g.add(m);
      }
      g.scale.setScalar(scale);
      scene.add(g);
      return g;
    };

    // ---------- the reaction in front of the camera ----------
    const heroAtoms = plan.atoms.map((a) => {
      const m = new THREE.Mesh(sphere, matFor(a.el));
      m.scale.setScalar(a.r);
      scene.add(m);
      return m;
    });
    const oldBonds = plan.reactants.flatMap((m) => m.tpl.bonds.map(([x, y]) => ({ a: m.atoms[x], b: m.atoms[y], mesh: addTo(scene, new THREE.Mesh(cyl, bondMat)) })));
    const newBonds = plan.products.flatMap((m) => m.tpl.bonds.map(([x, y]) => ({ a: m.atoms[x], b: m.atoms[y], mesh: addTo(scene, new THREE.Mesh(cyl, newBondMat)) })));

    // ---------- molecules all around (they react too) ----------
    const avgAtoms = plan.bgReact.reduce((s, x) => s + x.atoms.length, 0) / plan.bgReact.length;
    const count = Math.max(10, Math.min(34, Math.floor(280 / Math.max(2, avgAtoms))));
    const bg: BgItem[] = [];
    for (let k = 0; k < count; k++) {
      const dir = rndDir(k, 51);
      const before = makeGroup(plan.bgReact[Math.floor(rnd(k, 52) * plan.bgReact.length)]);
      const after = makeGroup(plan.bgProd[Math.floor(rnd(k, 53) * plan.bgProd.length)]);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: this.kind() === 'endo' ? 0x7dd3fc : 0xffb347, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      scene.add(spr);
      bg.push({
        base: mul(dir, 10 + rnd(k, 54) * 16),
        vel: mul(rndDir(k, 55), 0.25 + rnd(k, 56) * 0.25),
        axis: rndDir(k, 57),
        spin: 0.3 + rnd(k, 58) * 0.8,
        // some react while we watch, a few later (the reaction keeps going everywhere)
        switchAt: T.approach + 0.6 + rnd(k, 59) * (T.end - T.approach) * 1.15,
        before, after, flash: spr,
      });
    }
    if (this.inWater()) {
      const w = buildTemplate(WATER);
      for (let k = 0; k < 26; k++) {
        bg.push({
          base: mul(rndDir(k, 61), 3.5 + rnd(k, 62) * 20), vel: mul(rndDir(k, 63), 0.35), axis: rndDir(k, 64),
          spin: 0.4 + rnd(k, 65), switchAt: Infinity, before: makeGroup(w, 0.9), after: null, flash: null,
        });
      }
    }

    // ---------- catalyst surface ----------
    const floorY = -(Math.max(plan.near, plan.pnear, 1.2) + 2.6);
    const catEl = this.cond().catalysts[0]?.match(/[A-Z][a-z]?/)?.[0];
    if (catEl) {
      const n = 9;
      const inst = new THREE.InstancedMesh(sphere, new THREE.MeshStandardMaterial({ color: hex(atomColor(catEl).color), roughness: 0.25, metalness: 0.6 }), n * n);
      const mtx = new THREE.Matrix4();
      let i = 0;
      for (let x = 0; x < n; x++) for (let z = 0; z < n; z++) {
        mtx.makeScale(0.4, 0.4, 0.4).setPosition((x - n / 2) * 0.95 + (z % 2) * 0.47, floorY, (z - n / 2) * 0.82);
        inst.setMatrixAt(i++, mtx);
      }
      scene.add(inst);
    }

    // ---------- particles ----------
    const points = (n: number, color: number, size: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const mat = new THREE.PointsMaterial({ size, map: dotTex, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color });
      const p = new THREE.Points(geo, mat);
      p.frustumCulled = false;
      scene.add(p);
      return p;
    };
    const sparks = points(320, 0xffffff, 0.28);
    const heat = points(420, 0xffffff, 0.22);
    const photons = points(90, 0xffffff, 0.35);
    const dust = points(700, 0xffffff, 0.07);
    {
      const pos = dust.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
      const col = dust.geometry.getAttribute('color') as ThreeNS.BufferAttribute;
      for (let i = 0; i < 700; i++) {
        const p = mul(rndDir(i, 71), 4 + rnd(i, 72) * 35);
        pos.setXYZ(i, ...p);
        col.setXYZ(i, 0.35, 0.5, 0.7);
      }
    }
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.92, 1, 96),
      new THREE.MeshBasicMaterial({ color: 0xfff1c1, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    scene.add(ring);
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3));
    const bolt = new THREE.Line(boltGeo, new THREE.LineBasicMaterial({ color: 0xfff176 }));
    bolt.frustumCulled = false;
    scene.add(bolt);

    // ---------- post-processing: soft glow on hot / bright things ----------
    const composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(512, 256), 0.55, 0.4, 0.82);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    // ---------- labels over the hero molecules (one per substance) ----------
    const tagBox = this.tags().nativeElement;
    const makeTags = (product: boolean) => {
      const mols = product ? plan.products : plan.reactants;
      const seen = new Set<string>();
      return mols.map((m, i) => ({ m, i })).filter(({ m }) => {
        const k = m.tpl.formula + m.tpl.charge;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).map(({ m, i }) => {
        const el = document.createElement('span');
        el.className = product ? 'tag prod' : 'tag';
        el.textContent = pretty(m.tpl.formula, m.tpl.charge);
        tagBox.appendChild(el);
        return { el, i, product };
      });
    };
    const tags = [...makeTags(false), ...makeTags(true)];
    this.cleanup.push(() => tags.forEach((x) => x.el.remove()));

    // ---------- size + user camera ----------
    let width = 0;
    let height = 0;
    const resize = () => {
      width = host.clientWidth;
      height = Math.round(width * 0.5);
      renderer.setSize(width, height);
      composer.setSize(width, height);
      bloom.setSize(width, height);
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
      this.pitch = Math.max(-1.1, Math.min(1.1, this.pitch + (e.clientY - drag.y) * 0.005));
      drag = { x: e.clientX, y: e.clientY };
    };
    const upH = () => (drag = null);
    const wheel = (e: WheelEvent) => { e.preventDefault(); this.zoom = Math.max(0.35, Math.min(2.2, this.zoom * (1 + Math.sign(e.deltaY) * 0.1))); };
    const dbl = () => this.resetView();
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', upH);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('dblclick', dbl);

    this.loading.set(false);

    // ---------- every frame ----------
    const heated = this.heated();
    const kind = this.kind();
    const c = this.cond();
    const glowColor = new THREE.Color(0xff5a00);
    const coldColor = new THREE.Color(0x38bdf8);
    const v = new THREE.Vector3();
    let raf = 0;

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const t = this.time();
      const heatUp = smooth((t - T.approach) / (T.done - T.approach));
      const speed = heated ? 1 + 1.7 * heatUp : 1;
      const vib = vibration(t);

      // hot molecules glow; at the collision everything heats up for a moment
      const glow = (heated ? 0.28 * heatUp * (1 - 0.6 * smooth((t - T.done) / 1.5)) : 0) + 0.55 * vib + (kind === 'exo' ? 0.35 * Math.max(0, Math.sin(clamp((t - T.rearr) / (T.done - T.rearr + 0.8)) * Math.PI)) : 0);
      for (const m of mats.values()) {
        m.emissive.copy(kind === 'endo' && t > T.rearr ? coldColor : glowColor);
        m.emissiveIntensity = glow;
      }

      // hero atoms + bonds
      const pos = plan.atoms.map((_, i) => heroPos(plan, i, t));
      heroAtoms.forEach((m, i) => m.position.set(...pos[i]));
      for (const b of oldBonds) {
        const r = t < T.brk ? 0.12 * (1 - 0.45 * vib) : 0.12 * (1 - smooth((t - T.brk) / 0.3));
        b.mesh.visible = r > 0.005;
        if (b.mesh.visible) placeBond(b.mesh, pos[b.a], pos[b.b], r);
      }
      for (const b of newBonds) {
        const k = Math.min(arrival(plan, b.a, t), arrival(plan, b.b, t));
        const g = t < T.rearr ? 0 : smooth((k - 0.82) / 0.18);
        b.mesh.visible = g > 0.01;
        if (b.mesh.visible) placeBond(b.mesh, pos[b.a], pos[b.b], 0.12 * g);
      }
      newBondMat.emissiveIntensity = t > T.rearr ? (kind === 'exo' ? 1.6 : 0.6) * (1 - smooth((t - T.done) / 1.4)) : 0;

      // flash when the bonds snap, warm light while new bonds give out heat
      const snap = t >= T.brk ? Math.exp(-(t - T.brk) * 5) : 0;
      const release = kind === 'exo' && t > T.rearr ? Math.max(0, Math.sin(clamp((t - T.rearr) / (T.done - T.rearr + 0.8)) * Math.PI)) : 0;
      flash.intensity = 90 * snap + 45 * release + 25 * vib;
      flash.color.set(release > snap ? 0xff8a2a : 0xfff4d6);
      const u = (t - T.brk) / 0.9;
      ring.visible = u > 0 && u < 1;
      if (ring.visible) {
        ring.scale.setScalar(0.6 + u * 9);
        (ring.material as ThreeNS.MeshBasicMaterial).opacity = (1 - u) * 0.7;
        ring.quaternion.copy(camera.quaternion);
      }

      // sparks: heat given out (exo, outward, orange) or taken in (endo, inward, blue)
      {
        const p = sparks.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
        const col = sparks.geometry.getAttribute('color') as ThreeNS.BufferAttribute;
        for (let i = 0; i < 320; i++) {
          const born = T.rearr + rnd(i, 81) * (T.done - T.rearr + 0.6);
          const age = t - born;
          const d = rndDir(i, 82);
          let f = 0;
          let pt: V3 = [0, -999, 0];
          if (age > 0 && age < 1.6 && kind !== 'unknown') {
            f = 1 - age / 1.6;
            pt = kind === 'exo' ? mul(d, 0.6 + age * (2.5 + rnd(i, 83) * 4)) : mul(d, 7 - age * 4);
          }
          p.setXYZ(i, ...pt);
          if (kind === 'endo') col.setXYZ(i, 0.3 * f, 0.75 * f, 1 * f);
          else col.setXYZ(i, 1 * f, 0.55 * f, 0.15 * f);
        }
        p.needsUpdate = true;
        col.needsUpdate = true;
      }
      // heat haze rising everywhere while heating
      {
        const p = heat.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
        const col = heat.geometry.getAttribute('color') as ThreeNS.BufferAttribute;
        const on = heated ? heatUp * (1 - 0.7 * smooth((t - T.done) / 1.5)) : 0;
        for (let i = 0; i < 420; i++) {
          const y = ((rnd(i, 91) * 30 + t * (0.8 + rnd(i, 92)) * speed) % 30) - 15;
          p.setXYZ(i, (rnd(i, 93) - 0.5) * 34 + Math.sin(t * 2 + i) * 0.3, y, (rnd(i, 94) - 0.5) * 34);
          const f = on * (0.4 + 0.6 * rnd(i, 95));
          col.setXYZ(i, f, 0.42 * f, 0.08 * f);
        }
        p.needsUpdate = true;
        col.needsUpdate = true;
      }
      // light: photons streaming into the reaction
      {
        const p = photons.geometry.getAttribute('position') as ThreeNS.BufferAttribute;
        const col = photons.geometry.getAttribute('color') as ThreeNS.BufferAttribute;
        const on = c.light ? clamp((t - 0.4) / 0.8) * (1 - smooth((t - T.done) / 1)) : 0;
        for (let i = 0; i < 90; i++) {
          const from = add([-16, 9, 4], mul(rndDir(i, 101), 4));
          const k = (rnd(i, 102) + t * 0.9) % 1;
          p.setXYZ(i, ...add(from, mul(sub([0, 0, 0], from), k)));
          col.setXYZ(i, on, on * 0.92, on * 0.4);
        }
        p.needsUpdate = true;
        col.needsUpdate = true;
      }
      // spark / current: a lightning bolt through the molecules
      bolt.visible = (c.spark || c.electric) && t > T.approach + 0.8 && t < T.rearr && Math.sin(t * 29) > 0.1;
      if (bolt.visible) {
        const p = boltGeo.getAttribute('position') as ThreeNS.BufferAttribute;
        const a: V3 = [-3.5, 2.5, 0.5];
        const b: V3 = [3, -2, -0.5];
        const seed = Math.floor(t * 18);
        for (let i = 0; i < 14; i++) {
          const k = i / 13;
          const j = i === 0 || i === 13 ? [0, 0, 0] as V3 : mul(rndDir(seed * 14 + i, 111), 0.6);
          p.setXYZ(i, ...add(add(a, mul(sub(b, a), k)), j));
        }
        p.needsUpdate = true;
      }

      // the swarm: thermal motion, and each molecule reacts at its own moment
      for (let k = 0; k < bg.length; k++) {
        const it = bg[k];
        const jig = 0.25 * speed;
        const center = add(add(it.base, mul(it.vel, t * speed)), [Math.sin(t * 3.1 * speed + k) * jig, Math.cos(t * 2.7 * speed + k * 2) * jig, Math.sin(t * 2.3 * speed + k * 3) * jig]);
        const reacted = t >= it.switchAt;
        for (const g of [it.before, it.after]) {
          if (!g) continue;
          g.position.set(...center);
          g.quaternion.setFromAxisAngle(v.set(...it.axis), it.spin * t * speed);
        }
        // a molecule right in front of the lens would block the view: let the camera pass through it
        const clear = camera.position.distanceTo(v.set(...center)) > 7;
        it.before.visible = clear && (!reacted || !it.after);
        if (it.after) it.after.visible = clear && reacted;
        if (it.flash) {
          const a = (t - it.switchAt) / 0.55;
          it.flash.visible = a > -0.15 && a < 1;
          if (it.flash.visible) {
            it.flash.position.set(...center);
            it.flash.scale.setScalar(3.2 * (1 - Math.abs(a)));
          }
        }
      }

      // camera: drifts in, gets close for the collision, then circles the new molecules
      let dist: number;
      if (t < T.approach) dist = 13 - 2 * ease(t / T.approach);
      else if (t < T.shake) dist = 11 - 3.5 * ease((t - T.approach) / (T.shake - T.approach));
      else if (t < T.rearr) dist = 7.5 - 1.3 * smooth((t - T.shake) / (T.rearr - T.shake));
      else if (t < T.done) dist = 6.2 + 1.3 * smooth((t - T.rearr) / (T.done - T.rearr));
      else dist = 7.5 + 3 * smooth((t - T.done) / (T.end - T.done));
      dist = (dist + Math.max(plan.near, plan.pnear) * 1.2) * this.zoom;
      const az = 0.35 + 0.05 * t + 0.9 * ease(clamp((t - T.rearr) / (T.end - T.rearr))) + this.yaw;
      const el = (catEl ? 0.42 : 0.24) + 0.08 * Math.sin(t * 0.35) + this.pitch;
      const shake = mul(rndDir(Math.floor(t * 60), 121), 0.3 * snap);
      camera.position.set(
        Math.sin(az) * Math.cos(el) * dist + shake[0],
        Math.sin(el) * dist + shake[1],
        Math.cos(az) * Math.cos(el) * dist + shake[2],
      );
      camera.lookAt(shake[0] * 0.3, shake[1] * 0.3, 0);

      // labels
      for (const tg of tags) {
        const center = heroCenter(plan, tg.product, tg.i, t);
        const mol = tg.product ? plan.products[tg.i] : plan.reactants[tg.i];
        v.set(center[0], center[1] + mol.tpl.radius + 0.35, center[2]).project(camera);
        const vis = tg.product ? smooth((t - T.done + 0.3) / 0.6) : 1 - smooth((t - T.approach - 1) / 0.6);
        const front = v.z < 1;
        tg.el.style.opacity = String(front ? vis : 0);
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
      glowTex.dispose();
      dotTex.dispose();
    });
  }
}

function addTo<T extends ThreeNS.Object3D>(scene: ThreeNS.Scene, o: T): T {
  scene.add(o);
  return o;
}

/** atomColor() can return hsl(); three.js wants something it can parse safely. */
function hex(c: string) {
  return c.startsWith('#') ? c : '#9ca3af';
}

/** Soft round sprite used for glows and particles. */
function makeGlowTexture(THREE: Three, core = 0.15) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const g = cv.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(core, 'rgba(255,255,255,0.8)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
