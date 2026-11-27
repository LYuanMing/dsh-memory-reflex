import http from "node:http";
const PORT = Number(process.env.HANG_PORT || 18083);
const server = http.createServer((req, res) => {
  // Accept the request and never respond: the client must hit its own deadline.
  req.on("data", () => {});
  req.on("end", () => {});
  res.on("close", () => {});
});
server.listen(PORT, "127.0.0.1", () => console.log("hang-server listening " + PORT));
