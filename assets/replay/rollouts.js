(() => {
  const dir = "assets/replay/";
  const featuredOrbit = { yaw: 1.12, pitch: .85, radius: 1.5 };
  const revision = new URL(document.currentScript.src).search;
  let sharedAssets, featuredViews;
  function loadFeaturedViews() {
    return featuredViews ||= fetch(dir + "featured-views.json", {cache: "no-store"})
      .then(response => response.ok ? response.json() : {})
      .catch(() => ({}));
  }
  async function asset(file, binary = false) {
    const changed = file.endsWith("-scene.json") || file.startsWith("keepout-") || file === "attention-scale.json";
    const r = await fetch(dir + file + (changed ? revision : ""));
    if (!r.ok) throw new Error(file + " (" + r.status + ")");
    return binary ? r.arrayBuffer() : r.json();
  }
  function script(file) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement("script");
      tag.onload = resolve;
      tag.onerror = reject;
      tag.src = dir + file;
      document.head.appendChild(tag);
    });
  }
  function loadSharedAssets() {
    return sharedAssets ||= Promise.all([
      asset("franka.json"),
      asset("franka-stand.json"),
      script("three.min.js"),
      script("rollout-overlays.js" + revision),
      script("rollout-scene.js" + revision),
    ]).catch((error) => {
      sharedAssets = null;
      throw error;
    });
  }

  function mountReplay(root, prefix, linkedTask) {
    const content = document.getElementById("rollout-controls-template").content.cloneNode(true);
    const fixedTask = root.dataset.task;
    const methodSwitch = content.querySelector(".roll-switch");
    if (fixedTask) {
      const viewer = document.createElement("div");
      viewer.className = "featured-view";
      methodSwitch.replaceChildren();
      methodSwitch.hidden = true;
      viewer.append(methodSwitch, content.querySelector(".roll-loading"), content.querySelector("#roll-content"));
      content.append(viewer);
      content.querySelector(".rollout-controls").remove();
      content.querySelector(".roll-monitor").remove();
    }
    if (prefix) {
      for (const node of content.querySelectorAll("[id]")) node.id = prefix + node.id;
      for (const attr of ["for", "aria-controls"]) {
        for (const node of content.querySelectorAll("[" + attr + "]")) {
          node.setAttribute(attr, prefix + node.getAttribute(attr));
        }
      }
    }
    root.appendChild(content);
    const el = (id) => root.querySelector("#" + prefix + id);
    if (!fixedTask) root.querySelector(".roll-header-actions").append(el("roll-camera-controls"));
    let cachedTask, overlays, initialized = false;
    const colors = {
      reg: "#007c78",
      base: "#cb6029",
      original: "#7352a0",
      ik: "#3768ad",
      frs: "#9361a4",
      flow: "#a94967",
    };
    const plateRuns = {
      original: "OpenVLA · original plate",
      base: "OpenVLA · moved plate",
      reg: "RegiSteer · moved plate",
    };
    const labels = {
      reg: "RegiSteer",
      base: "Unsteered π₀.₅",
      ik: "IK-EE",
      frs: "FRS",
      flow: "Flow Control",
    };
    const legend = el("roll-trajectory-legend");
    if (fixedTask) {
      for (const view of [el("roll-arm"), el("roll-film")]) {
        view.setAttribute("aria-describedby", legend.id + " " + el("roll-result").id);
      }
    }
    function showPathLegend() {
      if (!task.referencePaths.length) return;
      const names = task.keepout ? {reg: "With repulsion", base: "Without repulsion"} : labels;
      const keys = task.plateComparison ? Object.keys(plateRuns) : new Set([mode, ...task.referencePaths]);
      legend.replaceChildren();
      for (const key of keys) {
        const item = document.createElement("span"), swatch = document.createElement("i");
        swatch.style.borderColor = colors[key];
        if (task.runs[key].dashedPath) swatch.style.borderTopStyle = "dashed";
        const baseline = task.referencePaths.includes(key) && !task.plateComparison;
        const label = task.plateComparison ? plateRuns[key] : names[key] + (baseline ? " (baseline)" : "");
        item.append(swatch, label);
        legend.append(item);
      }
      legend.hidden = false;
    }
    let scene, task, mode = "reg", taskName, step = 0;
    const clearance = el("roll-clearance");
    let playing = false, start = 0, request = 0, loadTicket = 0, shared;
    const galleryButtons = [...root.querySelectorAll("[data-gallery-task]")];
    const firstTaskButton = galleryButtons.find(button => button.dataset.galleryTask === linkedTask) || galleryButtons[0];
    let selectedTask = fixedTask || firstTaskButton.dataset.galleryTask;
    const slider = el("roll-scrub"), film = el("roll-film");
    const speed = el("roll-speed");
    let playbackRate = Number(speed.value);
    const monitor = el("roll-monitor-video"), monitorToggle = el("roll-monitor-toggle");
    const registerGrid = el("roll-register-grid");
    const videos = monitor ? [monitor, film] : [film];
    for (const video of videos) video.muted = true;
    const regs = el("roll-regs"), play = el("roll-play");
    function decode(s, Type) {
      const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      return new Type(bytes.buffer);
    }
    async function prepareMonitor() {
      const levels = await asset("attention-scale.json");
      for (const [row, camera] of ["shoulder", "wrist"].entries()) {
        for (const patch of levels.registers[camera]) {
          for (const col of [0, 1]) {
            const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            rect.setAttribute("x", col * 16 + patch % 16 + .08);
            rect.setAttribute("y", row * 16 + Math.floor(patch / 16) + .08);
            rect.setAttribute("width", ".84");
            rect.setAttribute("height", ".84");
            registerGrid.append(rect);
          }
        }
      }
    }
    async function prepare() {
      const [[arm, stand]] = await Promise.all([loadSharedAssets(), monitor && prepareMonitor()]);
      overlays = window.createRolloutOverlays(el("roll-overlays"), el("roll-marker-detail"));
      try {
        const hasRoboLabArm = root.dataset.policy !== "openvla";
        scene = window.createRolloutScene(el("roll-arm"), hasRoboLabArm ? arm : {}, hasRoboLabArm ? stand : [], decode, colors, overlays.draw, el);
      } catch (e) {
        new ResizeObserver(() => overlays.draw()).observe(el("roll-overlays"));
        console.info("Using the simulator recording because 3D rendering is unavailable.", e);
      }
    }
    async function loadTask(name) {
      const [data, views] = await Promise.all([
        asset(name + "-scene.json"), fixedTask && loadFeaturedViews(),
      ]);
      data.referencePaths = (root.dataset.referencePaths || "").split(" ").filter(key => data.runs[key]);
      // These recordings begin with a reset pose before the first tracked motion.
      data.firstPathStep = data.keepout || name === "noisy-waypoints" ? 1 : 0;
      if (fixedTask) {
        const view = views[name];
        data.cameraOrbit = view || featuredOrbit;
        if (view) data.cameraTarget = view.target;
      }
      let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
      for (const [key, run] of Object.entries(data.runs)) {
        run.dashedPath = data.referencePaths.includes(key) && key !== "reg";
        run.pathOpacity = fixedTask ? (run.dashedPath ? .52 : .62) : 1;
        run.points = decode(run.path, Float32Array);
        if (run.points.length !== (run.steps + 1) * 3) throw new Error("Trajectory length mismatch");
        for (let i = 0; i < run.points.length; i += 3) {
          const x = run.points[i], y = run.points[i + 1];
          xMin = Math.min(xMin, x);
          xMax = Math.max(xMax, x);
          yMin = Math.min(yMin, y);
          yMax = Math.max(yMax, y);
        }
      }
      // Fit the overhead view to the guidance as well as the recorded path.
      const locations = (data.targets || []).map((target) => target.position);
      for (const point of data.landmarks || []) locations.push(point.position);
      for (const {start, offset} of data.waypoints || []) {
        locations.push(start, start.map((v, i) => v + offset[i]));
      }
      if (data.keepout) {
        const {centers, radius} = data.keepout;
        for (const [x, y] of centers) locations.push([x-radius, y-radius], [x+radius, y+radius]);
      }
      for (const [x, y] of locations) {
        xMin = Math.min(xMin, x); xMax = Math.max(xMax, x);
        yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
      }
      data.overhead = {
        x: (xMin + xMax) / 2,
        y: (yMin + yMax) / 2,
        scale: Math.min(282 / Math.max(.05, yMax - yMin), 180 / Math.max(.05, xMax - xMin)),
      };
      return data;
    }
    async function loadRun(data, name, key) {
      const run = data.runs[key];
      const buffer = await asset(name + "-" + key + "-poses.bin", true);
      run.poses = new Float32Array(buffer);
      if (run.table) run.tableTrack = decode(run.table, Float32Array);
      if (run.poses.length !== (run.steps + 1) * data.names.length * 7 ||
          (run.table && run.tableTrack.length !== (run.steps + 1) * 7)) throw new Error("Mismatched poses for " + name + "-" + key);
    }
    function pressed(key, value) {
      for (const b of root.querySelectorAll("[data-" + key + "]")) {
        b.setAttribute("aria-pressed", String(b.dataset[key] === value));
      }
    }
    function stamp(t) {
      return t.toFixed(1) + " s";
    }
    function inset() {
      const ctx = el("roll-inset").querySelector("canvas").getContext("2d");
      ctx.clearRect(0, 0, 320, 220);
      const bounds = task.overhead;
      const run = task.runs[mode], trace = run.points, stop = Math.min(step, run.steps);
      const xy = ([x, y]) => [160 + (y - bounds.y) * bounds.scale, 110 - (x - bounds.x) * bounds.scale];
      if (task.keepout) {
        // The three sphere centers share XY, giving one circular footprint from above.
        ctx.fillStyle = "#dc3d4a3b"; ctx.strokeStyle = "#a82737"; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(...xy(task.keepout.centers[0]), task.keepout.radius * bounds.scale, 0, 2*Math.PI);
        ctx.fill(); ctx.stroke();
      }
      const dot = (point, color = "#19874a") => {
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(...xy(point), 3.5, 0, 2*Math.PI); ctx.fill();
      };
      for (const target of task.targets || []) dot(target.position, target.destination ? "#7352ab" : "#19874a");
      for (const mark of task.landmarks || []) dot(mark.position, mark.destination ? "#7352ab" : "#19874a");
      for (const {start, offset} of task.waypoints || []) {
        const [x,y] = xy(start), [u,v] = xy(start.map((a,i) => a + offset[i]));
        const angle = Math.atan2(v - y, u - x);
        ctx.strokeStyle = "#526563"; ctx.lineWidth = 2; ctx.beginPath();
        ctx.moveTo(x,y); ctx.lineTo(u,v);
        for (const turn of [-.52,.52]) {
          ctx.moveTo(u,v); ctx.lineTo(u-6*Math.cos(angle+turn),v-6*Math.sin(angle+turn));
        }
        ctx.stroke(); dot(start);
      }
      ctx.fillStyle = colors[mode];
      ctx.save();
      ctx.strokeStyle = colors[mode];
      ctx.globalAlpha = run.pathOpacity;
      if (run.dashedPath) ctx.setLineDash([7, 4]);
      ctx.lineWidth = 5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      const first = task.firstPathStep;
      for (let i = first; i <= stop; i++) {
        const x = 160 + (trace[i * 3 + 1] - bounds.y) * bounds.scale,
          y = 110 - (trace[i * 3] - bounds.x) * bounds.scale;
        if (i === first) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(
        160 + (trace[stop * 3 + 1] - bounds.y) * bounds.scale,
        110 - (trace[stop * 3] - bounds.x) * bounds.scale,
        5,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    function rolloutSeconds() {
      return playing ? (performance.now() - start) * playbackRate / 1000 : step * task.runs[mode].dt;
    }
    function setVideoRate(video) {
      try {
        video.playbackRate = playbackRate;
      } catch (error) {
        // A decoder may reject a high rate. Frame seeks still follow the rollout clock.
        if (error.name !== "NotSupportedError") throw error;
      }
    }
    function syncVideo(video, force = false) {
      if (!task || video.readyState < 1 || video.error) return;
      const dt = task.runs[mode].dt;
      const time = Math.max(0, rolloutSeconds() - (task.frameOffset ?? 1) * dt);
      const target = Math.min(time, Math.max(0, video.duration - dt / 2));
      const drift = Math.abs(video.currentTime - target);
      if (drift > .01 && (force || !playing || (!video.seeking && drift > .16))) {
        video.currentTime = target;
      }
      if (playing && video.paused && !video.ended) {
        setVideoRate(video);
        video.play().catch(() => {});
      }
    }
    function setVideo(video, file) {
      const src = dir + file + revision;
      if (video.getAttribute("src") !== src) {
        video.src = src;
        video.load();
      }
    }
    function draw() {
      if (!task) return;
      const run = task.runs[mode];
      slider.max = run.steps;
      slider.value = step;
      const current = stamp(step * run.dt), end = stamp(run.steps * run.dt);
      el("roll-time").textContent = current + " / " + end;
      slider.setAttribute("aria-valuetext", current + " of " + end);
      play.textContent = playing ? "Pause" : (step === run.steps ? "Replay" : "Play") + (fixedTask ? "" : " rollout");
      if (task.keepout) {
        const i = step * 3, {centers, radius} = task.keepout, p = run.points;
        const distance = Math.min(...centers.map(([x,y,z]) => Math.hypot(p[i]-x, p[i+1]-y, p[i+2]-z)));
        const inside = distance < radius;
        clearance.classList.toggle("inside", inside);
        clearance.textContent = (Math.abs(distance - radius) * 100).toFixed(1) +
          (inside ? " cm inside the region" : " cm outside the region");
      }
      if (task.burner) {
        const angle = run.knobAngle[step];
        clearance.textContent = "Knob " + Math.round(angle * 180 / Math.PI) + "° · Stove " +
          (angle >= task.burner.onAngle ? "on" : "off");
      }
      if (scene) scene.frame(task, mode, step);
      else {
        overlays.draw();
        if (!task.plateComparison) inset();
        syncVideo(film);
      }
      if (monitor) syncVideo(monitor);
    }
    function stop() {
      playing = false;
      cancelAnimationFrame(request);
      film.pause();
      monitor?.pause();
    }
    function tick() {
      if (!playing || !task) return;
      const run = task.runs[mode];
      const next = Math.min(run.steps, Math.floor(rolloutSeconds() / run.dt));
      if (next !== step) {
        step = next;
        if (step === run.steps) stop();
        draw();
      }
      if (playing) request = requestAnimationFrame(tick);
    }
    function startPlay() {
      if (!task) return;
      if (playing) {
        stop();
        draw();
        return;
      }
      if (step >= task.runs[mode].steps) step = 0;
      playbackRate = Number(speed.value);
      playing = true;
      start = performance.now() - step * task.runs[mode].dt * 1000 / playbackRate;
      if (!scene) syncVideo(film, true);
      if (monitor) syncVideo(monitor, true);
      draw();
      request = requestAnimationFrame(tick);
    }
    const goals = {
      stack: ["stacked all four blocks in order", "complete the four-block stack"],
      butter: ["placed the butter on the raisin box", "place the butter on the raisin box"],
      pumpkins: ["placed both pumpkins in the bin", "place both pumpkins in the bin"],
      banana: ["placed the banana in the bowl", "place the banana in the bowl"],
      larger: ["placed the larger box in the bin", "place the larger box in the bin"],
      plastic: [
        "placed all three plastic bottles in the bin",
        "place all three plastic bottles in the bin",
      ],
    };
    // Per-object scores for these recordings come from gen_t1.tsv, suite.tsv, and Figure 2.
    const placements = {
      "noisy-waypoints": { reg: 5, ik: 1, target: "of 7 cubes and blocks in the bin" },
      tools: { reg: 2, base: 0, ik: 0, frs: 1, flow: 0, target: "of 2 hammers in the right bin" },
      red: { reg: 2, base: 1, ik: 0, frs: 2, flow: 1, target: "of 2 red items in the bin" },
      fruits: { reg: 4, base: 0, ik: 4, frs: 4, flow: 3, target: "of 7 fruits on the plate" },
    };
    function showRun() {
      const run = task.runs[mode], counts = placements[taskName];
      clearance.hidden = !(task.keepout || task.burner);
      el("roll-path-note").textContent = task.keepout ? "The line tracks the fingertip. Green marks the white A01 bottle and purple marks the bin."
        : task.landmarks ? "Green marks pickups and purple marks the destination in the RegiSteer starting scene."
        : task.targets ? "Click a dot for its object name. Every method shows the same waypoints from the RegiSteer run."
        : "The line follows the midpoint between the finger pads.";
      let result;
      if (task.plateComparison) {
        const shift = task.plateComparison.distanceCm;
        const outcomes = {
          original: "On the original layout, OpenVLA picks up the bowl beside the ramekin and places it on the plate.",
          base: "After the plate moves " + shift + " cm, OpenVLA picks up the bowl and carries it back to the old plate position.",
          reg: "We moved the plate " + shift + " cm. OpenVLA carries the bowl back to the old spot. With RegiSteer, it grasps the bowl beside the ramekin and sets it on the moved plate.",
        };
        result = outcomes[mode];
      } else if (taskName === "stove") {
        result = (mode === "reg" ? "With RegiSteer, OpenVLA " : "Unsteered OpenVLA ") +
          (run.success ? "turned on the relocated stove." : "did not turn on the relocated stove.");
      } else if (task.keepout) {
        result = (mode === "reg" ? "With repulsion" : "Without repulsion") +
          ", the fingertip spent " + (100 * run.insideSteps / run.steps).toFixed(1) +
          (run.excerpt ? "% of the first " + Math.round(run.steps * run.dt) + " seconds" : "% of this rollout") + " inside the region.";
      } else if (counts) {
        result = labels[mode] + " placed " + counts[mode] + " " + counts.target + ".";
      } else {
        const [success, goal] = goals[taskName];
        result = labels[mode] + " " + (run.success ? success : "did not " + goal) + " in " + stamp(run.steps * run.dt) + ".";
      }
      el("roll-result").textContent = result;
      el("roll-figure-note").hidden = Boolean(fixedTask) || taskName !== "tools";
      el("roll-arm").hidden = !scene;
      film.hidden = Boolean(scene);
      el("roll-inset").hidden = Boolean(scene || task.plateComparison);
      el("roll-camera-controls").hidden = !scene;
      showPathLegend();
      overlays.setTask(task, !scene, colors);
      const stem = taskName + "-" + mode;
      if (monitor) setVideo(monitor, stem + "-inset.mp4");
      if (scene) scene.resize();
      else setVideo(film, stem + ".mp4");
      draw();
    }
    async function selectRun(name, key) {
      initialized = true;
      selectedTask = name;
      const ticket = ++loadTicket;
      stop();
      task = null;
      mode = key;
      pressed("mode", mode);
      for (const button of galleryButtons) {
        button.setAttribute("aria-pressed", String(button.dataset.galleryTask === name));
      }
      el("roll-loading").hidden = false;
      el("roll-content").hidden = true;
      el("roll-loading").textContent = "Loading the recorded rollout…";
      root.setAttribute("aria-busy", "true");
      try {
        await (shared ||= prepare().catch((e) => {
          shared = null;
          throw e;
        }));
        if (ticket !== loadTicket) return;
        if (cachedTask?.name !== name) cachedTask = { name, data: loadTask(name) };
        const data = await cachedTask.data;
        if (ticket !== loadTicket) return;
        if (!data.runs[key]) key = "reg";
        mode = key;
        if (fixedTask && !methodSwitch.childElementCount) {
          const names = data.plateComparison ? plateRuns : {reg: "RegiSteer", base: "Without steering", ik: "IK-EE", frs: "FRS", flow: "Flow Control"};
          if (data.keepout) Object.assign(names, {reg: "With repulsion", base: "Without repulsion"});
          for (const [id, label] of Object.entries(names)) {
            if (!data.runs[id]) continue;
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.mode = id;
            button.textContent = label;
            button.setAttribute("aria-controls", el("roll-content").id);
            methodSwitch.append(button);
          }
          methodSwitch.hidden = false;
        }
        pressed("mode", mode);
        for (const button of root.querySelectorAll("[data-mode]")) {
          button.hidden = !data.runs[button.dataset.mode];
        }
        const run = data.runs[key];
        await (run.ready ||= loadRun(data, name, key).catch((e) => {
          run.ready = null;
          throw e;
        }));
        if (ticket !== loadTicket) return;
        const showingEnd = step === Number(slider.max);
        if (taskName !== name) {
          step = 0;
        } else step = showingEnd ? run.steps : Math.min(step, run.steps);
        taskName = name;
        task = data;
        el("roll-loading").hidden = true;
        el("roll-content").hidden = false;
        showRun();
      } catch (e) {
        if (ticket !== loadTicket) return;
        cachedTask = null;
        console.error(e);
        const a = document.createElement("a");
        a.href = dir + name + "-" + key + ".mp4";
        a.textContent = "Watch this rollout";
        el("roll-loading").replaceChildren("The interactive replay could not load. ", a, ".");
      } finally {
        if (ticket === loadTicket) root.setAttribute("aria-busy", "false");
      }
    }
    for (const b of root.querySelectorAll("[data-mode]")) {
      b.querySelector(".trace-dot").style.backgroundColor = colors[b.dataset.mode];
    }
    methodSwitch.addEventListener("click", event => {
      const button = event.target.closest("button[data-mode]");
      if (button && (!fixedTask || button.dataset.mode !== mode || !task)) selectRun(selectedTask, button.dataset.mode);
    });
    for (const button of galleryButtons) {
      button.setAttribute("aria-pressed", String(button === firstTaskButton));
      button.onclick = () => selectRun(button.dataset.galleryTask, mode);
      if (button.dataset.galleryTask === linkedTask) button.parentElement.scrollLeft = button.offsetLeft;
    }
    function expandMonitor(expand) {
      monitorToggle.parentElement.classList.toggle("expanded", expand);
      monitorToggle.setAttribute("aria-expanded", String(expand));
      const label = (expand ? "Shrink" : "Enlarge") + " cameras and attention maps";
      monitorToggle.setAttribute("aria-label", label);
      monitorToggle.title = label;
      el("roll-monitor-key").hidden = !expand;
    }
    if (monitor) {
      monitorToggle.onclick = () => expandMonitor(monitorToggle.getAttribute("aria-expanded") !== "true");
      monitorToggle.parentElement.onkeydown = (event) => {
        if (event.key === "Escape") {
          expandMonitor(false);
          monitorToggle.focus();
        }
      };
      regs.onchange = () => registerGrid.toggleAttribute("hidden", !regs.checked);
    }
    speed.onchange = () => {
      const rate = Number(speed.value);
      if (playing) {
        const now = performance.now();
        start = now - (now - start) * playbackRate / rate;
      }
      playbackRate = rate;
      for (const video of videos) setVideoRate(video);
    };
    play.onclick = startPlay;
    slider.oninput = () => {
      stop();
      step = Number(slider.value);
      draw();
    };
    el("roll-reset").onclick = () => scene?.reset();
    for (const video of videos) {
      video.addEventListener("loadedmetadata", () => {
        setVideoRate(video);
        syncVideo(video, true);
      });
      video.addEventListener("loadeddata", () => syncVideo(video));
    }
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && playing) {
        stop();
        draw();
      }
    });
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        if (!initialized) selectRun(selectedTask, mode);
      } else if (playing) {
        stop();
        draw();
      }
    }, { rootMargin: fixedTask ? "80px" : "300px" });
    observer.observe(root);
  }

  const query = new URLSearchParams(location.search);
  mountReplay(document.getElementById("reach-replay"), "", query.get("task"));
  for (const card of document.querySelectorAll(".featured-replay")) {
    mountReplay(card, card.dataset.task + "-");
  }
  // Old links to the comparisons now open their fixed view in the grid.
  const oldComparison = location.hash === "#robustness-replay" ? query.get("experiment") || "noisy-waypoints"
    : location.hash === "#reach-replay" ? query.get("task") : null;
  if (["keepout", "noisy-waypoints"].includes(oldComparison)) {
    const card = document.getElementById("replay-" + oldComparison);
    history.replaceState(null, "", "#" + card.id);
    card.scrollIntoView();
  }
})();
