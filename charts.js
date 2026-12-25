// Small interactive charts. Plain HTML and SVG: anything with data-tip shows a tooltip.
export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const usd = (c, cents = true) => (c < 0 ? "−$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

// slices: {label, value, color, key}. A click on a slice or its legend row carries data-pick.
export function donut(slices, total, caption) {
  const shown = slices.filter(s => s.value > 0), sum = shown.reduce((t, s) => t + s.value, 0) || 1;
  let at = 0;
  const arcs = shown.map(s => {
    const len = s.value / sum * 100, gap = shown.length > 1 ? Math.min(0.7, len / 3) : 0;
    const arc = `<circle class="arc" r="42" cx="50" cy="50" pathLength="100" stroke="${s.color}" stroke-dasharray="${len - gap} ${100 - len + gap}" stroke-dashoffset="${-at}" ${s.key ? `data-pick="${esc(s.key)}"` : ""} data-tip="${esc(s.label)}\n${usd(s.value)} · ${Math.round(len)}%"/>`;
    at += len;
    return arc;
  }).join("");
  return `<div class="donut"><div class="ring"><svg viewBox="0 0 100 100" role="img" aria-label="Spending by category"><g transform="rotate(-90 50 50)">${arcs || '<circle class="arc empty" r="42" cx="50" cy="50"/>'}</g></svg><div class="mid"><b>${usd(total, false)}</b><span>${esc(caption)}</span></div></div>
    <div class="legend">${shown.map(s => `<button ${s.key ? `data-pick="${esc(s.key)}"` : "disabled"}><i style="background:${s.color}"></i><span>${esc(s.label)}</span><b>${usd(s.value, false)}</b></button>`).join("")}</div></div>`;
}

// months: {key, label, income, spent}. A click picks the month.
export function monthBars(months, selected) {
  const max = Math.max(1, ...months.flatMap(m => [m.income, m.spent]));
  const bar = (v, cls) => `<i class="${cls}" style="height:${Math.max(0, v) / max * 100}%"></i>`;
  return `<div class="months">${months.map(m => `<button class="${m.key === selected ? "on" : ""}" data-month="${m.key}" data-tip="${esc(m.label)}\nIncome ${usd(m.income)}\nSpent ${usd(m.spent)}"><span class="pair">${bar(m.income, "in")}${bar(m.spent, "out")}</span><small>${esc(m.label.slice(0, 3))}</small></button>`).join("")}</div>
    <div class="keys"><span><i class="in"></i>Income</span><span><i class="out"></i>Spent</span></div>`;
}

// Lines over equal steps. series: {name, values, cls}; a shorter series just stops early.
export function lines(series, labels, title, ticks) {
  const n = Math.max(2, ...series.map(s => s.values.length));
  const all = series.flatMap(s => s.values), max = Math.max(1, ...all), min = Math.min(0, ...all);
  const x = i => i / (n - 1) * 100, y = v => 38 - (v - min) / (max - min) * 36;
  const path = v => v.map((val, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(val).toFixed(2)}`).join("");
  const main = series[0];
  return `<div class="plot"><svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">
    ${main.values.length > 1 ? `<path class="area" d="${path(main.values)}L${x(main.values.length - 1).toFixed(2)} 40L0 40Z"/>` : ""}
    ${[...series].reverse().map(s => `<path class="line ${s.cls}" d="${path(s.values)}"/>`).join("")}</svg>
    <div class="hits">${Array.from({ length: n }, (_, i) => `<span data-tip="${esc(labels[i] ?? "")}${series.map(s => i < s.values.length ? `\n${esc(s.name)} ${usd(s.values[i], false)}` : "").join("")}"></span>`).join("")}</div></div>
    <div class="ticks">${ticks.map(t => `<span>${esc(t)}</span>`).join("")}</div>
    ${series.length > 1 ? `<div class="keys">${series.map(s => `<span><i class="${s.cls}"></i>${esc(s.name)}</span>`).join("")}</div>` : ""}`;
}

export const meter = (ratio, color, over) => `<div class="meter"><i style="width:${Math.min(100, Math.max(0, ratio * 100))}%;background:${over ? "var(--ink)" : color}"></i></div>`;
export const goalRing = ratio => `<svg class="goal" viewBox="0 0 100 100" aria-hidden="true"><circle r="42" cx="50" cy="50" class="track"/><circle r="42" cx="50" cy="50" pathLength="100" class="fill" stroke-dasharray="${Math.min(100, ratio * 100)} 100" transform="rotate(-90 50 50)"/><text x="50" y="56" text-anchor="middle">${Math.floor(Math.min(1, ratio) * 100)}%</text></svg>`;
