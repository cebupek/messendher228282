// =============================================================================
// MULTI-DEVICE & MULTI-ACCOUNT EXTENSIONS
// Цей файл додає підтримку кількох пристроїв та акаунтів
// Підключити ПІСЛЯ app.js: <script src="app-multi-device.js"></script>
// =============================================================================

// Extend global state
let currentDeviceId = null;
let sessionToken = null;
let registeredDevices = [];
let accounts = []; // Array of {username, token, deviceId}

// Initialize device ID
(function initDevice() {
    let deviceId = localStorage.getItem('deviceId');
    if (!deviceId) {
        deviceId = 'device-' + Math.random().toString(36).substr(2, 9) + '-' + Date.now();
        localStorage.setItem('deviceId', deviceId);
    }
    currentDeviceId = deviceId;
    console.log('Device ID:', currentDeviceId);
})();

// Get device info
function getDeviceInfo() {
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const platform = navigator.platform || 'Unknown';
    const browser = navigator.userAgent.split(/[()]/)[1] || 'Unknown Browser';
    
    return {
        type: isMobile ? 'Mobile' : 'Desktop',
        platform: platform,
        browser: browser.split(' ')[0],
        lastSeen: Date.now()
    };
}

// Multi-account functions
function loadAccounts() {
    const savedAccounts = localStorage.getItem('accounts');
    accounts = savedAccounts ? JSON.parse(savedAccounts) : [];
    console.log('Loaded accounts:', accounts.length);
}

function saveAccounts() {
    localStorage.setItem('accounts', JSON.stringify(accounts));
}

function addAccount(username, token) {
    if (accounts.length >= 2) {
        alert('Максимум 2 акаунти на пристрої');
        return false;
    }
    
    if (accounts.find(a => a.username === username)) {
        return true;
    }
    
    accounts.push({
        username,
        token,
        deviceId: currentDeviceId,
        addedAt: Date.now()
    });
    
    saveAccounts();
    return true;
}

// Override original register function
const _originalRegister = window.register;
window.register = async function() {
    const username = document.getElementById('regUsername').value.trim();
    const password = document.getElementById('regPassword').value;
    const hint = document.getElementById('regHint').value.trim();
    const recoveryPassword = document.getElementById('regRecoveryPassword')?.value || '';

    if (!username || !password) {
        alert('Заповніть всі поля');
        return;
    }

    const users = JSON.parse(localStorage.getItem('users') || '{}');
    
    if (users[username]) {
        alert('Користувач вже існує');
        return;
    }
    
    addUsernameToSearchDB(username);

    try {
        const keys = await generateKeyPair();
        const hashedPassword = hashPassword(password);
        const hashedRecoveryPassword = recoveryPassword ? hashPassword(recoveryPassword) : null;
        
        users[username] = {
            password: hashedPassword,
            hint: hint,
            publicKey: keys.publicKey,
            privateKey: keys.privateKey,
            avatar: null,
            createdAt: Date.now(),
            recoveryPassword: hashedRecoveryPassword
        };
        localStorage.setItem('users', JSON.stringify(users));
        
        const response = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                username,
                publicKey: keys.publicKey,
                password: hashedPassword,
                recoveryPassword: hashedRecoveryPassword
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            alert('✅ Реєстрація успішна!');
        }
        
        showLogin();
    } catch (error) {
        console.error('Error:', error);
        alert('Помилка реєстрації: ' + error.message);
    }
};

// Override original login function
const _originalLogin = window.login;
window.login = async function() {
    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value;

    if (!username || !password) {
        alert('Заповніть всі поля');
        return;
    }

    const users = JSON.parse(localStorage.getItem('users') || '{}');
    const user = users[username];
    const hashedPassword = hashPassword(password);

    if (!user || (user.password !== hashedPassword && user.recoveryPassword !== hashedPassword)) {
        alert('Невірний логін або пароль');
        return;
    }

    try {
        const response = await fetch('/api/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username,
                password: hashedPassword,
                deviceId: currentDeviceId,
                deviceInfo: getDeviceInfo()
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            sessionToken = data.token;
            currentDeviceId = data.deviceId;
            
            addAccount(username, sessionToken);
            localStorage.setItem('deviceId', currentDeviceId);
            localStorage.setItem('sessionToken', sessionToken);
            
            currentUser = { username, ...user };
            localStorage.setItem('currentUser', JSON.stringify(currentUser));
            
            startApp();
        }
    } catch (error) {
        console.error('Login error:', error);
        // Fallback to local login
        currentUser = { username, ...user };
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        startApp();
    }
};

