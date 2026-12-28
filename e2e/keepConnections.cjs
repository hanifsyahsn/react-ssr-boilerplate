// Loaded into the E2E server only. Node closes a connection after 5 idle seconds; Playwright's WebKit on Windows then
// fails a POST it sends at that moment ("rewinding of the data stream failed"), which no real browser does.
const http = require("node:http");

const { createServer } = http;
http.createServer = (...args) => Object.assign(createServer(...args), { keepAliveTimeout: 120_000 });
