(function () {
  "use strict";

  const defaultApi = window.location.protocol === "file:"
    ? "http://127.0.0.1:8080/api/v1"
    : window.location.port === "8080"
      ? `${window.location.origin}/api/v1`
      : `${window.location.protocol}//${window.location.hostname || "127.0.0.1"}:8080/api/v1`;
  const api = (document.body.dataset.apiBase || defaultApi).replace(/\/$/, "");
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
    hostMetrics: [],
    dbMetrics: [],
    dbMetricKey: "",
    currentDatabaseId: "",
    loaded: { hosts: false, databases: false, alerts: false },
    errors: {},
    checkedAt: null
  };
  let resourceTimer;
  let metricsTimer;
  let toastTimer;
  const $ = (selector) => document.querySelector(selector);

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  async function getJson(path) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(`${api}${path}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      try {
        return await response.json();
      } catch (_) {
        throw new Error("API returned invalid JSON");
      }
    } catch (error) {
      if (error.name === "AbortError") throw new Error("Request timed out");
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
  }

  function expectArray(value, label) {
    if (!Array.isArray(value)) throw new Error(`${label} API returned an unexpected response`);
    return value;
  }

  function statusKey(value) {
    const status = String(value || "unknown").toLowerCase();
    return ["healthy", "warning", "critical", "offline", "paused", "pending", "unsupported", "unknown"].includes(status)
      ? status
      : "unknown";
  }

  function niceLabel(value) {
    return String(value || "unknown").replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function displayDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
  }

  function toast(message) {
    const element = $("#toast");
    element.textContent = message;
    element.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.remove("visible"), 2800);
  }

  function updateApiStatus() {
    const failures = Object.keys(state.errors);
    const loadedCount = Object.values(state.loaded).filter(Boolean).length;
    const badge = $("#api-status");
    if (!loadedCount && failures.length) {
      badge.dataset.state = "error";
      badge.innerHTML = "<i></i> API UNAVAILABLE";
      $("#collector-label").textContent = "API unavailable";
    } else if (failures.length) {
      badge.dataset.state = "error";
      badge.innerHTML = "<i></i> API PARTIAL";
      $("#collector-label").textContent = "API partially available";
    } else {
      badge.dataset.state = "live";
      badge.innerHTML = "<i></i> LIVE API";
      $("#collector-label").textContent = "API connected";
    }
    $("#collector-time").textContent = state.checkedAt
      ? `Checked ${state.checkedAt.toLocaleTimeString()}`
      : "No connection check yet";
    const banner = $("#api-message");
    if (!failures.length) {
      banner.classList.add("hidden");
      banner.textContent = "";
    } else {
      banner.classList.remove("hidden");
      banner.textContent = `Live API data is incomplete: ${failures.map((key) => `${key} (${state.errors[key]})`).join("; ")}. Values are never replaced with demo readings.`;
    }
  }

  async function refreshResources() {
    const results = await Promise.allSettled([
      getJson("/hosts"),
      getJson("/database/resources"),
      getJson("/alerts")
    ]);
    const metricErrors = {};
    if (state.errors.hostMetrics) metricErrors.hostMetrics = state.errors.hostMetrics;
    if (state.errors.databaseMetrics) metricErrors.databaseMetrics = state.errors.databaseMetrics;
    state.errors = metricErrors;
    const keys = ["hosts", "databases", "alerts"];
    const update = [
      (value) => { state.hosts = expectArray(value, "Hosts"); },
      (value) => { state.databases = expectArray(value, "Databases"); },
      (value) => { state.alerts = expectArray(value, "Alerts"); }
    ];
    results.forEach((result, index) => {
      const key = keys[index];
      if (result.status === "fulfilled") {
        try {
          update[index](result.value);
          state.loaded[key] = true;
        } catch (error) {
          state.errors[key] = error.message;
        }
      } else {
        state.errors[key] = result.reason.message || "Request failed";
      }
    });
    state.checkedAt = new Date();
    updateApiStatus();
    updateNavigation();
    renderStats();
    renderHealth();
    renderTable();
    $("#host-chart-updated").textContent = `Checked ${state.checkedAt.toLocaleTimeString()}`;
    if (updateDatabasePicker()) await refreshDatabaseMetrics();
  }

  function timeQuery() {
    const hours = state.range === "Last 7 days" ? 168 : state.range === "Last 30 days" ? 720 : 24;
    const bucket = state.range === "Last 7 days" ? "6h" : state.range === "Last 30 days" ? "1d" : "1h";
    const to = new Date();
    const from = new Date(to.getTime() - hours * 3600000);
    return `?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), bucket }).toString()}`;
  }

  async function refreshHostMetrics() {
    const hosts = state.hosts.filter((host) => host && host.id != null).slice(0, 5);
    $("#host-chart-scope").textContent = hosts.length ? `Average across up to ${hosts.length} hosts` : "Waiting for host data";
    if (!hosts.length) {
      state.hostMetrics = [];
      if (state.hosts.length) state.errors.hostMetrics = "Host IDs are unavailable";
      else delete state.errors.hostMetrics;
      renderHostChart();
      renderStats();
      updateApiStatus();
      return;
    }
    const results = await Promise.allSettled(hosts.map((host) => getJson(`/hosts/${encodeURIComponent(host.id)}/metrics${timeQuery()}`)));
    const grouped = new Map();
    let failed = 0;
    results.forEach((result) => {
      if (result.status !== "fulfilled" || !Array.isArray(result.value)) {
        failed += 1;
        return;
      }
      result.value.forEach((point) => {
        if (!point || point.bucket == null) return;
        const bucket = String(point.bucket);
        if (!grouped.has(bucket)) grouped.set(bucket, { bucket, cpu: [], ram: [] });
        const values = grouped.get(bucket);
        if (point.cpu_avg != null && Number.isFinite(Number(point.cpu_avg))) values.cpu.push(Number(point.cpu_avg));
        if (point.ram_avg_pct != null && Number.isFinite(Number(point.ram_avg_pct))) values.ram.push(Number(point.ram_avg_pct));
      });
    });
    state.hostMetrics = Array.from(grouped.values()).sort((a, b) => new Date(a.bucket) - new Date(b.bucket)).map((item) => ({
      time: item.bucket,
      cpu: item.cpu.length ? item.cpu.reduce((sum, value) => sum + value, 0) / item.cpu.length : null,
      ram: item.ram.length ? item.ram.reduce((sum, value) => sum + value, 0) / item.ram.length : null
    }));
    if (failed) state.errors.hostMetrics = `${failed} host metric request(s) failed`;
    else delete state.errors.hostMetrics;
    renderHostChart();
    renderStats();
    updateApiStatus();
  }

  function updateDatabasePicker() {
    const picker = $("#database-picker");
    const previous = picker.value || state.currentDatabaseId;
    picker.innerHTML = state.databases.length
      ? state.databases.map((database) => `<option value="${escapeHtml(database.id)}">${escapeHtml(database.display_name || `Database ${database.id}`)}</option>`).join("")
      : '<option value="">No database resources</option>';
    if (state.databases.some((database) => String(database.id) === previous)) picker.value = previous;
    const chosen = state.databases.find((database) => String(database.id) === picker.value);
    const changed = chosen && String(chosen.id) !== state.currentDatabaseId;
    state.currentDatabaseId = chosen ? String(chosen.id) : "";
    if (!chosen) {
      state.dbMetrics = [];
      renderDatabaseChart();
    }
    return Boolean(changed);
  }

  async function refreshDatabaseMetrics() {
    const id = $("#database-picker").value;
    if (!id) {
      state.dbMetrics = [];
      renderDatabaseChart();
      return;
    }
    const database = state.databases.find((resource) => String(resource.id) === id);
    $("#database-metric-caption").textContent = database
      ? `${database.engine_type || "Database"} · ${database.display_name || `Resource ${database.id}`}`
      : "Database metrics";
    try {
      const response = expectArray(await getJson(`/database/resources/${encodeURIComponent(id)}/metrics${timeQuery()}`), "Database metrics");
      state.dbMetrics = response.filter((point) => point && point.metric_key != null && point.sampled_at != null && point.metric_value != null && Number.isFinite(Number(point.metric_value)));
      delete state.errors.databaseMetrics;
      const metrics = new Map();
      state.dbMetrics.forEach((point) => {
        const key = JSON.stringify([String(point.metric_key), String(point.unit || "")]);
        metrics.set(key, { key, name: String(point.metric_key), unit: String(point.unit || "") });
      });
      const metricPicker = $("#metric-picker");
      metricPicker.innerHTML = metrics.size
        ? Array.from(metrics.values()).map((metric) => `<option value="${escapeHtml(metric.key)}">${escapeHtml(metric.name)}${metric.unit ? ` (${escapeHtml(metric.unit)})` : ""}</option>`).join("")
        : '<option value="">No metrics reported</option>';
      if (metrics.has(state.dbMetricKey)) metricPicker.value = state.dbMetricKey;
      state.dbMetricKey = metricPicker.value;
      renderDatabaseChart();
    } catch (error) {
      state.dbMetrics = [];
      state.errors.databaseMetrics = error.message;
      $("#metric-picker").innerHTML = '<option value="">Metrics unavailable</option>';
      renderDatabaseChart();
    }
    updateApiStatus();
  }

  function card(title, value, detail, icon) {
    return `<article class="stat"><div class="stat-top"><span>${escapeHtml(title)}</span><span class="stat-icon"><svg><use href="#icon-${icon}"/></svg></span></div><div class="stat-value">${escapeHtml(value)}</div><small class="stat-detail">${escapeHtml(detail)}</small></article>`;
  }

  function renderStats() {
    const online = state.hosts.filter((host) => statusKey(host.status) !== "offline").length;
    const healthyDatabases = state.databases.filter((database) => statusKey(database.status) === "healthy").length;
    const activeAlerts = state.alerts.filter((alert) => !alert.closed_at).length;
    const cpu = state.hostMetrics.map((item) => item.cpu).filter((value) => value != null);
    const averageCpu = cpu.length ? `${(cpu.reduce((sum, value) => sum + value, 0) / cpu.length).toFixed(1)}%` : "—";
    $("#stats").innerHTML = [
      card("Hosts", state.loaded.hosts ? state.hosts.length : "—", state.loaded.hosts ? `${online} reporting · ${state.hosts.length - online} offline` : "Host inventory unavailable", "server"),
      card("Healthy databases", state.loaded.databases ? `${healthyDatabases} / ${state.databases.length}` : "—", state.loaded.databases ? "Current database resource status" : "Database inventory unavailable", "database"),
      card("Active alerts", state.loaded.alerts ? activeAlerts : "—", state.loaded.alerts ? "Open events from the API" : "Alert feed unavailable", "bell"),
      card("Average host CPU", averageCpu, cpu.length ? "From reported metric buckets" : "No host metric samples", "pulse")
    ].join("");
  }

  function renderHealth() {
    const resources = state.hosts.concat(state.databases);
    const counts = { healthy: 0, warning: 0, critical: 0, other: 0 };
    resources.forEach((resource) => {
      const key = statusKey(resource.status);
      counts[counts[key] == null ? "other" : key] += 1;
    });
    $("#health-total").textContent = resources.length || "—";
    if (!resources.length) {
      $("#health-donut").style.background = "conic-gradient(#353539 0 100%)";
      $("#health-legend").innerHTML = '<div class="chart-error">No resource status data</div>';
      return;
    }
    const colors = { healthy: "var(--green)", warning: "var(--amber)", critical: "var(--blood-bright)", other: "#85858d" };
    let end = 0;
    const stops = Object.keys(counts).map((key) => {
      const start = end;
      end += counts[key] / resources.length * 100;
      return `${colors[key]} ${start}% ${end}%`;
    });
    $("#health-donut").style.background = `conic-gradient(${stops.join(", ")})`;
    const labels = { healthy: "Healthy", warning: "Warning", critical: "Critical", other: "Other" };
    const classes = { healthy: "green", warning: "amber", critical: "red", other: "muted" };
    $("#health-legend").innerHTML = Object.keys(counts).filter((key) => counts[key]).map((key) => {
      const percent = Math.round(counts[key] / resources.length * 100);
      return `<div class="health-row"><span class="health-name"><i class="${classes[key]}"></i>${labels[key]}</span><span>${counts[key]}<small>${percent}%</small></span></div>`;
    }).join("");
  }

  function drawChart(element, points, lines, settings) {
    if (points.length < 2 || !lines.some((line) => points.some((point) => point[line.key] != null))) {
      element.innerHTML = `<div class="chart-error">${escapeHtml(settings.empty)}</div>`;
      return;
    }
    const top = 9;
    const bottom = 133;
    const values = points.flatMap((point) => lines.map((line) => point[line.key]).filter((value) => value != null));
    const min = settings.fixedScale ? 0 : Math.min(0, ...values);
    const maxValue = Math.max(...values);
    const max = settings.fixedScale ? 100 : maxValue === min ? min + 1 : maxValue;
    const y = (value) => bottom - ((value - min) / (max - min)) * (bottom - top);
    const grid = [0, 1, 2, 3].map((index) => {
      const value = max - (max - min) * index / 3;
      const at = top + (bottom - top) * index / 3;
      return `<line class="chart-grid" x1="42" y1="${at}" x2="676" y2="${at}"/><text class="chart-label" x="0" y="${at + 3}">${escapeHtml(settings.value(value))}</text>`;
    }).join("");
    const labels = [0, Math.floor((points.length - 1) / 2), points.length - 1].map((index) => {
      const at = 42 + index * 634 / (points.length - 1);
      const date = new Date(points[index].time);
      const label = Number.isNaN(date.getTime()) ? points[index].time : date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });
      return `<text class="chart-label" x="${at}" y="154" text-anchor="middle">${escapeHtml(label)}</text>`;
    }).join("");
    const paths = lines.map((line) => {
      const valid = points.map((point, index) => ({ index, value: point[line.key] })).filter((point) => point.value != null);
      if (valid.length < 2) return "";
      const path = valid.map((point, index) => {
        const at = 42 + point.index * 634 / Math.max(1, points.length - 1);
        return `${index ? "L" : "M"}${at.toFixed(1)} ${y(point.value).toFixed(1)}`;
      }).join(" ");
      return `<path class="${line.className}" d="${path}"/>`;
    }).join("");
    element.innerHTML = `<svg viewBox="0 0 680 164" role="img" aria-label="${escapeHtml(settings.label)}">${grid}${paths}${labels}</svg>`;
  }

  function renderHostChart() {
    drawChart($("#host-chart"), state.hostMetrics, [
      { key: "cpu", className: "chart-cpu" },
      { key: "ram", className: "chart-memory" }
    ], {
      fixedScale: true,
      value: (value) => `${Math.round(value)}%`,
      label: "Host CPU and memory utilization over time",
      empty: state.errors.hostMetrics || state.errors.hosts ? "Host metrics are unavailable from the API." : "No host metric samples for this time range."
    });
  }

  function renderDatabaseChart() {
    const selected = $("#metric-picker").value;
    state.dbMetricKey = selected || "";
    let metric = null;
    try {
      metric = selected ? JSON.parse(selected) : null;
    } catch (_) {
      metric = null;
    }
    const points = metric ? state.dbMetrics
      .filter((point) => String(point.metric_key) === metric[0] && String(point.unit || "") === metric[1])
      .sort((a, b) => new Date(a.sampled_at) - new Date(b.sampled_at))
      .map((point) => ({ time: point.sampled_at, value: Number(point.metric_value) })) : [];
    drawChart($("#database-chart"), points, [{ key: "value", className: "chart-cpu" }], {
      fixedScale: false,
      value: (value) => `${Number(value.toPrecision(3))}${metric && metric[1] ? ` ${metric[1]}` : ""}`,
      label: `Database metric ${metric ? metric[0] : "not available"}`,
      empty: state.errors.databaseMetrics || (state.databases.length ? "No metric samples for this database and time range." : "No database resources available.")
    });
    $("#database-chart-unit").textContent = metric ? `${metric[0]}${metric[1] ? ` · ${metric[1]}` : ""}` : "Waiting for database metrics";
    $("#database-chart-updated").textContent = state.dbMetrics.length ? `Updated ${new Date().toLocaleTimeString()}` : "—";
  }

  function hostRows(items) {
    return items.map((host) => {
      const name = host.hostname || `Host ${host.id}`;
      return `<tr><td><span class="resource-name"><span class="resource-icon"><svg><use href="#icon-server"/></svg></span><span>${escapeHtml(name)}<small>${escapeHtml(host.os_name || "OS not reported")}</small></span></span></td><td>${escapeHtml(host.os_name || "—")}</td><td><span class="status status-${statusKey(host.status)}">${escapeHtml(niceLabel(host.status))}</span></td><td>${escapeHtml(displayDate(host.last_seen_at))}</td></tr>`;
    }).join("");
  }

  function databaseRows(items) {
    return items.map((database) => {
      const name = database.display_name || `Database ${database.id}`;
      return `<tr><td><span class="resource-name"><span class="resource-icon"><svg><use href="#icon-database"/></svg></span><span>${escapeHtml(name)}<small>${escapeHtml(database.provider || "Provider not reported")}</small></span></span></td><td>${escapeHtml(database.engine_type || "—")}</td><td>${escapeHtml(niceLabel(database.deployment_mode))}</td><td>${escapeHtml(database.provider || "—")}</td><td><span class="status status-${statusKey(database.status)}">${escapeHtml(niceLabel(database.status))}</span></td></tr>`;
    }).join("");
  }

  function alertRows(items) {
    return items.map((alert) => {
      const open = !alert.closed_at;
      const name = alert.rule_name || `Alert #${alert.event_id}`;
      return `<tr><td><span class="resource-name"><span class="resource-icon"><svg><use href="#icon-bell"/></svg></span><span>${escapeHtml(name)}<small>${escapeHtml(`${alert.resource_kind || "resource"} · ${alert.resource_id}`)}</small></span></span></td><td>${escapeHtml(niceLabel(alert.resource_kind))} #${escapeHtml(alert.resource_id)}</td><td><span class="status status-${open ? "open" : "closed"}">${open ? "Open" : "Closed"}</span></td><td>${escapeHtml(displayDate(alert.opened_at))}</td></tr>`;
    }).join("");
  }

  function setStatusOptions() {
    const select = $("#status-filter");
    select.innerHTML = state.view === "Alerts"
      ? '<option value="all">All states</option><option value="open">Open</option><option value="closed">Closed</option>'
      : '<option value="all">All statuses</option><option value="healthy">Healthy</option><option value="warning">Warning</option><option value="critical">Critical</option><option value="offline">Offline</option><option value="paused">Paused</option><option value="pending">Pending</option><option value="unsupported">Unsupported</option><option value="unknown">Unknown</option>';
    select.value = state.status;
  }

  function renderTable() {
    const isDatabase = state.view === "Databases";
    const isAlerts = state.view === "Alerts";
    const data = isAlerts ? state.alerts : isDatabase ? state.databases : state.hosts;
    const errorKey = isAlerts ? "alerts" : isDatabase ? "databases" : "hosts";
    const filtered = data.filter((item) => {
      const text = Object.values(item).join(" ").toLowerCase();
      const status = isAlerts ? item.closed_at ? "closed" : "open" : statusKey(item.status);
      return (!state.query || text.includes(state.query.toLowerCase())) && (state.status === "all" || state.status === status);
    });
    const pageCount = Math.max(1, Math.ceil(filtered.length / state.pageSize));
    state.page = Math.min(state.page, pageCount);
    const offset = (state.page - 1) * state.pageSize;
    const current = filtered.slice(offset, offset + state.pageSize);
    const plural = isAlerts ? "alerts" : isDatabase ? "databases" : "hosts";
    $("#resource-title").textContent = isAlerts ? "Alert events" : isDatabase ? "Database resources" : "Monitored hosts";
    $("#resource-description").textContent = isAlerts ? "Open and closed events from the monitoring API." : isDatabase ? "Engine, deployment mode, provider, and current status." : "Inventory and last-seen status from your agents.";
    $("#search").placeholder = `Search ${plural}...`;
    $("#table-head").innerHTML = isAlerts
      ? "<tr><th>ALERT</th><th>RESOURCE</th><th>STATE</th><th>OPENED AT</th></tr>"
      : isDatabase
        ? "<tr><th>DATABASE</th><th>ENGINE</th><th>MODE</th><th>PROVIDER</th><th>STATUS</th></tr>"
        : "<tr><th>HOST</th><th>OPERATING SYSTEM</th><th>STATUS</th><th>LAST SEEN</th></tr>";
    $("#table-body").innerHTML = current.length
      ? (isAlerts ? alertRows(current) : isDatabase ? databaseRows(current) : hostRows(current))
      : `<tr><td class="table-empty" colspan="${isDatabase ? 5 : 4}">${!data.length && state.errors[errorKey] ? `Could not load ${plural}: ${escapeHtml(state.errors[errorKey])}` : `No ${plural} match your filters.`}</td></tr>`;
    $("#page-summary").textContent = filtered.length
      ? `Showing ${offset + 1}–${Math.min(offset + state.pageSize, filtered.length)} of ${filtered.length} ${plural}`
      : `Showing 0 of 0 ${plural}`;
    $("#previous-page").disabled = state.page <= 1;
    $("#next-page").disabled = state.page >= pageCount;
    const first = Math.max(1, Math.min(state.page - 1, pageCount - 2));
    $("#page-buttons").innerHTML = Array.from({ length: Math.min(3, pageCount) }, (_, index) => first + index)
      .map((page) => `<button type="button" class="page-number ${page === state.page ? "active" : ""}" data-page="${page}" aria-label="Page ${page}" ${page === state.page ? 'aria-current="page"' : ""}>${page}</button>`).join("");
    $("#view-all").classList.toggle("hidden", state.view !== "Overview");
  }

  function updateNavigation() {
    $("#host-count").textContent = state.loaded.hosts ? state.hosts.length : "—";
    $("#database-count").textContent = state.loaded.databases ? String(state.databases.length).padStart(2, "0") : "—";
    $("#alert-count").textContent = state.loaded.alerts ? state.alerts.filter((alert) => !alert.closed_at).length : "—";
  }

  function renderView() {
    const copy = {
      Overview: ["LIVE MONITORING", "Infrastructure overview", "Current health across your hosts and database resources."],
      Hosts: ["MONITORING / HOSTS", "Host fleet", "Inventory and last-seen status reported by your agents."],
      Databases: ["MONITORING / DATABASES", "Database resources", "Engine, deployment mode, provider, and current status."],
      Alerts: ["MONITORING / ALERTS", "Alert history", "Review open and closed events from your monitoring API."]
    }[state.view];
    $("#breadcrumb").textContent = state.view;
    $("#page-overline").textContent = copy[0];
    $("#page-title").textContent = copy[1];
    $("#page-subtitle").textContent = copy[2];
    $("#charts").classList.toggle("hidden", state.view !== "Overview");
    $("#stats").classList.toggle("hidden", state.view !== "Overview");
    $("#time-range").classList.toggle("hidden", state.view !== "Overview");
    $("#search").value = state.query;
    setStatusOptions();
    renderTable();
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.view === state.view));
  }

  async function enterPreview() {
    $("#login").classList.add("hidden");
    $("#app").classList.remove("hidden");
    renderStats();
    renderHealth();
    renderHostChart();
    renderDatabaseChart();
    renderView();
    setClock();
    await refreshResources();
    await refreshHostMetrics();
    window.clearInterval(resourceTimer);
    window.clearInterval(metricsTimer);
    resourceTimer = window.setInterval(refreshResources, 15000);
    metricsTimer = window.setInterval(() => Promise.all([refreshHostMetrics(), refreshDatabaseMetrics()]), 60000);
  }

  function setClock() {
    $("#clock").textContent = new Intl.DateTimeFormat("en", {
      timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date()) + " WIB";
  }

  $("#login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.currentTarget.reportValidity()) enterPreview();
  });
  $("#preview-button").addEventListener("click", enterPreview);
  $("#forgot-password").addEventListener("click", (event) => {
    event.preventDefault();
    $("#login-error").textContent = "Password recovery is unavailable until authentication is implemented.";
  });
  $("#logout").addEventListener("click", () => {
    window.clearInterval(resourceTimer);
    window.clearInterval(metricsTimer);
    $("#app").classList.add("hidden");
    $("#login").classList.remove("hidden");
    $("#login-password").value = "";
  });
  document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", () => {
    state.view = link.dataset.view;
    state.page = 1;
    state.query = "";
    state.status = "all";
    renderView();
  }));
  $("#search").addEventListener("input", (event) => {
    state.query = event.target.value;
    state.page = 1;
    renderTable();
  });
  $("#status-filter").addEventListener("change", (event) => {
    state.status = event.target.value;
    state.page = 1;
    renderTable();
  });
  $("#previous-page").addEventListener("click", () => { state.page -= 1; renderTable(); });
  $("#next-page").addEventListener("click", () => { state.page += 1; renderTable(); });
  $("#page-buttons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-page]");
    if (!button) return;
    state.page = Number(button.dataset.page);
    renderTable();
  });
  $("#time-range").addEventListener("click", async () => {
    const ranges = ["Last 24 hours", "Last 7 days", "Last 30 days"];
    state.range = ranges[(ranges.indexOf(state.range) + 1) % ranges.length];
    $("#time-range").innerHTML = `${state.range} <svg><use href="#icon-chevron"/></svg>`;
    await Promise.all([refreshHostMetrics(), refreshDatabaseMetrics()]);
  });
  $("#database-picker").addEventListener("change", () => {
    state.currentDatabaseId = $("#database-picker").value;
    state.dbMetricKey = "";
    refreshDatabaseMetrics();
  });
  $("#metric-picker").addEventListener("change", renderDatabaseChart);
  $("#view-all").addEventListener("click", () => {
    state.view = "Hosts";
    state.page = 1;
    renderView();
  });
  $("#add-monitor").addEventListener("click", () => toast("Adding resources is not wired to a creation form yet."));
  window.setInterval(setClock, 60000);
})();
