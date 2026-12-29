document.addEventListener("DOMContentLoaded", async () => {
  const root = document.getElementById("reportRoot");
  const btnPrint = document.getElementById("btnPrint");
  const btnDownloadHtml = document.getElementById("btnDownloadHtml");

  const stored = await chrome.storage.local.get("televiaProfecoReport");
  const report = stored && stored.televiaProfecoReport;

  if (!report || !report.bodyHtml) {
    root.innerHTML = "<p class=\"muted\">No hay un reporte generado. Regresa al panel y selecciona los viajes para generar el reporte PROFECO.</p>";
    return;
  }

  root.innerHTML = report.bodyHtml;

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
        "<html lang=\"es\">",
        "<head>",
        "  <meta charset=\"UTF-8\" />",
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