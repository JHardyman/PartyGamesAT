const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
const frontendDir = path.join(__dirname, 'Frontend');

app.use(express.static(frontendDir));
app.get('/', (req, res) => {
    res.sendFile(path.join(frontendDir, 'titlescreen.html'));
});

const server = http.createServer(app);

// Allow local HTML files to communicate with the server
const io = new Server(server, {
    cors: { origin: '*' }
});

// Memory storage for active games
const rooms = {};

function generateCode() {
    const chars = '0123456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

io.on('connection', (socket) => {
    console.log(`[CONNECTED] ${socket.id}`);

    // Host creates a room AND joins as Player 1
    socket.on('create_room', ({ hostName }) => {
        const roomCode = generateCode();
        const name = (hostName || '').trim() || 'Host';

        rooms[roomCode] = {
            host: socket.id,
            players: [{ id: socket.id, name: name }]
        };

        socket.join(roomCode);

        // Send the code to the host screen and update their player list
        socket.emit('room_created', { roomCode });
        io.to(roomCode).emit('player_list_updated', rooms[roomCode].players);
        console.log(`[ROOM CREATED] ${name} opened room ${roomCode}`);
    });

    // Mobile players join the room
    socket.on('join_room', ({ roomCode, playerName }) => {
        const code = (roomCode || '').toUpperCase();
        if (rooms[code]) {
            socket.join(code);
            rooms[code].players.push({ id: socket.id, name: playerName });

            socket.emit('joined_successfully', { roomCode: code });
            io.to(code).emit('player_list_updated', rooms[code].players);
            console.log(`[JOINED] ${playerName} joined ${code}`);
        } else {
            socket.emit('error_message', 'Room code not found.');
        }
    });

    // Handle live chat messages
    socket.on('send_chat', ({ roomCode, message, senderName }) => {
        const code = (roomCode || '').toUpperCase();
        // Broadcast the message to everyone in the room (including the sender)
        io.to(code).emit('receive_chat', {
            sender: senderName,
            text: message
        });
    });

    // --- VOICE CHAT SIGNALING (WebRTC) ---
    socket.on('voice-join', ({ roomId }) => {
        const code = (roomId || '').toUpperCase();
        if (!code) return;
        socket.join(code);
        socket.to(code).emit('voice-peer-joined', { peerId: socket.id });
    });

    socket.on('voice-offer', ({ to, offer }) => {
        if (!to || !offer) return;
        io.to(to).emit('voice-offer', { from: socket.id, offer });
    });

    socket.on('voice-answer', ({ to, answer }) => {
        if (!to || !answer) return;
        io.to(to).emit('voice-answer', { from: socket.id, answer });
    });

    socket.on('voice-ice', ({ to, candidate }) => {
        if (!to || !candidate) return;
        io.to(to).emit('voice-ice', { from: socket.id, candidate });
    });

    socket.on('voice-speaking', ({ roomId, isSpeaking, name }) => {
        const code = (roomId || '').toUpperCase();
        if (!code) return;
        socket.to(code).emit('voice-speaking', {
            peerId: socket.id,
            isSpeaking,
            name
        });
    });

    // Handle player disconnects
    socket.on('disconnect', () => {
        console.log(`[DISCONNECTED] ${socket.id}`);

        // Loop through all active rooms to find where this socket was
        for (const roomCode in rooms) {
            const room = rooms[roomCode];

            // Check if the disconnected user is in this room's player list
            const playerIndex = room.players.findIndex(p => p.id === socket.id);

            if (playerIndex !== -1) {
                // Tell peers in the room to clean up any voice connection with this socket
                socket.to(roomCode).emit('voice-peer-left', { peerId: socket.id });

                // Remove the player from the array
                const removedPlayer = room.players.splice(playerIndex, 1)[0];
                console.log(`[LEFT] ${removedPlayer.name} left room ${roomCode}`);

                // Broadcast the updated player list to everyone remaining in the room
                io.to(roomCode).emit('player_list_updated', room.players);

                // If the host disconnects, delete the room entirely
                if (socket.id === room.host) {
                    console.log(`[ROOM CLOSED] Host left room ${roomCode}`);
                    io.to(roomCode).emit('error_message', 'Host has left the game. (eventually this will redirect to titlescreen but it doesnt right now)');
                    delete rooms[roomCode];
                }

                break;
            }
        }
    });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
    console.log(`Game Server is running on port ${PORT}`);
});