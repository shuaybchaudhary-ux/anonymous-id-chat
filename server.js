const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require('socket.io');

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.get('/', (req, res) => {
  res.sendFile(__dirname + '/index.html');
});

// In-memory storage
const users = {};               // userID → socket.id
const requests = {};            // targetID → [requesterIDs]
const acceptedChats = {};       // room → true
const userSettings = {};        // userID → { showConfirmation: boolean }

io.on('connection', (socket) => {
  console.log('New user connected:', socket.id);

  socket.on('register', (userID) => {
    // Replace old socket if exists
    if (users[userID] && users[userID] !== socket.id) {
      console.log(`Replacing old socket for ${userID}`);
    }
    users[userID] = socket.id;
    socket.userID = userID;

    // Set default settings if new
    if (!userSettings[userID]) {
      userSettings[userID] = { showConfirmation: false };
    }

    console.log(`User registered: ${userID} with socket ${socket.id}`);

    // Send pending requests and settings to client
    socket.emit('pendingRequestsList', { requests: requests[userID] || [] });
    socket.emit('yourSettings', userSettings[userID]);
  });

  socket.on('sendRequest', (targetID) => {
    const requester = socket.userID;
    if (!requester || requester === targetID) return;

    if (!users[targetID]) {
      socket.emit('requestResponse', { success: false, msg: 'User not online right now' });
      console.log(`Target ${targetID} not found`);
      return;
    }

    if (!requests[targetID]) requests[targetID] = [];
    if (!requests[targetID].includes(requester)) {
      requests[targetID].push(requester);
      console.log(`Request from ${requester} to ${targetID}. Pending:`, requests[targetID]);
    }

    // Notify receiver
    io.to(users[targetID]).emit('newRequest', { from: requester });
    io.to(users[targetID]).emit('pendingRequestsList', { requests: requests[targetID] });

    // Conditional confirmation to sender (privacy respect)
    const targetSettings = userSettings[targetID] || { showConfirmation: false };
    socket.emit('requestSent', {
      success: true,
      to: targetID,
      generic: !targetSettings.showConfirmation
    });
  });

  socket.on('acceptRequest', (requesterID) => {
    const acceptor = socket.userID;
    if (!acceptor || !requests[acceptor]) return;

    const index = requests[acceptor].indexOf(requesterID);
    if (index !== -1) {
      requests[acceptor].splice(index, 1);

      const room = [requesterID, acceptor].sort().join('-');

      const requesterSocketId = users[requesterID];
      if (requesterSocketId) {
        io.sockets.sockets.get(requesterSocketId)?.join(room);
      }
      socket.join(room);

      acceptedChats[room] = true;

      io.to(room).emit('chatStarted', { partner: acceptor });
      io.to(users[acceptor]).emit('pendingRequestsList', { requests: requests[acceptor] || [] });
    }
  });

  socket.on('chatMessage', (msg) => {
    if (!socket.userID) return;

    const room = Object.keys(acceptedChats).find(r => r.includes(socket.userID));
    if (room) {
      io.to(room).emit('message', { from: socket.userID, text: msg });
    }
  });

  socket.on('updateSetting', (setting) => {
    if (socket.userID && userSettings[socket.userID]) {
      userSettings[socket.userID].showConfirmation = setting.showConfirmation;
      socket.emit('settingUpdated', { success: true });
    }
  });

  socket.on('getPendingRequests', () => {
    if (socket.userID) {
      socket.emit('pendingRequestsList', { requests: requests[socket.userID] || [] });
    }
  });

  socket.on('disconnect', () => {
    if (socket.userID) {
      console.log(`User disconnected: ${socket.userID} (socket ${socket.id})`);
      // Grace period: delete only if no new connection appeared
      setTimeout(() => {
        if (users[socket.userID] === socket.id) {
          delete users[socket.userID];
          console.log(`Cleaned up user ${socket.userID}`);
        }
      }, 5000);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});