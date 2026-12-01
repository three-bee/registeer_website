/* Reconstruct the recorded rigid bodies in the simulation's Z-up frame. */
window.createRolloutScene = function (canvas, arm, stand, decode, colors, onCamera, el) {
  const T = THREE;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  const scene = new T.Scene();
  scene.background = new T.Color(0xe1e8ea);
  const camera = new T.PerspectiveCamera(31, 1, .025, 12);
  camera.up.set(0, 0, 1);
  const homeCenter = new T.Vector3(.41, .075, .22);
  const center = homeCenter.clone();
  let yaw, pitch, radius;
  let taskData, activeRun, traces = {}, objects = [];
  const textures = new T.TextureLoader();
  const textureCache = new Map();
  function draw() {
    if (canvas.hidden || !canvas.clientWidth || !radius) return;
    camera.position.set(
      center.x + radius * Math.cos(pitch) * Math.cos(yaw),
      center.y + radius * Math.cos(pitch) * Math.sin(yaw),
      center.z + radius * Math.sin(pitch),
    );
    camera.lookAt(center);
    renderer.render(scene, camera);
    onCamera(camera);
  }
  function loadTexture(name) {
    if (!textureCache.has(name)) {
      const t = textures.load("assets/replay/" + name, draw);
      t.colorSpace = T.SRGBColorSpace;
      t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
      textureCache.set(name, t);
    }
    return textureCache.get(name);
  }
  const env = loadTexture("studio.webp");
  env.mapping = T.EquirectangularReflectionMapping;
  scene.environment = env;
  scene.add(new T.HemisphereLight(0xffffff, 0xc3d0d5, 1.0));
  const key = new T.DirectionalLight(0xfff6e9, 2.35);
  key.position.set(.1, -.72, 2.25);
  key.target.position.set(.3, .04, .1);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {
    left: -.85,
    right: .85,
    bottom: -.85,
    top: .85,
    near: .4,
    far: 3.5,
  });
  key.shadow.bias = -.00012;
  key.shadow.normalBias = .00065;
  scene.add(key, key.target);
  const rim = new T.DirectionalLight(0xd7eaff, 1.5);
  rim.position.set(-.65, 1.2, 1.55);
  scene.add(rim);
  const tableFrame = new T.Group();
  const table = new T.Mesh(
    new T.BoxGeometry(1, 1, 1),
    new T.MeshStandardMaterial({ color: 0xe5d9c8, roughness: .82 }),
  );
  table.receiveShadow = true;
  tableFrame.add(table);
  scene.add(tableFrame);
  const legGeometry = new T.CylinderGeometry(1, 1, 1, 20);
  legGeometry.rotateX(Math.PI / 2);
  const legMaterial = new T.MeshStandardMaterial({ color: 0x706459, roughness: .66, metalness: .28 });
  const legs = Array.from({ length: 4 }, () => {
    const leg = new T.Mesh(legGeometry, legMaterial);
    leg.castShadow = leg.receiveShadow = true;
    tableFrame.add(leg);
    return leg;
  });
  const materials = new Map();
  function body(parts) {
    const group = new T.Group();
    for (const part of parts) {
      let geo;
      if (part.box) {
        geo = new T.BoxGeometry(...part.box);
      } else if (part.cylinder) {
        const [r, h] = part.cylinder;
        geo = new T.CylinderGeometry(r, r, h, 32);
        geo.rotateX(Math.PI / 2);
      } else {
        geo = new T.BufferGeometry();
        geo.setAttribute("position", new T.BufferAttribute(decode(part.xyz, Float32Array), 3));
        geo.setAttribute("normal", new T.BufferAttribute(decode(part.normals, Int8Array), 3, true));
        geo.setIndex(new T.BufferAttribute(decode(part.faces, part.wide ? Uint32Array : Uint16Array), 1));
        if (part.uv) geo.setAttribute("uv", new T.BufferAttribute(decode(part.uv, Float32Array), 2));
      }
      const id = (part.texture || "") + part.color;
      if (!materials.has(id)) {
        const metal = ["#a5afb5", "#7f8990"].includes(part.color);
        materials.set(
          id,
          new T.MeshStandardMaterial({
            color: part.color,
            map: part.texture ? loadTexture(part.texture) : null,
            roughness: metal ? .32 : .53,
            metalness: metal ? .62 : .06,
            envMapIntensity: .93,
          }),
        );
      }
      const mesh = new T.Mesh(geo, materials.get(id));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    scene.add(group);
    return group;
  }
  const mount = body(stand);
  const armBodies = Object.fromEntries(Object.entries(arm).map(([n, parts]) => [n, body(parts)]));
  let props = {}, burner;
  function clear(group) {
    scene.remove(group);
    group.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
    });
  }
  const zoneFill = new T.MeshBasicMaterial({
    color: 0xdd3548, transparent: true, opacity: .29, depthWrite: false, toneMapped: false,
  });
  const zoneEdge = new T.LineBasicMaterial({
    color: 0xae233a, transparent: true, opacity: .83, toneMapped: false,
  });
  let zoneGuides;
  function keepoutRegion(region) {
    const group = new T.Group();
    group.name = "keepout region";
    if (region) {
      const {centers, radius} = region;
      for (const center of centers) {
        const sphere = new T.Mesh(new T.SphereGeometry(radius, 40, 28), zoneFill);
        sphere.position.set(...center);
        group.add(sphere);
        const ring = Array.from({length: 64}, (_, i) => {
          const angle = 2 * Math.PI * i / 64;
          return new T.Vector3(radius * Math.cos(angle), radius * Math.sin(angle), 0);
        });
        const outline = new T.LineLoop(new T.BufferGeometry().setFromPoints(ring), zoneEdge);
        outline.position.copy(sphere.position);
        group.add(outline);
      }
    }
    scene.add(group);
    return group;
  }
  // Map a repeating dash to distance along the tube, independent of the rollout's sample rate.
  const dashPixels = new Uint8Array(8 * 4).fill(255, 0, 5 * 4);
  const dashPattern = new T.DataTexture(dashPixels, 8, 1);
  dashPattern.wrapS = T.RepeatWrapping;
  dashPattern.magFilter = T.LinearFilter;
  dashPattern.minFilter = T.LinearMipmapLinearFilter;
  dashPattern.generateMipmaps = true;
  dashPattern.needsUpdate = true;

  // Each retained ring maps back to a recorded step, including time spent stationary.
  function trajectory(run, mode, firstStep, wholePath, width) {
    const {points, dashedPath, pathOpacity} = run;
    const centers = [], counts = [];
    for (let i = firstStep * 3; i < points.length; i += 3) {
      const point = new T.Vector3().fromArray(points, i);
      if (!centers.length || point.distanceToSquared(centers.at(-1)) > 0.00000036) centers.push(point);
      counts.push(centers.length);
    }
    const verts = [], indices = [], dashUV = [];
    const n = new T.Vector3(), b = new T.Vector3(), t = new T.Vector3(), v = new T.Vector3();
    const z = new T.Vector3(0, 0, 1), x = new T.Vector3(1, 0, 0);
    const sides = 8;
    let distance = 0;
    centers.forEach((point, i) => {
      t.subVectors(centers[Math.min(i + 1, centers.length - 1)], centers[Math.max(0, i - 1)])
        .normalize();
      if (!i) n.crossVectors(t, Math.abs(t.z) < .92 ? z : x).normalize();
      b.crossVectors(t, n).normalize();
      n.crossVectors(b, t).normalize();
      if (i) distance += point.distanceTo(centers[i - 1]);
      for (let j = 0; j < sides; j++) {
        const a = 2 * Math.PI * j / sides;
        v.copy(point).addScaledVector(n, width * Math.cos(a)).addScaledVector(b, width * Math.sin(a));
        verts.push(v.x, v.y, v.z);
        if (dashedPath) dashUV.push(distance / .030, .5);
        if (i) {
          const a = (i - 1) * sides + j, c = (i - 1) * sides + (j + 1) % sides;
          indices.push(a, c, a + sides, c, c + sides, a + sides);
        }
      }
    });
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
    geometry.setIndex(indices);
    if (dashedPath) geometry.setAttribute("uv", new T.Float32BufferAttribute(dashUV, 2));
    const markerMaterial = new T.MeshBasicMaterial({color: colors[mode], toneMapped: false});
    const mat = new T.MeshBasicMaterial({
      color: colors[mode],
      alphaMap: dashedPath ? dashPattern : null,
      opacity: pathOpacity,
      transparent: pathOpacity < 1,
      depthWrite: pathOpacity === 1,
      side: pathOpacity < 1 ? T.FrontSide : T.DoubleSide,
      toneMapped: false,
    });
    const line = new T.Mesh(geometry, mat);
    const marker = new T.Mesh(new T.SphereGeometry(.0045, 16, 12), markerMaterial);
    const group = new T.Group();
    group.name = "Gripper trajectory " + mode;
    marker.visible = false;
    group.add(line, marker);
    scene.add(group);
    return {
      set(step) {
        const i = Math.max(0, step - firstStep);
        if (!wholePath) geometry.setDrawRange(0, (counts[i] - 1) * sides * 6);
        marker.visible = true;
        marker.position.fromArray(points, step * 3);
      },
      dispose() {
        clear(group);
        mat.dispose();
        markerMaterial.dispose();
      },
    };
  }
  function setTask(task) {
    if (task === taskData) return;
    taskData = task;
    tableFrame.visible = Boolean(task.table);
    if (task.table) {
      table.position.fromArray(task.table.center);
      table.quaternion.fromArray(task.table.rotation);
      table.scale.fromArray(task.table.size);
      table.material.map = loadTexture(task.table.texture);
      table.material.needsUpdate = true;
      task.table.legs.forEach((part, i) => {
        legs[i].position.fromArray(part.center);
        legs[i].quaternion.fromArray(part.rotation);
        legs[i].scale.set(part.radius, part.radius, part.height);
      });
    }
    reset();
    Object.values(props).forEach(clear);
    props = Object.fromEntries(Object.entries(task.props).map(([k, v]) => [k, body(v)]));
    objects = task.names.map((k) => armBodies[k] || props[k]);
    burner = null;
    if (task.burner) {
      const {radius, height, color, parent, offset, quaternion} = task.burner;
      const geometry = new T.CylinderGeometry(radius, radius, height, 48);
      geometry.rotateX(Math.PI / 2);
      burner = new T.Mesh(geometry, new T.MeshBasicMaterial({color}));
      burner.position.fromArray(offset);
      burner.quaternion.fromArray(quaternion);
      props[parent].add(burner);
    }
  }
  function frame(task, mode, step) {
    setTask(task);
    const run = task.runs[mode];
    if (run !== activeRun) {
      Object.values(traces).forEach(trace => trace.dispose());
      traces = {};
      for (const key of new Set([...task.referencePaths, mode])) {
        const wholePath = task.referencePaths.includes(key);
        let width = task.referencePaths.length ? .0021 : .0024;
        if (wholePath && !task.plateComparison) width = .0018;
        traces[key] = trajectory(task.runs[key], key, task.firstPathStep, wholePath, width);
      }
      if (zoneGuides) clear(zoneGuides);
      zoneGuides = keepoutRegion(task.keepout);
      activeRun = run;
    }
    if (run.tableTrack) {
      tableFrame.position.fromArray(run.tableTrack, step * 7);
      tableFrame.quaternion.fromArray(run.tableTrack, step * 7 + 3).normalize();
    }
    objects.forEach((o, i) => {
      const k = (step * objects.length + i) * 7;
      o.position.fromArray(run.poses, k);
      o.quaternion.fromArray(run.poses, k + 3).normalize();
    });
    if (burner) burner.visible = run.knobAngle[step] >= task.burner.onAngle;
    traces[mode].set(step);
    draw();
  }
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    draw();
  }
  function reset() {
    panMode = false;
    panButton.setAttribute("aria-pressed", "false");
    navigationHint();
    if (taskData?.cameraTarget) center.fromArray(taskData.cameraTarget);
    else center.copy(homeCenter);
    const orbit = taskData?.cameraOrbit;
    yaw = orbit?.yaw ?? -.72;
    pitch = orbit?.pitch ?? .69;
    radius = orbit?.radius ?? 1.36;
    draw();
  }
  function orbit(dx, dy) {
    yaw -= dx * .008;
    pitch = Math.max(.06, Math.min(1.48, pitch + dy * .008));
    draw();
  }
  function zoom(f, redraw = true) {
    radius = Math.max(.47, Math.min(2.65, radius * f));
    if (redraw) draw();
  }
  const right = new T.Vector3(), up = new T.Vector3();
  function pan(dx, dy) {
    const units = 2 * radius * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) / canvas.clientHeight;
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    center.addScaledVector(right, -dx * units).addScaledVector(up, dy * units);
    draw();
  }
  let panMode = false;
  const hint = el("roll-hint"), panButton = el("roll-pan");
  function navigationHint() {
    hint.textContent = matchMedia("(pointer: coarse)").matches
      ? (panMode ? "Drag to pan · Pinch to zoom" : "Drag to orbit · Two fingers to pan or zoom")
      : (panMode
        ? "Drag to pan · Scroll to zoom"
        : "Drag to orbit · Shift-drag to pan · Scroll to zoom");
  }
  panButton.onclick = () => {
    panMode = !panMode;
    panButton.setAttribute("aria-pressed", String(panMode));
    navigationHint();
  };
  navigationHint();
  const pointers = new Map();
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("dblclick", reset);
  canvas.addEventListener("pointerdown", (e) => {
    if (![0, 2].includes(e.button) || pointers.size === 2) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    if (pointers.size === 1) {
      if (panMode || e.shiftKey || (e.buttons & 2)) pan(dx, dy);
      else orbit(dx, dy);
    } else {
      const other = [...pointers.values()].find((p) => p !== last);
      const previous = Math.hypot(last[0] - other[0], last[1] - other[1]);
      const next = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
      if (Math.min(previous, next) > 1) zoom(previous / next, false);
      pan(dx / 2, dy / 2);
    }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  canvas.addEventListener("lostpointercapture", (e) => pointers.delete(e.pointerId));
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    zoom(Math.exp(Math.max(-160, Math.min(160, e.deltaY)) * .002));
  }, { passive: false });
  canvas.addEventListener("keydown", (e) => {
    const deltas = { ArrowLeft: [12, 0], ArrowRight: [-12, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] };
    if (deltas[e.key] && e.shiftKey) pan(...deltas[e.key]);
    else if (deltas[e.key]) orbit(...deltas[e.key]);
    else if (["+", "="].includes(e.key)) zoom(.85);
    else if (e.key === "-") zoom(1.18);
    else if (e.key === "Home") reset();
    else return;
    e.preventDefault();
  });
  new ResizeObserver(resize).observe(canvas);
  reset();
  resize();
  function getView() {
    return {yaw, pitch, radius, target: center.toArray()};
  }
  return {frame, reset, resize, getView};
};
