/**
 * Крестики-Нолики: P2P Мультиплеер через WebRTC (PeerJS)
 * Полная версия с проверками безопасности и детальными ошибками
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

    // ==================== ПРОВЕРКА ПОБЕДЫ ====================
    const WIN_LINES = [
        [0,1,2], [3,4,5], [6,7,8],
        [0,3,6], [1,4,7], [2,5,8],
        [0,4,8], [2,4,6]
    ];

    function checkWinner(board) {
        for (const line of WIN_LINES) {
            const a = line[0];
            const b = line[1];
            const c = line[2];
            if (board[a] && board[a] === board[b] && board[a] === board[c]) {
                return { winner: board[a], line: line };
            }
        }
        if (board.every(cell => cell !== null)) {
            return { winner: 'draw', line: null };
        }
        return null;
    }

    // ==================== ИИ БОТА ====================
    function getBotMove(board, symbol) {
        const opponent = symbol === 'X' ? 'O' : 'X';
        
        // 1. Выигрышный ход
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = symbol;
                const result = checkWinner(board);
                if (result && result.winner === symbol) { 
                    board[i] = null; 
                    return i; 
                }
                board[i] = null;
            }
        }
        
        // 2. Блокировка соперника
        for (let i = 0; i < 9; i++) {
            if (!board[i]) {
                board[i] = opponent;
                const result = checkWinner(board);
                if (result && result.winner === opponent) { 
                    board[i] = null; 
                    return i; 
                }
                board[i] = null;
            }
        }
        
        // 3. Центр
        if (!board[4]) return 4;
        
        // 4. Случайный свободный ход
        const empty = [];
        for (let i = 0; i < 9; i++) {
            if (board[i] === null) empty.push(i);
        }
        if (empty.length > 0) {
            return empty[Math.floor(Math.random() * empty.length)];
        }
        return undefined;
    }

    // ==================== P2P ЛОГИКА (PeerJS) ====================
    async function initPeerJS() {
        return new Promise((resolve, reject) => {
            // Если уже загружен - выходим
            if (typeof window.Peer !== 'undefined') { 
                resolve(); 
                return; 
            }
            
            const script = document.createElement('script');
            // Используем конкретную версию для стабильности
            script.src = 'https://unpkg.com/peerjs@1.5.2/dist/peerjs.min.js';
            
            script.onload = () => {
                if (typeof window.Peer !== 'undefined') {
                    resolve();
                } else {
                    reject(new Error('Скрипт PeerJS загрузился, но объект window.Peer не создан. Возможно, проблема в CDN.'));
                }
            };
            
            script.onerror = () => {
                reject(new Error('Не удалось загрузить скрипт PeerJS с CDN. Проверьте интернет-соединение или блокировщики рекламы.'));
            };
            
            document.head.appendChild(script);
        });
    }

    function createPeer() {
        try {
            // Проверка наличия Peer перед созданием
            if (typeof window.Peer === 'undefined') {
                throw new Error('Библиотека PeerJS не определена в window');
            }

            // Официальная конфигурация PeerJS Cloud
            state.peer = new window.Peer(generateId(), {
                host: '0.peerjs.com',
                port: 443,
                path: '/',
                key: 'peerjs', // Обязательный ключ для официального сервера
                secure: true,
                debug: 3
            });

        } catch (err) {
            alert('Критическая ошибка создания Peer: ' + String(err));
            state.isConnecting = false;
            showScreen('connect');
            return;
        }

        state.peer.on('open', (id) => {
            state.myId = id;
            console.log('My Peer ID:', id);
            
            if (state.screen === 'waiting') {
                document.getElementById('status-waiting').innerHTML = 
                    'Ожидание соперника...<br><b style="color:#e94560; font-size:1.3em; user-select:text">' + id + '</b><br><small>Скопируйте и отправьте другу</small>';
            } else {
                updateConnectStatus('ID создан: ' + id);
            }
        });

        state.peer.on('connection', (conn) => {
            if (state.conn && state.conn.open) { 
                conn.close(); 
                return; 
            }
            setupConnection(conn);
            state.mode = 'host';
            state.mySymbol = 'X';
            state.opponentSymbol = 'O';
            startGameUI();
        });

        state.peer.on('error', (err) => {
            console.error('PeerJS Error:', err);
            let errorMessage = 'Ошибка PeerJS: ';
            
            if (err.type === 'network') {
                errorMessage += 'Ошибка сети: сигнальный сервер недоступен. Проверьте интернет или попробуйте позже. Детали: ' + JSON.stringify(err);
            } else if (err.type === 'unavailable-id') {
                errorMessage += 'ID занят, пересоздаём... Детали: ' + JSON.stringify(err);
                state.peer.destroy();
                setTimeout(() => createPeer(), 1000);
                return;
            } else if (err.type === 'browser-incompatible') {
                errorMessage += 'Браузер не поддерживает WebRTC. Используйте Chrome/Firefox/Edge. Детали: ' + JSON.stringify(err);
            } else if (err.type === 'invalid-key') {
                errorMessage += 'Неверный API ключ. Детали: ' + JSON.stringify(err);
            } else if (err.type === 'server-error') {
                errorMessage += 'Ошибка сервера PeerJS. Детали: ' + JSON.stringify(err);
            } else {
                errorMessage += err.type + '. Полная ошибка: ' + JSON.stringify(err);
            }
            
            alert(errorMessage);
            state.isConnecting = false;
            showScreen('connect');
            updateConnectStatus('Произошла ошибка. Попробуйте снова.');
        });
    }

    function setupConnection(conn) {
        state.conn = conn;
        
        conn.on('open', () => {
            console.log('Connected to peer successfully');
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

        conn.on('error', (err) => {
            console.error('Connection error:', err);
            alert('Ошибка соединения с соперником: ' + JSON.stringify(err));
            onOpponentLeft();
        });
    }

    function handleNetworkData(data) {
        if (data.type === 'move') {
            applyMove(data.index, state.opponentSymbol);
        } else if (data.type === 'restart_request') {
            const confirmRestart = confirm('Соперник предлагает реванш! Согласны?');
            if (confirmRestart) {
                send({ type: 'restart_accept' });
                resetGame();
            }
        } else if (data.type === 'restart_accept') {
            resetGame();
        } else {
            console.warn('Получено неизвестное сообщение:', data);
        }
    }

    function send(data) {
        if (state.conn && state.conn.open) {
            state.conn.send(data);
        } else {
            console.warn('Попытка отправки данных при закрытом соединении');
        }
    }

    // ==================== ИГРОВАЯ ЛОГИКА ====================
    function createRoom() {
        if (state.isConnecting) {
            alert('Уже идёт подключение, подождите...');
            return;
        }
        state.isConnecting = true;
        state.mode = 'host';
        state.mySymbol = 'X';
        state.opponentSymbol = 'O';
        showScreen('waiting');
        updateWaitingStatus('Создание комнаты...');
        createPeer();
    }

    function joinRoom(id) {
        if (!id || id.trim() === '') {
            alert('Введите корректный ID комнаты');
            return;
        }
        if (state.isConnecting) {
            alert('Уже идёт подключение, подождите...');
            return;
        }
        if (!state.peer) {
            alert('Система ещё не готова, подождите пару секунд...');
            return;
        }

        state.isConnecting = true;
        state.mode = 'peer';
        state.mySymbol = 'O';
        state.opponentSymbol = 'X';
        
        showScreen('waiting');
        updateWaitingStatus('Подключение к сопернику...');
        
        try {
            const conn = state.peer.connect(id.trim());
            setupConnection(conn);
        } catch (err) {
            alert('Ошибка подключения к комнате: ' + String(err));
            state.isConnecting = false;
            showScreen('connect');
        }
    }

    function makeMove(index) {
        if (state.board[index] !== null) {
            console.warn('Попытка хода в занятую клетку:', index);
            return;
        }
        if (state.gameOver) {
            console.warn('Попытка хода после окончания игры');
            return;
        }
        if (state.currentTurn !== state.mySymbol) {
            console.warn('Попытка хода не в свой ход');
            return;
        }

        applyMove(index, state.mySymbol);
        send({ type: 'move', index: index });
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
        updateConnectStatus('Соперник отключился. Нажмите "Создать комнату" для новой игры.');
        state.isConnecting = false;
    }

    function leaveGame() {
        if (state.conn) {
            try { state.conn.close(); } catch (err) { console.warn(err); }
        }
        if (state.peer) {
            try { state.peer.destroy(); } catch (err) { console.warn(err); }
        }
        window.location.reload();
    }

    // ==================== РЕЖИМ С БОТОМ ====================
    function startBotGame() {
        state.mode = 'bot';
        state.botMode = true;
        state.mySymbol = 'X';
        state.opponentSymbol = 'O';
        state.board = Array(9).fill(null);
        state.currentTurn = 'X';
        state.gameOver = false;
        state.winner = null;
        state.winLine = null;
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

    // ==================== РЕНДЕРИНГ ИНТЕРФЕЙСА ====================
    function showScreen(name) {
        state.screen = name;
        const screens = document.querySelectorAll('.screen');
        for (let i = 0; i < screens.length; i++) {
            screens[i].classList.remove('active');
        }
        const targetScreen = document.getElementById('screen-' + name);
        if (targetScreen) {
            targetScreen.classList.add('active');
        } else {
            console.error('Экран не найден:', name);
        }
    }

    function startGameUI() {
        showScreen('game');
        if (state.mode === 'host') {
            document.getElementById('name-x').textContent = 'Вы (✕)';
            document.getElementById('name-o').textContent = 'Соперник (◯)';
        } else {
            document.getElementById('name-x').textContent = 'Соперник (✕)';
            document.getElementById('name-o').textContent = 'Вы (◯)';
        }
        updateStatus(state.mySymbol === 'X' ? 'Ваш ход ✕' : 'Ход соперника...');
        renderBoard();
        updateTurnIndicator();
        state.isConnecting = false;
    }

    function renderBoard() {
        const cells = document.querySelectorAll('.cell');
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            cell.textContent = '';
            cell.className = 'cell';
            cell.disabled = false;

            if (state.board[i] !== null) {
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
            
            if (state.mode !== 'bot' && state.currentTurn !== state.mySymbol && !state.gameOver) {
                cell.disabled = true;
            }
        }
    }

    function updateTurnIndicator() {
        const indX = document.getElementById('indicator-x');
        const indO = document.getElementById('indicator-o');
        if (!state.gameOver) {
            if (state.currentTurn === 'X') {
                indX.classList.add('active');
                indO.classList.remove('active');
            } else {
                indX.classList.remove('active');
                indO.classList.add('active');
            }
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

    // ==================== ИНИЦИАЛИЗАЦИЯ ====================
    async function init() {
        try {
            await initPeerJS();
            createPeer();
        } catch (e) {
            alert('Ошибка инициализации P2P: ' + String(e));
            updateConnectStatus('Ошибка загрузки библиотеки. Обновите страницу.');
        }

        const params = new URLSearchParams(window.location.search);
        const joinId = params.get('join');
        if (joinId) {
            setTimeout(() => joinRoom(joinId), 1000);
        }

        document.getElementById('btn-find').addEventListener('click', createRoom);
        
        document.getElementById('btn-join').addEventListener('click', () => {
            const id = prompt('Введите ID комнаты соперника:');
            if (id && id.trim() !== '') {
                joinRoom(id.trim());
            } else {
                alert('ID не введён или пустой');
            }
        });

        document.getElementById('btn-bot').addEventListener('click', startBotGame);
        
        document.getElementById('btn-cancel').addEventListener('click', () => {
            if (state.peer) {
                try { state.peer.destroy(); } catch (err) { console.warn(err); }
            }
            window.location.reload();
        });
        
        document.getElementById('btn-restart').addEventListener('click', requestRestart);
        document.getElementById('btn-leave').addEventListener('click', leaveGame);

        const cells = document.querySelectorAll('.cell');
        for (let i = 0; i < cells.length; i++) {
            cells[i].addEventListener('click', () => {
                const index = parseInt(cells[i].dataset.index);
                if (isNaN(index)) {
                    console.error('Некорректный индекс клетки');
                    return;
                }
                
                if (state.mode === 'bot' && state.currentTurn === 'X') {
                    applyMove(index, 'X');
                    if (!state.gameOver) makeBotMove();
                } else if (state.mode !== 'bot') {
                    makeMove(index);
                }
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

})();