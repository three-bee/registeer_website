/* Interactive versions of the paper's Figures 6 and 7. Each bar stores OBJ, its
   uncertainty, SR, and its uncertainty. */
(() => {
  const palette = {
    Base: "#c69679", FRS: "#ab92b3", "Flow Control": "#c28d9b", "IK-EE": "#849cb9",
    RegiSteer: "var(--accent-2)", "GPT-6-Astra": "#afbbc2", "GPT-6-Astra + geometry": "#869aab",
  };
  const metrics = ["Object placement", "Task success"];
  function node(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function mount(figure, data) {
    const byPolicy = figure.dataset.figure === "6";
    const host = figure.querySelector(".result-plot");
    const legend = node("div", "plot-legend");
    for (const method of data.methods) {
      const key = node("span", "", method);
      key.style.setProperty("--series", palette[method]);
      legend.append(key);
    }
    const metricKey = node("div", "plot-legend plot-metrics");
    metricKey.append(node("span", "", metrics[0]), node("span", "striped-key", metrics[1]));
    host.append(legend, metricKey);
    if (byPolicy) {
      const panels = node("div", "policy-plots");
      for (const group of data.groups) {
        const panel = node("div", "policy-plot");
        panel.append(node("h4", "", group.label));
        const upper = Math.max(...group.bars.flatMap(([obj, oe, sr, se]) => [obj + oe, sr + se]));
        drawPlot(panel, [group], data.methods, Math.ceil(upper), 5);
        panels.append(panel);
      }
      host.append(panels);
    } else {
      drawPlot(host, data.groups, data.methods, 100, 25);
    }
  }

  function drawPlot(host, groupsData, methods, max, tick) {
    const byPolicy = groupsData.length === 1;
    const scroll = node("div", "plot-scroll"), stage = node("div", "plot-stage");
    const readout = node("output", "plot-readout");
    scroll.append(stage);
    host.append(scroll, readout);
    const area = node("div", "plot-area"), labels = node("div", "plot-labels");
    const axis = node("div", "plot-axis"), groups = node("div", "plot-groups");
    stage.style.setProperty("--groups", groupsData.length);
    // Always label the ceiling, leaving enough room above the last regular tick.
    const ticks = [];
    for (let v = 0; v <= max - tick / 2; v += tick) ticks.push(v);
    ticks.push(max);
    for (const v of ticks) {
      const mark = node("span", "plot-tick", v + "%");
      mark.style.bottom = 100 * v / max + "%";
      axis.append(mark);
      const line = node("i", "plot-line");
      line.style.bottom = mark.style.bottom;
      area.append(line);
    }

    let selected;
    groupsData.forEach((group, g) => {
      const cluster = node("div", "plot-cluster");
      group.bars.forEach(([obj, oe, sr, se], m) => {
        const pair = node("button", "plot-pair");
        pair.type = "button";
        const method = methods[m];
        pair.style.setProperty("--series", palette[method]);
        const scores = [[obj, oe], [sr, se]];
        const descriptions = scores.map(([value, error], i) => {
          const bar = node("span", "plot-bar" + (i ? " striped" : ""));
          const low = Math.max(0, value - error);
          bar.style.setProperty("--height", 100 * value / max + "%");
          bar.style.setProperty("--low", 100 * low / max + "%");
          bar.style.setProperty("--range", 100 * (value + error - low) / max + "%");
          bar.style.setProperty("--delay", Math.min(330, g * 38 + m * 26 + i * 12) + "ms");
          const rise = node("span", "plot-rise");
          rise.append(node("i", "plot-fill"), node("i", "plot-error"));
          bar.append(rise);
          pair.append(bar);
          return metrics[i] + " " + value.toFixed(1) + "% ± " + error.toFixed(1) + " pp";
        });
        pair.setAttribute("aria-label", [group.label, method, ...descriptions].join(", "));
        function inspect() {
          selected?.classList.remove("inspected");
          selected = pair;
          pair.classList.add("inspected");
          readout.style.setProperty("--series", palette[method]);
          readout.dataset.method = method;
          const label = byPolicy ? method : group.label + " · " + method;
          readout.replaceChildren(node("strong", "", label));
          scores.forEach(([value, error], i) => {
            const detail = node("span", "plot-score");
            detail.append(metrics[i] + " ", node("b", "", value.toFixed(1) + "%"), " ± " + error.toFixed(1) + " pp");
            readout.append(detail);
          });
        }
        pair.onpointerenter = pair.onfocus = pair.onclick = inspect;
        if (g === groupsData.length - 1 && method === "RegiSteer") inspect();
        cluster.append(pair);
      });
      groups.append(cluster);
      if (!byPolicy) labels.append(node("span", "", group.label));
    });
    area.append(groups);
    stage.append(axis, area);
    if (!byPolicy) stage.append(labels);
  }

  const reveal = "IntersectionObserver" in window && new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("plot-visible");
      reveal.unobserve(entry.target);
    }
  }, {rootMargin: "0px 0px 20px 0px"});
  if (reveal) {
    for (const chart of document.querySelectorAll(".bars")) {
      chart.querySelectorAll(".bar").forEach((bar, index) => {
        bar.classList.add("plot-unroll");
        bar.style.setProperty("--delay", Math.min(330, index * 38) + "ms");
      });
      reveal.observe(chart);
    }
  }

  const figures = Array.from(document.querySelectorAll(".result-figure"));
  if (!figures.length) return;
  fetch("assets/results-data.json?v=2").then(response => {
    if (!response.ok) throw new Error("Missing results");
    return response.json();
  }).then(data => {
    for (const figure of figures) {
      mount(figure, data[figure.dataset.figure]);
      for (const stage of figure.querySelectorAll(".plot-stage")) {
        if (reveal) reveal.observe(stage);
        else stage.classList.add("plot-visible");
      }
    }
  }).catch(() => {
    for (const figure of figures) figure.querySelector(".result-plot").textContent = "The chart could not load.";
  });
})();
