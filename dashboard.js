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
  tagVehicleConfig: {},
  neighborConfig: {
    mode: "same_day",
    value: 24,
    unit: "hours"
  },
  pendingReportTrips: null,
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

const STANDARD_VEHICLES = [
  "MOTOCICLETAS",
  "AUTOMOVIL",
  "PICK-UP",
  "CAMION",
  "AUTOBUS"
];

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

function getDayKey(str) {
  if (!str) return "";
  const m = String(str).match(/(\d{2}\/\d{2}\/\d{4})/);
  return m ? m[1] : "";
}

function getTimePart(str) {
  if (!str) return "";
  const m = String(str).match(/(\d{2}:\d{2}(?::\d{2})?)/);
  return m ? m[1] : "";
}

function normalizeVehicleType(v) {
  const clean = String(v || "").trim().toUpperCase();
  if (!clean || clean.startsWith("N/D")) return "";
  return clean.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function formatTimeDelta(diffMs) {
  if (!Number.isFinite(diffMs)) return "N/D";
  const absMs = Math.abs(diffMs);
  if (absMs < 1000) return "Mismo instante";

  const dir = diffMs < 0 ? "antes" : "después";
  const totalSec = Math.round(absMs / 1000);
  if (totalSec < 60) return `${totalSec} seg ${dir}`;

  const totalMin = Math.floor(totalSec / 60);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;

  const parts = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? "día" : "días"}`);
  if (hours > 0) parts.push(`${hours} h`);
  if (mins > 0 && days === 0) parts.push(`${mins} min`);
  if (parts.length === 0) parts.push("<1 min");

  return `${parts.join(" ")} ${dir}`;
}

function getNeighborRuleShortLabel(cfg = STATE.neighborConfig) {
  const mode = (cfg && cfg.mode) || "same_day";
  if (mode === "same_day") return "Mismo día";
  if (mode === "nearest") return "Más próximo (Antes/Después)";
  if (mode === "nearest_single") return "Solo el más próximo";
  const val = Math.max(1, Number((cfg && cfg.value) || 24));
  const unitMap = {
    minutes: val === 1 ? "minuto" : "minutos",
    hours: val === 1 ? "hora" : "horas",
    days: val === 1 ? "día" : "días"
  };
  const unitLabel = unitMap[(cfg && cfg.unit) || "hours"] || "horas";
  return `Ventana ±${val} ${unitLabel}`;
}

function getWindowMs(cfg = STATE.neighborConfig) {
  const val = Math.max(1, Number((cfg && cfg.value) || 24));
  const unit = (cfg && cfg.unit) || "hours";
  if (unit === "minutes") return val * 60 * 1000;
  if (unit === "days") return val * 24 * 60 * 60 * 1000;
  return val * 60 * 60 * 1000;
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

function updateTagVehicleBadge() {
  const entries = Object.entries(STATE.tagVehicleConfig || {}).filter(
    ([_tag, cfg]) => cfg && cfg.vehicleType
  );
  if (entries.length === 0) {
    setText("tagVehicleBadge", "Vehículo TAG: Sin configurar");
  } else if (entries.length === 1) {
    const [_tag, cfg] = entries[0];
    setText("tagVehicleBadge", `Vehículo TAG: ${cfg.vehicleType}`);
  } else {
    const summary = entries.map(([tag, cfg]) => `${tag}: ${cfg.vehicleType}`).join(" | ");
    setText("tagVehicleBadge", `Vehículo TAG: ${summary}`);
  }
  setText("neighborRuleBadge", `Ref. Viajes: ${getNeighborRuleShortLabel(STATE.neighborConfig)}`);
}

function getRegisteredVehicleForTag(tag) {
  const key = String(tag || "").trim();
  if (key && STATE.tagVehicleConfig[key] && STATE.tagVehicleConfig[key].vehicleType) {
    return STATE.tagVehicleConfig[key];
  }
  if (STATE.tagVehicleConfig.__DEFAULT__ && STATE.tagVehicleConfig.__DEFAULT__.vehicleType) {
    return STATE.tagVehicleConfig.__DEFAULT__;
  }
  const firstKey = Object.keys(STATE.tagVehicleConfig).find(
    (k) => STATE.tagVehicleConfig[k] && STATE.tagVehicleConfig[k].vehicleType
  );
  return firstKey ? STATE.tagVehicleConfig[firstKey] : null;
}

// ======================================================
// MODALES PERSONALIZADOS (SIN POPUPS NATIVOS)
// ======================================================
function showInfoModal(title, message) {
  const modal = document.getElementById("infoModal");
  if (!modal) return;
  setText("infoModalTitle", title || "Aviso");
  setText("infoModalMessage", message || "");
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
}

function closeInfoModal() {
  const modal = document.getElementById("infoModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
}

function getAllVehicleChoices() {
  const set = new Set(STANDARD_VEHICLES);
  for (const t of STATE.mergedTrips) {
    const v = String(t.tipoVehiculo || "").trim();
    if (v && !v.startsWith("N/D")) set.add(v);
  }
  for (const cfg of Object.values(STATE.tagVehicleConfig || {})) {
    if (cfg && cfg.vehicleType) set.add(cfg.vehicleType);
  }
  return Array.from(set);
}

function syncNeighborModalVisibility() {
  const modeSel = document.getElementById("profecoNeighborMode");
  const windowRow = document.getElementById("profecoWindowRow");
  if (!modeSel || !windowRow) return;
  windowRow.style.display = modeSel.value === "window" ? "flex" : "none";
}

function openProfecoConfigModal(tripsList, saveOnlyMode = false) {
  if (!saveOnlyMode && (!tripsList || tripsList.length === 0)) {
    showInfoModal(
      "Sin viajes seleccionados",
      "Selecciona al menos un viaje o reclamo con las casillas de la tabla antes de generar el reporte PROFECO."
    );
    return;
  }

  STATE.pendingReportTrips = saveOnlyMode ? null : tripsList;

  const modal = document.getElementById("profecoConfigModal");
  const fieldsBox = document.getElementById("profecoTagFields");
  const errorBox = document.getElementById("profecoModalError");
  const confirmBtn = document.getElementById("btnConfirmProfecoModal");
  const saveOnlyBtn = document.getElementById("btnSaveOnlyProfecoModal");
  const modeSel = document.getElementById("profecoNeighborMode");
  const valInput = document.getElementById("profecoWindowValue");
  const unitSel = document.getElementById("profecoWindowUnit");

  if (!modal || !fieldsBox) return;

  if (errorBox) {
    errorBox.style.display = "none";
    errorBox.textContent = "";
  }

  const tagSet = new Set();
  if (Array.isArray(tripsList)) {
    for (const t of tripsList) {
      if (t.tag) tagSet.add(String(t.tag).trim());
    }
  }
  if (tagSet.size === 0) {
    for (const tg of STATE.tags || []) {
      if (tg) tagSet.add(String(tg).trim());
    }
  }
  if (tagSet.size === 0) {
    tagSet.add("__DEFAULT__");
  }

  const targetTags = Array.from(tagSet);
  const vehicleChoices = getAllVehicleChoices();

  if (saveOnlyMode) {
    setText(
      "profecoModalSubtitle",
      "Configura el vehículo registrado en tu TAG y la ventana de tiempo para comparar con viajes anteriores/posteriores (o el más próximo)."
    );
    if (confirmBtn) confirmBtn.style.display = "none";
    if (saveOnlyBtn) saveOnlyBtn.style.display = "inline-block";
  } else {
    setText(
      "profecoModalSubtitle",
      `Se incluirán ${tripsList.length} viaje(s) en el reporte PROFECO. Confirma el vehículo registrado en tu TAG y cómo deseas buscar los viajes de referencia:`
    );
    if (confirmBtn) confirmBtn.style.display = "inline-block";
    if (saveOnlyBtn) saveOnlyBtn.style.display = "none";
  }

  fieldsBox.innerHTML = targetTags.map((tagKey) => {
    const saved = STATE.tagVehicleConfig[tagKey] || {};
    const savedVeh = saved.vehicleType || "";
    const savedDetail = saved.vehicleDetail || "";
    const isCustom = savedVeh && !vehicleChoices.includes(savedVeh);
    const displayTag = tagKey === "__DEFAULT__" ? "TAG Principal" : `TAG: ${tagKey}`;

    const optionsHtml = [
      `<option value="">-- Selecciona el tipo de vehículo --</option>`,
      ...vehicleChoices.map((v) =>
        `<option value="${escapeHtml(v)}" ${savedVeh === v ? "selected" : ""}>${escapeHtml(v)}</option>`
      ),
      `<option value="__CUSTOM__" ${isCustom ? "selected" : ""}>Otro (especificar manualmente)</option>`
    ].join("");

    return `
      <div class="modal-tag-card" data-tag-key="${escapeHtml(tagKey)}">
        <div class="modal-tag-title">${escapeHtml(displayTag)}</div>
        <div class="modal-field">
          <label>Tipo de vehículo registrado en el TAG *</label>
          <select class="js-modal-veh-select">${optionsHtml}</select>
        </div>
        <div class="modal-field js-custom-veh-wrap" style="display:${isCustom ? "flex" : "none"};">
          <label>Especifica el tipo de vehículo *</label>
          <input type="text" class="js-modal-veh-custom" value="${escapeHtml(isCustom ? savedVeh : "")}" placeholder="Ej. MOTOCICLETAS" />
        </div>
        <div class="modal-field">
          <label>Descripción / Placas del vehículo (opcional, aparecerá en el reporte)</label>
          <input type="text" class="js-modal-veh-detail" value="${escapeHtml(savedDetail)}" placeholder="Ej. Motocicleta placas XXXX" />
        </div>
      </div>
    `;
  }).join("");

  fieldsBox.querySelectorAll(".modal-tag-card").forEach((card) => {
    const sel = card.querySelector(".js-modal-veh-select");
    const customWrap = card.querySelector(".js-custom-veh-wrap");
    if (sel && customWrap) {
      sel.addEventListener("change", () => {
        customWrap.style.display = sel.value === "__CUSTOM__" ? "flex" : "none";
      });
    }
  });

  if (modeSel) modeSel.value = STATE.neighborConfig.mode || "same_day";
  if (valInput) valInput.value = String(STATE.neighborConfig.value || 24);
  if (unitSel) unitSel.value = STATE.neighborConfig.unit || "hours";
  syncNeighborModalVisibility();

  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
}

function closeProfecoConfigModal() {
  const modal = document.getElementById("profecoConfigModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  STATE.pendingReportTrips = null;
}

async function submitProfecoConfigModal(andGenerateReport) {
  const fieldsBox = document.getElementById("profecoTagFields");
  const errorBox = document.getElementById("profecoModalError");
  const modeSel = document.getElementById("profecoNeighborMode");
  const valInput = document.getElementById("profecoWindowValue");
  const unitSel = document.getElementById("profecoWindowUnit");
  if (!fieldsBox) return;

  const updates = {};
  let missingTag = null;

  fieldsBox.querySelectorAll(".modal-tag-card").forEach((card) => {
    const tagKey = card.getAttribute("data-tag-key") || "__DEFAULT__";
    const sel = card.querySelector(".js-modal-veh-select");
    const customInput = card.querySelector(".js-modal-veh-custom");
    const detailInput = card.querySelector(".js-modal-veh-detail");

    let veh = sel ? sel.value.trim() : "";
    if (veh === "__CUSTOM__") {
      veh = customInput ? customInput.value.trim().toUpperCase() : "";
    }

    if (!veh) {
      if (!missingTag) missingTag = tagKey === "__DEFAULT__" ? "TAG Principal" : tagKey;
      return;
    }

    updates[tagKey] = {
      vehicleType: veh,
      vehicleDetail: detailInput ? detailInput.value.trim() : ""
    };
  });

  if (missingTag) {
    if (errorBox) {
      errorBox.textContent = `Debes indicar el tipo de vehículo registrado para ${missingTag}.`;
      errorBox.style.display = "block";
    }
    return;
  }

  const chosenMode = modeSel ? modeSel.value : "same_day";
  const rawVal = valInput ? parseInt(valInput.value, 10) : 24;
  if (chosenMode === "window" && (!Number.isFinite(rawVal) || rawVal < 1)) {
    if (errorBox) {
      errorBox.textContent = "Indica un valor de tiempo válido mayor o igual a 1.";
      errorBox.style.display = "block";
    }
    return;
  }

  STATE.neighborConfig = {
    mode: chosenMode,
    value: Number.isFinite(rawVal) && rawVal >= 1 ? rawVal : 24,
    unit: unitSel ? unitSel.value : "hours"
  };

  Object.assign(STATE.tagVehicleConfig, updates);
  await Promise.all([saveTagVehicleConfig(), saveNeighborConfig()]);
  updateTagVehicleBadge();

  const tripsToReport = STATE.pendingReportTrips;
  closeProfecoConfigModal();

  if (andGenerateReport && Array.isArray(tripsToReport) && tripsToReport.length > 0) {
    await generateProfecoReport(tripsToReport);
  }
}

// ======================================================
// CONTEXTO DE VIAJES DE REFERENCIA (VENTANA / MÁS PRÓXIMO / MANUAL)
// ======================================================
function getTripNeighbors(trip, cfg = STATE.neighborConfig) {
  const mode = (cfg && cfg.mode) || "same_day";
  const dayKey = getDayKey(trip.fechaViaje);
  const baseRuleLabel = mode === "same_day"
    ? `Mismo día (${dayKey || "N/D"})`
    : getNeighborRuleShortLabel(cfg);

  const tripExactDate = String(trip.fechaViaje || "").trim();
  const candidates = STATE.mergedTrips
    .filter((other) => {
      if (other.idViaje === trip.idViaje) return false;
      if (trip.tag && other.tag && other.tag !== trip.tag) return false;
      if (!other._ts) return false;
      // Excluir registros del mismo cruce exacto (misma fecha/hora al segundo por reembolsos/dobles cobros)
      if (tripExactDate && String(other.fechaViaje || "").trim() === tripExactDate) return false;
      return true;
    })
    .sort((a, b) => {
      if (a._ts !== b._ts) return a._ts - b._ts;
      return String(a.idViaje).localeCompare(String(b.idViaje));
    });

  let prevTrip = null;
  let nextTrip = null;
  let prevIsManual = false;
  let nextIsManual = false;
  let nearestSingleTrip = null;
  let nearestSingleIsManual = false;

  if (trip._ts) {
    const beforeAll = candidates.filter(
      (o) => o._ts < trip._ts || (o._ts === trip._ts && String(o.idViaje) < String(trip.idViaje))
    );
    const afterAll = candidates.filter(
      (o) => o._ts > trip._ts || (o._ts === trip._ts && String(o.idViaje) > String(trip.idViaje))
    );

    if (mode === "same_day") {
      const beforeDay = beforeAll.filter((o) => getDayKey(o.fechaViaje) === dayKey);
      const afterDay = afterAll.filter((o) => getDayKey(o.fechaViaje) === dayKey);
      prevTrip = beforeDay.length > 0 ? beforeDay[beforeDay.length - 1] : null;
      nextTrip = afterDay.length > 0 ? afterDay[0] : null;
    } else if (mode === "window") {
      const windowMs = getWindowMs(cfg);
      const beforeWin = beforeAll.filter((o) => (trip._ts - o._ts) <= windowMs);
      const afterWin = afterAll.filter((o) => (o._ts - trip._ts) <= windowMs);
      prevTrip = beforeWin.length > 0 ? beforeWin[beforeWin.length - 1] : null;
      nextTrip = afterWin.length > 0 ? afterWin[0] : null;
    } else if (mode === "nearest") {
      prevTrip = beforeAll.length > 0 ? beforeAll[beforeAll.length - 1] : null;
      nextTrip = afterAll.length > 0 ? afterAll[0] : null;
    } else if (mode === "nearest_single") {
      const candPrev = beforeAll.length > 0 ? beforeAll[beforeAll.length - 1] : null;
      const candNext = afterAll.length > 0 ? afterAll[0] : null;
      if (candPrev && candNext) {
        const dPrev = Math.abs(trip._ts - candPrev._ts);
        const dNext = Math.abs(candNext._ts - trip._ts);
        nearestSingleTrip = dPrev <= dNext ? candPrev : candNext;
      } else {
        nearestSingleTrip = candPrev || candNext || null;
      }
      if (nearestSingleTrip) {
        if (nearestSingleTrip._ts <= trip._ts) prevTrip = nearestSingleTrip;
        else nextTrip = nearestSingleTrip;
      }
    }
  }

  // Overrides manuales por viaje (si el usuario los especificó en el acordeón)
  const manualRefs = trip.manualRefs || {};
  const manualNearestId = String(manualRefs.nearestId || "").trim();
  const manualPrevId = String(manualRefs.prevId || "").trim();
  const manualNextId = String(manualRefs.nextId || "").trim();

  if (manualNearestId) {
    const foundNearest = STATE.mergedTrips.find((x) => x.idViaje === manualNearestId);
    if (foundNearest) {
      nearestSingleTrip = foundNearest;
      nearestSingleIsManual = true;
      if (!manualPrevId && (!trip._ts || !foundNearest._ts || foundNearest._ts <= trip._ts)) {
        prevTrip = foundNearest;
        prevIsManual = true;
      } else if (!manualNextId && foundNearest._ts > trip._ts) {
        nextTrip = foundNearest;
        nextIsManual = true;
      }
    }
  }

  if (manualPrevId) {
    const foundPrev = STATE.mergedTrips.find((x) => x.idViaje === manualPrevId);
    if (foundPrev) {
      prevTrip = foundPrev;
      prevIsManual = true;
    }
  }

  if (manualNextId) {
    const foundNext = STATE.mergedTrips.find((x) => x.idViaje === manualNextId);
    if (foundNext) {
      nextTrip = foundNext;
      nextIsManual = true;
    }
  }

  const prevDiffMs = prevTrip && trip._ts && prevTrip._ts ? (prevTrip._ts - trip._ts) : NaN;
  const nextDiffMs = nextTrip && trip._ts && nextTrip._ts ? (nextTrip._ts - trip._ts) : NaN;

  // Determinar cuál es el más próximo de los dos
  let closestSide = null;
  if (nearestSingleIsManual && nearestSingleTrip) {
    if (prevTrip && prevTrip.idViaje === nearestSingleTrip.idViaje) closestSide = "prev";
    else if (nextTrip && nextTrip.idViaje === nearestSingleTrip.idViaje) closestSide = "next";
  } else if (prevTrip && nextTrip && Number.isFinite(prevDiffMs) && Number.isFinite(nextDiffMs)) {
    closestSide = Math.abs(prevDiffMs) <= Math.abs(nextDiffMs) ? "prev" : "next";
  } else if (prevTrip) {
    closestSide = "prev";
  } else if (nextTrip) {
    closestSide = "next";
  }

  const currVeh = normalizeVehicleType(trip.tipoVehiculo);
  const prevVeh = prevTrip ? normalizeVehicleType(prevTrip.tipoVehiculo) : "";
  const nextVeh = nextTrip ? normalizeVehicleType(nextTrip.tipoVehiculo) : "";

  const prevDiscrepancy = Boolean(currVeh && prevVeh && currVeh !== prevVeh);
  const nextDiscrepancy = Boolean(currVeh && nextVeh && currVeh !== nextVeh);

  return {
    mode,
    dayKey,
    ruleLabel: baseRuleLabel,
    prevTrip,
    nextTrip,
    prevIsManual,
    nextIsManual,
    prevDiffMs,
    nextDiffMs,
    prevDeltaLabel: Number.isFinite(prevDiffMs) ? formatTimeDelta(prevDiffMs) : "",
    nextDeltaLabel: Number.isFinite(nextDiffMs) ? formatTimeDelta(nextDiffMs) : "",
    closestSide,
    prevDiscrepancy,
    nextDiscrepancy,
    hasDiscrepancy: prevDiscrepancy || nextDiscrepancy
  };
}

// ======================================================
// PERSISTENCIA TOTAL (AUDITORÍAS + SELECCIÓN + UI + TAG + VENTANA)
// ======================================================
async function saveAudits() {
  await chrome.storage.local.set({ televiaAudits: STATE.audits });
}

async function saveTagVehicleConfig() {
  await chrome.storage.local.set({ televiaTagConfig: STATE.tagVehicleConfig });
}

async function saveNeighborConfig() {
  await chrome.storage.local.set({ televiaNeighborConfig: STATE.neighborConfig });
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
    STATE.audits[idViaje] = {
      expectedAmount: null,
      linkedIds: [],
      profecoNotes: [],
      manualRefs: { prevId: "", nextId: "", nearestId: "" }
    };
  }
  if (!Array.isArray(STATE.audits[idViaje].linkedIds)) {
    STATE.audits[idViaje].linkedIds = [];
  }
  if (!Array.isArray(STATE.audits[idViaje].profecoNotes)) {
    STATE.audits[idViaje].profecoNotes = [];
  }
  if (!STATE.audits[idViaje].manualRefs || typeof STATE.audits[idViaje].manualRefs !== "object") {
    STATE.audits[idViaje].manualRefs = { prevId: "", nextId: "", nearestId: "" };
  }
  return STATE.audits[idViaje];
}

function getAuditFor(idViaje) {
  if (!STATE.audits[idViaje]) {
    return {
      expectedAmount: null,
      linkedIds: [],
      profecoNotes: [],
      manualRefs: { prevId: "", nextId: "", nearestId: "" }
    };
  }
  const refs = STATE.audits[idViaje].manualRefs || {};
  return {
    expectedAmount: STATE.audits[idViaje].expectedAmount ?? null,
    linkedIds: Array.isArray(STATE.audits[idViaje].linkedIds) ? STATE.audits[idViaje].linkedIds : [],
    profecoNotes: Array.isArray(STATE.audits[idViaje].profecoNotes) ? STATE.audits[idViaje].profecoNotes : [],
    manualRefs: {
      prevId: String(refs.prevId || ""),
      nextId: String(refs.nextId || ""),
      nearestId: String(refs.nearestId || "")
    }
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
  const tripsDl = document.getElementById("allTripsDatalist");
  const seen = new Set();
  const options = [];
  const tripOptions = [];

  for (const t of STATE.mergedTrips) {
    const id = String(t.idViaje || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const opt = `<option value="${escapeHtml(id)}">Viaje | ${escapeHtml(t.fechaViaje || "")} | ${escapeHtml(t.tipoVehiculo || "")} | ${formatMoney(t.cobrado)} | ${escapeHtml(t.estacionEntrada || "")}</option>`;
    options.push(opt);
    tripOptions.push(opt);
  }
  for (const m of STATE.movements) {
    const id = String(m.idConcepto || m.idViaje || "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    options.push(`<option value="${escapeHtml(id)}">Mov | ${escapeHtml(m.fechaConcepto || "")} | ${formatMoney(parseMoney(m.importeCobrado || m.importe))} | ${escapeHtml(m.tipoMovimiento || "")}</option>`);
  }
  if (dl) dl.innerHTML = options.join("");
  if (tripsDl) tripsDl.innerHTML = tripOptions.join("");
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
    trip.manualRefs = audit.manualRefs;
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
// AGRUPADOR DE VIAJES POR FECHA/HORA EXACTA PARA REPORTE
// ======================================================
function getTripGroupKey(trip) {
  const exactDate = String(trip.fechaViaje || "").trim();
  const tag = String(trip.tag || "").trim();
  if (!exactDate) return `ID|${trip.idViaje}`;
  return `${tag}|${exactDate}`;
}

function groupTripsForReport(tripsList) {
  const groupMap = new Map();
  const orderedGroups = [];

  for (const t of tripsList) {
    const key = getTripGroupKey(t);
    if (!groupMap.has(key)) {
      const grp = {
        key,
        groupNumber: orderedGroups.length + 1,
        fechaViaje: t.fechaViaje || "N/D",
        tag: t.tag || "",
        trips: []
      };
      groupMap.set(key, grp);
      orderedGroups.push(grp);
    }
    groupMap.get(key).trips.push(t);
  }

  for (const grp of orderedGroups) {
    const items = grp.trips;
    grp.recordCount = items.length;
    grp.isGrouped = items.length > 1;
    grp.cobrado = items.reduce((s, t) => s + t.cobrado, 0);
    grp.bonificacion = items.reduce((s, t) => s + t.bonificacion, 0);
    grp.cobroPorReclamo = items.reduce((s, t) => s + t.cobroPorReclamo, 0);
    grp.neto = items.reduce((s, t) => s + t.neto, 0);
    grp.hasExpected = items.some((t) => t.expectedAmount !== null);
    grp.expectedAmount = grp.hasExpected
      ? items.reduce((s, t) => s + (t.expectedAmount !== null ? t.expectedAmount : t.neto), 0)
      : null;
    grp.diferencia = grp.hasExpected
      ? items.reduce((s, t) => s + (t.diferencia !== null ? t.diferencia : 0), 0)
      : null;
    grp.recuperar = items.reduce((s, t) => s + (t.diferencia !== null && t.diferencia > 0 ? t.diferencia : 0), 0);

    const estSet = new Set();
    for (const t of items) {
      const est = t.estacionEntrada === t.estacionSalida
        ? t.estacionEntrada
        : `${t.estacionEntrada} -> ${t.estacionSalida}`;
      if (est && est.trim()) estSet.add(est.trim());
    }
    grp.estacionLabel = Array.from(estSet).join(" / ") || "N/D";
  }

  return orderedGroups;
}

// ======================================================
// GENERADOR DE REPORTE FORMAL PROFECO
// ======================================================
async function generateProfecoReport(tripsList) {
  if (!tripsList || tripsList.length === 0) {
    showInfoModal(
      "Sin viajes seleccionados",
      "Selecciona al menos un viaje o reclamo con las casillas para generar el reporte PROFECO."
    );
    return;
  }

  const tripGroups = groupTripsForReport(tripsList);
  const groupedCount = tripGroups.filter((g) => g.isGrouped).length;
  const totalUniqueTrips = tripGroups.length;
  const totalRecords = tripsList.length;

  const cuentas = Array.from(new Set(tripsList.map((t) => t.cuenta).filter(Boolean))).join(", ") || "N/D";
  const uniqueTags = Array.from(new Set(tripsList.map((t) => t.tag).filter(Boolean)));
  const tags = uniqueTags.join(", ") || STATE.tags.join(", ") || "N/D";
  const nowStr = new Date().toLocaleString("es-MX");
  const globalRuleLabel = getNeighborRuleShortLabel(STATE.neighborConfig);

  const registeredTagsSummary = (uniqueTags.length > 0 ? uniqueTags : ["__DEFAULT__"])
    .map((tg) => {
      const cfg = getRegisteredVehicleForTag(tg);
      if (!cfg || !cfg.vehicleType) return null;
      const prefix = uniqueTags.length > 1 && tg !== "__DEFAULT__" ? `${tg}: ` : "";
      return `${prefix}${cfg.vehicleType}${cfg.vehicleDetail ? ` (${cfg.vehicleDetail})` : ""}`;
    })
    .filter(Boolean)
    .join(" | ") || "No especificado";

  const totCobrado = tripsList.reduce((s, t) => s + t.cobrado, 0);
  const totBonif = tripsList.reduce((s, t) => s + t.bonificacion, 0);
  const totExtra = tripsList.reduce((s, t) => s + t.cobroPorReclamo, 0);
  const totNeto = tripsList.reduce((s, t) => s + t.neto, 0);
  const totDebio = tripsList.reduce((s, t) => s + (t.expectedAmount !== null ? t.expectedAmount : t.neto), 0);
  const totRecuperar = tripsList.reduce((s, t) => s + (t.diferencia !== null && t.diferencia > 0 ? t.diferencia : 0), 0);

  // Contar viajes únicos y registros por caseta
  const stationStats = new Map();
  for (const grp of tripGroups) {
    const stationsInGroup = new Set();
    for (const t of grp.trips) {
      const rawNames = [t.estacionEntrada, t.estacionSalida].filter(Boolean);
      const uniqueForRecord = new Set(rawNames.map((n) => String(n).trim()).filter(Boolean));
      for (const name of uniqueForRecord) {
        if (!stationStats.has(name)) {
          stationStats.set(name, { name, uniqueTrips: 0, records: 0, count: 0 });
        }
        stationStats.get(name).records += 1;
        stationStats.get(name).count += 1;
        stationsInGroup.add(name);
      }
    }
    for (const name of stationsInGroup) {
      stationStats.get(name).uniqueTrips += 1;
    }
  }
  const stations = Array.from(stationStats.values());

  const contextsById = new Map();
  const tagCheckById = new Map();
  let totalTagDiscrepancies = 0;

  for (const t of tripsList) {
    contextsById.set(t.idViaje, getTripNeighbors(t, STATE.neighborConfig));
    const regCfg = getRegisteredVehicleForTag(t.tag);
    const regType = regCfg && regCfg.vehicleType ? regCfg.vehicleType : "";
    const regNorm = normalizeVehicleType(regType);
    const currNorm = normalizeVehicleType(t.tipoVehiculo);
    const tagDiscrepancy = Boolean(regNorm && currNorm && regNorm !== currNorm);
    const tagMatches = Boolean(regNorm && currNorm && regNorm === currNorm);
    if (tagDiscrepancy) totalTagDiscrepancies++;
    tagCheckById.set(t.idViaje, {
      regType,
      regDetail: regCfg && regCfg.vehicleDetail ? regCfg.vehicleDetail : "",
      tagDiscrepancy,
      tagMatches
    });
  }

  const summaryRows = tripGroups.map((grp) => {
    const groupHeaderRow = grp.isGrouped
      ? `
        <tr class="group-header-row">
          <td colspan="6">
            <span class="group-badge">VIAJE #${grp.groupNumber}</span>
            <strong>Mismo evento de cruce (${escapeHtml(grp.fechaViaje)})</strong> · ${escapeHtml(grp.estacionLabel)} ·
            <strong>${grp.recordCount} registros agrupados</strong> (reembolsos / abonos / recobros)
          </td>
          <td class="num bold">${formatMoney(grp.cobrado)}</td>
          <td class="num bold">${formatMoney(grp.bonificacion)}</td>
          <td class="num bold">${formatMoney(grp.cobroPorReclamo)}</td>
          <td class="num bold">${formatMoney(grp.neto)}</td>
          <td class="num bold">${grp.expectedAmount !== null ? formatMoney(grp.expectedAmount) : "N/D"}</td>
          <td class="num bold">${grp.diferencia !== null ? formatMoney(grp.diferencia) : "N/D"}</td>
          <td colspan="3" class="mono">Subtotal consolidado del Viaje #${grp.groupNumber}</td>
        </tr>
      `
      : "";

    const memberRows = grp.trips.map((t, idxInGroup) => {
      const folios = t.reclamos.map((c) => `#${c.idAclaracion || "N/D"}`).join(", ") || "Sin folio";
      const estatus = t.reclamos.map((c) => `${c.estado || ""}${c.dictamen ? " / " + c.dictamen : ""}`).join("; ") || "N/D";
      const est = t.estacionEntrada === t.estacionSalida ? t.estacionEntrada : `${t.estacionEntrada} -> ${t.estacionSalida}`;
      const notesCell = t.profecoNotes && t.profecoNotes.length > 0
        ? t.profecoNotes.map((n) => `<div style="margin-bottom:4px;">${n.title ? `<strong>${escapeHtml(n.title)}:</strong> ` : ""}${escapeHtml(n.text)}</div>`).join("")
        : `<span class="muted">—</span>`;

      const ctx = contextsById.get(t.idViaje);
      const tchk = tagCheckById.get(t.idViaje);

      const buildSummaryNeighborLine = (label, item, deltaLabel, isDiff, isClosest, isManual, emptyMsg) => {
        if (!item) {
          return `<div class="ctx-line muted"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(emptyMsg)}</div>`;
        }
        const dateDisplay = getDayKey(item.fechaViaje) === ctx.dayKey
          ? (getTimePart(item.fechaViaje) || item.fechaViaje)
          : item.fechaViaje;
        return `
          <div class="ctx-line">
            <strong>${escapeHtml(label)}:</strong>
            <span class="mono">#${escapeHtml(item.idViaje)}</span>
            (${escapeHtml(dateDisplay)}${deltaLabel ? ` · ${escapeHtml(deltaLabel)}` : ""} · ${escapeHtml(item.tipoVehiculo)})
            ${isClosest ? ` <span class="badge-closest">★ Más próximo</span>` : ""}
            ${isManual ? ` <span class="badge-manual">Manual</span>` : ""}
            ${isDiff ? ` <span class="badge-diff">⚠ DISCREPANCIA</span>` : ""}
          </div>
        `;
      };

      let neighborSummaryHtml = "";
      if (ctx.mode === "nearest_single" && !(ctx.prevTrip && ctx.nextTrip)) {
        const onlyItem = ctx.prevTrip || ctx.nextTrip;
        const isPrev = Boolean(ctx.prevTrip);
        neighborSummaryHtml = buildSummaryNeighborLine(
          "Más próximo",
          onlyItem,
          isPrev ? ctx.prevDeltaLabel : ctx.nextDeltaLabel,
          isPrev ? ctx.prevDiscrepancy : ctx.nextDiscrepancy,
          Boolean(onlyItem),
          isPrev ? ctx.prevIsManual : ctx.nextIsManual,
          "Sin viaje de referencia"
        );
      } else {
        neighborSummaryHtml =
          buildSummaryNeighborLine(
            "Antes",
            ctx.prevTrip,
            ctx.prevDeltaLabel,
            ctx.prevDiscrepancy,
            ctx.closestSide === "prev",
            ctx.prevIsManual,
            "Sin viaje previo en el rango"
          ) +
          buildSummaryNeighborLine(
            "Después",
            ctx.nextTrip,
            ctx.nextDeltaLabel,
            ctx.nextDiscrepancy,
            ctx.closestSide === "next",
            ctx.nextIsManual,
            "Sin viaje posterior en el rango"
          );
      }

      const flags = [];
      if (tchk.tagDiscrepancy) {
        flags.push(`<span class="badge-diff">⚠ VS TAG (${escapeHtml(tchk.regType)})</span>`);
      } else if (tchk.tagMatches) {
        flags.push(`<span class="badge-ok">✓ Igual a TAG</span>`);
      }
      if (ctx.hasDiscrepancy) {
        flags.push(`<span class="badge-diff">⚠ VS REF. VIAJE</span>`);
      }

      const counterCell = grp.isGrouped
        ? `<span class="group-badge">V-${grp.groupNumber}</span><span class="group-sub">Reg. ${idxInGroup + 1}/${grp.recordCount}</span>`
        : `<span class="trip-num-badge">V-${grp.groupNumber}</span>`;

      return `
        <tr class="${grp.isGrouped ? "group-member-row" : ""}">
          <td>${counterCell}</td>
          <td class="mono">${escapeHtml(t.idViaje)}</td>
          <td class="mono">${escapeHtml(folios)}</td>
          <td class="mono">${escapeHtml(t.fechaViaje)}</td>
          <td>${escapeHtml(est)}</td>
          <td>${escapeHtml(t.tipoVehiculo)}${flags.length ? `<div style="margin-top:3px;display:flex;flex-direction:column;gap:2px;">${flags.join("")}</div>` : ""}</td>
          <td class="num">${formatMoney(t.cobrado)}</td>
          <td class="num">${formatMoney(t.bonificacion)}</td>
          <td class="num">${formatMoney(t.cobroPorReclamo)}</td>
          <td class="num">${formatMoney(t.neto)}</td>
          <td class="num">${t.expectedAmount !== null ? formatMoney(t.expectedAmount) : "N/D"}</td>
          <td class="num bold">${t.diferencia !== null ? formatMoney(t.diferencia) : "N/D"}</td>
          <td>${escapeHtml(estatus)}</td>
          <td>${neighborSummaryHtml}</td>
          <td style="white-space:pre-wrap;">${notesCell}</td>
        </tr>
      `;
    }).join("");

    return groupHeaderRow + memberRows;
  }).join("");

  const detailBlocks = tripGroups.map((grp) => {
    const groupBannerHtml = grp.isGrouped
      ? `
        <div class="group-detail-banner">
          <h3>Viaje #${grp.groupNumber} — Cruce del ${escapeHtml(grp.fechaViaje)} (${grp.recordCount} registros agrupados · ${escapeHtml(grp.estacionLabel)})</h3>
          <div class="group-detail-stats">
            <span>Cobrado acumulado: <strong>${formatMoney(grp.cobrado)}</strong></span>
            <span>Bonificaciones: <strong>${formatMoney(grp.bonificacion)}</strong></span>
            <span>Cobros Extra: <strong>${formatMoney(grp.cobroPorReclamo)}</strong></span>
            <span>Neto real del cruce: <strong>${formatMoney(grp.neto)}</strong></span>
            <span>Debió cobrar: <strong>${grp.expectedAmount !== null ? formatMoney(grp.expectedAmount) : "N/D"}</strong></span>
            <span>A recuperar: <strong>${formatMoney(grp.recuperar)}</strong></span>
          </div>
        </div>
      `
      : "";

    const memberSectionsHtml = grp.trips.map((t, idxInGroup) => {
      const est = t.estacionEntrada === t.estacionSalida ? t.estacionEntrada : `${t.estacionEntrada} -> ${t.estacionSalida}`;
      const ctx = contextsById.get(t.idViaje);
      const tchk = tagCheckById.get(t.idViaje);
      const regNorm = normalizeVehicleType(tchk.regType);

      const sectionHeading = grp.isGrouped
        ? `Viaje #${grp.groupNumber} (Registro ${idxInGroup + 1} de ${grp.recordCount}) · ID ${escapeHtml(t.idViaje)} — ${escapeHtml(t.fechaViaje)}`
        : `Viaje #${grp.groupNumber} · ID ${escapeHtml(t.idViaje)} — ${escapeHtml(t.fechaViaje)}`;

      const tagAlertHtml = tchk.tagDiscrepancy
        ? `
          <div class="tag-alert">
            <strong>⚠ DISCREPANCIA CONTRA VEHÍCULO REGISTRADO EN EL TAG:</strong>
            El TAG <span class="mono">${escapeHtml(t.tag || "N/D")}</span> está registrado para <strong>${escapeHtml(tchk.regType)}${tchk.regDetail ? ` (${escapeHtml(tchk.regDetail)})` : ""}</strong>,
            sin embargo TeleVía clasificó y cobró este viaje como <strong>${escapeHtml(t.tipoVehiculo)}</strong>.
          </div>
        `
        : (tchk.tagMatches
          ? `<div class="tag-ok-box">✓ La clasificación de vehículo cobrada (<strong>${escapeHtml(t.tipoVehiculo)}</strong>) coincide con el tipo de vehículo registrado en el TAG (<strong>${escapeHtml(tchk.regType)}</strong>).</div>`
          : "");

      const buildNeighborRow = (label, item, deltaLabel, isDiscrepancy, isClosest, isManual, isCurrent = false) => {
        if (!item) {
          return `
            <tr>
              <td><strong>${escapeHtml(label)}</strong></td>
              <td colspan="6" class="muted">No se encontró registro dentro del criterio (${escapeHtml(ctx.ruleLabel)})</td>
            </tr>
          `;
        }
        const itemEst = item.estacionEntrada === item.estacionSalida
          ? item.estacionEntrada
          : `${item.estacionEntrada} -> ${item.estacionSalida}`;
        const itemNorm = normalizeVehicleType(item.tipoVehiculo);
        const vsTagDiff = Boolean(regNorm && itemNorm && regNorm !== itemNorm);
        const vsTagOk = Boolean(regNorm && itemNorm && regNorm === itemNorm);

        const badges = [];
        if (isCurrent) {
          badges.push(`<span class="badge-neutral">Viaje reportado</span>`);
          if (vsTagDiff) badges.push(`<span class="badge-diff">⚠ DISCREPANCIA VS TAG (${escapeHtml(tchk.regType)})</span>`);
          else if (vsTagOk) badges.push(`<span class="badge-ok">✓ Igual a TAG</span>`);
        } else {
          if (isClosest) badges.push(`<span class="badge-closest">★ Viaje más próximo</span>`);
          if (isManual) badges.push(`<span class="badge-manual">Referencia manual</span>`);
          const currVeh = normalizeVehicleType(t.tipoVehiculo);
          if (isDiscrepancy) {
            badges.push(`<span class="badge-diff">⚠ DISCREPANCIA VS REPORTADO (${escapeHtml(item.tipoVehiculo)} vs ${escapeHtml(t.tipoVehiculo)})</span>`);
          } else if (currVeh && itemNorm) {
            badges.push(`<span class="badge-ok">Coincide con reportado</span>`);
          }
          if (vsTagDiff) badges.push(`<span class="badge-diff">⚠ Distinto a TAG (${escapeHtml(tchk.regType)})</span>`);
          else if (vsTagOk) badges.push(`<span class="badge-ok">✓ Igual a TAG</span>`);
          if (badges.length === 0) badges.push(`<span class="badge-neutral">Sin tipo para comparar</span>`);
        }

        const rowCls = isCurrent
          ? (vsTagDiff ? "row-diff bold" : "row-current")
          : (isDiscrepancy ? "row-diff" : "");

        return `
          <tr class="${rowCls}">
            <td><strong>${escapeHtml(label)}</strong></td>
            <td class="mono">${escapeHtml(item.idViaje)}</td>
            <td class="mono">${escapeHtml(item.fechaViaje)}</td>
            <td class="mono">${isCurrent ? "—" : escapeHtml(deltaLabel || "N/D")}</td>
            <td>${escapeHtml(itemEst || "N/D")}</td>
            <td><strong>${escapeHtml(item.tipoVehiculo)}</strong></td>
            <td><div style="display:flex;flex-wrap:wrap;gap:4px;">${badges.join("")}</div></td>
          </tr>
        `;
      };

      const discrepancyDetails = [];
      if (ctx.prevDiscrepancy && ctx.prevTrip) {
        discrepancyDetails.push(`Viaje anterior #${ctx.prevTrip.idViaje} (${ctx.prevTrip.fechaViaje}, ${ctx.prevDeltaLabel}): ${ctx.prevTrip.tipoVehiculo}`);
      }
      if (ctx.nextDiscrepancy && ctx.nextTrip) {
        discrepancyDetails.push(`Viaje posterior #${ctx.nextTrip.idViaje} (${ctx.nextTrip.fechaViaje}, ${ctx.nextDeltaLabel}): ${ctx.nextTrip.tipoVehiculo}`);
      }

      const discrepancyAlertHtml = ctx.hasDiscrepancy ? `
        <div class="context-alert">
          <strong>⚠ DISCREPANCIA EN TIPO DE VEHÍCULO (${escapeHtml(ctx.ruleLabel)}):</strong>
          El viaje reportado <span class="mono">#${escapeHtml(t.idViaje)}</span> fue cobrado como <strong>${escapeHtml(t.tipoVehiculo)}</strong>, lo cual contradice el tipo de vehículo registrado con el mismo TAG en viajes cercanos (${escapeHtml(discrepancyDetails.join(" | "))}).
        </div>
      ` : "";

      let contextRowsHtml = "";
      if (ctx.mode === "nearest_single" && !(ctx.prevTrip && ctx.nextTrip)) {
        if (ctx.prevTrip) {
          contextRowsHtml =
            buildNeighborRow("Viaje Más Próximo (Anterior)", ctx.prevTrip, ctx.prevDeltaLabel, ctx.prevDiscrepancy, true, ctx.prevIsManual, false) +
            buildNeighborRow("Viaje Reportado (Actual)", t, "", false, false, false, true);
        } else if (ctx.nextTrip) {
          contextRowsHtml =
            buildNeighborRow("Viaje Reportado (Actual)", t, "", false, false, false, true) +
            buildNeighborRow("Viaje Más Próximo (Posterior)", ctx.nextTrip, ctx.nextDeltaLabel, ctx.nextDiscrepancy, true, ctx.nextIsManual, false);
        } else {
          contextRowsHtml =
            buildNeighborRow("Viaje Reportado (Actual)", t, "", false, false, false, true) +
            buildNeighborRow("Viaje Más Próximo", null, "", false, false, false, false);
        }
      } else {
        contextRowsHtml =
          buildNeighborRow("Viaje Anterior", ctx.prevTrip, ctx.prevDeltaLabel, ctx.prevDiscrepancy, ctx.closestSide === "prev", ctx.prevIsManual, false) +
          buildNeighborRow("Viaje Reportado (Actual)", t, "", false, false, false, true) +
          buildNeighborRow("Viaje Posterior", ctx.nextTrip, ctx.nextDeltaLabel, ctx.nextDiscrepancy, ctx.closestSide === "next", ctx.nextIsManual, false);
      }

      const sameDayContextHtml = `
        <h4>Contexto de Viajes de Referencia — Criterio: ${escapeHtml(ctx.ruleLabel)}</h4>
        ${discrepancyAlertHtml}
        <table>
          <thead>
            <tr>
              <th>Posición</th>
              <th>ID Viaje</th>
              <th>Fecha / Hora</th>
              <th>Diferencia de Tiempo</th>
              <th>Estación</th>
              <th>Tipo de Vehículo</th>
              <th>Validación de Vehículo</th>
            </tr>
          </thead>
          <tbody>
            ${contextRowsHtml}
          </tbody>
        </table>
      `;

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
          <h3>${sectionHeading}</h3>
          <div class="grid-info">
            <div><strong>Tag:</strong> ${escapeHtml(t.tag)}</div>
            <div><strong>Vehículo registrado en TAG:</strong> ${escapeHtml(tchk.regType || "N/D")}${tchk.regDetail ? ` (${escapeHtml(tchk.regDetail)})` : ""}</div>
            <div><strong>Vehículo cobrado por TeleVía:</strong> ${escapeHtml(t.tipoVehiculo)}</div>
            <div><strong>Fecha Cobro:</strong> ${escapeHtml(t.fechaCobro || "N/D")}</div>
            <div><strong>Estación:</strong> ${escapeHtml(est)}</div>
            <div><strong>Concesionaria:</strong> ${escapeHtml(t.concesionaria || "N/D")}</div>
          </div>
          ${tagAlertHtml}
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
          ${sameDayContextHtml}
          ${claimsHtml}
          ${notesHtml}
          ${linksHtml}
          ${movsHtml}
        </section>
      `;
    }).join("");

    return groupBannerHtml + memberSectionsHtml;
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

  const groupedNote = groupedCount > 0
    ? ` (${groupedCount} viaje(s) con múltiples registros por abonos/recobros en la misma fecha/hora)`
    : "";

  const bodyHtml = `
    <h1>Reporte Detallado de Reclamación ante PROFECO</h1>
    <div id="profecoMapContainer"></div>

    <div class="header-meta">
      <div><strong>Proveedor:</strong> TeleVía (Operadora de Vías / CONMEX)</div>
      <div><strong>Cuenta TeleVía:</strong> ${escapeHtml(cuentas)}</div>
      <div><strong>Tag(s):</strong> ${escapeHtml(tags)}</div>
      <div><strong>Vehículo registrado en TAG:</strong> ${escapeHtml(registeredTagsSummary)}</div>
      <div><strong>Viajes únicos / Registros:</strong> ${totalUniqueTrips} viaje(s) único(s) · ${totalRecords} registro(s)${escapeHtml(groupedNote)}</div>
      <div><strong>Discrepancias vs TAG:</strong> ${totalTagDiscrepancies} de ${totalRecords} registro(s)</div>
      <div><strong>Criterio de referencia:</strong> ${escapeHtml(globalRuleLabel)}</div>
      <div><strong>Fecha de emisión:</strong> ${escapeHtml(nowStr)}</div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-box"><small>Cobrado Inicial</small><strong>${formatMoney(totCobrado)}</strong></div>
      <div class="kpi-box"><small>Bonificaciones</small><strong>${formatMoney(totBonif)}</strong></div>
      <div class="kpi-box"><small>Cobros Extra</small><strong>${formatMoney(totExtra)}</strong></div>
      <div class="kpi-box"><small>Neto Pagado</small><strong>${formatMoney(totNeto)}</strong></div>
      <div class="kpi-box"><small>Debió Cobrar</small><strong>${formatMoney(totDebio)}</strong></div>
      <div class="kpi-box alert"><small>Monto a Recuperar</small><strong>${formatMoney(totRecuperar)}</strong></div>
    </div>

    <h2>1. Resumen Consolidado de Viajes Reclamados (${totalUniqueTrips} Viajes Únicos · ${totalRecords} Registros)</h2>
    <table class="summary-table">
      <colgroup>
        <col class="col-num-id" />
        <col class="col-id" />
        <col class="col-claim" />
        <col class="col-date" />
        <col class="col-st" />
        <col class="col-veh" />
        <col class="col-money" />
        <col class="col-money" />
        <col class="col-money" />
        <col class="col-money" />
        <col class="col-money" />
        <col class="col-money" />
        <col class="col-status" />
        <col class="col-ref" />
        <col class="col-notes" />
      </colgroup>
      <thead>
        <tr>
          <th>Viaje</th><th>ID Viaje</th><th>No. Reclamo</th><th>Fecha Viaje</th><th>Estación</th><th>Vehículo</th>
          <th class="num">Cobrado</th><th class="num">Bonif.</th><th class="num">Extra</th>
          <th class="num">Neto</th><th class="num">Debió</th><th class="num">Dif.</th>
          <th>Estatus</th><th>Viajes de Ref. (${escapeHtml(globalRuleLabel)})</th><th>Notas / Observaciones</th>
        </tr>
      </thead>
      <tbody>
        ${summaryRows}
        <tr class="summary-footer-row">
          <td colspan="6">TOTAL CONSOLIDADO: ${totalUniqueTrips} Viaje(s) Único(s) (${totalRecords} registro(s))</td>
          <td class="num">${formatMoney(totCobrado)}</td>
          <td class="num">${formatMoney(totBonif)}</td>
          <td class="num">${formatMoney(totExtra)}</td>
          <td class="num">${formatMoney(totNeto)}</td>
          <td class="num">${formatMoney(totDebio)}</td>
          <td class="num">${formatMoney(totRecuperar)}</td>
          <td colspan="3"></td>
        </tr>
      </tbody>
    </table>

    <h2 class="section-break">2. Expediente Detallado por Viaje y Reclamo</h2>
    ${detailBlocks}

    ${eventsHtml}
  `;

  await chrome.storage.local.set({
    televiaProfecoReport: {
      bodyHtml,
      stations,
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
  updateTagVehicleBadge();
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

          const regCfg = getRegisteredVehicleForTag(t.tag);
          const regNorm = regCfg ? normalizeVehicleType(regCfg.vehicleType) : "";
          const currNorm = normalizeVehicleType(t.tipoVehiculo);
          const hasTagDiff = Boolean(regNorm && currNorm && regNorm !== currNorm);
          const mRefs = t.manualRefs || { prevId: "", nextId: "", nearestId: "" };
          const hasManualRef = Boolean(mRefs.prevId || mRefs.nextId || mRefs.nearestId);

          return `
            <tr class="trip-row ${t.reclamos.length ? "has-claim" : ""}" data-id="${escapeHtml(t.idViaje)}">
              <td class="js-chk-cell"><input type="checkbox" class="js-row-chk" data-id="${escapeHtml(t.idViaje)}" ${isChecked ? "checked" : ""} /></td>
              <td class="mono js-arrow">${isOpen ? "▼" : "▶"}</td>
              <td class="mono">
                ${escapeHtml(t.idViaje)}
                ${t.linkedIds.length ? ` <span class="pill pill-cyan">+${t.linkedIds.length}</span>` : ""}
                ${t.profecoNotes.length ? ` <span class="pill pill-green" title="Textos asociados para PROFECO">📝 ${t.profecoNotes.length}</span>` : ""}
                ${hasManualRef ? ` <span class="pill pill-amber" title="Viaje de referencia manual fijado">★ Ref</span>` : ""}
                ${t.minuteMatches.length ? ` <span class="pill pill-amber" title="Coincidencias detectadas en el mismo minuto">⏱ +${t.minuteMatches.length}</span>` : ""}
              </td>
              <td class="mono">${escapeHtml(t.fechaViaje)}</td>
              <td>${escapeHtml(t.tipoVehiculo)}${hasTagDiff ? ` <span class="pill pill-red" title="Distinto al vehículo registrado en el TAG (${escapeHtml(regCfg.vehicleType)})">≠ TAG</span>` : ""}</td>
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

                    <div class="manual-ref-box">
                      <h5>★ Viaje de Referencia / Más Próximo Manual (opcional — anula búsqueda automática para este viaje)</h5>
                      <div class="audit-form-row">
                        <label>Más próximo:</label>
                        <input type="text" list="allTripsDatalist" class="audit-input med js-ref-nearest" value="${escapeHtml(mRefs.nearestId)}" placeholder="ID viaje más próximo" />
                        <label>Antes:</label>
                        <input type="text" list="allTripsDatalist" class="audit-input med js-ref-prev" value="${escapeHtml(mRefs.prevId)}" placeholder="ID viaje anterior" />
                        <label>Después:</label>
                        <input type="text" list="allTripsDatalist" class="audit-input med js-ref-next" value="${escapeHtml(mRefs.nextId)}" placeholder="ID viaje posterior" />
                        <button type="button" class="btn primary sm js-save-refs">Guardar refs</button>
                        ${hasManualRef ? `<button type="button" class="btn danger js-clear-refs">Limpiar</button>` : ""}
                      </div>
                    </div>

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
    const refNearestInput = panel.querySelector(".js-ref-nearest");
    const refPrevInput = panel.querySelector(".js-ref-prev");
    const refNextInput = panel.querySelector(".js-ref-next");
    const saveRefsBtn = panel.querySelector(".js-save-refs");
    const clearRefsBtn = panel.querySelector(".js-clear-refs");

    profecoSingleBtn.addEventListener("click", () => {
      if (tripObj) openProfecoConfigModal([tripObj], false);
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

    if (saveRefsBtn) {
      saveRefsBtn.addEventListener("click", async () => {
        const entry = ensureAuditEntry(tripId);
        entry.manualRefs = {
          nearestId: refNearestInput ? refNearestInput.value.trim() : "",
          prevId: refPrevInput ? refPrevInput.value.trim() : "",
          nextId: refNextInput ? refNextInput.value.trim() : ""
        };
        STATE.openAccordions.add(tripId);
        await Promise.all([saveAudits(), saveUiState()]);
        correlateData();
        renderAll();
      });
    }

    if (clearRefsBtn) {
      clearRefsBtn.addEventListener("click", async () => {
        if (STATE.audits[tripId]) {
          STATE.audits[tripId].manualRefs = { prevId: "", nextId: "", nearestId: "" };
          await saveAudits();
        }
        STATE.openAccordions.add(tripId);
        await saveUiState();
        correlateData();
        renderAll();
      });
    }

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
    "ID Viaje", "Tag", "Vehiculo Registrado TAG", "Fecha Viaje", "Tipo Vehiculo Cobrado", "Estacion Entrada", "Estacion Salida",
    "Cobrado", "Bonificacion", "Cobro Extra / Reclamo", "Neto Pagado",
    "Debio Cobrar", "Diferencia", "IDs Relacionados", "Observaciones PROFECO",
    "ID Aclaracion", "Status Reclamo", "Dictamen", "Texto Reclamo", "Respuesta Televia"
  ];
  const q = String.fromCharCode(34);
  const esc = (v) => q + String(v ?? "").split(q).join(q + q) + q;
  const lines = [headers.map(esc).join(",")];

  for (const t of STATE.mergedTrips) {
    const c = t.reclamos[0] || {};
    const reg = getRegisteredVehicleForTag(t.tag);
    const relStr = t.linkedIds
      .map((l) => `${getRelMeta(l.type).label}: ${l.targetId} ($${parseMoney(l.amount).toFixed(2)})`)
      .join(" | ");
    const notesStr = t.profecoNotes
      .map((n) => `${n.title ? n.title + ": " : ""}${n.text}`)
      .join(" | ");

    lines.push([
      t.idViaje, t.tag, reg ? reg.vehicleType : "", t.fechaViaje, t.tipoVehiculo, t.estacionEntrada, t.estacionSalida,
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
      tagVehicleConfig: STATE.tagVehicleConfig,
      neighborConfig: STATE.neighborConfig,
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
  const tagVehicleBadge = document.getElementById("tagVehicleBadge");
  const neighborRuleBadge = document.getElementById("neighborRuleBadge");
  const searchEl = document.getElementById("searchInput");
  const vehEl = document.getElementById("filterVehicle");
  const statEl = document.getElementById("filterClaimStatus");

  const profecoModal = document.getElementById("profecoConfigModal");
  const btnCloseProfecoModal = document.getElementById("btnCloseProfecoModal");
  const btnCancelProfecoModal = document.getElementById("btnCancelProfecoModal");
  const btnSaveOnlyProfecoModal = document.getElementById("btnSaveOnlyProfecoModal");
  const btnConfirmProfecoModal = document.getElementById("btnConfirmProfecoModal");
  const modeSel = document.getElementById("profecoNeighborMode");

  const infoModal = document.getElementById("infoModal");
  const btnCloseInfoModal = document.getElementById("btnCloseInfoModal");
  const btnOkInfoModal = document.getElementById("btnOkInfoModal");

  if (btnSync) btnSync.addEventListener("click", syncAllData);
  if (btnCsv) btnCsv.addEventListener("click", exportCsv);
  if (btnJson) btnJson.addEventListener("click", exportJson);

  if (btnProfeco) {
    btnProfeco.addEventListener("click", () => {
      const selected = STATE.mergedTrips.filter((t) => STATE.selectedTrips.has(t.idViaje));
      openProfecoConfigModal(selected, false);
    });
  }

  if (tagVehicleBadge) {
    tagVehicleBadge.addEventListener("click", () => {
      openProfecoConfigModal(STATE.mergedTrips, true);
    });
  }
  if (neighborRuleBadge) {
    neighborRuleBadge.addEventListener("click", () => {
      openProfecoConfigModal(STATE.mergedTrips, true);
    });
  }
  if (modeSel) {
    modeSel.addEventListener("change", syncNeighborModalVisibility);
  }

  if (btnCloseProfecoModal) btnCloseProfecoModal.addEventListener("click", closeProfecoConfigModal);
  if (btnCancelProfecoModal) btnCancelProfecoModal.addEventListener("click", closeProfecoConfigModal);
  if (btnSaveOnlyProfecoModal) {
    btnSaveOnlyProfecoModal.addEventListener("click", async () => {
      await submitProfecoConfigModal(false);
      renderAll();
    });
  }
  if (btnConfirmProfecoModal) {
    btnConfirmProfecoModal.addEventListener("click", async () => {
      await submitProfecoConfigModal(true);
      renderAll();
    });
  }
  if (profecoModal) {
    profecoModal.addEventListener("click", (e) => {
      if (e.target === profecoModal) closeProfecoConfigModal();
    });
  }

  if (btnCloseInfoModal) btnCloseInfoModal.addEventListener("click", closeInfoModal);
  if (btnOkInfoModal) btnOkInfoModal.addEventListener("click", closeInfoModal);
  if (infoModal) {
    infoModal.addEventListener("click", (e) => {
      if (e.target === infoModal) closeInfoModal();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeProfecoConfigModal();
      closeInfoModal();
    }
  });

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

  const stored = await chrome.storage.local.get([
    "televiaCache",
    "televiaAudits",
    "televiaUiState",
    "televiaTagConfig",
    "televiaNeighborConfig"
  ]);

  if (stored && stored.televiaAudits) {
    STATE.audits = stored.televiaAudits;
  }

  if (stored && stored.televiaTagConfig) {
    STATE.tagVehicleConfig = stored.televiaTagConfig;
  }

  if (stored && stored.televiaNeighborConfig) {
    const nc = stored.televiaNeighborConfig;
    STATE.neighborConfig = {
      mode: nc.mode || "same_day",
      value: Number.isFinite(Number(nc.value)) && Number(nc.value) >= 1 ? Number(nc.value) : 24,
      unit: nc.unit || "hours"
    };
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

  updateTagVehicleBadge();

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
