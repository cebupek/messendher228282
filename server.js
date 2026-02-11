const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Parse JSON bodies
app.use(express.json());

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Server-side user database (in-memory, will reset on restart)
const serverUsers = new Map();

// Connected clients - now supports multiple devices per user
// Format: { username: { deviceId: { ws, deviceInfo, lastSeen } } }
const clients = new Map();

// Session tokens for device authentication
const sessionTokens = new Map(); // token -> { username, deviceId, expiresAt }

// Helper function to generate session token
function generateSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Helper function to broadcast to all user's devices
function broadcastToUser(username, message, excludeDeviceId = null) {
  const userDevices = clients.get(username);
  if (userDevices) {
    Object.entries(userDevices).forEach(([deviceId, device]) => {
      if (deviceId !== excludeDeviceId && device.ws && device.ws.readyState === WebSocket.OPEN) {
        device.ws.send(JSON.stringify(message));
      }
    });
  }
}

// Helper function to get all online users with device count
function getOnlineUsersWithDevices() {
  const usersMap = new Map();
  clients.forEach((devices, username) => {
    const activeDevices = Object.values(devices).filter(d => 
      d.ws && d.ws.readyState === WebSocket.OPEN
    );
    if (activeDevices.length > 0) {
      usersMap.set(username, {
        deviceCount: activeDevices.length,
        devices: Object.keys(devices)
      });
    }
  });
  return usersMap;
}

// API Endpoints
app.post('/api/register', (req, res) => {
  const { username, publicKey, password, recoveryPassword } = req.body;
  
  if (!username) {
    return res.status(400).json({ error: 'Username is required' });
  }
  
  if (serverUsers.has(username)) {
    return res.status(409).json({ error: 'User already exists' });
  }
  
  serverUsers.set(username, {
    username: username,
    publicKey: publicKey,
    password: password, // Hashed on client side
    recoveryPassword: recoveryPassword, // Optional recovery password
    registeredAt: Date.now(),
    devices: {}
  });
  
  console.log(`✅ Пользователь ${username} зарегистрирован на сервере`);
  console.log(`Всего пользователей: ${serverUsers.size}`);
  
  res.json({ success: true, username: username });
});

// Login endpoint - creates session token
app.post('/api/login', (req, res) => {
  const { username, password, deviceId, deviceInfo } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password required' });
  }
  
  const user = serverUsers.get(username);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  
  // Verify password or recovery password
  if (user.password !== password && user.recoveryPassword !== password) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  
  // Generate session token
  const token = generateSessionToken();
  const expiresAt = Date.now() + (30 * 24 * 60 * 60 * 1000); // 30 days
  
  sessionTokens.set(token, {
    username,
    deviceId: deviceId || generateSessionToken(),
    expiresAt
  });
  
  // Store device info
  if (!user.devices) user.devices = {};
  user.devices[deviceId] = {
    deviceInfo: deviceInfo || 'Unknown Device',
    lastSeen: Date.now(),
    loginAt: Date.now()
  };
  
  res.json({
    success: true,
    token,
    deviceId: deviceId || generateSessionToken(),
    userData: {
      username: user.username,
      publicKey: user.publicKey
    }
  });
});

// Validate session token
app.post('/api/validate-session', (req, res) => {
  const { token } = req.body;
  
  const session = sessionTokens.get(token);
  if (!session || session.expiresAt < Date.now()) {
    return res.status(401).json({ valid: false });
  }
  
  const user = serverUsers.get(session.username);
  if (!user) {
    return res.status(401).json({ valid: false });
  }
  
  res.json({
    valid: true,
    username: session.username,
    deviceId: session.deviceId,
    userData: {
      username: user.username,
      publicKey: user.publicKey
    }
  });
});

// Get user's devices
app.get('/api/devices/:username', (req, res) => {
  const { username } = req.params;
  const user = serverUsers.get(username);
  
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  const devices = user.devices || {};
  const currentDevices = clients.get(username) || {};
  
  const devicesList = Object.entries(devices).map(([deviceId, info]) => ({
    deviceId,
    ...info,
    isOnline: !!currentDevices[deviceId]
  }));
  
  res.json({ devices: devicesList });
});

