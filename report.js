function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = String(s ?? "");
  return div.innerHTML
    .split(String.fromCharCode(34))
    .join(String.fromCharCode(38, 35, 51, 52, 59));
}

function renderInvolvedStations(stations) {
  const container = document.getElementById("profecoMapContainer");
  if (!container || !Array.isArray(stations) || stations.length === 0) return;

  const sorted = [...stations].sort((a, b) => {
    const aTrips = a.uniqueTrips !== undefined ? a.uniqueTrips : (a.count || 0);
    const bTrips = b.uniqueTrips !== undefined ? b.uniqueTrips : (b.count || 0);
    if (bTrips !== aTrips) return bTrips - aTrips;
    return (b.count || 0) - (a.count || 0);
  });

  const rowsHtml = sorted.map((st, idx) => {
    const uniqueTrips = st.uniqueTrips !== undefined ? st.uniqueTrips : st.count;
    const records = st.records !== undefined ? st.records : st.count;
    return `
      <tr>
        <td style="width:45px;text-align:center;">${idx + 1}</td>
        <td><strong>${escapeHtml(st.name)}</strong></td>
        <td class="num">${uniqueTrips}</td>
        <td class="num">${records}</td>
      </tr>
    `;
  }).join("");

  container.innerHTML = `
    <section class="map-section">
      <h2>Casetas / Plazas Involucradas en el Reporte</h2>
      <table>
        <thead>
          <tr>
            <th style="width:45px;text-align:center;">#</th>
            <th>Plaza / Caseta</th>
            <th class="num">Viajes Únicos</th>
            <th class="num">Registros Reportados</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </section>
  `;
}

document.addEventListener("DOMContentLoaded", async () => {
  const root = document.getElementById("reportRoot");
  const btnPrint = document.getElementById("btnPrint");
  const btnDownloadHtml = document.getElementById("btnDownloadHtml");

  const stored = await chrome.storage.local.get("televiaProfecoReport");
  const report = stored && stored.televiaProfecoReport;

  if (!report || !report.bodyHtml) {
    root.innerHTML = '<p class="muted">No hay un reporte generado. Regresa al panel y selecciona los viajes para generar el reporte PROFECO.</p>';
    return;
  }

  root.innerHTML = report.bodyHtml;

  if (Array.isArray(report.stations) && report.stations.length > 0) {
    renderInvolvedStations(report.stations);
  }

  if (btnPrint) {
    btnPrint.addEventListener("click", () => {
      window.print();
    });
  }

  if (btnDownloadHtml) {
    btnDownloadHtml.addEventListener("click", () => {
      const styleEl = document.querySelector("style");
      const styles = styleEl ? styleEl.textContent : "";
      const standaloneHtml = [
        "<!DOCTYPE html>",
        '<html lang="es">',
        "<head>",
        '  <meta charset="UTF-8" />',
        "  <title>Reporte de Reclamación PROFECO - TeleVía</title>",
        "  <style>" + styles + "</style>",
        "</head>",
        "<body>",
        root.innerHTML,
        "</body>",
        "</html>"
      ].join("\n");

      const blob = new Blob([standaloneHtml], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = report.filename || "reporte_profeco_televia.html";
      a.click();
      URL.revokeObjectURL(url);
    });
  }
});
