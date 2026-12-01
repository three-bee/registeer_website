(() => {
  const figure = document.getElementById("method-figure");
  if (!figure) return;

  // Both layouts show the same computational graph. The head reuses one set of weights.
  const heads = ["head1", "head2", "head3", "head4"];
  const forward = ["tokens", "vlm", ...heads, "actions", "fk", "loss"];
  const stages = {
    predict: forward,
    gradient: [...forward].reverse(),
    apply: forward.slice(0, forward.indexOf("actions") + 1),
  };
  const stageOrder = Object.keys(stages);
  const nodeLabels = {
    tokens: ["Visual tokens", "action registers"], vlm: ["VLM backbone", "once per pass"],
    actions: ["Action chunk"], fk: ["Forward kinematics"], loss: ["Steering loss"],
  };
  const wide = {
    boxes: {tokens: [77, 103, 138, 60], vlm: [235, 103, 124, 60], actions: [810, 213, 132, 50],
      fk: [557, 213, 154, 50], loss: [310, 213, 132, 50]},
    headX: [408, 542, 676, 810], headY: 103, headWidth: 86,
    labels: [[603, 28, "Action head · shared weights"], [408, 161, "Noisy actions"]],
    links: [
      ["tokens", "vlm", "M148 103H169"], ["vlm", "features", "M299 103H316Q324 103 324 95V60Q324 52 332 52H810"],
      ["noise", "head1", "M408 146V126"], ["head4", "actions", "M810 125V184"],
      ["actions", "fk", "M742 213H638"], ["fk", "loss", "M478 213H380"],
      ["waypoint", "loss", "M310 252V241"], ["loss", "tokens", "M242 213H89Q77 213 77 201V137"],
    ],
    busY: 52,
  };
  const narrow = {
    boxes: {tokens: [81, 36, 132, 52], vlm: [276, 36, 120, 52], actions: [279, 218, 128, 46],
      fk: [109, 218, 148, 46], loss: [180, 292, 130, 46]},
    headX: [50, 136, 222, 308], headY: 140, headWidth: 66,
    labels: [[140, 89, "Action head · shared weights"], [52, 186, "Noisy actions"]],
    links: [
      ["tokens", "vlm", "M149 36H212"], ["vlm", "features", "M276 64V97Q276 104 283 104H308 M276 99Q276 104 269 104H50"],
      ["noise", "head1", "M50 174V163"], ["head4", "actions", "M308 162V180Q308 187 301 187H286Q279 187 279 193"],
      ["actions", "fk", "M213 218H187"], ["fk", "loss", "M109 243V250Q109 256 115 256H174Q180 256 180 262V266"],
      ["waypoint", "loss", "M180 330V318"], ["loss", "tokens", "M113 292H12Q5 292 5 285V44Q5 36 12 36"],
    ],
    busY: 104,
  };
  const ns = "http://www.w3.org/2000/svg";
  function svgNode(parent, tag, attrs, text) {
    const el = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }

  function diagram(svg, layout) {
    const defs = svgNode(svg, "defs", {});
    const prefix = svg.classList[0];
    for (const [key, color] of Object.entries({quiet: "#9aaeb1", forward: "#087870", backward: "#a04e20"})) {
      const mark = svgNode(defs, "marker", {id: prefix + "-" + key, viewBox: "0 0 8 8", refX: 7,
        refY: 4, markerWidth: 5.5, markerHeight: 5.5, orient: "auto-start-reverse"});
      svgNode(mark, "path", {d: "M0 0L8 4L0 8Z", fill: color});
    }
    const links = [...layout.links], boxes = {...layout.boxes};
    layout.headX.forEach((x, i) => {
      const y = layout.headY, w = layout.headWidth;
      boxes[heads[i]] = [x, y, w, 38];
      links.push(["features", heads[i], "M" + x + " " + layout.busY + "V" + (y - 23)]);
      if (i) links.push([heads[i-1], heads[i], "M" + (layout.headX[i-1] + w/2 + 2) + " " + y + "H" + (x - w/2 - 4)]);
    });
    const wires = links.map(([from, to, d]) => {
      const update = from === "loss";
      const group = svgNode(svg, "g", {class: "method-wire" + (update ? " update" : "")});
      const rail = svgNode(group, "path", {class: "rail", d});
      svgNode(group, "path", {class: "signal", d, pathLength: 1});
      return {from, to, group, rail, update};
    });
    for (const [i, [x,y,text]] of layout.labels.entries()) {
      svgNode(svg, "text", {x, y, class: i === 0 ? "head-title" : "method-source"}, text);
    }
    const nodes = Object.entries(boxes).map(([id,[x,y,w,h]]) => {
      const head = heads.indexOf(id);
      const labels = head < 0 ? nodeLabels[id] : ["Step " + (head + 1)];
      const group = svgNode(svg, "g", {class: "method-node" + (head < 0 ? "" : " method-head"),
        "data-node": id, transform: "translate(" + x + " " + y + ")"});
      const shape = {x: -w/2, y: -h/2, width: w, height: h, rx: 7};
      let face = group;
      if (head >= 0) {
        svgNode(group, "rect", {...shape, class: "head-slot"});
        face = svgNode(group, "g", {class: "head-instance"});
        face.style.setProperty("--unroll-from", (head ? layout.headX[head - 1] - x : -10) + "px");
      }
      svgNode(face, "rect", {...shape, class: "node-box"});
      if (id === "tokens") {
        const grid = svgNode(group, "g", {class: "token-grid", transform: "translate(-58 -9) scale(.75)"});
        svgNode(grid, "path", {d: "M0 0H24V24H0Z M0 8H24 M0 16H24 M8 0V24 M16 0V24", fill: "none", stroke: "currentColor", "stroke-width": .8});
        svgNode(grid, "path", {d: "M0 0h8v8H0z M16 0h8v8h-8z M8 16h8v8H8z", fill: "currentColor"});
      }
      const labelX = id === "tokens" ? 14 : 0;
      svgNode(face, "text", {class: "node-name", x: labelX, y: labels[1] ? -2 : 5}, labels[0]);
      if (labels[1]) svgNode(face, "text", {class: "node-detail", x: labelX, y: 16}, labels[1]);
      return {id, group};
    });
    function marker(key) { return "url(#" + prefix + "-" + key + ")"; }
    return function paint(stage, visited) {
      const current = visited.at(-1), reverse = stage === "gradient";
      for (const {id, group} of nodes) {
        group.classList.toggle("visited", visited.includes(id));
        group.classList.toggle("current", current === id);
      }
      for (const {from, to, group, rail, update} of wires) {
        let active = reverse ? from === current : to === current;
        if (from === "features" && reverse) active = current === "vlm";
        if (to === "features") active = current === "vlm";
        if (update) active = stage === "apply" && current === "tokens";
        group.classList.toggle("active", active);
        rail.setAttribute("marker-start", active && reverse ? marker("backward") : "none");
        rail.setAttribute("marker-end", to === "features" || (active && reverse) ? "none" : marker(active ? "forward" : "quiet"));
      }
    };
  }

  const draw = [diagram(figure.querySelector(".method-wide"), wide), diagram(figure.querySelector(".method-narrow"), narrow)];
  const controls = [...figure.querySelectorAll("[data-phase-button]")];
  const play = figure.querySelector(".method-play");
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  let timer = 0, started = false;
  function stop() {
    clearTimeout(timer);
    timer = 0;
    figure.classList.remove("animating");
    play.classList.remove("playing");
    play.textContent = "Play sequence";
  }
  function select(stage) {
    figure.dataset.phase = stage;
    for (const control of controls) control.setAttribute("aria-pressed", String(control.dataset.phaseButton === stage));
  }
  function frame(stage, index) {
    const visited = stages[stage].slice(0, index + 1);
    for (const paint of draw) paint(stage, visited);
  }
  function run(stage, sequence) {
    stop();
    started = true;
    select(stage);
    const steps = stages[stage];
    if (motion.matches) {
      frame(stage, steps.length - 1);
      return;
    }
    figure.classList.add("animating");
    play.classList.add("playing");
    play.textContent = "Stop animation";
    function advance(i) {
      frame(stage, i);
      if (i + 1 < steps.length) {
        timer = setTimeout(() => advance(i + 1), 150);
      } else {
        const next = stageOrder[stageOrder.indexOf(stage) + 1];
        timer = setTimeout(() => sequence && next ? run(next, true) : stop(), 300);
      }
    }
    advance(0);
  }
  controls.forEach(control => control.addEventListener("click", () => run(control.dataset.phaseButton, false)));
  play.addEventListener("click", () => timer ? stop() : run("predict", true));
  motion.addEventListener("change", () => { stop(); frame(figure.dataset.phase, stages[figure.dataset.phase].length - 1); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  frame("predict", motion.matches ? stages.predict.length - 1 : 0);
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      if (entry.intersectionRatio >= .30 && !started && !motion.matches && !document.hidden) run("predict", true);
      if (!entry.isIntersecting) stop();
    }, {threshold: [0, .30]}).observe(figure);
  }
})();
