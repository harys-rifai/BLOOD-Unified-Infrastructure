(function () {
  "use strict";

  const defaultApiBase = window.location.protocol === "file:"
    ? "http://127.0.0.1:8080/api/v1"
    : window.location.port === "8080"
      ? `${window.location.origin}/api/v1`
      : `${window.location.protocol}//${window.location.hostname || "127.0.0.1"}:8080/api/v1`;
  const apiBase = (document.body.dataset.apiBase || defaultApiBase).replace(/\/$/, "");
  const state = {
    view: "Overview",
    page: 1,
    pageSize: 5,
    query: "",
    status: "all",
    range: "Last 24 hours",
    hosts: [],
    databases: [],
    alerts: [],
    metrics: [],
    loaded: { hosts: false, databases: false, alerts: false },
    errors: {},
    lastUpdated: null
  };
  const $ = (selector) => document.querySelector(selector);
  let refreshTimer;
  let metricTimer;
  let toastTimer;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  async function getJson(path) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${apiBase}${path}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
      try {
        return await response.json();
      } catch (_) {
        throw new Error("API returned an invalid JSON response");
      }
    } catch (error) {
      if (error.name === "AbortError") throw new Error("API request timed out");
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function expectArray(data, label) {
    if (!Array.isArray(data)) throw new Error(`${label} API returned an unexpected response`);
    return data;
  }

  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.remove("visible"), 2800);
  }

  function displayDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function normalizedStatus(value) {
    const status = String(value || "unknown").toLowerCase();
    return ["healthy", "warning", "critical", "offline", "paused", "pending", "unsupported", "unknown"].includes(status)
      ? status
      : "unknown";
  }

  function setApiStatus() {
    const failed = Object.keys(state.errors);
    const badge = $("#api-status");
    const loadedCount = Object.values(state.loaded).filter(Boolean).length;
    if (loadedCount === 0 && failed.length) {
      badge.dataset.state = "error";
      badge.textContent = "API UNAVAILABLE";
    } else if (failed.length) {
      badge.dataset.state = "error";
      badge.textContent = "API PARTIAL";
    } else {
      badge.dataset.state = "ok";
      badge.textContent = "LIVE API";
    }

    const feedback = $("#api-feedback");
    if (!failed.length) {
      feedback.classList.add("hidden");
      feedback.textContent = "";
      feedback.classList.remove("error");
      return;
    }
    feedback.classList.remove("hidden");
    feedback.classList.add("error");
    feedback.textContent = `Some live data could not be loaded: ${failed.map((key) => `${key} (${state.errors[key]})`).join("; ")}. Displayed values may be stale.`;
  }

  async function refreshResources() {
    const requests = await Promise.allSettled([
      getJson("/hosts"),
      getJson("/database/resources"),
      getJson("/alerts")
    ]);
    const keys = ["hosts", "databases", "alerts"];
    const setters = [
      (value) => { state.hosts = expectArray(value, "Hosts"); },
      (value) => { state.databases = expectArray(value, "Database resources"); },
      (value) => { state.alerts = expectArray(value, "Alerts"); }
    ];
    const metricError = state.errors.metrics;
    state.errors = metricError ? { metrics: metricError } : {};
    requests.forEach((result, index) => {
      const key = keys[index];
      if (result.status === "fulfilled") {
        try {
          setters[index](result.value);
          state.loaded[key] = true;
        } catch (error) {
          state.errors[key] = error.message;
        }
      } else {
        state.errors[key] = result.reason.message || "Request failed";
      }
    });
    state.lastUpdated = new Date();
    setApiStatus();
    updateNavigationCounts();
    renderStats();
    renderHealth();
    renderTable();
    $("#last-update").textContent = `UPDATED ${state.lastUpdated.toLocaleTimeString()}`;
  }

  function rangeSettings() {
    if (state.range === "Last 7 days") return { duration: 7 * 24, bucket: "6h" };
    if (state.range === "Last 30 days") return { duration: 30 * 24, bucket: "1d" };
    return { duration: 24, bucket: "1h" };
  }

  async function refreshMetrics() {
    const candidates = state.hosts.slice(0, 5).filter((host) => host && host.id != null);
    $("#metric-scope").textContent = `UP TO ${candidates.length} HOSTS`;
    if (!candidates.length) {
      state.metrics = [];
      renderChart();
      renderStats();
      return;
    }
    const range = rangeSettings();
    const to = new Date();
    const from = new Date(to.getTime() - range.duration * 60 * 60 * 1000);
    const requests = await Promise.allSettled(candidates.map((host) => {
      const query = new URLSearchParams({
        from: from.toISOString(),
        to: to.toISOString(),
        bucket: range.bucket
      });
      return getJson(`/hosts/${encodeURIComponent(host.id)}/metrics?${query}`);
    }));
    const groups = new Map();
    let failed = 0;
    requests.forEach((result) => {
      if (result.status === "rejected") {
        failed += 1;
        return;
      }
      if (!Array.isArray(result.value)) {
        failed += 1;
        return;
      }
      result.value.forEach((point) => {
        if (!point || point.bucket == null) return;
        const key = String(point.bucket);
        if (!groups.has(key)) groups.set(key, { bucket: key, cpu: [], memory: [] });
        const group = groups.get(key);
        if (point.cpu_avg != null && Number.isFinite(Number(point.cpu_avg))) group.cpu.push(Number(point.cpu_avg));
        if (point.ram_avg_pct != null && Number.isFinite(Number(point.ram_avg_pct))) group.memory.push(Number(point.ram_avg_pct));
      });
    });
    state.metrics = Array.from(groups.values()).sort((a, b) => new Date(a.bucket) - new Date(b.bucket)).map((point) => ({
      bucket: point.bucket,
      cpu: point.cpu.length ? point.cpu.reduce((sum, value) => sum + value, 0) / point.cpu.length : null,
      memory: point.memory.length ? point.memory.reduce((sum, value) => sum + value, 0) / point.memory.length : null
    }));
    if (failed) state.errors.metrics = `${failed} host metric request(s) failed`;
    else delete state.errors.metrics;
    setApiStatus();
    renderChart();
    renderStats();
  }

  function statCard(title, value, unit, detail, icon) {
    return `<article class="stat-card">
      <div class="stat-card-top"><span>${escapeHtml(title)}</span><span class="stat-icon"><svg><use href="#${icon}"/></svg></span></div>
      <div class="stat-value-row"><span class="stat-value">${escapeHtml(value)}</span>${unit ? `<span class="stat-unit">${escapeHtml(unit)}</span>` : ""}</div>
      <span class="stat-detail">${escapeHtml(detail)}</span>
    </article>`;
  }

  function renderStats() {
    const onlineHosts = state.hosts.filter((host) => normalizedStatus(host.status) !== "offline").length;
    const healthyDatabases = state.databases.filter((database) => normalizedStatus(database.status) === "healthy").length;
    const openAlerts = state.alerts.filter((alert) => !alert.closed_at).length;
    const cpuValues = state.metrics.map((point) => point.cpu).filter((value) => value != null);
    const averageCpu = cpuValues.length ? (cpuValues.reduce((sum, value) => sum + value, 0) / cpuValues.length).toFixed(1) : "—";
    const cards = [
      statCard("Monitored hosts", state.loaded.hosts ? state.hosts.length : "—", "", state.loaded.hosts ? `${onlineHosts} online · ${state.hosts.length - onlineHosts} offline` : "Host inventory unavailable", "i-server"),
      statCard("Healthy databases", state.loaded.databases ? healthyDatabases : "—", state.loaded.databases ? ` / ${state.databases.length}` : "", state.loaded.databases ? "Connected and reporting healthy" : "Database inventory unavailable", "i-database"),
      statCard("Active alerts", state.loaded.alerts ? openAlerts : "—", "", state.loaded.alerts ? "Open alerts from monitoring API" : "Alert feed unavailable", "i-bell"),
      statCard("Average CPU", averageCpu, averageCpu === "—" ? "" : "%", cpuValues.length ? `Average of ${cpuValues.length} host buckets` : "No host metric samples available", "i-pulse")
    ];
    $("#stat-grid").innerHTML = cards.join("");
  }

  function renderHealth() {
    const resources = state.hosts.concat(state.databases);
    const categories = [
      { key: "healthy", label: "Healthy", className: "key-healthy" },
      { key: "warning", label: "Warning", className: "key-warning" },
      { key: "critical", label: "Critical", className: "key-critical" },
      { key: "other", label: "Other", className: "key-other" }
    ];
    const counts = { healthy: 0, warning: 0, critical: 0, other: 0 };
    resources.forEach((resource) => {
      const status = normalizedStatus(resource.status);
      counts[Object.prototype.hasOwnProperty.call(counts, status) ? status : "other"] += 1;
    });
    const total = resources.length;
    $("#health-total").textContent = total || "—";
    if (!total) {
      $("#health-donut").style.background = "conic-gradient(#34353b 0 100%)";
      $("#health-legend").innerHTML = `<div class="chart-empty">${state.errors.hosts || state.errors.databases ? "Waiting for API data" : "No resources reported"}</div>`;
      return;
    }
    let progress = 0;
    const colors = { healthy: "var(--green)", warning: "var(--amber)", critical: "var(--red)", other: "#85868e" };
    const stops = categories.map(({ key }) => {
      const start = progress;
      progress += counts[key] / total * 100;
      return `${colors[key]} ${start}% ${progress}%`;
    });
    $("#health-donut").style.background = `conic-gradient(${stops.join(", ")})`;
    $("#health-legend").innerHTML = categories.filter(({ key }) => counts[key]).map(({ key, label, className }) => {
      const percent = Math.round(counts[key] / total * 100);
      return `<div><span class="health-key"><i class="${className}"></i>${label}</span><strong>${counts[key]} <small>${percent}%</small></strong></div>`;
    }).join("");
  }

  function chartLine(points, key, width, top, bottom) {
    const valid = points.map((point, index) => ({ index, value: point[key] })).filter((point) => point.value != null);
    if (valid.length < 2) return "";
    const plotHeight = bottom - top;
    return valid.map(({ index, value }, pointIndex) => {
      const x = 40 + index * (636 / Math.max(1, points.length - 1));
      const y = bottom - Math.max(0, Math.min(100, value)) / 100 * plotHeight;
      return `${pointIndex ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }).join(" ");
  }

  function renderChart() {
    const chart = $("#health-chart");
    const points = state.metrics;
    if (points.length < 2 || (!points.some((point) => point.cpu != null) && !points.some((point) => point.memory != null))) {
      const reason = state.errors.metrics || state.errors.hosts ? "Host metrics are unavailable from the API." : "No metric samples are available for this time range.";
      chart.innerHTML = `<div class="chart-empty">${reason}</div>`;
      return;
    }
    const width = 680;
    const top = 8;
    const bottom = 145;
    const pathCpu = chartLine(points, "cpu", width, top, bottom);
    const pathMemory = chartLine(points, "memory", width, top, bottom);
    const yLabels = [100, 75, 50, 25, 0].map((value) => {
      const y = bottom - value / 100 * (bottom - top);
      return `<line class="chart-gridline" x1="40" y1="${y}" x2="676" y2="${y}"/><text class="chart-axis-label" x="0" y="${y + 3}">${value}%</text>`;
    }).join("");
    const labelIndexes = [0, Math.floor((points.length - 1) / 3), Math.floor((points.length - 1) * 2 / 3), points.length - 1];
    const xLabels = Array.from(new Set(labelIndexes)).map((index) => {
      const x = 40 + index * (636 / Math.max(1, points.length - 1));
      return `<text class="chart-axis-label" x="${x}" y="164" text-anchor="middle">${escapeHtml(new Date(points[index].bucket).toLocaleString([], { month: "short", day: "numeric", hour: "numeric" }))}</text>`;
    }).join("");
    const cpuArea = pathCpu ? `<path class="chart-area-cpu" d="${pathCpu} L676 ${bottom} L40 ${bottom} Z"/>` : "";
    const memoryArea = pathMemory ? `<path class="chart-area-memory" d="${pathMemory} L676 ${bottom} L40 ${bottom} Z"/>` : "";
    chart.innerHTML = `<svg viewBox="0 0 ${width} 175" role="img" aria-label="CPU and memory utilization over ${escapeHtml(state.range.toLowerCase())}">
      <defs>
        <linearGradient id="cpu-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#ef5256" stop-opacity=".18"/><stop offset="100%" stop-color="#ef5256" stop-opacity="0"/></linearGradient>
        <linearGradient id="memory-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#8988eb" stop-opacity=".11"/><stop offset="100%" stop-color="#8988eb" stop-opacity="0"/></linearGradient>
      </defs>
      ${yLabels}${memoryArea}${cpuArea}
      ${pathMemory ? `<path class="chart-line-memory" d="${pathMemory}"/>` : ""}
      ${pathCpu ? `<path class="chart-line-cpu" d="${pathCpu}"/>` : ""}
      ${xLabels}
    </svg>`;
    $("#metric-scope").textContent = `UP TO ${Math.min(state.hosts.length, 5)} HOSTS`;
  }

  function formatMode(mode) {
    return String(mode || "—").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function hostRows(list) {
    return list.map((host) => {
      const name = host.hostname || `Host ${host.id}`;
      return `<tr>
        <td><span class="resource-name"><span class="resource-symbol"><svg><use href="#i-server"/></svg></span><span>${escapeHtml(name)}<small>${escapeHtml(host.os_name || "Operating system not reported")}</small></span></span></td>
        <td>${escapeHtml(host.os_name || "—")}</td>
        <td><span class="status status-${normalizedStatus(host.status)}">${escapeHtml(formatMode(host.status))}</span></td>
        <td>${escapeHtml(displayDate(host.last_seen_at))}</td>
        <td><button class="row-action" type="button" aria-label="Options for ${escapeHtml(name)}">•••</button></td>
      </tr>`;
    }).join("");
  }

  function databaseRows(list) {
    return list.map((database) => {
      const name = database.display_name || `Database ${database.id}`;
      return `<tr>
        <td><span class="resource-name"><span class="resource-symbol"><svg><use href="#i-database"/></svg></span><span>${escapeHtml(name)}<small>${escapeHtml(database.provider || "Provider not specified")}</small></span></span></td>
        <td><span class="engine-badge">${escapeHtml(database.engine_type || "—")}</span></td>
        <td>${escapeHtml(formatMode(database.deployment_mode))}</td>
        <td>${escapeHtml(database.provider || "—")}</td>
        <td><span class="status status-${normalizedStatus(database.status)}">${escapeHtml(formatMode(database.status))}</span></td>
        <td><button class="row-action" type="button" aria-label="Options for ${escapeHtml(name)}">•••</button></td>
      </tr>`;
    }).join("");
  }

  function alertRows(list) {
    return list.map((alert) => {
      const isOpen = !alert.closed_at;
      const ruleName = alert.rule_name || `Alert #${alert.event_id}`;
      return `<tr>
        <td><span class="resource-name"><span class="resource-symbol"><svg><use href="#i-bell"/></svg></span><span>${escapeHtml(ruleName)}<small>${escapeHtml(`${alert.resource_kind || "resource"} · ${alert.resource_id}`)}</small></span></span></td>
        <td>${escapeHtml(formatMode(alert.resource_kind))} #${escapeHtml(alert.resource_id)}</td>
        <td><span class="status status-${isOpen ? "open" : "closed"}">${isOpen ? "Open" : "Closed"}</span></td>
        <td>${escapeHtml(displayDate(alert.opened_at))}</td>
        <td><button class="row-action" type="button" aria-label="Options for ${escapeHtml(ruleName)}">•••</button></td>
      </tr>`;
    }).join("");
  }

  function filterOptions() {
    const select = $("#status-filter");
    if (state.view === "Alerts") {
      select.innerHTML = '<option value="all">All alert states</option><option value="open">Open</option><option value="closed">Closed</option>';
    } else {
      select.innerHTML = '<option value="all">All statuses</option><option value="healthy">Healthy</option><option value="warning">Warning</option><option value="critical">Critical</option><option value="offline">Offline</option><option value="paused">Paused</option><option value="pending">Pending</option><option value="unsupported">Unsupported</option><option value="unknown">Unknown</option>';
    }
    select.value = state.status;
  }

  function renderTable() {
    const isDatabase = state.view === "Databases";
    const isAlerts = state.view === "Alerts";
    const collection = isAlerts ? state.alerts : isDatabase ? state.databases : state.hosts;
    const errorKey = isAlerts ? "alerts" : isDatabase ? "databases" : "hosts";
    const query = state.query.trim().toLowerCase();
    const filtered = collection.filter((item) => {
      const searchText = Object.values(item).join(" ").toLowerCase();
      const status = isAlerts ? (item.closed_at ? "closed" : "open") : normalizedStatus(item.status);
      return (!query || searchText.includes(query)) && (state.status === "all" || status === state.status);
    });
    const pageCount = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, pageCount);
    const start = (state.page - 1) * state.pageSize;
    const pageRows = filtered.slice(start, start + state.pageSize);
    const noun = isAlerts ? "alerts" : isDatabase ? "databases" : "hosts";

    $("#resource-title").textContent = isAlerts ? "Open alerts" : isDatabase ? "Monitored databases" : "Monitored hosts";
    $("#resource-subtitle").textContent = isAlerts ? "Events reported by the monitoring API" : isDatabase ? "Database inventory and current status" : "Host inventory and last-seen status";
    $("#resource-search").placeholder = `Search ${noun}...`;
    $("#resource-search").setAttribute("aria-label", `Search ${noun}`);
    $("#resource-head").innerHTML = isAlerts
      ? "<tr><th>ALERT</th><th>RESOURCE</th><th>STATE</th><th>OPENED AT</th><th></th></tr>"
      : isDatabase
        ? "<tr><th>DATABASE</th><th>ENGINE</th><th>DEPLOYMENT MODE</th><th>PROVIDER</th><th>STATUS</th><th></th></tr>"
        : "<tr><th>HOST</th><th>OPERATING SYSTEM</th><th>STATUS</th><th>LAST SEEN</th><th></th></tr>";
    const rows = pageRows.length
      ? (isAlerts ? alertRows(pageRows) : isDatabase ? databaseRows(pageRows) : hostRows(pageRows))
      : `<tr><td class="empty-row" colspan="${isAlerts || !isDatabase ? 5 : 6}">${collection.length === 0 && state.errors[errorKey] ? `Could not load ${noun}: ${escapeHtml(state.errors[errorKey])}` : `No ${noun} match your filters.`}</td></tr>`;
    $("#resource-body").innerHTML = rows;

    $("#pagination-summary").textContent = filtered.length
      ? `Showing ${start + 1}–${Math.min(start + state.pageSize, filtered.length)} of ${filtered.length} ${noun}`
      : `Showing 0 of 0 ${noun}`;
    $("#page-prev").disabled = state.page <= 1;
    $("#page-next").disabled = state.page >= pageCount;
    const firstPage = Math.max(1, Math.min(state.page - 1, pageCount - 2));
    const buttons = [];
    for (let page = firstPage; page <= Math.min(pageCount, firstPage + 2); page += 1) {
      buttons.push(`<button type="button" class="page-number ${page === state.page ? "active" : ""}" data-page="${page}" aria-label="Page ${page}" ${page === state.page ? 'aria-current="page"' : ""}>${page}</button>`);
    }
    $("#page-buttons").innerHTML = buttons.join("");
    $("#view-all").classList.toggle("hidden", state.view !== "Overview");
  }

  function updateNavigationCounts() {
    const hostCount = document.querySelector('[data-view="Hosts"] .nav-count');
    const databaseCount = document.querySelector('[data-view="Databases"] .nav-count');
    const alertCount = document.querySelector('[data-view="Alerts"] .alert-count');
    hostCount.textContent = String(state.hosts.length);
    databaseCount.textContent = String(state.databases.length).padStart(2, "0");
    alertCount.textContent = String(state.alerts.filter((alert) => !alert.closed_at).length);
  }

  function renderView() {
    const copy = {
      Overview: ["MONITORING / LIVE OVERVIEW", "Good morning", "A live view of hosts, databases, and alerts from your monitoring API."],
      Hosts: ["MONITORING / HOSTS", "Host fleet", "Monitor the inventory and last-seen status reported by your agents."],
      Databases: ["MONITORING / DATABASES", "Database resources", "Review database engines, deployment modes, providers, and status."],
      Alerts: ["MONITORING / ALERTS", "Alert history", "Review alert events reported by your monitoring API."],
      Settings: ["WORKSPACE / PREFERENCES", "Workspace settings", "Settings are not available from the current API."]
    }[state.view];
    $("#breadcrumb-current").textContent = state.view;
    $("#page-kicker").textContent = copy[0];
    $("#page-title").innerHTML = `${escapeHtml(copy[1])}${state.view === "Overview" ? ' <span class="wave">✳</span>' : ""}`;
    $("#page-description").textContent = copy[2];
    $(".content-grid").classList.toggle("hidden", state.view !== "Overview");
    $(".resource-panel").classList.toggle("hidden", state.view === "Settings");
    $("#stat-grid").classList.toggle("hidden", state.view === "Settings");
    $("#range-button").classList.toggle("hidden", state.view !== "Overview");
    $("#resource-search").value = state.query;
    filterOptions();
    renderStats();
    renderHealth();
    renderChart();
    renderTable();
  }

  function updateClock() {
    $("#current-time").textContent = new Intl.DateTimeFormat("en", {
      timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date()) + " WIB";
  }

  async function openDashboard() {
    $("#login-screen").classList.add("hidden");
    $("#dashboard").classList.remove("hidden");
    renderView();
    updateClock();
    await refreshResources();
    await refreshMetrics();
    window.clearInterval(refreshTimer);
    window.clearInterval(metricTimer);
    refreshTimer = window.setInterval(refreshResources, 15000);
    metricTimer = window.setInterval(refreshMetrics, 60000);
  }

  $("#login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!$("#login-form").reportValidity()) return;
    openDashboard();
  });
  $("#demo-button").addEventListener("click", openDashboard);
  $("#logout-button").addEventListener("click", () => {
    window.clearInterval(refreshTimer);
    window.clearInterval(metricTimer);
    $("#dashboard").classList.add("hidden");
    $("#login-screen").classList.remove("hidden");
    $("#login-password").value = "";
    $("#login-message").textContent = "";
  });
  $("#forgot-link").addEventListener("click", (event) => {
    event.preventDefault();
    $("#login-message").textContent = "Password recovery is unavailable until authentication is implemented.";
  });
  document.querySelectorAll(".nav-item").forEach((item) => {
    item.addEventListener("click", () => {
      state.view = item.dataset.view;
      state.page = 1;
      state.query = "";
      state.status = "all";
      renderView();
    });
  });
  $("#resource-search").addEventListener("input", (event) => {
    state.query = event.target.value;
    state.page = 1;
    renderTable();
  });
  $("#status-filter").addEventListener("change", (event) => {
    state.status = event.target.value;
    state.page = 1;
    renderTable();
  });
  $("#page-prev").addEventListener("click", () => {
    state.page -= 1;
    renderTable();
  });
  $("#page-next").addEventListener("click", () => {
    state.page += 1;
    renderTable();
  });
  $("#page-buttons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-page]");
    if (!button) return;
    state.page = Number(button.dataset.page);
    renderTable();
  });
  $("#range-button").addEventListener("click", async () => {
    const ranges = ["Last 24 hours", "Last 7 days", "Last 30 days"];
    state.range = ranges[(ranges.indexOf(state.range) + 1) % ranges.length];
    $("#range-button").innerHTML = `${state.range} <svg><use href="#i-chevron"/></svg>`;
    await refreshMetrics();
  });
  $("#add-target").addEventListener("click", () => toast("Resource creation UI is not connected yet."));
  $("#view-all").addEventListener("click", () => {
    state.view = "Hosts";
    state.page = 1;
    renderView();
  });
  $(".notification-button").addEventListener("click", () => {
    state.view = "Alerts";
    state.page = 1;
    renderView();
  });
  $("#resource-body").addEventListener("click", (event) => {
    if (event.target.closest(".row-action")) toast("Resource details are not available from the current API.");
  });
  window.setInterval(updateClock, 60000);
})();