// Kick device
app.post('/api/devices/kick', (req, res) => {
  const { username, deviceId } = req.body;
  
  const user = serverUsers.get(username);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  // Find and close connection
  const userDevices = clients.get(username);
  if (userDevices && userDevices[deviceId]) {
    if (userDevices[deviceId].ws) {
      userDevices[deviceId].ws.send(JSON.stringify({
        type: 'device_kicked',
        message: 'You have been logged out from another device'
      }));
      userDevices[deviceId].ws.close();
    }
    delete userDevices[deviceId];
  }
  
  // Remove session tokens for this device
  for (const [token, session] of sessionTokens.entries()) {
    if (session.username === username && session.deviceId === deviceId) {
      sessionTokens.delete(token);
    }
  }
  
  res.json({ success: true });
});

// Set recovery password
app.post('/api/set-recovery-password', (req, res) => {
  const { username, recoveryPassword } = req.body;
  
  const user = serverUsers.get(username);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  user.recoveryPassword = recoveryPassword;
  res.json({ success: true });
});

// Sync user data
app.post('/api/sync', (req, res) => {
  const { username, data } = req.body;
  
  const user = serverUsers.get(username);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  // Store sync data
  if (!user.syncData) user.syncData = {};
  user.syncData = { ...user.syncData, ...data };
  user.lastSync = Date.now();
  
  // Broadcast sync update to all devices
  broadcastToUser(username, {
    type: 'sync_update',
    data: user.syncData
  });
  
  res.json({ success: true });
});

// Get sync data
app.get('/api/sync/:username', (req, res) => {
  const { username } = req.params;
  const user = serverUsers.get(username);
  
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  
  res.json({
    success: true,
    data: user.syncData || {},
    lastSync: user.lastSync
  });
});

app.get('/api/users/search/:query', (req, res) => {
  const query = req.params.query.toLowerCase();
  
  // Search for user (case-insensitive)
  let foundUser = null;
  for (const [username, userData] of serverUsers.entries()) {
    if (username.toLowerCase() === query) {
      foundUser = { 
        username: username,
        publicKey: userData.publicKey
      };
      break;
    }
  }
  
  if (foundUser) {
    console.log(`✅ Найден пользователь: ${foundUser.username}`);
    res.json({ found: true, user: foundUser });
  } else {
    console.log(`❌ Пользователь не найден: ${query}`);
    res.json({ found: false });
  }
});

app.get('/api/users/list', (req, res) => {
  const usersList = Array.from(serverUsers.keys());
  res.json({ users: usersList });
});

