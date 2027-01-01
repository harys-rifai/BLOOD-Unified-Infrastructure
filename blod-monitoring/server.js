const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const WEB = path.join(ROOT, "web");
const PORT = Number(process.env.BLOOD_HTTP_PORT || 8080);
const HOST = process.env.BLOOD_HTTP_BIND || "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const API_ROUTES = new Map([
  ["/api/v1/health/live", () => ({ status: "ok", version: "0.1.0" })],
  ["/api/v1/health/ready", () => ({ status: "ready", database: "not-configured" })],
  ["/api/v1/database/engines", () => [
    { engine_type: "postgresql", deployment_modes: ["onprem", "cloud_managed", "saas", "custom"], supported: true },
    { engine_type: "mysql", deployment_modes: ["onprem", "cloud_managed", "saas"], supported: true },
    { engine_type: "sqlserver", deployment_modes: ["onprem", "cloud_managed"], supported: true },
  ]],
  ["/api/v1/database/resources", () => []],
  ["/api/v1/alerts", () => []],
  ["/api/v1/hosts", () => []],
]);

function send(res, status, body) {
  const payload = Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(payload);
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const filePath = path.resolve(WEB, "." + path.posix.normalize(rel));
  if (!filePath.startsWith(WEB + path.sep) && filePath !== WEB) {
    send(res, 403, { error: "forbidden" });
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      fs.readFile(path.join(WEB, "index.html"), (err2, fallback) => {
        if (err2) { send(res, 404, { error: "not found" }); return; }
        res.writeHead(200, { "Content-Type": MIME[".html"] });
        res.end(fallback);
      });
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream" });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" || req.method === "HEAD") {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/v1/")) {
      const route = API_ROUTES.get(url.pathname);
      if (route) { send(res, 200, route(url)); return; }
      send(res, 404, { error: "not found" });
      return;
    }
    serveStatic(req, res);
    return;
  }
  send(res, 405, { error: "method not allowed" });
});

server.listen(PORT, HOST, () => {
  console.log(`BLOOD web UI: http://${HOST}:${PORT}`);
  console.log("Blood CLI not found: API stubs are served until the Blood backend is built.");
});
