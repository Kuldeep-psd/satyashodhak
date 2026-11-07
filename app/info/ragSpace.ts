import * as THREE from "three";

type Result = { index: number; score: number; title: string };
type Trace = { at: number[]; field: string; results: Result[] };
type Subject = { label: string; at: number[] };

const decode = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0));
const POINT_SCALE = 1.25 / 127;
// The scale the similarity values in retrieval-map.json were written at.
const FIELD_MAX = 0.7;
const SVG = "http://www.w3.org/2000/svg";
// Screen radius per unit of distance in meaning, leaving room for the caption.
const DISC = 0.9;

const GLOW = 0.7, PULL = 1.5, LINK = 0.9, OUT = 0.4;
const ease = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };

/**
 * Retrieval acted out: passages start on a 3D map of the index, then flatten into a disc around the
 * question where distance on screen is real distance in meaning (1 minus similarity), and the nearest get linked.
 */
export function createRagSpace(host: HTMLElement, points: string, subjects: Subject[], reduced: boolean, onSelect: (index: number) => void, onStage: (stage: number) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
  const group = new THREE.Group();
  scene.add(group);
  let turnX = 0.28, turnY = -0.5, spin = 0;

  const dotCanvas = document.createElement("canvas");
  dotCanvas.width = dotCanvas.height = 32;
  const dotContext = dotCanvas.getContext("2d")!;
  // White, so the vertex colours show through.
  dotContext.fillStyle = "#fff";
  dotContext.arc(16, 16, 15, 0, Math.PI * 2);
  dotContext.fill();
  const dot = new THREE.CanvasTexture(dotCanvas);
  const pointMaterial = (size: number) => new THREE.PointsMaterial({ size, map: dot, alphaTest: 0.4, transparent: true, depthWrite: false });

  const bytes = new Int8Array(decode(points).buffer);
  const count = bytes.length / 3;
  const home = new Float32Array(count * 3);
  for (let i = 0; i < home.length; i++) home[i] = bytes[i] * POINT_SCALE;
  const pulled = new Float32Array(count * 3);
  const live = new THREE.BufferAttribute(home.slice(), 3);
  const cloudGeometry = new THREE.BufferGeometry();
  cloudGeometry.setAttribute("position", live);
  const colors = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  cloudGeometry.setAttribute("color", colors);
  const cloudMaterial = pointMaterial(0.022);
  cloudMaterial.vertexColors = true;
  group.add(new THREE.Points(cloudGeometry, cloudMaterial));

  const hiddenGeometry = new THREE.BufferGeometry();
  const hiddenMaterial = pointMaterial(0.055);
  group.add(new THREE.Points(hiddenGeometry, hiddenMaterial));
  const shownGeometry = new THREE.BufferGeometry();
  const shownMaterial = pointMaterial(0.085);
  group.add(new THREE.Points(shownGeometry, shownMaterial));
  const questionGeometry = new THREE.BufferGeometry();
  const questionMaterial = pointMaterial(0.15);
  group.add(new THREE.Points(questionGeometry, questionMaterial));

  // Guides at a similarity of 0.5 and 0.25. They face the camera, so they stay circles as the cloud turns.
  const ringMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const ringGeometries = [0.5 * DISC, 0.75 * DISC].map(radius => {
    const geometry = new THREE.BufferGeometry().setFromPoints(
      Array.from({ length: 96 }, (_, i) => new THREE.Vector3(Math.cos(i / 96 * Math.PI * 2) * radius, Math.sin(i / 96 * Math.PI * 2) * radius, 0)),
    );
    scene.add(new THREE.LineLoop(geometry, ringMaterial));
    return geometry;
  });

  const lines = document.createElementNS(SVG, "svg");
  lines.setAttribute("class", "rag-space-lines");
  lines.setAttribute("aria-hidden", "true");
  host.append(lines);

  const makeLabel = (text: string, className: string) => {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    el.setAttribute("aria-hidden", "true");
    host.append(el);
    return el;
  };
  const labels = subjects.map(subject => ({ el: makeLabel(subject.label, "rag-space-label"), at: new THREE.Vector3(...subject.at as [number, number, number]) }));
  const ringLabels = [
    { el: makeLabel("0.50 similar", "rag-space-ring"), radius: 0.5 * DISC },
    { el: makeLabel("0.25 similar", "rag-space-ring"), radius: 0.75 * DISC },
  ];
  const questionLabel = makeLabel("Your question", "rag-space-label is-question");

  const links = Array.from({ length: 7 }, () => {
    const line = document.createElementNS(SVG, "line");
    lines.append(line);
    return { line, chip: makeLabel("", "rag-space-chip") };
  });

  const glowTarget = new Float32Array(count), closeness = new Float32Array(count);
  const questionHome = new THREE.Vector3(), question = new THREE.Vector3();
  let current: Trace | null = null, pending: Trace | null = null;
  let selected = 0;
  let pull = 0, glow = 0, link = 0;
  let phase: "idle" | "out" | "play" = "idle", clock = 0, started = false;
  const base = new THREE.Color(), strong = new THREE.Color();

  let stage = -1;
  const setStage = (next: number) => {
    if (next !== stage) {
      stage = next;
      onStage(next);
    }
  };

  const paintTheme = () => {
    const style = getComputedStyle(host);
    const ink = style.getPropertyValue("--rag-ink").trim();
    base.set(style.getPropertyValue("--simple-panel").trim()).lerp(new THREE.Color(ink), 0.26);
    const accent = style.getPropertyValue("--simple-accent").trim();
    strong.set(accent);
    for (const material of [shownMaterial, questionMaterial]) material.color.set(accent);
    hiddenMaterial.color.set(ink);
    ringMaterial.color.set(ink);
  };

  const paintCloud = () => {
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      // Scaled the same for every question, so a question nothing matches stays visibly dim.
      const t = Math.max(0, Math.min(1, (closeness[i] * glow - 0.3) / 0.35));
      color.copy(base).lerp(strong, t * t * (3 - 2 * t));
      colors.setXYZ(i, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
  };

  // Passages that fall short only show a number, until someone selects one.
  const writeChips = () => current?.results.forEach((result, i) => {
    links[i].chip.textContent = result.score >= 60 || i === selected ? `${result.title} ${result.score}` : String(result.score);
  });

  const load = (trace: Trace) => {
    current = trace;
    const values = decode(trace.field);
    questionHome.set(...trace.at as [number, number, number]);
    for (let i = 0; i < count; i++) {
      closeness[i] = glowTarget[i] = values[i] / 255;
      // Keeps each passage's direction from the question, and sets its distance to the real one.
      // Flat on purpose: seen from the front, a sphere would fill its own middle and hide how far things are.
      const dx = home[i * 3] - questionHome.x, dy = home[i * 3 + 1] - questionHome.y;
      const length = Math.hypot(dx, dy) || 1;
      const radius = (1 - closeness[i] * FIELD_MAX) * DISC;
      pulled[i * 3] = dx / length * radius;
      pulled[i * 3 + 1] = dy / length * radius;
      pulled[i * 3 + 2] = 0;
    }
    trace.results.forEach((result, i) => {
      const shown = result.score >= 60;
      links[i].line.setAttribute("class", shown ? "is-shown" : "");
      links[i].chip.dataset.shown = shown ? "true" : "";
    });
    writeChips();
  };

  const positionsOf = (results: Result[]) => results.flatMap(result => [live.getX(result.index), live.getY(result.index), live.getZ(result.index)]);

  const placeCloud = () => {
    const eased = ease(pull);
    for (let i = 0; i < count * 3; i++) live.array[i] = home[i] + (pulled[i] - home[i]) * eased;
    live.needsUpdate = true;
    question.copy(questionHome).multiplyScalar(1 - eased);
    questionGeometry.setAttribute("position", new THREE.Float32BufferAttribute(question.toArray(), 3));
    if (!current) return;
    shownGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positionsOf(current.results.filter(result => result.score >= 60)), 3));
    hiddenGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positionsOf(current.results.filter(result => result.score < 60)), 3));
  };

  const size = () => {
    const { clientWidth: width, clientHeight: height } = host;
    renderer.setSize(width, height);
    lines.setAttribute("viewBox", `0 0 ${width} ${height}`);
    camera.aspect = width / height;
    // A narrow view steps back, so the whole cloud still fits.
    camera.position.z = width < height * 1.1 ? 3.9 : 3.1;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(size);
  observer.observe(host);
  size();
  paintTheme();

  // Where each line ends on screen, refreshed every frame, so a click can find its passage.
  const targets: { x: number; y: number; chip: DOMRect | null }[] = [];
  const targetAt = (clientX: number, clientY: number) => {
    if (link < 1) return -1;
    const { left, top } = host.getBoundingClientRect();
    const x = clientX - left, y = clientY - top;
    const onChip = targets.findIndex(({ chip }) => chip && clientX >= chip.left && clientX <= chip.right && clientY >= chip.top && clientY <= chip.bottom);
    if (onChip >= 0) return onChip;
    let best = -1, closest = 16;
    targets.forEach((target, i) => {
      const distance = Math.hypot(target.x - x, target.y - y);
      if (distance < closest) { closest = distance; best = i; }
    });
    return best;
  };

  let dragging = false, lastX = 0, lastY = 0, downX = 0, downY = 0;
  const onDown = (event: PointerEvent) => {
    if ((event.target as Element).closest("button")) return;
    dragging = true;
    lastX = downX = event.clientX;
    lastY = downY = event.clientY;
    host.setPointerCapture(event.pointerId);
  };
  const onMove = (event: PointerEvent) => {
    if (!dragging) {
      host.style.cursor = targetAt(event.clientX, event.clientY) >= 0 ? "pointer" : "";
      return;
    }
    // The map turns in 3D. The disc only spins, so distance on screen stays true.
    if (pull >= 1) spin += (event.clientX - lastX) * 0.007;
    else {
      turnY += (event.clientX - lastX) * 0.007;
      turnX = Math.max(-1.2, Math.min(1.2, turnX + (event.clientY - lastY) * 0.007));
    }
    lastX = event.clientX;
    lastY = event.clientY;
  };
  const onUp = (event: PointerEvent) => {
    if (dragging && Math.hypot(event.clientX - downX, event.clientY - downY) < 6) {
      const hit = targetAt(event.clientX, event.clientY);
      if (hit >= 0) onSelect(hit);
    }
    dragging = false;
  };
  const onCancel = () => { dragging = false; };
  host.addEventListener("pointerdown", onDown);
  host.addEventListener("pointermove", onMove);
  host.addEventListener("pointerup", onUp);
  host.addEventListener("pointercancel", onCancel);

  const projected = new THREE.Vector3();
  const toScreen = (x: number, y: number, z: number) => {
    projected.set(x, y, z).applyMatrix4(group.matrixWorld);
    const depth = Math.max(0, Math.min(1, (projected.z + 1) / 2));
    projected.project(camera);
    return { x: (projected.x + 1) / 2 * host.clientWidth, y: (1 - projected.y) / 2 * host.clientHeight, depth };
  };
  const clashes = (box: DOMRect, placed: DOMRect[]) => placed.some(other => box.left < other.right + 4 && box.right > other.left - 4 && box.top < other.bottom + 2 && box.bottom > other.top - 2);

  const render = () => {
    const eased = ease(pull);
    group.rotation.set(turnX * (1 - eased), turnY * (1 - eased), spin * eased);
    group.updateMatrixWorld();
    const q = toScreen(question.x, question.y, question.z);
    questionLabel.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -160%)`;
    questionLabel.style.opacity = String(glow);
    const placed = [questionLabel.getBoundingClientRect()];

    for (const label of labels) {
      const at = toScreen(label.at.x, label.at.y, label.at.z);
      label.el.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -140%)`;
      const box = label.el.getBoundingClientRect();
      const free = !clashes(box, placed) && eased < 0.5;
      label.el.style.opacity = free ? String((0.45 + 0.55 * at.depth) * (1 - eased * 2)) : "0";
      if (free) placed.push(box);
    }

    ringMaterial.opacity = eased * 0.2;
    for (const ring of ringLabels) {
      const edge = new THREE.Vector3(0, ring.radius, 0).project(camera);
      ring.el.style.transform = `translate(${host.clientWidth / 2}px, ${(1 - edge.y) / 2 * host.clientHeight}px) translate(-50%, -50%)`;
      ring.el.style.opacity = String(eased);
      placed.push(ring.el.getBoundingClientRect());
    }

    if (current) {
      const order = current.results.map((_, i) => i).sort((a, b) => Number(b === selected) - Number(a === selected) || a - b);
      const hostBox = host.getBoundingClientRect();
      for (const i of order) {
        const result = current.results[i];
        const { line, chip } = links[i];
        const at = toScreen(live.getX(result.index), live.getY(result.index), live.getZ(result.index));
        const grown = ease(link * 7 - i * 0.7);
        line.setAttribute("x1", String(q.x));
        line.setAttribute("y1", String(q.y));
        line.setAttribute("x2", String(q.x + (at.x - q.x) * grown));
        line.setAttribute("y2", String(q.y + (at.y - q.y) * grown));
        line.style.opacity = grown > 0 ? "1" : "0";
        line.classList.toggle("is-selected", i === selected);
        // Each label sits just past the end of its line.
        const dx = at.x - q.x, dy = at.y - q.y, length = Math.hypot(dx, dy) || 1;
        const half = chip.offsetWidth / 2;
        const x = Math.max(half + 4, Math.min(host.clientWidth - half - 4, at.x + dx / length * (half + 8)));
        const y = at.y + dy / length * 14;
        chip.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
        const box = chip.getBoundingClientRect();
        const inside = box.top >= hostBox.top && box.bottom <= hostBox.bottom;
        const free = grown >= 1 && inside && !clashes(box, placed);
        chip.style.opacity = free ? "1" : "0";
        chip.classList.toggle("is-selected", i === selected);
        if (free) placed.push(box);
        targets[i] = { x: at.x, y: at.y, chip: free ? box : null };
      }
    }
    renderer.render(scene, camera);
  };

  const settle = () => {
    pull = glow = link = 1;
    setStage(2);
    paintCloud();
    placeCloud();
    phase = "idle";
  };
  const begin = () => {
    if (pending) { load(pending); pending = null; }
    clock = 0;
    setStage(0);
    if (reduced) settle();
    else phase = "play";
  };

  let frame = 0, last = 0, running = false;
  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!dragging && !reduced) { if (pull >= 1) spin += dt * 0.025; else turnY += dt * 0.05; }
    if (phase === "out") {
      clock += dt;
      const left = 1 - clock / OUT;
      pull = Math.min(pull, Math.max(0, left));
      glow = Math.min(glow, Math.max(0, left));
      link = 0;
      paintCloud();
      placeCloud();
      if (left <= 0) begin();
    } else if (phase === "play") {
      clock += dt;
      glow = Math.min(1, clock / GLOW);
      pull = Math.max(0, Math.min(1, (clock - GLOW) / PULL));
      link = Math.max(0, Math.min(1, (clock - GLOW - PULL) / LINK));
      setStage(link > 0 ? 2 : pull > 0.02 ? 1 : 0);
      paintCloud();
      placeCloud();
      if (link >= 1) phase = "idle";
    }
    render();
    frame = requestAnimationFrame(tick);
  };

  return {
    show(trace: Trace, selectedIndex: number) {
      pending = trace;
      selected = selectedIndex;
      if (!started) return;
      clock = 0;
      if (reduced) begin();
      else phase = "out";
    },
    replay() {
      if (!current) return;
      pending = current;
      clock = 0;
      if (reduced) begin();
      else phase = "out";
    },
    select(selectedIndex: number) {
      selected = selectedIndex;
      writeChips();
    },
    run(next: boolean) {
      if (next === running) return;
      running = next;
      cancelAnimationFrame(frame);
      if (!next) return;
      // The sequence waits until someone can see it.
      if (!started) { started = true; begin(); }
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    repaint() {
      paintTheme();
      paintCloud();
      render();
    },
    dispose() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      host.removeEventListener("pointerdown", onDown);
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerup", onUp);
      host.removeEventListener("pointercancel", onCancel);
      for (const geometry of [cloudGeometry, hiddenGeometry, shownGeometry, questionGeometry, ...ringGeometries]) geometry.dispose();
      for (const material of [cloudMaterial, hiddenMaterial, shownMaterial, questionMaterial, ringMaterial]) material.dispose();
      dot.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      lines.remove();
      for (const label of labels) label.el.remove();
      for (const ring of ringLabels) ring.el.remove();
      for (const { chip } of links) chip.remove();
      questionLabel.remove();
    },
  };
}

export type RagSpace = ReturnType<typeof createRagSpace>;