wss.on('connection', (ws) => {
  console.log('Новое подключение');
  
  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      
      // Register client with device support
      if (data.type === 'register') {
        const { userId, deviceId } = data;
        
        if (!clients.has(userId)) {
          clients.set(userId, {});
        }
        
        clients.get(userId)[deviceId] = {
          ws,
          deviceInfo: data.deviceInfo || 'Unknown Device',
          lastSeen: Date.now()
        };
        
        ws.userId = userId;
        ws.deviceId = deviceId;
        
        console.log(`Пользователь ${userId} (device: ${deviceId}) зарегистрирован`);
        
        // Notify all user's devices about new login
        broadcastToUser(userId, {
          type: 'new_device_login',
          deviceId: deviceId,
          deviceInfo: data.deviceInfo || 'Unknown Device',
          timestamp: Date.now()
        }, deviceId);
        
        // Send online users list
        broadcastOnlineUsers();
        
        // Send sync data to new device
        const user = serverUsers.get(userId);
        if (user && user.syncData) {
          ws.send(JSON.stringify({
            type: 'sync_update',
            data: user.syncData
          }));
        }
        
        return;
      }
      
      // WebRTC Signaling for Voice/Video Calls
      if (data.type === 'call-offer' || data.type === 'call-answer' || 
          data.type === 'ice-candidate' || data.type === 'call-end' ||
          data.type === 'call-reject') {
        if (data.to) {
          const recipientDevices = clients.get(data.to);
          if (recipientDevices) {
            // Send to all recipient's devices
            Object.values(recipientDevices).forEach(device => {
              if (device.ws && device.ws.readyState === WebSocket.OPEN) {
                console.log(`📞 Передача сигнала ${data.type} от ${data.from} к ${data.to}`);
                device.ws.send(JSON.stringify(data));
              }
            });
          } else {
            console.log(`⚠️ Получатель ${data.to} не в сети`);
            ws.send(JSON.stringify({
              type: 'call-error',
              error: 'Користувач не в мережі',
              callId: data.callId
            }));
          }
        }
        return;
      }
      
      // Relay message to recipient(s) - FIXED for multi-device
      if (data.type === 'signal' || data.type === 'message') {
        if (data.to) {
          const recipientDevices = clients.get(data.to);
          if (recipientDevices) {
            // Send to ALL recipient's devices
            let delivered = false;
            Object.values(recipientDevices).forEach(device => {
              if (device.ws && device.ws.readyState === WebSocket.OPEN) {
                device.ws.send(JSON.stringify(data));
                delivered = true;
              }
            });
            
            // Also send back to sender's other devices for sync
            if (data.from && data.from !== data.to) {
              const senderDevices = clients.get(data.from);
              if (senderDevices) {
                Object.entries(senderDevices).forEach(([deviceId, device]) => {
                  // Don't send back to the device that sent it
                  if (device.ws && device.ws.readyState === WebSocket.OPEN && 
                      deviceId !== ws.deviceId) {
                    device.ws.send(JSON.stringify({
                      ...data,
                      syncToDevice: true
                    }));
                  }
                });
              }
            }
            
            if (!delivered) {
              ws.send(JSON.stringify({
                type: 'delivery_failed',
                originalMessage: data
              }));
            }
          } else {
            ws.send(JSON.stringify({
              type: 'delivery_failed',
              originalMessage: data
            }));
          }
        }
      }
      
      // Broadcast to group/channel - FIXED for multi-device
      if (data.type === 'broadcast') {
        data.recipients?.forEach(recipientId => {
          const recipientDevices = clients.get(recipientId);
          if (recipientDevices) {
            Object.values(recipientDevices).forEach(device => {
              if (device.ws && device.ws.readyState === WebSocket.OPEN) {
                device.ws.send(JSON.stringify(data));
              }
            });
          }
        });
        
        // Sync to sender's other devices
        if (data.from) {
          const senderDevices = clients.get(data.from);
          if (senderDevices) {
            Object.entries(senderDevices).forEach(([deviceId, device]) => {
              if (device.ws && device.ws.readyState === WebSocket.OPEN && 
                  deviceId !== ws.deviceId) {
                device.ws.send(JSON.stringify({
                  ...data,
                  syncToDevice: true
                }));
              }
            });
          }
        }
      }
    } catch (error) {
      console.error('Ошибка обработки сообщения:', error);
    }
  });
  
  ws.on('close', () => {
    if (ws.userId && ws.deviceId) {
      console.log(`Пользователь ${ws.userId} (device: ${ws.deviceId}) отключился`);
      const userDevices = clients.get(ws.userId);
      if (userDevices) {
        delete userDevices[ws.deviceId];
        if (Object.keys(userDevices).length === 0) {
          clients.delete(ws.userId);
        }
      }
      broadcastOnlineUsers();
    }
  });
  
  ws.on('error', (error) => {
    console.error('WebSocket ошибка:', error);
  });
});

function broadcastOnlineUsers() {
  const onlineUsers = Array.from(getOnlineUsersWithDevices().keys());
  const message = JSON.stringify({
    type: 'online_users',
    users: onlineUsers
  });
  
  clients.forEach((devices) => {
    Object.values(devices).forEach(device => {
      if (device.ws && device.ws.readyState === WebSocket.OPEN) {
        device.ws.send(message);
      }
    });
  });
}

// Cleanup expired session tokens
setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessionTokens.entries()) {
    if (session.expiresAt < now) {
      sessionTokens.delete(token);
    }
  }
}, 60 * 60 * 1000); // Every hour

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Сервер запущен на http://localhost:${PORT}`);
});
