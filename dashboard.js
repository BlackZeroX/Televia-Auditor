const STATE = {
  tabId: null,
  tags: [],
  tokens: {},
  travels: [],
  claims: [],
  movements: [],
  events: [],
  mergedTrips: [],
  otherMovements: [],
  audits: {},
  selectedTrips: new Set(),
  openAccordions: new Set(),
  activeTab: "trips",
  allExpanded: false,
  filters: {
    search: "",
    vehicle: "",
    claimStatus: ""
  },
  syncing: false
};

const MIN_YEAR = 2015;
const PAGE_SIZE = 500;
const DELAY_MS = 120;

const RELATION_TYPES = [
  { value: "referencia_valida", label: "Cruce válido / Referencia (no suma)", sign: 0, pill: "pill-cyan" },
  { value: "bonificacion", label: "Bonificación / Abono", sign: -1, pill: "pill-green" },
  { value: "cobro_reclamo", label: "Cobro por reclamo", sign: 1, pill: "pill-amber" },
  { value: "cobro_doble", label: "Cobro doble", sign: 1, pill: "pill-red" },
  { value: "cobro_triple", label: "Cobro triple", sign: 1, pill: "pill-red" },
  { value: "otro_cargo", label: "Otro cargo extra", sign: 1, pill: "pill-amber" }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function setStatus(text, progress = null, counter = "") {
  setText("statusText", text);
  setText("statusCounter", counter);
  const fill = document.getElementById("progressFill");
  if (progress !== null && fill) {
    fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
  }
}

function parseMoney(val) {
  if (val === null || val === undefined || val === "") return 0;
  const n = parseFloat(String(val).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function formatMoney(n) {
  return `$${(Number(n) || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function parseMxDate(str) {
  if (!str) return 0;
  const m = String(str).match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?/);
  if (!m) return 0;
  return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)).getTime();
}

function getMinuteKey(str) {
  if (!str) return "";
  const m = String(str).match(/(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2})/);
  return m ? m[1] : "";
}

function isoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dotDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${day}.${m}.${y}`;
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = String(s ?? "");
  return div.innerHTML
    .split(String.fromCharCode(34))
    .join(String.fromCharCode(38, 35, 51, 52, 59));
}

function getRelMeta(typeVal) {
  return RELATION_TYPES.find((r) => r.value === typeVal) || RELATION_TYPES[0];
}

function relSignPrefix(sign) {
  if (sign < 0) return "-";
  if (sign > 0) return "+";
  return "";
}

function relSignColor(sign) {
  if (sign < 0) return "var(--green)";
  if (sign > 0) return "var(--amber)";
  return "var(--cyan)";
}

function updateSelectedBadge() {
  setText("selectedBadge", `Seleccionados: ${STATE.selectedTrips.size}`);
}

// ======================================================
// PERSISTENCIA TOTAL (AUDITORÍAS + SELECCIÓN + UI)
// ======================================================
async function saveAudits() {
  await chrome.storage.local.set({ televiaAudits: STATE.audits });
}

async function saveUiState() {
  await chrome.storage.local.set({
    televiaUiState: {
      selectedTrips: Array.from(STATE.selectedTrips),
      openAccordions: Array.from(STATE.openAccordions),
      activeTab: STATE.activeTab,
      allExpanded: STATE.allExpanded,
      filters: { ...STATE.filters }
    }
  });
}

function ensureAuditEntry(idViaje) {
  if (!STATE.audits[idViaje]) {
    STATE.audits[idViaje] = { expectedAmount: null, linkedIds: [], profecoNotes: [] };
  }
  if (!Array.isArray(STATE.audits[idViaje].linkedIds)) {
    STATE.audits[idViaje].linkedIds = [];
  }
  if (!Array.isArray(STATE.audits[idViaje].profecoNotes)) {
    STATE.audits[idViaje].profecoNotes = [];
  }
  return STATE.audits[idViaje];
}

function getAuditFor(idViaje) {
  if (!STATE.audits[idViaje]) {
    return { expectedAmount: null, linkedIds: [], profecoNotes: [] };
  }
  return {
    expectedAmount: STATE.audits[idViaje].expectedAmount ?? null,
    linkedIds: Array.isArray(STATE.audits[idViaje].linkedIds) ? STATE.audits[idViaje].linkedIds : [],
    profecoNotes: Array.isArray(STATE.audits[idViaje].profecoNotes) ? STATE.audits[idViaje].profecoNotes : []
  };
}

function lookupRecordById(targetId) {
  const id = String(targetId || "").trim();
  if (!id) return null;

  const travel = STATE.travels.find((t) => String(t.idViaje) === id);
  if (travel) {
    return {
      source: "Viaje",
      amount: Math.abs(parseMoney(travel.importe)),
      date: travel.fechaSalida || travel.fechaCobro || "",
      desc: `${travel.estacionEntrada || ""} (${travel.categoriaClase || ""})`.trim()
    };
  }

  const mov = STATE.movements.find((m) => String(m.idViaje) === id || String(m.idConcepto) === id);
  if (mov) {
    return {
      source: "Movimiento",
      amount: Math.abs(parseMoney(mov.importeCobrado || mov.importe)),
      date: mov.fechaConcepto || mov.fechaViaje || "",
      desc: `${mov.tipoMovimiento || ""} - ${mov.tipoConcepto || ""}`.trim()
    };
  }

  return null;
}

function populateIdsDatalist() {
  const dl = document.getElementById("allIdsDatalist");
  if (!dl) return;
  const seen = new Set();
  const options = [];

  for (const t of STATE.travels) {
    const id = String(t.idViaje || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push(`<option value="${escapeHtml(id)}">Viaje | ${escapeHtml(t.fechaSalida || "")} | ${formatMoney(parseMoney(t.importe))} | ${escapeHtml(t.estacionEntrada || "")}</option>`);
  }
  for (const m of STATE.movements) {
    const id = String(m.idConcepto || m.idViaje || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push(`<option value="${escapeHtml(id)}">Mov | ${escapeHtml(m.fechaConcepto || "")} | ${formatMoney(parseMoney(m.importeCobrado || m.importe))} | ${escapeHtml(m.tipoMovimiento || "")}</option>`);
  }
  dl.innerHTML = options.join("");
}

// ======================================================
// COMUNICACIÓN CON LA PESTAÑA DE TELEVÍA
// ======================================================
async function ensureTeleviaTab() {
  const tabs = await chrome.tabs.query({ url: "https://online.televia.com.mx/*" });
  if (tabs.length > 0) {
    STATE.tabId = tabs[0].id;
    return STATE.tabId;
  }
  setStatus("Abriendo online.televia.com.mx para detectar tu sesión...", 2);
  const tab = await chrome.tabs.create({ url: "https://online.televia.com.mx/tag/travels", active: false });
  await new Promise((resolve) => {
    const listener = (tabId, info) => {
      if (tabId === tab.id && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
  STATE.tabId = tab.id;
  return STATE.tabId;
}

async function injectContentScript(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content.js"]
  });
}

function sendRawMessage(tabId, payload) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, payload, (resp) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(resp);
      }
    });
  });
}

async function sendToContent(payload) {
  try {
    return await sendRawMessage(STATE.tabId, payload);
  } catch (err) {
    if (
      err.message.includes("Receiving end does not exist") ||
      err.message.includes("Could not establish connection")
    ) {
      await injectContentScript(STATE.tabId);
      await sleep(150);
      return await sendRawMessage(STATE.tabId, payload);
    }
    throw err;
  }
}

// ======================================================
// CONSTRUCTORES DE PAYLOAD DATATABLES
// ======================================================
function buildDataTablesParams(columns, extra) {
  const params = new URLSearchParams();
  params.set("draw", "1");
  columns.forEach((col, idx) => {
    params.set(`columns[${idx}][data]`, col);
    params.set(`columns[${idx}][name]`, "");
    params.set(`columns[${idx}][searchable]`, "true");
    params.set(`columns[${idx}][orderable]`, "true");
    params.set(`columns[${idx}][search][value]`, "");
    params.set(`columns[${idx}][search][regex]`, "false");
  });
  params.set("order[0][column]", "0");
  params.set("order[0][dir]", "asc");
  params.set("search[value]", "");
  params.set("search[regex]", "false");
  Object.entries(extra).forEach(([k, v]) => params.set(k, String(v)));
  return params.toString();
}

async function fetchAllPages(url, columns, extraParams) {
  const all = [];
  let start = 0;
  let total = Infinity;

  while (start < total) {
    const body = buildDataTablesParams(columns, {
      ...extraParams,
      start,
      length: PAGE_SIZE
    });

    const resp = await sendToContent({
      type: "API_REQUEST",
      url,
      method: "POST",
      body
    });

    if (!resp || !resp.ok) {
      if (resp && resp.loggedOut) throw new Error("SESION_EXPIRADA");
      throw new Error((resp && resp.error) || `Error HTTP ${resp && resp.status}`);
    }

    const rows = (resp.data && resp.data.data) || [];
    total = Number(resp.data && resp.data.recordsTotal !== undefined ? resp.data.recordsTotal : rows.length);
    all.push(...rows);

    if (rows.length === 0) break;
    start += rows.length;
    await sleep(DELAY_MS);
  }
  return all;
}

// ======================================================
// RECOLECTOR HISTÓRICO COMPLETO (DESDE EL INICIO)
// ======================================================
async function syncAllData() {
  if (STATE.syncing) return;
  STATE.syncing = true;
  const btnSync = document.getElementById("btnSync");
  if (btnSync) btnSync.disabled = true;

  try {
    await ensureTeleviaTab();
    setStatus("Descubriendo Tags y CSRF tokens automáticamente...", 5);

    const meta = await sendToContent({ type: "DISCOVER_META" });
    if (!meta || !meta.ok) {
      setStatus("Inicia sesión en online.televia.com.mx y vuelve a dar clic en 'Sincronizar Todo'.", 0);
      await chrome.tabs.update(STATE.tabId, { active: true });
      return;
    }

    STATE.tags = meta.tags || [];
    STATE.tokens = meta.tokens || {};
    setText("tagsBadge", `Tags: ${STATE.tags.join(", ") || "Auto"}`);

    const now = new Date();
    const currentYear = now.getFullYear();

    // 1. VIAJES (/tag/travels)
    const travelCols = [
      "tag", "idViaje", "concesionaria", "fechaSalida", "fechaCobro",
      "estacionEntrada", "estacionSalida", "categoriaClase", "importe", ""
    ];
    const travelsMap = new Map();
    let earliestYear = currentYear;

    for (const tag of STATE.tags) {
      let consecutiveEmptyYears = 0;
      for (let year = currentYear; year >= MIN_YEAR; year--) {
        const startStr = `${year}-01-01`;
        const endStr = year === currentYear ? isoDate(now) : `${year}-12-31`;
        setStatus(`Cargando VIAJES (${tag}) año ${year}...`, 15, `Acumulados: ${travelsMap.size}`);

        const rows = await fetchAllPages("https://online.televia.com.mx/tag/travels", travelCols, {
          initialDate: startStr,
          finalDate: endStr,
          tags: tag,
          searchType: "single",
          CSRFToken: STATE.tokens.travels
        });

        if (rows.length > 0) {
          consecutiveEmptyYears = 0;
          earliestYear = Math.min(earliestYear, year);
          rows.forEach((r) => travelsMap.set(String(r.idViaje), r));
        } else if (travelsMap.size > 0) {
          consecutiveEmptyYears++;
          if (consecutiveEmptyYears >= 2) break;
        }
      }
    }
    STATE.travels = Array.from(travelsMap.values());

    // 2. RECLAMOS (/clarification/trips)
    const claimCols = [
      "cuenta", "fechaApertura", "idAclaracion", "textoAclaracion",
      "estado", "idViaje", "fechaViaje", "estacionEntrada", "estacionSalida"
    ];
    const claimsMap = new Map();
    const claimStopYear = Math.max(MIN_YEAR, earliestYear - 1);

    for (let year = currentYear; year >= claimStopYear; year--) {
      const startStr = `${year}-01-01`;
      const endStr = year === currentYear ? isoDate(now) : `${year}-12-31`;
      setStatus(`Cargando RECLAMOS año ${year}...`, 40, `Acumulados: ${claimsMap.size}`);

      const rows = await fetchAllPages("https://online.televia.com.mx/clarification/trips", claimCols, {
        initialDate: startStr,
        finalDate: endStr,
        CSRFToken: STATE.tokens.clarifications
      });

      rows.forEach((r) => {
        const key = `${r.idAclaracion || ""}_${r.idViaje || ""}`;
        claimsMap.set(key, r);
        if (r.tag && !STATE.tags.includes(r.tag)) STATE.tags.push(r.tag);
      });
    }
    STATE.claims = Array.from(claimsMap.values());

    // 3. MOVIMIENTOS (/tag/movements)
    const movCols = ["fechaConcepto", "fechaCobradoAbonado", "tipoMovimiento", "importe", "tag"];
    const movMap = new Map();
    const startLimit = new Date(Math.max(MIN_YEAR, earliestYear), 0, 1);

    for (const tag of STATE.tags) {
      let cursor = new Date(now.getFullYear(), now.getMonth(), 1);
      let emptyMonths = 0;

      while (cursor >= startLimit) {
        const y = cursor.getFullYear();
        const m = cursor.getMonth();
        const firstDay = new Date(y, m, 1);
        const lastDay = (y === now.getFullYear() && m === now.getMonth())
          ? now
          : new Date(y, m + 1, 0);

        setStatus(
          `Cargando MOVIMIENTOS (${tag}) ${y}-${String(m + 1).padStart(2, "0")}...`,
          65,
          `Acumulados: ${movMap.size}`
        );

        const rows = await fetchAllPages("https://online.televia.com.mx/tag/movements", movCols, {
          initialDate: isoDate(firstDay),
          finalDate: isoDate(lastDay),
          tags: tag,
          searchType: "single",
          CSRFToken: STATE.tokens.movements
        });

        if (rows.length > 0) {
          emptyMonths = 0;
          rows.forEach((r) => {
            const key = `${r.idConcepto || ""}_${r.idViaje || ""}_${r.fechaConcepto || ""}_${r.importe || ""}_${r.tipoMovimiento || ""}`;
            movMap.set(key, r);
          });
        } else if (movMap.size > 0 && y < earliestYear) {
          emptyMonths++;
          if (emptyMonths >= 6) break;
        }

        cursor = new Date(y, m - 1, 1);
      }
    }
    STATE.movements = Array.from(movMap.values());

    // 4. ESTATUS DE SOLICITUDES (/my-account/clientEvents/readEvents)
    const eventsMap = new Map();
    for (let year = currentYear; year >= claimStopYear; year--) {
      const startDot = `01.01.${year}`;
      const endDot = year === currentYear ? dotDate(now) : `31.12.${year}`;
      setStatus(`Cargando SOLICITUDES / TICKETS año ${year}...`, 90, `Acumulados: ${eventsMap.size}`);

      const url = `https://online.televia.com.mx/my-account/clientEvents/readEvents?initialDate=${startDot}&finalDate=${endDot}&status=&_=${Date.now()}`;
      const resp = await sendToContent({ type: "API_REQUEST", url, method: "GET" });
      if (resp && resp.ok && resp.data && Array.isArray(resp.data.data)) {
        resp.data.data.forEach((ev) => {
          eventsMap.set(String(ev.folioTicket || `${ev.fechaRegistro}_${ev.motivo}`), ev);
        });
      }
      await sleep(DELAY_MS);
    }
    STATE.events = Array.from(eventsMap.values());

    correlateData();
    await chrome.storage.local.set({
      televiaCache: {
        updatedAt: new Date().toISOString(),
        tags: STATE.tags,
        travels: STATE.travels,
        claims: STATE.claims,
        movements: STATE.movements,
        events: STATE.events
      }
    });

    populateIdsDatalist();
    populateFilterOptions();
    renderAll();
    setStatus(
      `Sincronización completa (${new Date().toLocaleString("es-MX")}).`,
      100,
      `${STATE.mergedTrips.length} viajes | ${STATE.claims.length} reclamos | ${STATE.movements.length} movimientos`
    );
  } catch (err) {
    console.error(err);
    setStatus(`Error durante la carga: ${err.message}`, 0);
  } finally {
    STATE.syncing = false;
    if (btnSync) btnSync.disabled = false;
  }
}

// ======================================================
// CORRELACIÓN: VIAJES + RECLAMOS + MOVIMIENTOS + AUDITORÍA + MINUTO
// ======================================================
function correlateData() {
  const tripMap = new Map();
  const otherMovements = [];

  for (const t of STATE.travels) {
    const id = String(t.idViaje);
    tripMap.set(id, {
      idViaje: id,
      cuenta: t.cuenta || "",
      tag: t.tag || "",
      fechaViaje: t.fechaSalida || t.fechaEntrada || "",
      fechaCobro: t.fechaCobro || "",
      tipoVehiculo: t.categoriaClase || "N/D",
      concesionaria: t.concesionaria || "",
      estacionEntrada: t.estacionEntrada || "",
      estacionSalida: t.estacionSalida || "",
      cobradoBase: parseMoney(t.importe),
      reclamos: [],
      movimientos: []
    });
  }

  for (const c of STATE.claims) {
    const id = String(c.idViaje || "");
    if (!id) continue;
    if (!tripMap.has(id)) {
      tripMap.set(id, {
        idViaje: id,
        cuenta: c.cuenta || "",
        tag: c.tag || "",
        fechaViaje: c.fechaViaje || "",
        fechaCobro: "",
        tipoVehiculo: "N/D (Revocado/Solo Reclamo)",
        concesionaria: "",
        estacionEntrada: c.estacionEntrada || "",
        estacionSalida: c.estacionSalida || "",
        cobradoBase: 0,
        reclamos: [],
        movimientos: []
      });
    } else if (!tripMap.get(id).cuenta && c.cuenta) {
      tripMap.get(id).cuenta = c.cuenta;
    }
    tripMap.get(id).reclamos.push(c);
  }

  for (const m of STATE.movements) {
    const id = m.idViaje ? String(m.idViaje) : "";
    if (!id) {
      otherMovements.push(m);
      continue;
    }
    if (!tripMap.has(id)) {
      tripMap.set(id, {
        idViaje: id,
        cuenta: m.cuenta || "",
        tag: m.tag || "",
        fechaViaje: m.fechaViaje || m.fechaConcepto || "",
        fechaCobro: m.fechaCobradoAbonado || "",
        tipoVehiculo: "N/D (Solo Movimiento)",
        concesionaria: "",
        estacionEntrada: m.descripcionConcepto || "",
        estacionSalida: "",
        cobradoBase: 0,
        reclamos: [],
        movimientos: []
      });
    }
    tripMap.get(id).movimientos.push(m);
  }

  const minuteIndex = new Map();
  const addToMinuteIndex = (minKey, item) => {
    if (!minKey) return;
    if (!minuteIndex.has(minKey)) minuteIndex.set(minKey, []);
    minuteIndex.get(minKey).push(item);
  };

  const merged = [];
  for (const trip of tripMap.values()) {
    trip.movimientos.sort((a, b) => parseMxDate(a.fechaConcepto) - parseMxDate(b.fechaConcepto));
    trip.reclamos.sort((a, b) => parseMxDate(b.fechaApertura) - parseMxDate(a.fechaApertura));

    let bonificacion = 0;
    let cobroPorReclamo = 0;
    const cobros = [];

    for (const m of trip.movimientos) {
      const imp = Math.abs(parseMoney(m.importeCobrado || m.importe));
      const tipoMov = (m.tipoMovimiento || "").toLowerCase();
      const tipoCon = (m.tipoConcepto || "").toLowerCase();

      const esAbono = /abono|bonific|reembolso|devoluc|cr[eé]dito|revoc/.test(tipoMov) ||
                      /bonific|devoluc|abono|revoc/.test(tipoCon);

      if (esAbono) {
        bonificacion += imp;
      } else if (/cobro|cargo/.test(tipoMov)) {
        cobros.push({ ...m, _imp: imp });
      }
    }

    let cobradoMostrar = trip.cobradoBase;
    if (cobros.length > 0) {
      if (cobradoMostrar === 0) cobradoMostrar = cobros[0]._imp;
      for (let i = 1; i < cobros.length; i++) {
        cobroPorReclamo += cobros[i]._imp;
      }
    }

    const audit = getAuditFor(trip.idViaje);
    const linkedIds = audit.linkedIds;
    for (const link of linkedIds) {
      const amt = Math.abs(parseMoney(link.amount));
      const rel = getRelMeta(link.type);
      if (rel.sign < 0) {
        bonificacion += amt;
      } else if (rel.sign > 0) {
        cobroPorReclamo += amt;
      }
    }

    const totalCobros = (cobros.length > 0
      ? cobros.reduce((acc, c) => acc + c._imp, 0)
      : cobradoMostrar) + linkedIds
      .filter((l) => getRelMeta(l.type).sign > 0)
      .reduce((acc, l) => acc + Math.abs(parseMoney(l.amount)), 0);

    trip.cobrado = cobradoMostrar;
    trip.bonificacion = bonificacion;
    trip.cobroPorReclamo = cobroPorReclamo;
    trip.neto = totalCobros - bonificacion;
    trip.expectedAmount = audit.expectedAmount !== null && audit.expectedAmount !== undefined && audit.expectedAmount !== ""
      ? parseMoney(audit.expectedAmount)
      : null;
    trip.linkedIds = linkedIds;
    trip.profecoNotes = audit.profecoNotes;
    trip.diferencia = trip.expectedAmount !== null ? (trip.neto - trip.expectedAmount) : null;
    trip._ts = parseMxDate(trip.fechaViaje);
    trip._minKey = getMinuteKey(trip.fechaViaje);
    trip.minuteMatches = [];

    addToMinuteIndex(trip._minKey, {
      targetId: trip.idViaje,
      source: "Viaje",
      date: trip.fechaViaje,
      amount: trip.cobrado > 0 ? trip.cobrado : trip.bonificacion,
      isAbono: trip.cobrado === 0 && trip.bonificacion > 0,
      desc: `${trip.estacionEntrada || ""} (${trip.tipoVehiculo || ""})`.trim()
    });

    merged.push(trip);
  }

  for (const m of otherMovements) {
    const mk = getMinuteKey(m.fechaViaje || m.fechaConcepto);
    if (!mk) continue;
    const tipoMov = (m.tipoMovimiento || "").toLowerCase();
    const tipoCon = (m.tipoConcepto || "").toLowerCase();
    const isAbono = /abono|bonific|reembolso|devoluc|cr[eé]dito|revoc/.test(tipoMov) ||
                    /bonific|devoluc|abono|revoc/.test(tipoCon);
    addToMinuteIndex(mk, {
      targetId: String(m.idConcepto || m.fechaConcepto || ""),
      source: "Movimiento",
      date: m.fechaViaje || m.fechaConcepto || "",
      amount: Math.abs(parseMoney(m.importeCobrado || m.importe)),
      isAbono,
      desc: `${m.tipoMovimiento || ""} - ${m.tipoConcepto || ""}`.trim()
    });
  }

  for (const trip of merged) {
    if (!trip._minKey) continue;
    const candidates = minuteIndex.get(trip._minKey) || [];
    const alreadyLinked = new Set(trip.linkedIds.map((l) => String(l.targetId)));
    trip.minuteMatches = candidates.filter(
      (c) => c.targetId && c.targetId !== trip.idViaje && !alreadyLinked.has(c.targetId)
    );
  }

  merged.sort((a, b) => b._ts - a._ts);
  otherMovements.sort((a, b) => parseMxDate(b.fechaConcepto) - parseMxDate(a.fechaConcepto));

  STATE.mergedTrips = merged;
  STATE.otherMovements = otherMovements;
}

// ======================================================
// GENERADOR DE REPORTE FORMAL PROFECO (CSP-SAFE)
// ======================================================
async function generateProfecoReport(tripsList) {
  if (!tripsList || tripsList.length === 0) {
    alert("Selecciona al menos un viaje o reclamo con las casillas para generar el reporte PROFECO.");
    return;
  }

  const cuentas = Array.from(new Set(tripsList.map((t) => t.cuenta).filter(Boolean))).join(", ") || "N/D";
  const tags = Array.from(new Set(tripsList.map((t) => t.tag).filter(Boolean))).join(", ") || STATE.tags.join(", ") || "N/D";
  const nowStr = new Date().toLocaleString("es-MX");

  const totCobrado = tripsList.reduce((s, t) => s + t.cobrado, 0);
  const totBonif = tripsList.reduce((s, t) => s + t.bonificacion, 0);
  const totExtra = tripsList.reduce((s, t) => s + t.cobroPorReclamo, 0);
  const totNeto = tripsList.reduce((s, t) => s + t.neto, 0);
  const totDebio = tripsList.reduce((s, t) => s + (t.expectedAmount !== null ? t.expectedAmount : t.neto), 0);
  const totRecuperar = tripsList.reduce((s, t) => s + (t.diferencia !== null && t.diferencia > 0 ? t.diferencia : 0), 0);

  const summaryRows = tripsList.map((t, i) => {
    const folios = t.reclamos.map((c) => `#${c.idAclaracion || "N/D"}`).join(", ") || "Sin folio";
    const estatus = t.reclamos.map((c) => `${c.estado || ""}${c.dictamen ? " / " + c.dictamen : ""}`).join("; ") || "N/D";
    const est = t.estacionEntrada === t.estacionSalida ? t.estacionEntrada : `${t.estacionEntrada} -> ${t.estacionSalida}`;
    const notesCell = t.profecoNotes && t.profecoNotes.length > 0
      ? t.profecoNotes.map((n) => `<div style="margin-bottom:4px;">${n.title ? `<strong>${escapeHtml(n.title)}:</strong> ` : ""}${escapeHtml(n.text)}</div>`).join("")
      : `<span class="muted">—</span>`;

    return `
      <tr>
        <td>${i + 1}</td>
        <td class="mono">${escapeHtml(t.idViaje)}</td>
        <td class="mono">${escapeHtml(folios)}</td>
        <td class="mono">${escapeHtml(t.fechaViaje)}</td>
        <td>${escapeHtml(est)}</td>
        <td>${escapeHtml(t.tipoVehiculo)}</td>
        <td class="num">${formatMoney(t.cobrado)}</td>
        <td class="num">${formatMoney(t.bonificacion)}</td>
        <td class="num">${formatMoney(t.cobroPorReclamo)}</td>
        <td class="num">${formatMoney(t.neto)}</td>
        <td class="num">${t.expectedAmount !== null ? formatMoney(t.expectedAmount) : "N/D"}</td>
        <td class="num bold">${t.diferencia !== null ? formatMoney(t.diferencia) : "N/D"}</td>
        <td>${escapeHtml(estatus)}</td>
        <td style="white-space:pre-wrap;">${notesCell}</td>
      </tr>
    `;
  }).join("");

  const detailBlocks = tripsList.map((t, i) => {
    const est = t.estacionEntrada === t.estacionSalida ? t.estacionEntrada : `${t.estacionEntrada} -> ${t.estacionSalida}`;
    const claimsHtml = t.reclamos.length === 0
      ? `<p class="muted">Sin aclaraciones registradas en el portal para este viaje.</p>`
      : t.reclamos.map((c) => `
        <div class="claim-box">
          <div class="claim-head">
            <strong>Reclamo / Aclaración #${escapeHtml(c.idAclaracion || "N/D")}</strong>
            <span>Estatus: <strong>${escapeHtml(c.estado || "N/D")}</strong> | Dictamen: <strong>${escapeHtml(c.dictamen || "N/D")}</strong></span>
          </div>
          <div class="meta-line">
            Fecha de apertura: <strong>${escapeHtml(c.fechaApertura || "N/D")}</strong> |
            Fecha de actualización: <strong>${escapeHtml(c.fechaActualizacion || "N/D")}</strong>
          </div>
          <div class="text-block">
            <div class="label">Texto del reclamo presentado por el consumidor:</div>
            <div class="quote">${escapeHtml(c.textoAclaracion || "Sin texto")}</div>
          </div>
          <div class="text-block">
            <div class="label">Respuesta emitida por TeleVía:</div>
            <div class="quote">${escapeHtml(c.textoRespuesta || "Sin respuesta registrada")}</div>
          </div>
        </div>
      `).join("");

    const notesHtml = t.profecoNotes.length === 0 ? "" : `
      <h4>Observaciones y Textos Adicionales del Consumidor</h4>
      ${t.profecoNotes.map((n, nIdx) => `
        <div class="note-box">
          <div class="note-head">
            <strong>${escapeHtml(n.title || `Observación #${nIdx + 1}`)}</strong>
            ${n.createdAt ? `<span class="meta-line">${escapeHtml(n.createdAt)}</span>` : ""}
          </div>
          <div class="quote">${escapeHtml(n.text)}</div>
        </div>
      `).join("")}
    `;

    const linksHtml = t.linkedIds.length === 0 ? "" : `
      <h4>IDs Relacionados (Cruce Válido / Bonificaciones / Cobros Dobles, Triples o por Reclamo)</h4>
      <table>
        <thead>
          <tr><th>Tipo de Relación</th><th>ID Relacionado</th><th>Fecha</th><th class="num">Importe</th><th>Nota</th></tr>
        </thead>
        <tbody>
          ${t.linkedIds.map((l) => {
            const rel = getRelMeta(l.type);
            return `
              <tr>
                <td>${escapeHtml(rel.label)}</td>
                <td class="mono">${escapeHtml(l.targetId)}</td>
                <td class="mono">${escapeHtml(l.date || "N/D")}</td>
                <td class="num">${relSignPrefix(rel.sign)}${formatMoney(l.amount)}</td>
                <td>${escapeHtml(l.note || "")}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    `;

    const movsHtml = t.movimientos.length === 0 ? "" : `
      <h4>Movimientos Registrados por TeleVía para este Viaje</h4>
      <table>
        <thead>
          <tr><th>Fecha Concepto</th><th>Fecha Cobro/Abono</th><th>Tipo Movimiento</th><th>Concepto</th><th>Estado</th><th class="num">Importe</th></tr>
        </thead>
        <tbody>
          ${t.movimientos.map((m) => `
            <tr>
              <td class="mono">${escapeHtml(m.fechaConcepto)}</td>
              <td class="mono">${escapeHtml(m.fechaCobradoAbonado)}</td>
              <td>${escapeHtml(m.tipoMovimiento)}</td>
              <td>${escapeHtml(m.tipoConcepto)} — ${escapeHtml(m.descripcionConcepto)}</td>
              <td>${escapeHtml(m.estadoTransaccion)}</td>
              <td class="num">${formatMoney(m.importeCobrado || m.importe)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    `;

    return `
      <section class="trip-section">
        <h3>${i + 1}. Viaje ID ${escapeHtml(t.idViaje)} — ${escapeHtml(t.fechaViaje)}</h3>
        <div class="grid-info">
          <div><strong>Tag:</strong> ${escapeHtml(t.tag)}</div>
          <div><strong>Fecha Cobro:</strong> ${escapeHtml(t.fechaCobro || "N/D")}</div>
          <div><strong>Estación:</strong> ${escapeHtml(est)}</div>
          <div><strong>Vehículo registrado:</strong> ${escapeHtml(t.tipoVehiculo)}</div>
          <div><strong>Concesionaria:</strong> ${escapeHtml(t.concesionaria || "N/D")}</div>
        </div>
        <table class="finance-table">
          <thead>
            <tr>
              <th class="num">Cobrado Inicial</th>
              <th class="num">Bonificaciones</th>
              <th class="num">Cobros Extra / Reclamo</th>
              <th class="num">Neto Real Pagado</th>
              <th class="num">Debió Cobrar</th>
              <th class="num">Diferencia a Recuperar</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="num">${formatMoney(t.cobrado)}</td>
              <td class="num">${formatMoney(t.bonificacion)}</td>
              <td class="num">${formatMoney(t.cobroPorReclamo)}</td>
              <td class="num bold">${formatMoney(t.neto)}</td>
              <td class="num">${t.expectedAmount !== null ? formatMoney(t.expectedAmount) : "N/D"}</td>
              <td class="num bold">${t.diferencia !== null ? formatMoney(t.diferencia) : "N/D"}</td>
            </tr>
          </tbody>
        </table>
        ${claimsHtml}
        ${notesHtml}
        ${linksHtml}
        ${movsHtml}
      </section>
    `;
  }).join("");

  const eventsHtml = STATE.events.length === 0 ? "" : `
    <section class="annex">
      <h2>Anexo: Historial de Tickets / Solicitudes de Atención</h2>
      <table>
        <thead>
          <tr><th>Folio Ticket</th><th>Fecha Registro</th><th>Motivo</th><th>Estatus</th><th>Fecha Finalización</th><th>Respuesta</th></tr>
        </thead>
        <tbody>
          ${STATE.events.map((e) => `
            <tr>
              <td class="mono">${escapeHtml(e.folioTicket)}</td>
              <td class="mono">${escapeHtml(e.fechaRegistro)}</td>
              <td>${escapeHtml(e.motivo)}</td>
              <td>${escapeHtml(e.estatus)}</td>
              <td class="mono">${escapeHtml(e.fechaFinalizacion || "N/D")}</td>
              <td>${escapeHtml(e.respuestaUsuario || "")}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </section>
  `;

  const bodyHtml = `
    <h1>Reporte Detallado de Reclamación ante PROFECO</h1>
    <div class="header-meta">
      <div><strong>Proveedor:</strong> TeleVía (Operadora de Vías / CONMEX)</div>
      <div><strong>Cuenta TeleVía:</strong> ${escapeHtml(cuentas)}</div>
      <div><strong>Tag(s):</strong> ${escapeHtml(tags)}</div>
      <div><strong>Fecha de emisión:</strong> ${escapeHtml(nowStr)}</div>
      <div><strong>Viajes incluidos:</strong> ${tripsList.length}</div>
      <div><strong>Total reclamos incluidos:</strong> ${tripsList.reduce((s, t) => s + t.reclamos.length, 0)}</div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box"><small>Cobrado Inicial</small><strong>${formatMoney(totCobrado)}</strong></div>
      <div class="kpi-box"><small>Bonificaciones</small><strong>${formatMoney(totBonif)}</strong></div>
      <div class="kpi-box"><small>Cobros Extra</small><strong>${formatMoney(totExtra)}</strong></div>
      <div class="kpi-box"><small>Neto Pagado</small><strong>${formatMoney(totNeto)}</strong></div>
      <div class="kpi-box"><small>Debió Cobrar</small><strong>${formatMoney(totDebio)}</strong></div>
      <div class="kpi-box alert"><small>Monto a Recuperar</small><strong>${formatMoney(totRecuperar)}</strong></div>
    </div>

    <h2>1. Resumen Consolidado de Viajes Reclamados</h2>
    <table>
      <thead>
        <tr>
          <th>#</th><th>ID Viaje</th><th>No. Reclamo</th><th>Fecha Viaje</th><th>Estación</th><th>Vehículo</th>
          <th class="num">Cobrado</th><th class="num">Bonif.</th><th class="num">Extra</th>
          <th class="num">Neto</th><th class="num">Debió Cobrar</th><th class="num">Diferencia</th>
          <th>Estatus</th><th>Notas / Observaciones</th>
        </tr>
      </thead>
      <tbody>${summaryRows}</tbody>
    </table>

    <h2>2. Expediente Detallado por Viaje y Reclamo</h2>
    ${detailBlocks}

    ${eventsHtml}
  `;

  await chrome.storage.local.set({
    televiaProfecoReport: {
      bodyHtml,
      filename: `reporte_profeco_televia_${isoDate(new Date())}.html`
    }
  });

  await chrome.tabs.create({ url: chrome.runtime.getURL("report.html") });
}

// ======================================================
// RENDERIZADO UI
// ======================================================
function populateFilterOptions() {
  const vehSel = document.getElementById("filterVehicle");
  const statSel = document.getElementById("filterClaimStatus");
  if (!vehSel || !statSel) return;

  const vehicles = Array.from(new Set(STATE.mergedTrips.map((t) => t.tipoVehiculo).filter(Boolean))).sort();
  const statuses = Array.from(new Set(
    STATE.claims.map((c) => `${c.estado || ""}${c.dictamen ? " / " + c.dictamen : ""}`.trim()).filter(Boolean)
  )).sort();

  vehSel.innerHTML = `<option value="">Todos los vehículos</option>` +
    vehicles.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");

  statSel.innerHTML = `<option value="">Todos los estatus de reclamo</option>` +
    statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join("");

  if (STATE.filters.vehicle && vehicles.includes(STATE.filters.vehicle)) {
    vehSel.value = STATE.filters.vehicle;
  }
  if (STATE.filters.claimStatus && statuses.includes(STATE.filters.claimStatus)) {
    statSel.value = STATE.filters.claimStatus;
  }
}

function getFilteredTrips(onlyWithClaims = false) {
  const q = (STATE.filters.search || "").trim().toLowerCase();
  const veh = STATE.filters.vehicle || "";
  const st = STATE.filters.claimStatus || "";

  return STATE.mergedTrips.filter((t) => {
    if (
      onlyWithClaims &&
      t.reclamos.length === 0 &&
      t.linkedIds.length === 0 &&
      t.profecoNotes.length === 0 &&
      t.expectedAmount === null
    ) {
      return false;
    }
    if (veh && t.tipoVehiculo !== veh) return false;
    if (st) {
      const matchSt = t.reclamos.some((c) => `${c.estado || ""}${c.dictamen ? " / " + c.dictamen : ""}`.trim() === st);
      if (!matchSt) return false;
    }
    if (q) {
      const hay = [
        t.idViaje, t.tag, t.fechaViaje, t.tipoVehiculo, t.estacionEntrada, t.estacionSalida,
        ...t.linkedIds.map((l) => `${l.targetId} ${l.type} ${l.note || ""}`),
        ...t.profecoNotes.map((n) => `${n.title || ""} ${n.text || ""}`),
        ...t.reclamos.map((c) => `${c.idAclaracion} ${c.estado} ${c.dictamen} ${c.textoAclaracion} ${c.textoRespuesta}`)
      ].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateKPIs() {
  const trips = STATE.mergedTrips;
  const totalCharged = trips.reduce((s, t) => s + t.cobrado, 0);
  const totalRefunds = trips.reduce((s, t) => s + t.bonificacion, 0);
  const totalClaimCharges = trips.reduce((s, t) => s + t.cobroPorReclamo, 0);
  const totalNet = trips.reduce((s, t) => s + t.neto, 0);
  const totalPendingDiff = trips.reduce((s, t) => s + (t.diferencia !== null && t.diferencia > 0 ? t.diferencia : 0), 0);
  const withClaims = trips.filter(
    (t) => t.reclamos.length > 0 || t.linkedIds.length > 0 || t.profecoNotes.length > 0 || t.expectedAmount !== null
  ).length;

  setText("kpiTrips", trips.length.toLocaleString("es-MX"));
  setText("kpiCharged", formatMoney(totalCharged));
  setText("kpiRefunds", formatMoney(totalRefunds));
  setText("kpiClaimCharges", formatMoney(totalClaimCharges));
  setText("kpiNet", formatMoney(totalNet));
  setText("kpiPendingDiff", formatMoney(totalPendingDiff));
  setText("kpiClaims", withClaims.toLocaleString("es-MX"));

  setText("countTrips", trips.length);
  setText("countClaimsOnly", withClaims);
  setText("countOtherMov", STATE.otherMovements.length);
  setText("countEvents", STATE.events.length);
  updateSelectedBadge();
}

function statusPill(estado, dictamen) {
  const label = `${estado || "N/D"}${dictamen ? " · " + dictamen : ""}`;
  const up = label.toUpperCase();
  let cls = "pill-cyan";
  if (up.includes("PROCEDE") && !up.includes("NO PROCEDE")) cls = "pill-green";
  else if (up.includes("NO PROCEDE") || up.includes("RECHAZ")) cls = "pill-red";
  else if (up.includes("ABIERT") || up.includes("PROCESO") || up.includes("PEND")) cls = "pill-amber";
  return `<span class="pill ${cls}">${escapeHtml(label)}</span>`;
}

function renderTripsTable(onlyWithClaims) {
  const rows = getFilteredTrips(onlyWithClaims);
  const container = document.getElementById("contentArea");
  if (!container) return;

  if (rows.length === 0) {
    container.innerHTML = `<div class="empty">No hay viajes que coincidan con el filtro actual.</div>`;
    return;
  }

  const allVisibleSelected = rows.length > 0 && rows.every((t) => STATE.selectedTrips.has(t.idViaje));
  const relOptionsHtml = RELATION_TYPES
    .map((r) => `<option value="${escapeHtml(r.value)}">${escapeHtml(r.label)}</option>`)
    .join("");

  const html = `
    <table>
      <thead>
        <tr>
          <th style="width:28px;"><input type="checkbox" id="chkSelectAll" ${allVisibleSelected ? "checked" : ""} title="Seleccionar todos los visibles" /></th>
          <th style="width:24px;"></th>
          <th>ID Viaje</th>
          <th>Fecha / Hora Viaje</th>
          <th>Tipo de Vehículo</th>
          <th>Estación</th>
          <th class="num">Cobrado</th>
          <th class="num">Bonificación</th>
          <th class="num">Cobro Extra</th>
          <th class="num">Debió Cobrar</th>
          <th class="num">Diferencia</th>
          <th>Reclamo</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((t) => {
          const isOpen = STATE.openAccordions.has(t.idViaje) || (STATE.allExpanded && t.reclamos.length > 0);
          const isChecked = STATE.selectedTrips.has(t.idViaje);
          const lastClaim = t.reclamos[0];
          const estacion = t.estacionEntrada === t.estacionSalida
            ? t.estacionEntrada
            : `${t.estacionEntrada} → ${t.estacionSalida}`;

          const diffColor = t.diferencia === null
            ? "var(--muted)"
            : (t.diferencia > 0.009 ? "var(--red)" : "var(--green)");

          return `
            <tr class="trip-row ${t.reclamos.length ? "has-claim" : ""}" data-id="${escapeHtml(t.idViaje)}">
              <td class="js-chk-cell"><input type="checkbox" class="js-row-chk" data-id="${escapeHtml(t.idViaje)}" ${isChecked ? "checked" : ""} /></td>
              <td class="mono js-arrow">${isOpen ? "▼" : "▶"}</td>
              <td class="mono">
                ${escapeHtml(t.idViaje)}
                ${t.linkedIds.length ? ` <span class="pill pill-cyan">+${t.linkedIds.length}</span>` : ""}
                ${t.profecoNotes.length ? ` <span class="pill pill-green" title="Textos asociados para PROFECO">📝 ${t.profecoNotes.length}</span>` : ""}
                ${t.minuteMatches.length ? ` <span class="pill pill-amber" title="Coincidencias detectadas en el mismo minuto">⏱ +${t.minuteMatches.length}</span>` : ""}
              </td>
              <td class="mono">${escapeHtml(t.fechaViaje)}</td>
              <td>${escapeHtml(t.tipoVehiculo)}</td>
              <td>${escapeHtml(estacion)}</td>
              <td class="num">${formatMoney(t.cobrado)}</td>
              <td class="num" style="color:${t.bonificacion > 0 ? "var(--green)" : "var(--muted)"}">${formatMoney(t.bonificacion)}</td>
              <td class="num" style="color:${t.cobroPorReclamo > 0 ? "var(--amber)" : "var(--muted)"}">${formatMoney(t.cobroPorReclamo)}</td>
              <td class="num" style="color:${t.expectedAmount !== null ? "var(--cyan)" : "var(--muted)"}">${t.expectedAmount !== null ? formatMoney(t.expectedAmount) : "—"}</td>
              <td class="num" style="color:${diffColor};font-weight:600;">${t.diferencia !== null ? formatMoney(t.diferencia) : "—"}</td>
              <td>${lastClaim ? statusPill(lastClaim.estado, lastClaim.dictamen) : `<span style="color:var(--muted)">Sin reclamo</span>`}</td>
            </tr>
            <tr class="accordion-row ${isOpen ? "open" : ""}" data-acc="${escapeHtml(t.idViaje)}">
              <td colspan="12">
                <div class="accordion-box">
                  <div class="audit-panel" data-audit-trip="${escapeHtml(t.idViaje)}">
                    <div class="audit-header">
                      <h4>Auditoría Manual y Relación de IDs (Viaje #${escapeHtml(t.idViaje)})</h4>
                      <button type="button" class="btn profeco sm js-profeco-single">Reporte PROFECO (solo este viaje)</button>
                    </div>
                    <div class="audit-form-row">
                      <label>¿Cuánto debió cobrar?</label>
                      <input type="number" step="0.01" min="0" class="audit-input narrow js-expected-input" value="${t.expectedAmount !== null ? t.expectedAmount.toFixed(2) : ""}" placeholder="Ej. 14.00" />
                      <button type="button" class="btn primary sm js-save-expected">Guardar tarifa</button>
                      ${t.expectedAmount !== null ? `<button type="button" class="btn danger js-clear-expected">Limpiar</button>` : ""}
                      <span class="mono" style="margin-left:auto;color:${diffColor};">
                        ${t.diferencia !== null
                          ? (t.diferencia > 0.009
                              ? `Te deben: ${formatMoney(t.diferencia)}`
                              : (t.diferencia < -0.009 ? `Saldo a favor: ${formatMoney(Math.abs(t.diferencia))}` : "Cuadrado ($0.00)"))
                          : "Captura la tarifa correcta para calcular diferencia"}
                      </span>
                    </div>

                    ${t.minuteMatches.length > 0 ? `
                      <div style="margin:10px 0;padding:8px 10px;border:1px dashed var(--amber);border-radius:5px;background:rgba(255,184,77,0.06);">
                        <div style="font-family:var(--mono);font-size:11px;color:var(--amber);margin-bottom:6px;">
                          ⏱ Coincidencias detectadas en el mismo minuto (${escapeHtml(t._minKey)}):
                        </div>
                        <div class="linked-list">
                          ${t.minuteMatches.map((m, idx) => {
                            const suggested = m.isAbono ? "bonificacion" : (t.reclamos.length > 0 ? "cobro_reclamo" : "cobro_doble");
                            const opts = RELATION_TYPES.map((r) =>
                              `<option value="${escapeHtml(r.value)}" ${r.value === suggested ? "selected" : ""}>${escapeHtml(r.label)}</option>`
                            ).join("");
                            return `
                              <div class="linked-item">
                                <div class="linked-item-info">
                                  <span class="pill pill-amber">${escapeHtml(m.source)}</span>
                                  <strong>ID: ${escapeHtml(m.targetId)}</strong>
                                  <span>${formatMoney(m.amount)}</span>
                                  <span style="color:var(--muted)">(${escapeHtml(m.date)}) — ${escapeHtml(m.desc)}</span>
                                </div>
                                <div style="display:flex;gap:6px;align-items:center;">
                                  <select class="audit-select js-match-type" data-midx="${idx}">${opts}</select>
                                  <button type="button" class="btn primary sm js-link-match" data-midx="${idx}">+ Vincular</button>
                                </div>
                              </div>
                            `;
                          }).join("")}
                        </div>
                      </div>
                    ` : ""}

                    <div class="audit-form-row">
                      <label>Relacionar ID:</label>
                      <input type="text" list="allIdsDatalist" class="audit-input med js-link-id" placeholder="Nuevo ID viaje/mov" />
                      <select class="audit-select js-link-type">${relOptionsHtml}</select>
                      <input type="number" step="0.01" min="0" class="audit-input narrow js-link-amount" placeholder="Importe $" />
                      <input type="text" class="audit-input med js-link-note" placeholder="Nota (opcional)" />
                      <button type="button" class="btn primary sm js-add-link">+ Relacionar ID</button>
                    </div>

                    ${t.linkedIds.length > 0 ? `
                      <div class="linked-list">
                        ${t.linkedIds.map((l, idx) => {
                          const rel = getRelMeta(l.type);
                          return `
                            <div class="linked-item">
                              <div class="linked-item-info">
                                <span class="pill ${rel.pill}">${escapeHtml(rel.label)}</span>
                                <strong>ID: ${escapeHtml(l.targetId)}</strong>
                                <span style="color:${relSignColor(rel.sign)}">${relSignPrefix(rel.sign)}${formatMoney(l.amount)}</span>
                                ${l.date ? `<span style="color:var(--muted)">(${escapeHtml(l.date)})</span>` : ""}
                                ${l.note ? `<span style="color:var(--muted)">— ${escapeHtml(l.note)}</span>` : ""}
                              </div>
                              <button type="button" class="btn danger js-remove-link" data-idx="${idx}">Quitar</button>
                            </div>
                          `;
                        }).join("")}
                      </div>
                    ` : `<div style="color:var(--muted);font-size:11px;font-family:var(--mono);">Sin IDs relacionados manualmente.</div>`}

                    <div class="notes-box">
                      <h5>📝 Textos / Observaciones para el Reporte PROFECO</h5>
                      <div class="audit-form-row">
                        <input type="text" class="audit-input med js-note-title" placeholder="Título opcional (ej. Tarifa SICT)" style="flex:1;min-width:200px;" />
                        <button type="button" class="btn primary sm js-add-note">+ Agregar texto</button>
                      </div>
                      <textarea class="audit-textarea js-note-text" placeholder="Escribe aquí el texto, argumento, folio de correo o aclaración adicional que quieras que aparezca en el reporte de PROFECO..."></textarea>

                      ${t.profecoNotes.length > 0 ? `
                        <div class="linked-list">
                          ${t.profecoNotes.map((n, nIdx) => `
                            <div class="note-item">
                              <div class="note-item-head">
                                <span><strong>${escapeHtml(n.title || `Observación #${nIdx + 1}`)}</strong> ${n.createdAt ? `· ${escapeHtml(n.createdAt)}` : ""}</span>
                                <button type="button" class="btn danger js-remove-note" data-nidx="${nIdx}">Quitar</button>
                              </div>
                              <div class="note-item-body">${escapeHtml(n.text)}</div>
                            </div>
                          `).join("")}
                        </div>
                      ` : `<div style="color:var(--muted);font-size:11px;font-family:var(--mono);margin-top:6px;">Sin textos adicionales para PROFECO en este viaje.</div>`}
                    </div>
                  </div>

                  <div class="claim-grid">
                    <div class="claim-card">
                      <h4>Resumen Financiero del Viaje</h4>
                      <div>Cobrado inicial: <strong class="mono">${formatMoney(t.cobrado)}</strong></div>
                      <div>Bonificación total: <strong class="mono" style="color:var(--green)">${formatMoney(t.bonificacion)}</strong></div>
                      <div>Cobro extra / reclamo: <strong class="mono" style="color:var(--amber)">${formatMoney(t.cobroPorReclamo)}</strong></div>
                      <div>Neto real pagado: <strong class="mono">${formatMoney(t.neto)}</strong></div>
                      <div>Debió cobrar: <strong class="mono" style="color:var(--cyan)">${t.expectedAmount !== null ? formatMoney(t.expectedAmount) : "N/D"}</strong></div>
                    </div>
                    ${t.reclamos.length === 0 ? `
                      <div class="claim-card">
                        <h4>Reclamos de Viaje</h4>
                        <div style="color:var(--muted)">Este viaje no tiene aclaraciones registradas.</div>
                      </div>
                    ` : t.reclamos.map((c) => `
                      <div class="claim-card">
                        <h4>Reclamo #${escapeHtml(c.idAclaracion || "N/D")} · ${statusPill(c.estado, c.dictamen)}</h4>
                        <div style="color:var(--muted);font-size:11px;">
                          Apertura: ${escapeHtml(c.fechaApertura)} | Actualización: ${escapeHtml(c.fechaActualizacion || "N/D")}
                        </div>
                        <div class="claim-text"><strong>Texto del reclamo:</strong>\n${escapeHtml(c.textoAclaracion || "Sin texto")}</div>
                        ${c.textoRespuesta ? `<div class="claim-text"><strong>Respuesta TeleVía:</strong>\n${escapeHtml(c.textoRespuesta)}</div>` : ""}
                      </div>
                    `).join("")}
                  </div>

                  ${t.movimientos.length > 0 ? `
                    <table class="subtable">
                      <thead>
                        <tr>
                          <th>Fecha Concepto</th>
                          <th>Fecha Cobro/Abono</th>
                          <th>Tipo Movimiento</th>
                          <th>Concepto</th>
                          <th>Estado</th>
                          <th class="num">Importe</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${t.movimientos.map((m) => `
                          <tr>
                            <td class="mono">${escapeHtml(m.fechaConcepto)}</td>
                            <td class="mono">${escapeHtml(m.fechaCobradoAbonado)}</td>
                            <td>${escapeHtml(m.tipoMovimiento)}</td>
                            <td>${escapeHtml(m.tipoConcepto)} — ${escapeHtml(m.descripcionConcepto)}</td>
                            <td>${escapeHtml(m.estadoTransaccion)}</td>
                            <td class="num">${formatMoney(m.importeCobrado || m.importe)}</td>
                          </tr>
                        `).join("")}
                      </tbody>
                    </table>
                  ` : ""}
                </div>
              </td>
            </tr>
          `;
        }).join("")}
      </tbody>
    </table>
  `;

  container.innerHTML = html;

  const chkAll = document.getElementById("chkSelectAll");
  if (chkAll) {
    chkAll.addEventListener("change", () => {
      rows.forEach((t) => {
        if (chkAll.checked) STATE.selectedTrips.add(t.idViaje);
        else STATE.selectedTrips.delete(t.idViaje);
      });
      container.querySelectorAll(".js-row-chk").forEach((c) => {
        c.checked = chkAll.checked;
      });
      updateSelectedBadge();
      saveUiState();
    });
  }

  container.querySelectorAll(".js-chk-cell").forEach((td) => {
    td.addEventListener("click", (e) => e.stopPropagation());
  });
  container.querySelectorAll(".js-row-chk").forEach((chk) => {
    chk.addEventListener("change", () => {
      const id = chk.getAttribute("data-id");
      if (chk.checked) STATE.selectedTrips.add(id);
      else STATE.selectedTrips.delete(id);
      updateSelectedBadge();
      saveUiState();
    });
  });

  container.querySelectorAll("tr.trip-row").forEach((tr) => {
    tr.addEventListener("click", () => {
      const id = tr.getAttribute("data-id");
      const acc = container.querySelector(`tr.accordion-row[data-acc="${CSS.escape(id)}"]`);
      if (!acc) return;
      const open = acc.classList.toggle("open");
      if (open) STATE.openAccordions.add(id);
      else STATE.openAccordions.delete(id);
      const arrow = tr.querySelector(".js-arrow");
      if (arrow) arrow.textContent = open ? "▼" : "▶";
      saveUiState();
    });
  });

  container.querySelectorAll(".audit-panel").forEach((panel) => {
    const tripId = panel.getAttribute("data-audit-trip");
    const tripObj = STATE.mergedTrips.find((x) => x.idViaje === tripId);
    const expectedInput = panel.querySelector(".js-expected-input");
    const saveExpectedBtn = panel.querySelector(".js-save-expected");
    const clearExpectedBtn = panel.querySelector(".js-clear-expected");
    const linkIdInput = panel.querySelector(".js-link-id");
    const linkTypeSel = panel.querySelector(".js-link-type");
    const linkAmountInput = panel.querySelector(".js-link-amount");
    const linkNoteInput = panel.querySelector(".js-link-note");
    const addLinkBtn = panel.querySelector(".js-add-link");
    const profecoSingleBtn = panel.querySelector(".js-profeco-single");
    const noteTitleInput = panel.querySelector(".js-note-title");
    const noteTextInput = panel.querySelector(".js-note-text");
    const addNoteBtn = panel.querySelector(".js-add-note");

    profecoSingleBtn.addEventListener("click", () => {
      if (tripObj) generateProfecoReport([tripObj]);
    });

    panel.querySelectorAll(".js-link-match").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const midx = Number(btn.getAttribute("data-midx"));
        const match = tripObj && tripObj.minuteMatches[midx];
        if (!match) return;
        const typeSel = panel.querySelector(`.js-match-type[data-midx="${midx}"]`);
        const relType = typeSel ? typeSel.value : "cobro_reclamo";

        const entry = ensureAuditEntry(tripId);
        entry.linkedIds.push({
          targetId: match.targetId,
          type: relType,
          amount: match.amount,
          date: match.date,
          note: `Coincidencia mismo minuto: ${match.desc}`
        });
        STATE.openAccordions.add(tripId);
        await Promise.all([saveAudits(), saveUiState()]);
        correlateData();
        renderAll();
      });
    });

    linkIdInput.addEventListener("change", () => {
      const found = lookupRecordById(linkIdInput.value);
      if (found) {
        if (!linkAmountInput.value) linkAmountInput.value = found.amount.toFixed(2);
        if (!linkNoteInput.value && found.desc) linkNoteInput.value = found.desc;
      }
    });

    saveExpectedBtn.addEventListener("click", async () => {
      const val = expectedInput.value.trim();
      const entry = ensureAuditEntry(tripId);
      entry.expectedAmount = val === "" ? null : parseMoney(val);
      STATE.openAccordions.add(tripId);
      await Promise.all([saveAudits(), saveUiState()]);
      correlateData();
      renderAll();
    });

    if (clearExpectedBtn) {
      clearExpectedBtn.addEventListener("click", async () => {
        if (STATE.audits[tripId]) {
          STATE.audits[tripId].expectedAmount = null;
          await saveAudits();
        }
        STATE.openAccordions.add(tripId);
        await saveUiState();
        correlateData();
        renderAll();
      });
    }

    addLinkBtn.addEventListener("click", async () => {
      const targetId = linkIdInput.value.trim();
      if (!targetId) return;
      const found = lookupRecordById(targetId);
      const amount = linkAmountInput.value.trim() !== ""
        ? parseMoney(linkAmountInput.value)
        : (found ? found.amount : 0);

      const entry = ensureAuditEntry(tripId);
      entry.linkedIds.push({
        targetId,
        type: linkTypeSel.value,
        amount,
        date: found ? found.date : "",
        note: linkNoteInput.value.trim()
      });
      STATE.openAccordions.add(tripId);
      await Promise.all([saveAudits(), saveUiState()]);
      correlateData();
      renderAll();
    });

    panel.querySelectorAll(".js-remove-link").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.getAttribute("data-idx"));
        if (STATE.audits[tripId] && Array.isArray(STATE.audits[tripId].linkedIds)) {
          STATE.audits[tripId].linkedIds.splice(idx, 1);
          await saveAudits();
        }
        STATE.openAccordions.add(tripId);
        await saveUiState();
        correlateData();
        renderAll();
      });
    });

    addNoteBtn.addEventListener("click", async () => {
      const text = noteTextInput.value.trim();
      if (!text) return;
      const entry = ensureAuditEntry(tripId);
      entry.profecoNotes.push({
        title: noteTitleInput.value.trim(),
        text,
        createdAt: new Date().toLocaleString("es-MX")
      });
      STATE.openAccordions.add(tripId);
      await Promise.all([saveAudits(), saveUiState()]);
      correlateData();
      renderAll();
    });

    panel.querySelectorAll(".js-remove-note").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nidx = Number(btn.getAttribute("data-nidx"));
        if (STATE.audits[tripId] && Array.isArray(STATE.audits[tripId].profecoNotes)) {
          STATE.audits[tripId].profecoNotes.splice(nidx, 1);
          await saveAudits();
        }
        STATE.openAccordions.add(tripId);
        await saveUiState();
        correlateData();
        renderAll();
      });
    });
  });
}