// Session validation
async function validateSession() {
    const token = localStorage.getItem('sessionToken');
    if (!token) return false;
    
    try {
        const response = await fetch('/api/validate-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token })
        });
        
        const data = await response.json();
        return data.valid;
    } catch (error) {
        return false;
    }
}

// Override WebSocket connection
const _originalConnectWebSocket = window.connectWebSocket;
window.connectWebSocket = function() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}`;
    
    ws = new WebSocket(wsUrl);
    
    ws.onopen = () => {
        console.log('WebSocket connected');
        ws.send(JSON.stringify({
            type: 'register',
            userId: currentUser.username,
            deviceId: currentDeviceId,
            deviceInfo: getDeviceInfo()
        }));
        
        document.body.classList.add('connected');
        document.body.classList.remove('disconnected');
    };
    
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        handleWebSocketMessageExtended(data);
    };
    
    ws.onclose = () => {
        console.log('WebSocket disconnected');
        document.body.classList.remove('connected');
        document.body.classList.add('disconnected');
        
        setTimeout(() => {
            if (currentUser) connectWebSocket();
        }, 3000);
    };
};

// Extended message handler
function handleWebSocketMessageExtended(data) {
    switch (data.type) {
        case 'new_device_login':
            showNotification(`Новий вхід: ${data.deviceInfo} (${new Date(data.timestamp).toLocaleString()})`);
            break;
        case 'device_kicked':
            alert(data.message || 'Вас відключили з іншого пристрою');
            logout();
            break;
        case 'sync_update':
            handleSyncUpdate(data);
            break;
        default:
            // Call original handler if exists
            if (window.handleWebSocketMessage) {
                window.handleWebSocketMessage(data);
            }
    }
}

function handleSyncUpdate(data) {
    if (!data.data || !data.data.chats) return;
    
    const serverChats = data.data.chats;
    serverChats.forEach(serverChat => {
        const localChat = chats.find(c => c.id === serverChat.id);
        if (!localChat) {
            chats.push(serverChat);
        } else {
            serverChat.messages?.forEach(msg => {
                if (!localChat.messages.find(m => m.id === msg.id)) {
                    localChat.messages.push(msg);
                }
            });
            localChat.messages.sort((a, b) => a.timestamp - b.timestamp);
        }
    });
    
    saveChats();
    renderChatsList();
    if (currentChat) renderMessages();
}

// Device management
async function showDevicesManager() {
    if (!currentUser) return;
    
    try {
        const response = await fetch(`/api/devices/${currentUser.username}`);
        const data = await response.json();
        
        if (data.devices) {
            registeredDevices = data.devices;
            renderDevicesModal();
        }
    } catch (error) {
        console.error('Error loading devices:', error);
    }
}

function renderDevicesModal() {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.id = 'devicesModal';
    modal.style.display = 'flex';
    
    modal.innerHTML = `
        <div class="modal-content" style="max-width: 600px;">
            <div class="modal-header">
                <h2>🔧 Мої пристрої</h2>
                <button onclick="closeDevicesModal()" class="close-btn">✕</button>
            </div>
            <div class="devices-list">
                ${registeredDevices.map(device => `
                    <div class="device-item ${device.deviceId === currentDeviceId ? 'current-device' : ''}">
                        <div class="device-info">
                            <strong>${device.deviceInfo || 'Невідомий пристрій'}</strong>
                            <div class="device-details">
                                ${device.deviceId === currentDeviceId ? '<span class="badge">Поточний</span>' : ''}
                                <span class="${device.isOnline ? 'status-online' : 'status-offline'}">
                                    ${device.isOnline ? '🟢 Онлайн' : '⚪ Офлайн'}
                                </span>
                            </div>
                            <small>Останній вхід: ${new Date(device.lastSeen).toLocaleString()}</small>
                        </div>
                        ${device.deviceId !== currentDeviceId ? `
                            <button onclick="kickDevice('${device.deviceId}')" class="btn-danger">
                                Відключити
                            </button>
                        ` : ''}
                    </div>
                `).join('')}
            </div>
        </div>
    `;
    
    document.body.appendChild(modal);
}

window.closeDevicesModal = function() {
    const modal = document.getElementById('devicesModal');
    if (modal) modal.remove();
};

window.kickDevice = async function(deviceId) {
    if (!confirm('Відключити цей пристрій?')) return;
    
    try {
        const response = await fetch('/api/devices/kick', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: currentUser.username,
                deviceId: deviceId
            })
        });
        
        if (response.ok) {
            alert('Пристрій відключено');
            closeDevicesModal();
            showDevicesManager();
        }
    } catch (error) {
        alert('Помилка відключення');
    }
};

// Initialize on load
loadAccounts();

console.log('✅ Multi-device extensions loaded');
