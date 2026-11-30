const {createServer} = require("node:net");

const int = value => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
};
const short = value => {
  const bytes = Buffer.alloc(2);
  bytes.writeInt16BE(value);
  return bytes;
};
const cstring = value => Buffer.from(value + "\0");
const packet = (type, ...payload) => {
  const body = Buffer.concat(payload);
  return Buffer.concat([Buffer.from(type), int(body.length + 4), body]);
};

// Minimal PostgreSQL wire peer for testing the real client and approval path on loopback.
async function postgresServer(t, affectedRows = 1) {
  const statements = [], sockets = new Set(), passwords = [], bindings = [];
  const server = createServer(socket => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    let buffer = Buffer.alloc(0), startup = true, tx = "I", prepared = "";
    const ready = () => packet("Z", Buffer.from(tx));
    const complete = command => packet("C", cstring(command));
    socket.on("data", chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= (startup ? 4 : 5)) {
        const size = buffer.readInt32BE(startup ? 0 : 1) + (startup ? 0 : 1);
        if (buffer.length < size) return;
        const message = buffer.subarray(startup ? 4 : 5, size);
        const type = String.fromCharCode(buffer[0]);
        buffer = buffer.subarray(size);
        if (startup) {
          startup = false;
          socket.write(packet("R", int(3)));
        } else if (type === "p") {
          passwords.push(message.subarray(0, -1).toString());
          socket.write(Buffer.concat([packet("R", int(0)), ready()]));
        } else if (type === "Q") {
          const sql = message.subarray(0, -1).toString();
          statements.push(sql);
          const command = sql.split(" ")[0];
          if (command === "SELECT") {
            const name = /AS row_count/.test(sql) ? "row_count" : "database";
            const data = Buffer.from(name === "row_count" ? "42" : "orders");
            socket.write(Buffer.concat([
              packet("T", short(1), cstring(name), int(0), short(0), int(25), short(-1), int(-1), short(0)),
              packet("D", short(1), int(data.length), data),
              complete("SELECT 1"), ready(),
            ]));
          } else {
            tx = command === "BEGIN" ? "T" : "I";
            socket.write(Buffer.concat([complete(command), ready()]));
          }
        } else if (type === "P") {
          prepared = message.subarray(1, message.indexOf(0, 1)).toString();
          socket.write(packet("1"));
        } else if (type === "B") {
          bindings.push(message);
          socket.write(packet("2"));
        } else if (type === "D") socket.write(packet("n"));
        else if (type === "E") {
          statements.push(prepared);
          socket.write(complete("UPDATE " + affectedRows));
        } else if (type === "S") socket.write(ready());
        else if (type === "X") socket.end();
      }
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    for (const socket of sockets) socket.destroy();
    server.close(resolve);
  }));
  return {port: server.address().port, statements, passwords, bindings};
}

module.exports = {postgresServer};
