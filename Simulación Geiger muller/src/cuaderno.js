// Cuaderno de laboratorio: registro automático, series, gráfica y exportación.
const STORAGE_KEY = "cuadernoGM";

export function createNotebook({ getConditions, startRun, stepVoltage }) {
  let records = [];
  try { records = JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; } catch {}

  let pending = null;   // condiciones al iniciar la corrida actual
  let remaining = 0;    // corridas que faltan en la serie
  let timer = null;

  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.id = "openNotebook";
  openButton.textContent = "CUADERNO DE DATOS";
  openButton.style.cssText =
    "position:fixed;left:12px;bottom:12px;z-index:50;padding:10px 14px;" +
    "border:1px solid #529e94;border-radius:6px;background:#d7e0dc;" +
    "color:#24534c;font:800 12px Arial;cursor:pointer;";

  const panel = document.createElement("section");
  panel.hidden = true;
  panel.style.cssText =
    "position:fixed;left:12px;bottom:60px;z-index:50;width:min(560px,calc(100% - 24px));" +
    "max-height:80vh;overflow:auto;box-sizing:border-box;padding:12px;background:#f8f8f2;" +
    "color:#293a36;border:1px solid #4b6f67;border-radius:10px;font:12px Arial;" +
    "box-shadow:0 8px 28px rgba(0,0,0,.25);";
  panel.innerHTML = `
    <strong>CUADERNO DE LABORATORIO</strong>
    <p style="margin:6px 0">Cada corrida que completa su tiempo preset se anota sola.</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px">
      <label>Corridas <input id="nbRuns" type="number" min="1" max="100" value="1" style="width:55px"></label>
      <label>Paso de voltaje (V) <input id="nbStep" type="number" min="0" max="100" step="20" value="0" style="width:55px"></label>
      <label>Velocidad <select id="nbSpeed"><option value="1">Real</option><option value="5">x5</option><option value="20">x20</option></select></label>
    </div>
    <p id="nbMessage" role="status" style="margin:6px 0;color:#9a4935;font-weight:bold"></p>
    <label>Gráfica de conteo según
      <select id="nbAxis">
        <option value="distance">Distancia</option>
        <option value="voltage">Voltaje</option>
        <option value="obstacle">Obstáculo</option>
      </select></label>
    <canvas id="nbChart" width="1040" height="600" style="width:100%;background:white;margin-top:6px"></canvas>
    <div style="display:flex;flex-wrap:wrap;gap:8px;margin:8px 0">
      <button type="button" id="nbCsv">Descargar para Excel (.csv)</button>
      <button type="button" id="nbPng">Descargar gráfica (.png)</button>
      <button type="button" id="nbUndo">Borrar última</button>
      <button type="button" id="nbClear">Borrar todo</button>
    </div>
    <div style="overflow-x:auto"><table id="nbTable" style="border-collapse:collapse;width:100%;white-space:nowrap"></table></div>`;
  document.body.append(openButton, panel);

  const el = (id) => panel.querySelector("#" + id);

  const columns = [
    ["n", "N"], ["date", "Fecha y hora"], ["source", "Fuente"], ["shelf", "Estante"],
    ["distance", "Distancia (cm)"], ["voltage", "Voltaje (V)"], ["obstacle", "Obstaculo"],
    ["areal", "Espesor masico (mg/cm2)"], ["time", "Tiempo (s)"], ["counts", "Cuentas"],
    ["cps", "CPS"], ["damage", "Dano del tubo (%)"]
  ];

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch {}
    renderTable();
    drawChart();
  }

  function renderTable() {
    const table = el("nbTable");
    table.replaceChildren();
    const addRow = (values, tag) => {
      const row = table.insertRow();
      for (const value of values) {
        const cell = document.createElement(tag);
        cell.textContent = value;
        cell.style.cssText = "border:1px solid #c5d0cc;padding:3px 6px;text-align:left";
        row.append(cell);
      }
    };
    const shown = columns.filter(([key]) => key !== "date");
    addRow(shown.map(([, title]) => title), "th");
    [...records].reverse().forEach((r) => addRow(shown.map(([key]) => r[key]), "td"));
  }

  // Solo se comparan corridas que difieren ÚNICAMENTE en la variable elegida,
  // tomando como referencia la última corrida anotada.
  function seriesFor(axis) {
    const last = records.at(-1);
    if (!last) return [];
    const fixed = ["source", "time", "shelf", "voltage", "obstacle"].filter(
      (key) => key !== (axis === "distance" ? "shelf" : axis)
    );
    const groups = new Map();
    for (const r of records) {
      if (!fixed.every((key) => r[key] === last[key])) continue;
      const x = axis === "distance" ? r.distance : axis === "voltage" ? r.voltage : r.areal;
      const key = axis === "obstacle" ? r.obstacle : x;
      if (!groups.has(key)) groups.set(key, { x, label: String(key), values: [] });
      groups.get(key).values.push(r.counts);
    }
    return [...groups.values()]
      .map((g) => ({ ...g, mean: g.values.reduce((a, b) => a + b, 0) / g.values.length }))
      .sort((a, b) => a.x - b.x);
  }

  function drawChart() {
    const axis = el("nbAxis").value;
    const data = seriesFor(axis);
    const canvas = el("nbChart");
    const c = canvas.getContext("2d");
    const left = 90, right = 1010, top = 70, bottom = 500;
    c.fillStyle = "white";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.fillStyle = "#263331";
    c.font = "22px Arial";
    c.textAlign = "center";
    if (!data.length) {
      c.fillText("Aún no hay mediciones.", 520, 300);
      return;
    }

    const last = records.at(-1);
    const title = [last.source, `${last.time} s`];
    if (axis !== "distance") title.push(`estante ${last.shelf}`);
    if (axis !== "voltage") title.push(`${last.voltage} V`);
    if (axis !== "obstacle") title.push(last.obstacle);
    c.fillText(title.join(" · "), 550, 35);

    const maxY = Math.max(1, ...data.flatMap((d) => d.values)) * 1.1;
    const y = (v) => bottom - (v / maxY) * (bottom - top);
    // En obstáculos las categorías van espaciadas por igual.
    const xs = data.map((d) => d.x);
    const min = Math.min(...xs), span = Math.max(...xs) - min;
    const x = (d, i) => axis === "obstacle"
      ? left + ((i + 0.5) / data.length) * (right - left)
      : span ? left + 30 + ((d.x - min) / span) * (right - left - 60) : (left + right) / 2;

    c.font = "18px Arial";
    c.strokeStyle = "#d5dcda";
    for (let i = 0; i <= 5; i++) {
      const value = (maxY * i) / 5;
      c.beginPath(); c.moveTo(left, y(value)); c.lineTo(right, y(value)); c.stroke();
      c.textAlign = "right";
      c.fillText(value.toFixed(0), left - 10, y(value) + 6);
    }
    c.textAlign = "center";

    if (axis !== "obstacle") {
      c.strokeStyle = "#2f7d72";
      c.lineWidth = 3;
      c.beginPath();
      data.forEach((d, i) => c[i ? "lineTo" : "moveTo"](x(d, i), y(d.mean)));
      c.stroke();
      c.lineWidth = 1;
    }

    data.forEach((d, i) => {
      const px = x(d, i);
      if (axis === "obstacle") {
        c.fillStyle = "#a9cfc8";
        c.fillRect(px - 25, y(d.mean), 50, bottom - y(d.mean));
      }
      c.fillStyle = "#c4573a";
      for (const v of d.values) {
        c.beginPath(); c.arc(px, y(v), 5, 0, 2 * Math.PI); c.fill();
      }
      c.fillStyle = "#263331";
      const label = axis === "obstacle" ? d.label : String(d.x);
      label.split(" · ").forEach((part, line) =>
        c.fillText(part, px, bottom + 25 + line * 20, (right - left) / data.length));
    });

    const names = { distance: "Distancia (cm)", voltage: "Voltaje (V)", obstacle: "Obstáculo (de menor a mayor espesor másico)" };
    c.fillText(names[axis], 550, 585);
    c.save();
    c.translate(25, 285);
    c.rotate(-Math.PI / 2);
    c.fillText("Cuentas (puntos) y promedio", 0, 0);
    c.restore();
  }

  function download(name, url) {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
  }

  openButton.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) drawChart();
  });
  el("nbAxis").addEventListener("change", drawChart);
  el("nbCsv").addEventListener("click", () => {
    const quote = (v) => `"${String(v).replaceAll('"', '""')}"`;
    const rows = [columns.map(([, t]) => t), ...records.map((r) => columns.map(([k]) => r[k]))];
    // "sep=," hace que Excel separe las columnas con cualquier configuración regional.
    const text = "sep=,\r\n" + rows.map((row) => row.map(quote).join(",")).join("\r\n");
    const blob = new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    download("mediciones_geiger.csv", url);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  el("nbPng").addEventListener("click", () =>
    download("grafica_geiger.png", el("nbChart").toDataURL("image/png")));
  el("nbUndo").addEventListener("click", () => { records.pop(); save(); });
  el("nbClear").addEventListener("click", () => {
    if (confirm("¿Borrar todas las mediciones?")) { records = []; save(); }
  });

  const message = (text) => { el("nbMessage").textContent = text; };

  function cancel() {
    clearTimeout(timer);
    timer = null;
    remaining = 0;
  }

  save();

  return {
    speed: () => Number(el("nbSpeed").value),
    cancel,
    discard() { pending = null; cancel(); },
    // Se llama al pulsar COUNT. "fresh" = corrida nueva (no reanudada).
    started(fresh) {
      clearTimeout(timer);
      if (fresh || !pending) {
        pending = { ...getConditions(), changed: false };
        message("");
      }
      if (remaining === 0) {
        remaining = Math.max(1, Math.min(100, Math.floor(Number(el("nbRuns").value)) || 1));
      }
    },
    // Vigila que no se muevan las condiciones durante la corrida.
    watch() {
      if (!pending) return;
      const now = getConditions();
      if (!pending.changed &&
          ["source", "shelf", "voltage", "obstacle", "time"].some((k) => now[k] !== pending[k])) {
        pending.changed = true;
        return true; // avisa solo la primera vez
      }
    },
    completed(counts) {
      if (!pending) return;
      const { changed, ...conditions } = pending;
      pending = null;
      if (changed) {
        cancel();
        message("Corrida NO anotada: cambiaste las condiciones mientras se contaba.");
        return;
      }
      records.push({
        n: (records.at(-1)?.n || 0) + 1,
        date: new Date().toLocaleString("es-PA"),
        ...conditions,
        counts,
        cps: Number((counts / conditions.time).toFixed(3)),
        damage: Math.round(getConditions().damage)
      });
      save();
      remaining -= 1;
      message(remaining > 0 ? `Anotada. Faltan ${remaining} corridas.` : "Medición anotada.");
      if (remaining > 0) {
        timer = setTimeout(() => {
          stepVoltage(Math.max(0, Number(el("nbStep").value) || 0));
          startRun();
        }, 800);
      }
    }
  };
}