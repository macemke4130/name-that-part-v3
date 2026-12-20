// A small SVG line chart for the admin dashboard: one y-axis, 2px lines, a
// recessive grid, and a crosshair + tooltip on hover. Redraws when its
// container is resized. Text uses the page's text color; only the lines and
// their swatches carry the series color.

export type Series = { name: string; color: string; values: number[] };

const SVG = "http://www.w3.org/2000/svg";
const HEIGHT = 240;
const MARGIN = { top: 12, right: 16, bottom: 28, left: 48 };

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

/** Round axis steps: 1, 2 or 5 × a power of ten, about four of them. */
function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 };
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!;
  const wholeStep = Math.max(1, step); // counts: no fractional ticks
  return { top: Math.ceil(max / wholeStep) * wholeStep, step: wholeStep };
}

export function lineChart(container: HTMLElement, labels: string[], series: Series[], description: string) {
  container.replaceChildren();
  container.classList.add("line-chart");

  const legend = document.createElement("ul");
  legend.className = "chart-legend";
  for (const s of series) {
    const item = document.createElement("li");
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.background = s.color;
    item.append(swatch, s.name);
    legend.append(item);
  }

  const plot = document.createElement("div");
  plot.className = "chart-plot";
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  container.append(...(series.length > 1 ? [legend] : []), plot);

  const draw = () => {
    const width = Math.max(280, plot.clientWidth);
    const innerW = width - MARGIN.left - MARGIN.right;
    const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
    const max = Math.max(0, ...series.flatMap((s) => s.values));
    const { top, step } = niceMax(max);
    const n = labels.length;
    const x = (i: number) => MARGIN.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
    const y = (v: number) => MARGIN.top + innerH - (v / top) * innerH;

    const root = svg("svg", { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, role: "img", "aria-label": description });

    // Grid and y-axis labels.
    for (let v = 0; v <= top; v += step) {
      root.append(svg("line", { x1: MARGIN.left, x2: width - MARGIN.right, y1: y(v), y2: y(v), class: v === 0 ? "baseline" : "grid" }));
      const label = svg("text", { x: MARGIN.left - 8, y: y(v), class: "axis-label", "text-anchor": "end", "dominant-baseline": "middle" });
      label.textContent = v.toLocaleString();
      root.append(label);
    }

    // X-axis labels: about one per 90px, always the first and last.
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 90))));
    labels.forEach((text, i) => {
      if (i % every !== 0 && i !== n - 1) return;
      if (i !== n - 1 && n - 1 - i < every / 2) return; // too close to the last label
      const label = svg("text", { x: x(i), y: HEIGHT - 8, class: "axis-label", "text-anchor": n === 1 ? "middle" : i === 0 ? "start" : i === n - 1 ? "end" : "middle" });
      label.textContent = text;
      root.append(label);
    });

    for (const s of series) {
      const points = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
      root.append(svg("polyline", { points, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
      if (n === 1) root.append(svg("circle", { cx: x(0), cy: y(s.values[0]), r: 4, fill: s.color, class: "marker" }));
    }

    // Hover layer: crosshair, a ringed dot on each line, and the tooltip.
    const crosshair = svg("line", { y1: MARGIN.top, y2: MARGIN.top + innerH, class: "crosshair", visibility: "hidden" });
    const dots = series.map((s) => svg("circle", { r: 5, fill: s.color, class: "marker", visibility: "hidden" }));
    const hit = svg("rect", { x: MARGIN.left - 8, y: 0, width: innerW + 16, height: HEIGHT, fill: "transparent" });
    root.append(crosshair, ...dots, hit);

    const hide = () => {
      tooltip.hidden = true;
      crosshair.setAttribute("visibility", "hidden");
      for (const dot of dots) dot.setAttribute("visibility", "hidden");
    };
    hit.addEventListener("pointerleave", hide);
    hit.addEventListener("pointermove", (event) => {
      const box = root.getBoundingClientRect();
      const px = event.clientX - box.left;
      const i = n === 1 ? 0 : Math.max(0, Math.min(n - 1, Math.round(((px - MARGIN.left) / innerW) * (n - 1))));
      crosshair.setAttribute("x1", String(x(i)));
      crosshair.setAttribute("x2", String(x(i)));
      crosshair.setAttribute("visibility", "visible");
      series.forEach((s, k) => {
        dots[k].setAttribute("cx", String(x(i)));
        dots[k].setAttribute("cy", String(y(s.values[i])));
        dots[k].setAttribute("visibility", "visible");
      });

      const title = document.createElement("strong");
      title.textContent = labels[i];
      const rows = series.map((s) => {
        const row = document.createElement("div");
        const swatch = document.createElement("span");
        swatch.className = "swatch";
        swatch.style.background = s.color;
        const value = document.createElement("b");
        value.textContent = s.values[i].toLocaleString();
        row.append(swatch, `${s.name} `, value);
        return row;
      });
      tooltip.replaceChildren(title, ...rows);
      tooltip.hidden = false;
      // Keep the tooltip inside the chart: flip to the left of the crosshair near the right edge.
      const left = x(i) + 12;
      tooltip.style.left = `${left + tooltip.offsetWidth > width ? x(i) - 12 - tooltip.offsetWidth : left}px`;
      tooltip.style.top = `${MARGIN.top}px`;
    });

    plot.replaceChildren(root, tooltip);
  };

  draw();
  let lastWidth = plot.clientWidth;
  new ResizeObserver(() => {
    if (plot.clientWidth === lastWidth) return;
    lastWidth = plot.clientWidth;
    draw();
  }).observe(plot);
}
