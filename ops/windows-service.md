const API = "http://127.0.0.1:8080/api/v1";

async function fetchJson(path) {
  const res = await fetch(API + path);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

async function loadHosts() {
  try {
    const hosts = await fetchJson("/hosts");
    document.getElementById("hostsTable").innerHTML = renderTable(
      ["Hostname", "OS", "Last Seen", "Status"],
      hosts.map(h => [h.hostname, h.os_name || "-", h.last_seen_at || "-", h.status || "unknown"])
    );
    document.getElementById("kpiHosts").textContent = hosts.length;
    const cpuVals = hosts.map(h => 0);
    document.getElementById("kpiCpu").textContent = (cpuVals.reduce((a,b)=>a+b,0)/Math.max(1,cpuVals.length)).toFixed(1);
  } catch (e) {
    document.getElementById("hostsTable").innerHTML = `<p class="muted">Stale / error: ${e.message}</p>`;
  }
}

async function loadDatabases() {
  try {
    const mode = document.getElementById("filterMode").value;
    const path = mode ? `/database/resources?deployment_mode=${encodeURIComponent(mode)}` : "/database/resources";
    const dbs = await fetchJson(path);
    document.getElementById("databasesTable").innerHTML = renderTable(
      ["Name", "Engine", "Mode", "Provider", "Status"],
      dbs.map(d => [d.display_name, d.engine_type, d.deployment_mode, d.provider || "-", d.status || "unknown"])
    );
    const healthy = dbs.filter(d => d.status === "healthy").length;
    document.getElementById("kpiDbs").textContent = healthy;
  } catch (e) {
    document.getElementById("databasesTable").innerHTML = `<p class="muted">Stale / error: ${e.message}</p>`;
  }
}

async function loadAlerts() {
  try {
    const alerts = await fetchJson("/alerts?state=open");
    document.getElementById("alertsList").innerHTML = renderTable(
      ["ID", "Resource", "Opened", "Peak"],
      alerts.map(a => [a.event_id, `${a.resource_kind}:${a.resource_id}`, a.opened_at, a.peak_value || "-"])
    );
    document.getElementById("alertsDetail").innerHTML = renderTable(
      ["ID", "Resource", "Opened", "Closed"],
      alerts.map(a => [a.event_id, `${a.resource_kind}:${a.resource_id}`, a.opened_at, a.closed_at || "open"])
    );
    document.getElementById("kpiAlerts").textContent = alerts.length;
  } catch (e) {
    document.getElementById("alertsList").innerHTML = `<p class="muted">Stale / error: ${e.message}</p>`;
    document.getElementById("alertsDetail").innerHTML = `<p class="muted">Stale / error: ${e.message}</p>`;
  }
}

function renderTable(headers, rows) {
  if (!rows.length) return "<p class=\"muted\">Empty</p>";
  return `<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

async function tick() {
  await Promise.all([loadHosts(), loadDatabases(), loadAlerts()]);
  document.getElementById("lastUpdate").textContent = "Updated " + new Date().toLocaleTimeString();
}

tick();
setInterval(tick, 10000);

document.getElementById("filterMode").addEventListener("change", loadDatabases);
document.getElementById("addDatabase").addEventListener("click", () => {
  window.location.href = "#add-database";
});
