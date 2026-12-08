
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const cors = require("cors");

const app = express();
const server = http.createServer(app);

app.use(cors({ origin: "*" }));
app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "uploads")));

const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  maxHttpBufferSize: 5e6
});

const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).slice(0, 15);
    cb(null, Date.now() + "-" + Math.random().toString(36).slice(2) + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }
});

app.get("/", (req, res) => {
  res.send("Zap Global está online!");
});

app.post("/upload", upload.single("file"), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "Nenhum arquivo enviado." });
  }

  res.json({
    name: req.file.originalname,
    url: "/uploads/" + req.file.filename,
    size: req.file.size,
    type: req.file.mimetype
  });
});

const GLOBAL_ROOM = "grupo-global";

function getUsers() {
  return [...(io.sockets.adapter.rooms.get(GLOBAL_ROOM) || [])]
    .map(id => {
      const s = io.sockets.sockets.get(id);
      return s ? { id, name: s.data.name } : null;
    })
    .filter(Boolean);
}

io.on("connection", socket => {
  socket.on("join", (name, callback) => {
    name = String(name || "").trim().slice(0, 25);

    if (!name) {
      if (callback) callback({ error: "Digite seu nome." });
      return;
    }

    socket.data.name = name;
    socket.join(GLOBAL_ROOM);

    socket.to(GLOBAL_ROOM).emit("system-message", {
      text: name + " entrou no grupo."
    });

    io.to(GLOBAL_ROOM).emit("users", getUsers());

    if (callback) {
      callback({
        success: true,
        id: socket.id,
        users: getUsers()
      });
    }
  });

  socket.on("message", data => {
    if (!socket.data.name) return;

    const text = String(data?.text || "").trim().slice(0, 5000);
    if (!text) return;

    io.to(GLOBAL_ROOM).emit("message", {
      id: socket.id,
      name: socket.data.name,
      text,
      time: new Date().toISOString()
    });
  });

  socket.on("file-message", data => {
    if (!socket.data.name) return;

    const url = String(data?.url || "");
    if (!url.startsWith("/uploads/")) return;

    io.to(GLOBAL_ROOM).emit("file-message", {
      id: socket.id,
      name: socket.data.name,
      file: {
        name: String(data.name || "Arquivo").slice(0, 200),
        url,
        type: String(data.type || ""),
        size: Number(data.size || 0)
      },
      time: new Date().toISOString()
    });
  });

  // Iniciar chamada para uma pessoa ou para o grupo inteiro
  socket.on("call-start", (targetId, callback) => {
    if (!socket.data.name) return;

    const users = getUsers();
    const peers = users.filter(u =>
      u.id !== socket.id &&
      (!targetId || u.id === targetId)
    );

    if (targetId && peers.length === 0) {
      if (callback) callback({ error: "Pessoa não encontrada ou offline." });
      return;
    }

    peers.forEach(peer => {
      io.to(peer.id).emit("call-started", {
        from: socket.id,
        name: socket.data.name
      });
    });

    if (callback) callback({ peers });
  });

  // Sinalização WebRTC
  socket.on("rtc-offer", data => {
    if (!socket.data.name) return;
    if (!io.sockets.sockets.has(data?.to)) return;
    if (!socket.rooms.has(GLOBAL_ROOM)) return;

    io.to(data.to).emit("rtc-offer", {
      from: socket.id,
      offer: data.offer
    });
  });

  socket.on("rtc-answer", data => {
    if (!io.sockets.sockets.has(data?.to)) return;
    if (!socket.rooms.has(GLOBAL_ROOM)) return;

    io.to(data.to).emit("rtc-answer", {
      from: socket.id,
      answer: data.answer
    });
  });

  socket.on("rtc-ice", data => {
    if (!io.sockets.sockets.has(data?.to)) return;
    if (!socket.rooms.has(GLOBAL_ROOM)) return;

    io.to(data.to).emit("rtc-ice", {
      from: socket.id,
      candidate: data.candidate
    });
  });

  socket.on("call-end", () => {
    socket.to(GLOBAL_ROOM).emit("call-ended", {
      id: socket.id
    });
  });

  socket.on("disconnect", () => {
    if (socket.data.name) {
      socket.to(GLOBAL_ROOM).emit("system-message", {
        text: socket.data.name + " saiu do grupo."
      });
    }

    io.to(GLOBAL_ROOM).emit("users", getUsers());
    socket.to(GLOBAL_ROOM).emit("call-ended", {
      id: socket.id
    });
  });
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("Zap Global rodando na porta " + PORT);
});
