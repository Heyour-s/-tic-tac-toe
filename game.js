/**
 * Крестики-Нолики: Мультиплеер через BroadcastChannel + localStorage
 * 
 * Архитектура связи:
 * - BroadcastChannel: мгновенная доставка ходов между вкладками одного origin
 * - localStorage: резервный канал + хранение состояния комнаты для новых вкладок
 * - storage event: дублирует BroadcastChannel для совместимости
 */

(function() {
    'use strict';

    // ==================== КОНФИГУРАЦИЯ ====================
    const CONFIG = {
        HEARTBEAT_INTERVAL: 2000,
        HEARTBEAT_TIMEOUT: 5000,
        BOT_DELAY_MIN: 400,
        BOT_DELAY_MAX: 900,
        STORAGE_PREFIX: 'tictactoe_',
        CHANNEL_PREFIX: 'tictactoe_'
    };

    // ==================== СОСТОЯНИЕ ИГРЫ ====================
    const state = {
        screen: 'connect',
        mode: null,
        roomId: null,
        mySymbol: null,
        opponentSymbol: null,
        board: Array(9).fill(null),
        currentTurn: 'X',
        gameOver: false,
        winner: null,
        winLine: null,
        scores: { X: 0, O: 0 },
        playerId: generateId(),
        channel: null,
        heartbeatTimer: null,
        lastOpponentHeartbeat: 0,
        botMode: false
    };

    // ==================== УТИЛИТЫ ====================
    function generateId() {
        return Math.random().toString(36).substring(2, 10) + Date.now().toString(36);
    }

    function getStorageKey(key) {
        return CONFIG.STORAGE_PREFIX + key;
    }

    function getChannelName(roomId) {
        return CONFIG.CHANNEL_PREFIX + roomId;
    }

    // ==================== WIN CHECK ====================
    const WIN_LINES = [
        [0,1,2], [3,4,5], [6,7,8],
        [0,3,6], [1,4,7], [2,5,8],
        [0,4,8], [2,4,6]
    ];

    function checkWinner(board) {
        for (const line of WIN_LINES) {
            const [a, b, c] = line;
            if (board[a] && board[a] === board[b] && board[a] === board[c]) {
                return { winner: board[a], line };
            }
        }
        if (board.every(cell => cell !== null)) {
            return { winner: 'draw', line: null };
        }
        return null;
    }

    // ==================== BOT AI ====================
    function getBotMove(board, symbol) {
        const opponent = symbol === 'X' ? 'O' : 'X';
        
        // 1. Выигрышный ход
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = symbol;
                if (checkWinner(board)?.winner === symbol) { board[i] = null; return i; }
                board[i] = null;
            }
        }
        // 2. Блокировка
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = opponent;
                if (checkWinner(board)?.winner === opponent) { board[i] = null; return i; }
                board[i] = null;
            }
        }
        // 3. Центр
        if (!board[4]) return 4;
        // 4. Случайный
        const empty = board.map((v, i) => v === null ? i : null).filter(v => v !== null);
        return empty[Math.floor(Math.random() * empty.length)];
    }

    // ==================== МУЛЬТИПЛЕЕР ====================
    function initMultiplayer(roomId) {
        state.roomId = roomId;
        state.botMode = false;
        state.mode = 'multi';

        // BroadcastChannel — основной канал
        try {
            state.channel = new BroadcastChannel(getChannelName(roomId));
            state.channel.onmessage = (e) => handleNetworkMessage(e.data);
        } catch (err) {
            console.warn('BroadcastChannel не поддерживается, используем только localStorage');
        }

        // storage event — резервный канал
        window.addEventListener('storage', onStorageEvent);

        // Heartbeat
        state.lastOpponentHeartbeat = Date.now();
        startHeartbeat();

        // Объявляем о себе
        broadcast({ type: 'join', playerId: state.playerId });

        // Проверяем, есть ли уже игрок в комнате
        checkExistingPlayer();
    }

    function broadcast(msg) {
        msg.timestamp = Date.now();
        msg.senderId = state.playerId;

        if (state.channel) {
            try { state.channel.postMessage(msg); } catch(e) {}
        }

        const key = getStorageKey(state.roomId + '_msg');
        try { localStorage.setItem(key, JSON.stringify(msg)); } catch(e) {}
    }

    function onStorageEvent(e) {
        if (!state.roomId) return;
        const expectedKey = getStorageKey(state.roomId + '_msg');
        if (e.key === expectedKey && e.newValue) {
            try {
                const msg = JSON.parse(e.newValue);
                if (msg.senderId !== state.playerId) {
                    handleNetworkMessage(msg);
                }
            } catch(err) {}
        }
    }

    function handleNetworkMessage(msg) {
        if (msg.senderId === state.playerId) return;

        switch (msg.type) {
            case 'join':
                onOpponentJoined(msg);
                break;
            case 'move':
                onOpponentMove(msg.index);
                break;
            case 'restart_request':
                onRestartRequest();
                break;
            case 'restart_accept':
                onRestartAccept();
                break;
            case 'leave':
                onOpponentLeft();
                break;
            case 'heartbeat':
                state.lastOpponentHeartbeat = Date.now();
                break;
        }
    }

    function startHeartbeat() {
        if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
        state.heartbeatTimer = setInterval(() => {
            if (state.mode === 'multi' && !state.gameOver) {
                broadcast({ type: 'heartbeat' });
                if (Date.now() - state.lastOpponentHeartbeat > CONFIG.HEARTBEAT_TIMEOUT) {
                    onOpponentLeft();
                }
            }
        }, CONFIG.HEARTBEAT_INTERVAL);
    }

    function stopHeartbeat() {
        if (state.heartbeatTimer) {
            clearInterval(state.heartbeatTimer);
            state.heartbeatTimer = null;
        }
    }

    function checkExistingPlayer() {
        const roomKey = getStorageKey(state.roomId + '_room');
        try {
            const roomData = JSON.parse(localStorage.getItem(roomKey));
            if (roomData && roomData.playerX && roomData.playerX !== state.playerId) {
                assignSymbols('O');
                showScreen('game');
                updateStatus('Соперник найден! Вы играете за ◯');
                broadcast({ type: 'join_ack', playerId: state.playerId });
            } else {
                assignSymbols('X');
                saveRoomState();
                showScreen('waiting');
                updateWaitingStatus('Ожидание второго игрока... Откройте эту страницу в другой вкладке');
            }
        } catch(e) {
            assignSymbols('X');
            saveRoomState();
            showScreen('waiting');
            updateWaitingStatus('Ожидание второго игрока...');
        }
    }

    function saveRoomState() {
        const roomKey = getStorageKey(state.roomId + '_room');
        const data = {
            playerX: state.mySymbol === 'X' ? state.playerId : null,
            playerO: state.mySymbol === 'O' ? state.playerId : null,
            updatedAt: Date.now()
        };
        try { localStorage.setItem(roomKey, JSON.stringify(data)); } catch(e) {}
    }

    function onOpponentJoined(msg) {
        if (state.screen === 'waiting' && state.mySymbol === 'X') {
            showScreen('game');
            updateStatus('Соперник подключился! Ваш ход ✕');
            state.lastOpponentHeartbeat = Date.now();
        }
    }

    function assignSymbols(mySymbol) {
        state.mySymbol = mySymbol;
        state.opponentSymbol = mySymbol === 'X' ? 'O' : 'X';
    }

    // ==================== ИГРОВАЯ ЛОГИКА ====================
    function makeMove(index) {
        if (state.board[index] || state.gameOver) return;
        if (state.currentTurn !== state.mySymbol && !state.botMode) return;
        if (state.botMode && state.currentTurn !== 'X') return;

        applyMove(index, state.mySymbol);

        if (state.mode === 'multi') {
            broadcast({ type: 'move', index });
        } else if (state.botMode && !state.gameOver) {
            setTimeout(() => {
                const botIndex = getBotMove([...state.board], 'O');
                if (botIndex !== undefined) {
                    applyMove(botIndex, 'O');
                }
            }, CONFIG.BOT_DELAY_MIN + Math.random() * (CONFIG.BOT_DELAY_MAX - CONFIG.BOT_DELAY_MIN));
        }
    }

    function onOpponentMove(index) {
        if (state.board[index] || state.gameOver) return;
        applyMove(index, state.opponentSymbol);
    }

    function applyMove(index, symbol) {
        state.board[index] = symbol;
        renderBoard();

        const result = checkWinner(state.board);
        if (result) {
            state.gameOver = true;
            state.winner = result.winner;
            state.winLine = result.line;
            if (result.winner !== 'draw') {
                state.scores[result.winner]++;
            }
            renderBoard();
            updateScores();
            showGameResult();
        } else {
            state.currentTurn = symbol === 'X' ? 'O' : 'X';
            updateTurnIndicator();
            updateStatus(state.currentTurn === state.mySymbol 
                ? 'Ваш ход' 
                : 'Ход соперника...');
        }
    }

    function requestRestart() {
        if (state.mode === 'multi') {
            broadcast({ type: 'restart_request' });
            updateStatus('Запрос на реванш отправлен...');
            document.getElementById('btn-restart').disabled = true;
        } else {
            resetGame();
        }
    }

    function onRestartRequest() {
        updateStatus('Соперник предлагает реванш!');
        setTimeout(() => {
            broadcast({ type: 'restart_accept' });
            resetGame();
        }, 500);
    }

    function onRestartAccept() {
        resetGame();
    }

    function resetGame() {
        state.board = Array(9).fill(null);
        state.currentTurn = 'X';
        state.gameOver = false;
        state.winner = null;
        state.winLine = null;
        renderBoard();
        updateTurnIndicator();
        document.getElementById('btn-restart').disabled = true;
        
        if (state.mySymbol === 'X' || state.botMode) {
            updateStatus('Новая партия! Ваш ход ✕');
        } else {
            updateStatus('Новая партия! Ожидание хода соперника...');
        }
    }

    function onOpponentLeft() {
        stopHeartbeat();
        state.mode = null;
        showScreen('connect');
        updateConnectStatus('Соперник отключился');
        cleanupRoom();
    }

    function leaveGame() {
        if (state.mode === 'multi') {
            broadcast({ type: 'leave' });
            stopHeartbeat();
            cleanupRoom();
        }
        if (state.channel) {
            state.channel.close();
            state.channel = null;
        }
        window.removeEventListener('storage', onStorageEvent);
        
        state.mode = null;
        state.roomId = null;
        state.mySymbol = null;
        state.board = Array(9).fill(null);
        state.gameOver = false;
        state.winner = null;
        state.scores = { X: 0, O: 0 };
        
        showScreen('connect');
        updateConnectStatus('Нажмите «Найти соперника» и откройте эту страницу во второй вкладке');
    }

    function cleanupRoom() {
        if (state.roomId) {
            const roomKey = getStorageKey(state.roomId + '_room');
            try { localStorage.removeItem(roomKey); } catch(e) {}
        }
    }

    // ==================== РЕНДЕРИНГ ====================
    function showScreen(name) {
        state.screen = name;
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById('screen-' + name).classList.add('active');
    }

    function renderBoard() {
        const cells = document.querySelectorAll('.cell');
        cells.forEach((cell, i) => {
            cell.textContent = '';
            cell.className = 'cell';
            cell.disabled = false;

            if (state.board[i]) {
                cell.textContent = state.board[i] === 'X' ? '✕' : '◯';
                cell.classList.add(state.board[i].toLowerCase());
                cell.disabled = true;
            }

            if (state.winLine && state.winLine.includes(i)) {
                cell.classList.add('win');
            }

            if (state.gameOver) {
                cell.disabled = true;
            }
        });
    }

    function updateTurnIndicator() {
        const indX = document.getElementById('indicator-x');
        const indO = document.getElementById('indicator-o');
        if (!state.gameOver) {
            indX.classList.toggle('active', state.currentTurn === 'X');
            indO.classList.toggle('active', state.currentTurn === 'O');
        } else {
            indX.classList.remove('active');
            indO.classList.remove('active');
        }
    }

    function updateScores() {
        document.getElementById('score-x').textContent = state.scores.X;
        document.getElementById('score-o').textContent = state.scores.O;
    }

    function updateStatus(text) {
        document.getElementById('game-status').textContent = text;
    }

    function updateWaitingStatus(text) {
        document.getElementById('status-waiting').textContent = text;
    }

    function updateConnectStatus(text) {
        document.getElementById('status-connect').textContent = text;
    }

    function showGameResult() {
        document.getElementById('btn-restart').disabled = false;
        if (state.winner === 'draw') {
            updateStatus('Ничья! 🤝');
        } else if (state.winner === state.mySymbol) {
            updateStatus('Вы победили! 🎉');
        } else if (state.botMode && state.winner === 'O') {
            updateStatus('Бот победил! 🤖');
        } else {
            updateStatus('Соперник победил! 😔');
        }
    }

    // ==================== ИНИЦИАЛИЗАЦИЯ ====================
    function init() {
        const params = new URLSearchParams(window.location.search);
        const urlRoom = params.get('room');
        if (urlRoom) {
            document.getElementById('room-name').value = urlRoom;
        }

        document.getElementById('btn-find').addEventListener('click', () => {
            const room = document.getElementById('room-name').value.trim() || 'test-room';
            initMultiplayer(room);
        });

        document.getElementById('btn-bot').addEventListener('click', () => {
            state.mode = 'bot';
            state.botMode = true;
            assignSymbols('X');
            showScreen('game');
            document.getElementById('name-o').textContent = 'Бот 🤖';
            updateStatus('Ваш ход ✕');
            renderBoard();
            updateTurnIndicator();
        });

        document.getElementById('btn-cancel').addEventListener('click', () => {
            if (state.channel) {
                broadcast({ type: 'leave' });
                state.channel.close();
                state.channel = null;
            }
            stopHeartbeat();
            cleanupRoom();
            state.mode = null;
            state.roomId = null;
            showScreen('connect');
        });

        document.getElementById('btn-restart').addEventListener('click', requestRestart);
        document.getElementById('btn-leave').addEventListener('click', leaveGame);

        document.querySelectorAll('.cell').forEach(cell => {
            cell.addEventListener('click', () => {
                makeMove(parseInt(cell.dataset.index));
            });
        });

        window.addEventListener('beforeunload', () => {
            if (state.mode === 'multi') {
                broadcast({ type: 'leave' });
                cleanupRoom();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();