function renderOtherMovements() {
  const container = document.getElementById("contentArea");
  if (!container) return;
  if (STATE.otherMovements.length === 0) {
    container.innerHTML = `<div class="empty">No hay movimientos adicionales sin ID de viaje.</div>`;
    return;
  }
  container.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Fecha Concepto</th>
          <th>Tag</th>
          <th>Tipo Movimiento</th>
          <th>Tipo Concepto</th>
          <th>Descripción</th>
          <th>Estado</th>
          <th class="num">Importe</th>
        </tr>
      </thead>
      <tbody>
        ${STATE.otherMovements.map((m) => `
          <tr>
            <td class="mono">${escapeHtml(m.fechaConcepto)}</td>
            <td class="mono">${escapeHtml(m.tag)}</td>
            <td>${escapeHtml(m.tipoMovimiento)}</td>
            <td>${escapeHtml(m.tipoConcepto)}</td>
            <td>${escapeHtml(m.descripcionConcepto)}</td>
            <td>${escapeHtml(m.estadoTransaccion)}</td>
            <td class="num">${formatMoney(m.importeCobrado || m.importe)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderEvents() {
  const container = document.getElementById("contentArea");
  if (!container) return;
  if (STATE.events.length === 0) {
    container.innerHTML = `<div class="empty">No se encontraron solicitudes / tickets.</div>`;
    return;
  }
  container.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Folio Ticket</th>
          <th>Fecha Registro</th>
          <th>Motivo</th>
          <th>Estatus</th>
          <th>Fecha Finalización</th>
          <th>Respuesta</th>
        </tr>
      </thead>
      <tbody>
        ${STATE.events.map((e) => `
          <tr>
            <td class="mono">${escapeHtml(e.folioTicket)}</td>
            <td class="mono">${escapeHtml(e.fechaRegistro)}</td>
            <td>${escapeHtml(e.motivo)}</td>
            <td>${statusPill(e.estatus, "")}</td>
            <td class="mono">${escapeHtml(e.fechaFinalizacion || "N/D")}</td>
            <td>${escapeHtml(e.respuestaUsuario || "")}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function renderAll() {
  updateKPIs();
  const filtersBar = document.getElementById("filtersBar");
  const showFilters = STATE.activeTab === "trips" || STATE.activeTab === "claimsOnly";
  if (filtersBar) filtersBar.style.display = showFilters ? "flex" : "none";

  if (STATE.activeTab === "trips") renderTripsTable(false);
  else if (STATE.activeTab === "claimsOnly") renderTripsTable(true);
  else if (STATE.activeTab === "otherMovements") renderOtherMovements();
  else if (STATE.activeTab === "events") renderEvents();
}

// ======================================================
// EXPORTACIÓN CSV Y JSON
// ======================================================
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function exportCsv() {
  const headers = [
    "ID Viaje", "Tag", "Fecha Viaje", "Tipo Vehiculo", "Estacion Entrada", "Estacion Salida",
    "Cobrado", "Bonificacion", "Cobro Extra / Reclamo", "Neto Pagado",
    "Debio Cobrar", "Diferencia", "IDs Relacionados", "Observaciones PROFECO",
    "ID Aclaracion", "Status Reclamo", "Dictamen", "Texto Reclamo", "Respuesta Televia"
  ];
  const q = String.fromCharCode(34);
  const esc = (v) => q + String(v ?? "").split(q).join(q + q) + q;
  const lines = [headers.map(esc).join(",")];

  for (const t of STATE.mergedTrips) {
    const c = t.reclamos[0] || {};
    const relStr = t.linkedIds
      .map((l) => `${getRelMeta(l.type).label}: ${l.targetId} ($${parseMoney(l.amount).toFixed(2)})`)
      .join(" | ");
    const notesStr = t.profecoNotes
      .map((n) => `${n.title ? n.title + ": " : ""}${n.text}`)
      .join(" | ");

    lines.push([
      t.idViaje, t.tag, t.fechaViaje, t.tipoVehiculo, t.estacionEntrada, t.estacionSalida,
      t.cobrado.toFixed(2), t.bonificacion.toFixed(2), t.cobroPorReclamo.toFixed(2), t.neto.toFixed(2),
      t.expectedAmount !== null ? t.expectedAmount.toFixed(2) : "",
      t.diferencia !== null ? t.diferencia.toFixed(2) : "",
      relStr, notesStr,
      c.idAclaracion || "", c.estado || "", c.dictamen || "", c.textoAclaracion || "", c.textoRespuesta || ""
    ].map(esc).join(","));
  }
  downloadFile(`televia_auditoria_${isoDate(new Date())}.csv`, "\uFEFF" + lines.join("\n"), "text/csv;charset=utf-8");
}

function exportJson() {
  downloadFile(
    `televia_auditoria_${isoDate(new Date())}.json`,
    JSON.stringify({
      exportedAt: new Date().toISOString(),
      tags: STATE.tags,
      selectedTrips: Array.from(STATE.selectedTrips),
      audits: STATE.audits,
      trips: STATE.mergedTrips,
      otherMovements: STATE.otherMovements,
      events: STATE.events
    }, null, 2),
    "application/json"
  );
}

// ======================================================
// INICIALIZACIÓN AUTOMÁTICA
// ======================================================
document.addEventListener("DOMContentLoaded", async () => {
  const btnSync = document.getElementById("btnSync");
  const btnCsv = document.getElementById("btnExportCsv");
  const btnJson = document.getElementById("btnExportJson");
  const btnProfeco = document.getElementById("btnProfeco");
  const btnExpandAll = document.getElementById("btnExpandAll");
  const searchEl = document.getElementById("searchInput");
  const vehEl = document.getElementById("filterVehicle");
  const statEl = document.getElementById("filterClaimStatus");

  if (btnSync) btnSync.addEventListener("click", syncAllData);
  if (btnCsv) btnCsv.addEventListener("click", exportCsv);
  if (btnJson) btnJson.addEventListener("click", exportJson);

  if (btnProfeco) {
    btnProfeco.addEventListener("click", () => {
      const selected = STATE.mergedTrips.filter((t) => STATE.selectedTrips.has(t.idViaje));
      generateProfecoReport(selected);
    });
  }

  if (btnExpandAll) {
    btnExpandAll.addEventListener("click", () => {
      STATE.allExpanded = !STATE.allExpanded;
      if (!STATE.allExpanded) STATE.openAccordions.clear();
      btnExpandAll.textContent = STATE.allExpanded ? "Colapsar Acordeones" : "Expandir Acordeones";
      saveUiState();
      renderAll();
    });
  }

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      STATE.activeTab = btn.dataset.tab;
      saveUiState();
      renderAll();
    });
  });

  if (searchEl) {
    searchEl.addEventListener("input", () => {
      STATE.filters.search = searchEl.value;
      saveUiState();
      renderAll();
    });
  }
  if (vehEl) {
    vehEl.addEventListener("change", () => {
      STATE.filters.vehicle = vehEl.value;
      saveUiState();
      renderAll();
    });
  }
  if (statEl) {
    statEl.addEventListener("change", () => {
      STATE.filters.claimStatus = statEl.value;
      saveUiState();
      renderAll();
    });
  }

  const stored = await chrome.storage.local.get(["televiaCache", "televiaAudits", "televiaUiState"]);

  if (stored && stored.televiaAudits) {
    STATE.audits = stored.televiaAudits;
  }

  if (stored && stored.televiaUiState) {
    const ui = stored.televiaUiState;
    if (Array.isArray(ui.selectedTrips)) {
      STATE.selectedTrips = new Set(ui.selectedTrips.map(String));
    }
    if (Array.isArray(ui.openAccordions)) {
      STATE.openAccordions = new Set(ui.openAccordions.map(String));
    }
    if (ui.activeTab) {
      STATE.activeTab = ui.activeTab;
      document.querySelectorAll(".tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === STATE.activeTab);
      });
    }
    if (typeof ui.allExpanded === "boolean") {
      STATE.allExpanded = ui.allExpanded;
      if (btnExpandAll) {
        btnExpandAll.textContent = STATE.allExpanded ? "Colapsar Acordeones" : "Expandir Acordeones";
      }
    }
    if (ui.filters) {
      STATE.filters.search = ui.filters.search || "";
      STATE.filters.vehicle = ui.filters.vehicle || "";
      STATE.filters.claimStatus = ui.filters.claimStatus || "";
      if (searchEl) searchEl.value = STATE.filters.search;
    }
  }

  if (stored && stored.televiaCache) {
    const c = stored.televiaCache;
    STATE.tags = c.tags || [];
    STATE.travels = c.travels || [];
    STATE.claims = c.claims || [];
    STATE.movements = c.movements || [];
    STATE.events = c.events || [];
    setText("tagsBadge", `Tags: ${STATE.tags.join(", ") || "Auto"}`);
    correlateData();
    populateIdsDatalist();
    populateFilterOptions();
    renderAll();
  }

  syncAllData();
});