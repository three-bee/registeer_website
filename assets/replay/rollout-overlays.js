/* Project world-space annotations into either the orbit camera or the recorded video camera. */
window.createRolloutOverlays = function (svg, detail) {
  const T = THREE, ns = "http://www.w3.org/2000/svg";
  const markers = svg.querySelector(".waypoint-layer"), regions = svg.querySelector(".region-layer");
  const clip = svg.querySelector("clipPath");
  const pictureBounds = clip.querySelector("rect");
  const arrowhead = svg.querySelector("marker");
  markers.parentNode.setAttribute("clip-path", "url(#" + clip.id + ")");
  let projectors = [], videoCamera, currentTask, width, height;
  const lastMatrix = new T.Matrix4(), scratch = new T.Vector3();
  let invalid = true;

  function element(parent, tag, attrs) {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    parent.appendChild(node);
    return node;
  }
  function clearDetail() {
    detail.hidden = true;
    detail.textContent = "";
  }
  function showDetail(text) {
    detail.textContent = text;
    detail.hidden = false;
  }
  function point(world, camera) {
    scratch.copy(world).project(camera);
    return [(scratch.x + 1) * width / 2, (1 - scratch.y) * height / 2, scratch.z];
  }
  function path(parent, positions, className, arrow = false) {
    const shape = element(parent, "path", {class: className});
    if (arrow) shape.setAttribute("marker-end", "url(#" + arrowhead.id + ")");
    projectors.push((camera) => {
      const points = positions.map((v) => point(v, camera));
      shape.setAttribute("d", points.some((p) => Math.abs(p[2]) > 1) ? "" :
        points.map(([x,y], i) => (i ? "L" : "M") + x + "," + y).join(" "));
    });
    return shape;
  }
  function marker(position, label, destination = false) {
    const group = element(markers, "g", {class: "roll-map-point", role: "button", tabindex: "0", "aria-label": label});
    element(group, "circle", {r: 10, fill: "transparent"});
    element(group, "circle", {r: 5, class: destination ? "destination" : "pickup"});
    element(group, "title", {}).textContent = label;
    group.onclick = () => showDetail(label);
    group.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showDetail(label); }
      if (e.key === "Escape") clearDetail();
    };
    projectors.push((camera) => {
      const [x, y, z] = point(position, camera);
      group.style.display = Math.abs(z) > 1 ? "none" : "";
      group.setAttribute("transform", "translate(" + x + " " + y + ")");
    });
  }
  function plateGuides(comparison) {
    for (const key of ["original", "moved"]) {
      const center = new T.Vector3(...comparison[key]);
      const ring = Array.from({length: 65}, (_, i) => {
        const a = 2 * Math.PI * i / 64;
        return center.clone().add(new T.Vector3(comparison.radius * Math.cos(a), comparison.radius * Math.sin(a), 0));
      });
      path(markers, ring, "plate-rim " + key);
      const label = element(markers, "text", {class: "plate-label " + key, "text-anchor": "middle"});
      label.textContent = key === "original" ? "Original plate" : "Moved plate";
      projectors.push((camera) => {
        const [x, y, z] = point(center, camera);
        const bottom = Math.max(...ring.map(p => point(p, camera)[1]));
        label.style.display = Math.abs(z) > 1 ? "none" : "";
        label.setAttribute("x", x);
        label.setAttribute("y", Math.max(y, bottom) + 12);
      });
    }
  }
  function setTask(task, useRecordedCamera, colors) {
    if (currentTask === task) return;
    currentTask = task;
    invalid = true;
    clearDetail();
    markers.replaceChildren();
    regions.replaceChildren();
    projectors = [];
    if (useRecordedCamera) {
      for (const key of task.referencePaths) {
        const {points, dashedPath, pathOpacity} = task.runs[key], positions = [];
        for (let i = task.firstPathStep * 3; i < points.length; i += 3) {
          positions.push(new T.Vector3().fromArray(points, i));
        }
        const line = path(regions, positions, "roll-reference-path " + key);
        line.classList.toggle("dashed", dashedPath);
        line.setAttribute("stroke", colors[key]);
        line.setAttribute("stroke-opacity", pathOpacity);
      }
    }
    if (task.plateComparison) plateGuides(task.plateComparison);
    for (const target of task.targets || []) {
      const top = new T.Vector3(...target.position);
      path(markers, [new T.Vector3(top.x, top.y, target.stemZ), top], "roll-stem");
      marker(top, target.label, target.destination);
    }
    for (const mark of task.landmarks || []) {
      const location = new T.Vector3(...mark.position);
      const top = location.clone().add(new T.Vector3(0, 0, mark.destination ? .15 : .105));
      path(markers, [location, top], "roll-stem");
      marker(top, (mark.destination ? "Drop-off · " : "Pickup · ") + mark.object.replaceAll("_", " "), mark.destination);
    }
    for (const {object, start, offset} of task.waypoints || []) {
      const location = new T.Vector3(...start), delta = new T.Vector3(...offset);
      const top = location.clone().add(new T.Vector3(0, 0, .075));
      path(markers, [location, top], "roll-stem");
      path(markers, [top, top.clone().add(delta)], "roll-shift", true);
      marker(top, object.replaceAll("_", " ") + " · " + (100 * delta.length()).toFixed(1) + " cm shift");
    }
    // The WebGL view renders the actual sphere meshes. In the video, project the
    // tangent circle (silhouette) and the horizontal equator of each sphere.
    for (const center of (useRecordedCamera && task.keepout?.centers) || []) {
      const c = new T.Vector3(...center), r = task.keepout.radius;
      const shell = element(regions, "polygon", {class: "roll-zone-fill"});
      const ring = [];
      for (let i = 0; i <= 64; i++) {
        const a = 2 * Math.PI * i / 64;
        ring.push(c.clone().add(new T.Vector3(r * Math.cos(a), r * Math.sin(a), 0)));
      }
      path(regions, ring, "roll-zone-equator");
      projectors.push((camera) => {
        if (camera !== videoCamera) return;
        const axis = camera.position.clone().sub(c);
        const distance = axis.length();
        axis.normalize();
        const u = new T.Vector3(0,1,0).cross(axis).normalize(), v = axis.clone().cross(u);
        const rim = c.clone().addScaledVector(axis, r*r/distance);
        const radius = r * Math.sqrt(1 - (r/distance)**2);
        const pixels = [];
        for (let i = 0; i < 64; i++) {
          const a = 2*Math.PI*i/64;
          const p = rim.clone().addScaledVector(u, radius*Math.cos(a)).addScaledVector(v, radius*Math.sin(a));
          pixels.push(point(p,camera).slice(0,2).join(","));
        }
        shell.setAttribute("points", pixels.join(" "));
      });
    }
    if (!task.videoCamera) {
      videoCamera = null;
      return;
    }
    const cfg = task.videoCamera, aspect = cfg.width / cfg.height;
    const fov = T.MathUtils.radToDeg(2 * Math.atan(cfg.height / (2 * cfg.focalPixels)));
    videoCamera = new T.PerspectiveCamera(fov, aspect, .01, 100);
    if (cfg.mirrorX) {
      videoCamera.projectionMatrix.elements[0] *= -1;
      videoCamera.projectionMatrixInverse.copy(videoCamera.projectionMatrix).invert();
    }
    videoCamera.position.fromArray(cfg.position);
    videoCamera.quaternion.fromArray(cfg.quaternion).normalize();
    videoCamera.updateMatrixWorld();
  }
  function draw(camera = videoCamera) {
    if (!camera || !currentTask) return;
    const w = svg.clientWidth, h = svg.clientHeight;
    if (!w || !h) return;
    // Match the video's object-fit: contain, even when its container is tall.
    const aspect = camera.aspect;
    const nextWidth = Math.min(w, h * aspect), nextHeight = nextWidth / aspect;
    const matrix = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (!invalid && nextWidth === width && nextHeight === height && matrix.equals(lastMatrix)) return;
    invalid = false;
    width = nextWidth;
    height = nextHeight;
    lastMatrix.copy(matrix);
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    pictureBounds.setAttribute("width", width);
    pictureBounds.setAttribute("height", height);
    for (const project of projectors) project(camera);
  }
  return {setTask, draw};
};
