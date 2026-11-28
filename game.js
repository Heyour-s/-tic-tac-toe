/**
 * Крестики-Нолики: Настоящий P2P Мультиплеер через WebRTC (PeerJS)
 */
(function() {
    'use strict';

    // ==================== СОСТОЯНИЕ ИГРЫ ====================
    const state = {
        screen: 'connect',      // connect | waiting | game
        mode: null,             // 'host' | 'peer' | 'bot'
        mySymbol: null,         // 'X' (Host) | 'O' (Peer)
        board: Array(9).fill(null),
        currentTurn: 'X',       // X всегда ходит первым (Host)
        gameOver: false,
        winner: null,
        winLine: null,
        scores: { X: 0, O: 0 },
        peer: null,             // Объект PeerJS
        conn: null,             // Текущее соединение
        myId: null,             // Мой PeerJS ID
        botMode: false
    };

    // ==================== УТИЛИТЫ ====================
    function generateId() {
        return Math.random().toString(36).substring(2, 10);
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

    // ==================== P2P ЛОГИКА (PeerJS) ====================
    async function initPeerJS() {
        // Загружаем библиотеку PeerJS динамически
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/peerjs@1.5.2/dist/peerjs.min.js';
            script.onload = resolve;
            script.onerror = reject;
            document.head.appendChild(script);
        });

        // Инициализируем Peer с публичным сервером
        state.peer = new Peer(generateId(), {
            host: '0.peerjs.com',
            port: 443,
            secure: true,
            debug: 2
        });

        state.peer.on('open', (id) => {
            state.myId = id;
            console.log('My Peer ID:', id);
            updateConnectStatus(`Ваш ID комнаты: ${id}. Скопируйте его и отправьте другу.`);
            
            // Если мы уже ждём подключения (нажали "Создать")
            if (state.screen === 'waiting') {
                document.getElementById('status-waiting').innerHTML = 
                    `Ожидание соперника...<br><b>Ваш ID:</b> <span style="color:#e94560; user-select:text">${id}</span>`;
            }
        });

        state.peer.on('connection', (conn) => {
            // Кто-то подключился к нам (мы Host)
            if (state.conn) {
                conn.close(); // Только один соперник
                return;
            }
            setupConnection(conn);
            state.mode = 'host';
            state.mySymbol = 'X';
            startGameUI();
        });

        state.peer.on('error', (err) => {
            console.error('PeerJS Error:', err);
            alert('Ошибка соединения: ' + err.type);
        });
    }

    function setupConnection(conn) {
        state.conn = conn;
        
        conn.on('open', () => {
            console.log('Connected to peer');
            if (state.mode === 'peer') {
                startGameUI();
            }
        });

        conn.on('data', (data) => {
            handleNetworkData(data);
        });

        conn.on('close', () => {
            onOpponentLeft();
        });
    }

    function handleNetworkData(data) {
        if (data.type === 'move') {
            applyMove(data.index, state.opponentSymbol);
        } else if (data.type === 'restart_request') {
            if (confirm('Соперник предлагает реванш!')) {
                send({ type: 'restart_accept' });
                resetGame();
            }
        } else if (data.type === 'restart_accept') {
            resetGame();
        }
    }

    function send(data) {
        if (state.conn && state.conn.open) {
            state.conn.send(data);
        }
    }

    // ==================== ИГРОВАЯ ЛОГИКА ====================
    function createRoom() {
        state.mode = 'host';
        state.mySymbol = 'X';
        state.opponentSymbol = 'O';
        showScreen('waiting');
        // Ждём события 'open' от PeerJS, чтобы показать ID
    }

    function joinRoom(id) {
        if (!id) return alert('Введите ID комнаты');
        state.mode = 'peer';
        state.mySymbol = 'O';
        state.opponentSymbol = 'X';
        
        const conn = state.peer.connect(id);
        setupConnection(conn);
        showScreen('waiting');
        updateWaitingStatus('Подключение к сопернику...');
    }

    function makeMove(index) {
        if (state.board[index] || state.gameOver) return;
        if (state.currentTurn !== state.mySymbol) return;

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
        if (state.mode === 'bot') {
            resetGame();
        } else {
            send({ type: 'restart_request' });
            updateStatus('Запрос на реванш отправлен...');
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
    }

    function leaveGame() {
        if (state.conn) state.conn.close();
        if (state.peer) state.peer.destroy();
        window.location.reload(); // Простой способ сбросить всё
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
            
            // Блокируем клетки, если не наш ход в мультиплеере
            if (state.mode !== 'bot' && state.currentTurn !== state.mySymbol && !state.gameOver) {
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
        await initPeerJS();

        // Кнопка "Найти соперника" теперь работает как "Создать комнату"
        document.getElementById('btn-find').addEventListener('click', () => {
            createRoom();
        });

        // Добавим поле для ввода ID, если его нет в HTML, или используем prompt для простоты
        // Для удобства добавим логику: если в URL есть ?join=ID, то сразу подключаемся
        const params = new URLSearchParams(window.location.search);
        const joinId = params.get('join');
        if (joinId) {
            joinRoom(joinId);
        }

        // Обработчик для кнопки "Присоединиться" (можно добавить в HTML или использовать prompt)
        // Пока сделаем через prompt для теста, или можно добавить кнопку в HTML
        const btnJoin = document.createElement('button');
        btnJoin.textContent = 'Присоединиться по ID';
        btnJoin.className = 'btn btn-secondary';
        btnJoin.style.marginTop = '10px';
        btnJoin.addEventListener('click', () => {
            const id = prompt('Введите ID комнаты соперника:');
            if (id) joinRoom(id);
        });
        document.querySelector('.room-input').after(btnJoin);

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