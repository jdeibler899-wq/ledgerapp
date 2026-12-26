// Small interactive charts. Plain HTML and SVG: anything with data-tip shows a tooltip.
export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const usd = (c, cents = true) => (c < 0 ? "−$" : "$") + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });

// months: {key, label, income, spent}. A click picks the month.
export function monthBars(months, selected) {
  const max = Math.max(1, ...months.flatMap(m => [m.income, m.spent]));
  const bar = (v, cls) => `<i class="${cls}" style="height:${Math.max(0, v) / max * 100}%"></i>`;
  return `<div class="months">${months.map(m => `<button class="${m.key === selected ? "on" : ""}" data-month="${m.key}" data-tip="${esc(m.label)}\nIncome ${usd(m.income)}\nSpent ${usd(m.spent)}"><span class="pair">${bar(m.income, "in")}${bar(m.spent, "out")}</span><small>${esc(m.label.slice(0, 3))}</small></button>`).join("")}</div>
    <div class="keys"><span><i class="in"></i>Income</span><span><i class="out"></i>Spent</span></div>`;
}

// Lines over equal steps. series: {name, values, cls}; a shorter series just stops early.
export function lines(series, labels, title, ticks) {
  const n = Math.max(2, labels.length, ...series.map(s => s.values.length));
  const all = series.flatMap(s => s.values), max = Math.max(1, ...all), min = Math.min(0, ...all);
  const x = i => i / (n - 1) * 100, y = v => 38 - (v - min) / (max - min) * 36;
  const path = v => v.map((val, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(val).toFixed(2)}`).join("");
  const main = series[0];
  return `<div class="plot"><svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="${esc(title)}">
    ${[...series].reverse().map(s => `<path class="line ${s.cls}" d="${path(s.values)}"/>`).join("")}</svg>
    ${series.filter(s => s.values.length === 1).map(s => `<i class="point ${s.cls}" style="left:${x(0)}%;top:${y(s.values[0]) / 40 * 100}%"></i>`).join("")}
    <div class="hits">${Array.from({ length: n }, (_, i) => `<span data-tip="${esc(labels[i] ?? "")}${series.map(s => i < s.values.length ? `\n${esc(s.name)} ${usd(s.values[i], false)}` : "").join("")}"></span>`).join("")}</div></div>
    <div class="ticks">${ticks.map(t => `<span>${esc(t)}</span>`).join("")}</div>
    ${series.length > 1 ? `<div class="keys">${series.map(s => `<span><i class="${s.cls}"></i>${esc(s.name)}</span>`).join("")}</div>` : ""}`;
}

// Side-by-side columns over time, with the scale marked. A click picks a column.
// items: {key, label, short, values[]}; series: {name, color}.
export function columns(items, series, selected) {
  const max = Math.max(1, ...items.flatMap(i => i.values)), every = Math.max(1, Math.ceil(items.length / 14));
  return `<div class="colchart"><div class="scale"><span>${usd(max, false)}</span><span>${usd(max / 2, false)}</span><span>$0</span></div>
    <div class="cols">${items.map((item, n) => `<button class="${item.key === selected ? "on" : ""}" data-bucket="${item.key}" aria-pressed="${item.key === selected}" aria-label="${esc(item.label)}" data-tip="${esc(item.label)}${series.map((s, i) => `\n${esc(s.name)} ${usd(item.values[i])}`).join("")}"><span>${series.map((s, i) => `<i style="height:${Math.max(0, item.values[i]) / max * 100}%;background:${s.color}"></i>`).join("")}</span><small>${n % every === 0 ? esc(item.short) : ""}</small></button>`).join("")}</div></div>
    ${series.length > 1 ? `<div class="keys">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>` : ""}`;
}

// A tiny column row for one category.
export function spark(values, labels, color) {
  const max = Math.max(1, ...values);
  return `<span class="spark">${values.map((v, i) => `<span data-tip="${esc(labels[i])}\n${usd(v)}"><i style="height:${Math.max(0, v) / max * 100}%;background:${color}"></i></span>`).join("")}</span>`;
}

export const meter = (ratio, color, over) => `<div class="meter"><i style="width:${Math.min(100, Math.max(0, ratio * 100))}%;background:${over ? "var(--ink)" : color}"></i></div>`;
export const goalRing = ratio => `<svg class="goal" viewBox="0 0 100 100" aria-hidden="true"><circle r="42" cx="50" cy="50" class="track"/><circle r="42" cx="50" cy="50" pathLength="100" class="fill" stroke-dasharray="${Math.min(100, ratio * 100)} 100" transform="rotate(-90 50 50)"/><text x="50" y="56" text-anchor="middle">${Math.floor(Math.min(1, ratio) * 100)}%</text></svg>`;
