/**
 * Крестики-Нолики: P2P Мультиплеер через WebRTC (PeerJS)
 */
(function() {
    'use strict';

    // ==================== СОСТОЯНИЕ ИГРЫ ====================
    const state = {
        screen: 'connect',
        mode: null,
        mySymbol: null,
        opponentSymbol: null,
        board: Array(9).fill(null),
        currentTurn: 'X',
        gameOver: false,
        winner: null,
        winLine: null,
        scores: { X: 0, O: 0 },
        peer: null,
        conn: null,
        myId: null,
        botMode: false,
        isConnecting: false
    };

    // ==================== УТИЛИТЫ ====================
    function generateId() {
        return Math.random().toString(36).substring(2, 8);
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
        // 1. Победа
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

    // ==================== P2P ЛОГИКА ====================
    async function initPeerJS() {
        return new Promise((resolve, reject) => {
            if (window.Peer) { resolve(); return; }
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/peerjs@1.5.2/dist/peerjs.min.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Не удалось загрузить PeerJS'));
            document.head.appendChild(script);
        });
    }

    function createPeer() {
        state.peer = new Peer(generateId(), {
            host: 'peerjs-server.herokuapp.com',
            port: 443,
            path: '/',
            secure: true,
            debug: 1
        });

        state.peer.on('open', (id) => {
            state.myId = id;
            console.log('My Peer ID:', id);
            
            if (state.screen === 'waiting') {
                document.getElementById('status-waiting').innerHTML = 
                    `Ожидание соперника...<br><b style="color:#e94560; font-size:1.3em; user-select:text">${id}</b><br><small>Скопируйте и отправьте другу</small>`;
            } else {
                updateConnectStatus(`ID создан: ${id}`);
            }
        });

        state.peer.on('connection', (conn) => {
            if (state.conn && state.conn.open) { conn.close(); return; }
            setupConnection(conn);
            state.mode = 'host';
            state.mySymbol = 'X';
            state.opponentSymbol = 'O';
            startGameUI();
        });

        state.peer.on('error', (err) => {
            console.error('PeerJS Error:', err);
            if (err.type === 'network') {
                alert('Ошибка сети: сигнальный сервер недоступен. Проверьте интернет или попробуйте позже.');
            } else if (err.type === 'unavailable-id') {
                state.peer.destroy();
                setTimeout(() => createPeer(), 1000);
            } else {
                alert('Ошибка: ' + err.type);
            }
            state.isConnecting = false;
        });
    }

    function setupConnection(conn) {
        state.conn = conn;
        
        conn.on('open', () => {
            if (state.mode === 'peer') startGameUI();
        });

        conn.on('data', (data) => handleNetworkData(data));
        conn.on('close', () => onOpponentLeft());
        conn.on('error', (err) => console.error('Conn error:', err));
    }

    function handleNetworkData(data) {
        if (data.type === 'move') applyMove(data.index, state.opponentSymbol);
        else if (data.type === 'restart_request') {
            if (confirm('Соперник предлагает реванш!')) {
                send({ type: 'restart_accept' });
                resetGame();
            }
        } else if (data.type === 'restart_accept') resetGame();
    }

    function send(data) {
        if (state.conn && state.conn.open) state.conn.send(data);
    }

    // ==================== ИГРОВАЯ ЛОГИКА ====================
    function createRoom() {
        if (state.isConnecting) return;
        state.isConnecting = true;
        state.mode = 'host';
        showScreen('waiting');
        updateWaitingStatus('Создание комнаты...');
        createPeer();
    }

    function joinRoom(id) {
        if (!id || state.isConnecting) return;
        state.isConnecting = true;
        state.mode = 'peer';
        state.mySymbol = 'O';
        state.opponentSymbol = 'X';
        
        showScreen('waiting');
        updateWaitingStatus('Подключение...');
        
        const conn = state.peer.connect(id);
        setupConnection(conn);
    }

    function makeMove(index) {
        if (state.board[index] || state.gameOver || state.currentTurn !== state.mySymbol) return;
        applyMove(index, state.mySymbol);
        send({ type: 'move', index });
    }

    function applyMove(index, symbol) {
        state.board[index] = symbol;
        renderBoard();

        const result = checkWinner(state.board);
        if (result) {
            state.gameOver = true;
            state.winner = result.winner;
            state.winLine = result.line;
            if (result.winner !== 'draw') state.scores[result.winner]++;
            renderBoard();
            updateScores();
            showGameResult();
        } else {
            state.currentTurn = symbol === 'X' ? 'O' : 'X';
            updateTurnIndicator();
            updateStatus(state.currentTurn === state.mySymbol ? 'Ваш ход' : 'Ход соперника...');
        }
    }

    function requestRestart() {
        if (state.mode === 'bot') resetGame();
        else {
            send({ type: 'restart_request' });
            updateStatus('Запрос отправлен...');
        }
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
        updateStatus(state.mySymbol === 'X' ? 'Новая партия! Ваш ход ✕' : 'Новая партия! Ход соперника...');
    }

    function onOpponentLeft() {
        state.conn = null;
        showScreen('connect');
        updateConnectStatus('Соперник отключился');
        state.isConnecting = false;
    }

    function leaveGame() {
        if (state.conn) state.conn.close();
        if (state.peer) state.peer.destroy();
        window.location.reload();
    }

    // ==================== BOT MODE ====================
    function startBotGame() {
        state.mode = 'bot';
        state.botMode = true;
        state.mySymbol = 'X';
        state.opponentSymbol = 'O';
        state.board = Array(9).fill(null);
        state.currentTurn = 'X';
        state.gameOver = false;
        showScreen('game');
        document.getElementById('name-o').textContent = 'Бот 🤖';
        updateStatus('Ваш ход ✕');
        renderBoard();
        updateTurnIndicator();
    }

    function makeBotMove() {
        setTimeout(() => {
            const idx = getBotMove([...state.board], 'O');
            if (idx !== undefined) applyMove(idx, 'O');
        }, 500 + Math.random() * 500);
    }

    // ==================== UI RENDERING ====================
    function showScreen(name) {
        state.screen = name;
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
        document.getElementById('screen-' + name).classList.add('active');
    }

    function startGameUI() {
        showScreen('game');
        document.getElementById('name-x').textContent = state.mode === 'host' ? 'Вы (✕)' : 'Соперник (✕)';
        document.getElementById('name-o').textContent = state.mode === 'host' ? 'Соперник (◯)' : 'Вы (◯)';
        updateStatus(state.mySymbol === 'X' ? 'Ваш ход ✕' : 'Ход соперника...');
        renderBoard();
        updateTurnIndicator();
        state.isConnecting = false;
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

            if (state.winLine && state.winLine.includes(i)) cell.classList.add('win');
            if (state.gameOver) cell.disabled = true;
            
            if (state.mode !== 'bot' && state.currentTurn !== state.mySymbol && !state.gameOver) {
                cell.disabled = true;
            }
        });
    }

    function updateTurnIndicator() {
        document.getElementById('indicator-x').classList.toggle('active', state.currentTurn === 'X');
        document.getElementById('indicator-o').classList.toggle('active', state.currentTurn === 'O');
    }

    function updateScores() {
        document.getElementById('score-x').textContent = state.scores.X;
        document.getElementById('score-o').textContent = state.scores.O;
    }

    function updateStatus(text) { document.getElementById('game-status').textContent = text; }
    function updateWaitingStatus(text) { document.getElementById('status-waiting').textContent = text; }
    function updateConnectStatus(text) { document.getElementById('status-connect').textContent = text; }

    function showGameResult() {
        document.getElementById('btn-restart').disabled = false;
        if (state.winner === 'draw') updateStatus('Ничья! 🤝');
        else if (state.winner === state.mySymbol) updateStatus('Вы победили! 🎉');
        else if (state.botMode && state.winner === 'O') updateStatus('Бот победил! 🤖');
        else updateStatus('Соперник победил! 😔');
    }

    // ==================== INIT ====================
    async function init() {
        try {
            await initPeerJS();
            createPeer();
        } catch (e) {
            updateConnectStatus('Ошибка загрузки библиотеки');
        }

        const params = new URLSearchParams(window.location.search);
        const joinId = params.get('join');
        if (joinId) setTimeout(() => joinRoom(joinId), 1000);

        document.getElementById('btn-find').addEventListener('click', createRoom);
        
        document.getElementById('btn-join').addEventListener('click', () => {
            const id = prompt('Введите ID комнаты соперника:');
            if (id) joinRoom(id.trim());
        });

        document.getElementById('btn-bot').addEventListener('click', startBotGame);
        document.getElementById('btn-cancel').addEventListener('click', () => {
            if (state.peer) state.peer.destroy();
            window.location.reload();
        });
        document.getElementById('btn-restart').addEventListener('click', requestRestart);
        document.getElementById('btn-leave').addEventListener('click', leaveGame);

        document.querySelectorAll('.cell').forEach(cell => {
            cell.addEventListener('click', () => {
                const index = parseInt(cell.dataset.index);
                if (state.mode === 'bot' && state.currentTurn === 'X') {
                    applyMove(index, 'X');
                    if (!state.gameOver) makeBotMove();
                } else if (state.mode !== 'bot') {
                    makeMove(index);
                }
            });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

})();