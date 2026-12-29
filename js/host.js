/**
 * HOST.JS - LÔ TÔ TẾT ĐẠI CÁT
 * Phiên bản hoàn chỉnh:
 * - Bảo mật Mức 1 + Mức 2 (hostUid, khóa & đối chiếu vé chống F12)
 * - Hỗ trợ nhiều người cùng "Kinh" (Đồng chiến thắng) + VAR từng vé
 * - Lồng cầu vật lý 2D (trọng lực rơi đáy + xoáy khí khi quay)
 * - Bảng số hệ thống 9 cột chuẩn vé dò (1-9, 10-19, ..., 80-90)
 * - Nhập số vé trực tiếp cho từng người chơi
 */

let roomId = null;
let hostUid = null;
let allNumbersPool = [];
let drawnHistory = [];
let isGameRunning = false;
let isSpinning = false;
let autoDrawInterval = null;

let startConfirmState = false;
let deleteConfirmState = false;
let resetConfirmState = false;

let varTimeout = null;

// Quản lý phiên kiểm tra nhiều người cùng Kinh
const CLAIM_WAIT_SECONDS = 4;
let claimWindowTimer = null;
let claimWindowRemaining = 0;
let isClaimWindowStarted = false;
let currentEvaluatedClaims = [];

// Lưu dữ liệu người chơi và bản sao vé đã khóa khi bắt đầu ván
let latestPlayersData = {};
let lockedPlayerTickets = {};

// Biến mô phỏng vật lý lồng cầu 2D
const CAGE_BALL_COUNT = 28;
const CAGE_BALL_RADIUS = 7; // Khớp kích thước 14px trong CSS
let cageBallsData = [];
let cageBallsInitialized = false;
let cageAnimFrameId = null;
let lastPhysicsTime = 0;

document.addEventListener('DOMContentLoaded', () => {
    initBoardUI();
    initCageBalls();

    ensureAnonymousAuth()
        .then((user) => {
            hostUid = user.uid;
            initRoom();
        })
        .catch((err) => {
            console.error("Lỗi xác thực Firebase Auth:", err);
            showToast("❌ Lỗi xác thực! Hãy kiểm tra Anonymous Auth trên Firebase.");
        });
});

function initRoom() {
    const urlParams = new URLSearchParams(window.location.search);
    roomId = urlParams.get('room');

    if (!roomId) {
        roomId = Math.floor(100000 + Math.random() * 900000).toString();
        db.ref(`rooms/${roomId}`).set({
            hostUid: hostUid,
            status: 'WAITING',
            current_number: 0,
            history: [],
            created_at: Date.now()
        }).then(() => {
            window.history.pushState({}, '', `?room=${roomId}`);
            document.getElementById('display-room-id').innerText = roomId;
            setupListeners();
        }).catch((err) => {
            console.error("Lỗi tạo phòng:", err);
            showToast("❌ Không thể tạo phòng. Vui lòng tải lại trang!");
        });
    } else {
        db.ref(`rooms/${roomId}`).once('value', (snapshot) => {
            if (!snapshot.exists()) {
                alert("⚠️ Phòng này không tồn tại hoặc đã bị xoá!");
                window.location.href = 'index.html';
                return;
            }

            const roomData = snapshot.val();
            if (roomData.hostUid !== hostUid) {
                alert("⛔ Bạn không phải Nhà cái của phòng này!");
                window.location.href = 'index.html';
                return;
            }

            document.getElementById('display-room-id').innerText = roomId;
            restoreRoomStateOnHost(roomData);
            setupListeners();
        }).catch((err) => {
            console.error("Lỗi kiểm tra phòng:", err);
            showToast("❌ Không có quyền truy cập phòng!");
        });
    }
}

/**
 * Khôi phục trạng thái bàn chơi nếu Nhà cái F5 tải lại trang
 */
function restoreRoomStateOnHost(roomData) {
    latestPlayersData = roomData.players || {};

    let restoredHistory = [];
    if (Array.isArray(roomData.history)) {
        restoredHistory = roomData.history.map(Number);
    } else if (roomData.history && typeof roomData.history === 'object') {
        restoredHistory = Object.values(roomData.history).map(Number);
    }
    drawnHistory = restoredHistory;

    const drawnSet = new Set(drawnHistory);
    allNumbersPool = [];
    for (let i = 1; i <= 90; i++) {
        if (!drawnSet.has(i)) allNumbersPool.push(i);
    }
    for (let i = allNumbersPool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [allNumbersPool[i], allNumbersPool[j]] = [allNumbersPool[j], allNumbersPool[i]];
    }

    drawnHistory.forEach(num => {
        const cell = document.getElementById(`cell-${num}`);
        if (cell) cell.classList.add('active');
    });

    if (drawnHistory.length > 0) {
        const lastNum = drawnHistory[drawnHistory.length - 1];
        const currentEl = document.getElementById('current-num');
        currentEl.innerText = lastNum;
        currentEl.classList.remove('hidden');
        updateProgressBar();
        renderRecentNumbers();
    }

    if (roomData.status === 'PLAYING') {
        isGameRunning = true;
        document.getElementById('btn-draw').disabled = false;
        document.getElementById('btn-start').innerText = "VÁN ĐANG CHẠY";
        document.getElementById('btn-start').disabled = true;
        lockAllValidPlayerTickets();
    } else if (roomData.status === 'ENDED') {
        isGameRunning = false;
        document.getElementById('btn-draw').disabled = true;
        document.getElementById('btn-start').innerText = "VÁN ĐÃ KẾT THÚC";
        document.getElementById('btn-start').disabled = true;
        lockAllValidPlayerTickets();
    }
}

function setupListeners() {
    db.ref(`rooms/${roomId}/players`).on('value', (snapshot) => {
        latestPlayersData = snapshot.val() || {};
        renderPlayerList(latestPlayersData);
    });

    db.ref(`rooms/${roomId}/claims`).on('value', (snapshot) => {
        handleClaimsUpdate(snapshot.val());
    });
}

/**
 * Vẽ bảng số hệ thống 9 cột chuẩn Lô Tô:
 * Cột 1: 1-9 | Cột 2: 10-19 | ... | Cột 9: 80-90
 */
function initBoardUI() {
    const board = document.getElementById('loto-board');
    if (!board) return;
    board.innerHTML = '';

    const columns = [
        Array.from({ length: 9 }, (_, i) => i + 1),       // Cột 1: 1..9 (9 số)
        Array.from({ length: 10 }, (_, i) => i + 10),     // Cột 2: 10..19 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 20),     // Cột 3: 20..29 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 30),     // Cột 4: 30..39 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 40),     // Cột 5: 40..49 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 50),     // Cột 6: 50..59 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 60),     // Cột 7: 60..69 (10 số)
        Array.from({ length: 10 }, (_, i) => i + 70),     // Cột 8: 70..79 (10 số)
        Array.from({ length: 11 }, (_, i) => i + 80)      // Cột 9: 80..90 (11 số)
    ];

    for (let row = 0; row < 11; row++) {
        for (let col = 0; col < 9; col++) {
            const num = columns[col][row];
            if (num !== undefined) {
                const cell = document.createElement('div');
                cell.id = `cell-${num}`;
                cell.className = "number-cell";
                cell.innerText = num;
                board.appendChild(cell);
            } else {
                const emptySlot = document.createElement('div');
                emptySlot.className = "number-cell-empty";
                board.appendChild(emptySlot);
            }
        }
    }
}

function renderPlayerList(players) {
    const listContainer = document.getElementById('player-list');
    const countDisplay = document.getElementById('player-count');
    if (!listContainer) return;

    listContainer.innerHTML = '';
    if (!players || Object.keys(players).length === 0) {
        countDisplay.innerText = "0";
        listContainer.innerHTML = '<p class="text-center text-[10px] text-yellow-900/50 italic py-4">Chưa có khách vào...</p>';
        return;
    }

    const entries = Object.entries(players);
    countDisplay.innerText = entries.length;

    entries.forEach(([id, data]) => {
        const maxV = data.maxTickets || 0;
        const isApproved = maxV > 0;
        const isReady = data.status === 'READY';

        const item = document.createElement('div');
        let statusClass = '';
        if (!isApproved) statusClass = 'bg-red-600/20 border-red-500 animate-pulse';
        else if (isReady) statusClass = 'bg-green-900/30 border-green-500 shadow-[0_0_10px_rgba(34,197,94,0.2)]';
        else statusClass = 'bg-red-950/20 border-red-900/50';

        item.className = `flex justify-between items-center p-2 rounded-xl border mb-2 transition-all ${statusClass}`;

        item.innerHTML = `
            <div class="flex flex-col flex-1 min-w-0">
                <div class="flex items-center gap-2">
                    <div class="w-1.5 h-1.5 rounded-full shrink-0 ${isReady ? 'bg-green-400 shadow-[0_0_5px_#4ade80]' : 'bg-slate-600'}"></div>
                    <span class="font-bold text-xs truncate ${isApproved ? 'text-green-100' : 'text-red-400'}">${escapeHtml(data.name)}</span>
                </div>
                <span class="text-[8px] font-bold uppercase mt-0.5 ${isApproved ? 'text-yellow-600' : 'text-red-500'}">
                    ${isApproved ? (isReady ? '✅ ĐÃ CHỐT VÉ' : `Hạn mức: ${maxV} vé`) : '⚠️ CHỜ CẤP VÉ'}
                </span>
            </div>
            
            <div class="flex items-center gap-1 bg-black/40 p-1 rounded-lg ml-2 shrink-0">
                <button onclick="changeMaxTickets('${id}', ${Math.max(0, maxV - 1)})" 
                    class="bg-red-700 hover:bg-red-600 text-white w-6 h-6 rounded border border-red-500 flex items-center justify-center font-bold transition-colors">-</button>
                
                <input type="number" min="0" max="6" value="${maxV}"
                    title="Nhập số vé (0-6) rồi nhấn Enter"
                    onfocus="this.select()"
                    onchange="handleTicketInput('${id}', this)"
                    onkeydown="if(event.key==='Enter'){ this.blur(); }"
                    class="ticket-count-input w-7 h-6 bg-red-950/90 text-yellow-300 text-xs font-black text-center rounded border border-yellow-600/60 focus:border-yellow-400 focus:outline-none">
                
                <button onclick="changeMaxTickets('${id}', ${Math.min(6, maxV + 1)})" 
                    class="bg-green-700 hover:bg-green-600 text-white w-6 h-6 rounded border border-green-500 flex items-center justify-center font-bold transition-colors">+</button>

                <button onclick="kickPlayer('${id}')" 
                    class="ml-1 bg-slate-700 hover:bg-slate-600 text-white w-6 h-6 rounded border border-slate-500 flex items-center justify-center font-bold transition-colors" title="Đuổi khỏi phòng">
                    ✕
                </button>
            </div>
        `;
        listContainer.appendChild(item);
    });
}

function handleTicketInput(pId, inputEl) {
    let val = parseInt(inputEl.value, 10);
    if (isNaN(val)) val = 0;
    val = Math.max(0, Math.min(6, val));
    inputEl.value = val;
    changeMaxTickets(pId, val);
}

function changeMaxTickets(pId, newVal) {
    if (newVal < 0 || newVal > 6) return;
    db.ref(`rooms/${roomId}/players/${pId}`).update({ maxTickets: newVal });
}

// --- KIỂM TRA & KHÓA VÉ HỢP LỆ (CHỐNG GIAN LẬN) ---

function isValidTicketStructure(ticket) {
    if (!Array.isArray(ticket) || ticket.length !== 3) return false;
    const uniqueNums = new Set();

    for (const row of ticket) {
        if (!Array.isArray(row) || row.length !== 9) return false;
        let rowCount = 0;
        for (const cell of row) {
            const num = Number(cell);
            if (!Number.isInteger(num) || num < 0 || num > 90) return false;
            if (num !== 0) {
                rowCount++;
                uniqueNums.add(num);
            }
        }
        if (rowCount !== 5) return false;
    }

    return uniqueNums.size === 15;
}

function lockAllValidPlayerTickets() {
    lockedPlayerTickets = {};
    Object.entries(latestPlayersData || {}).forEach(([pId, pData]) => {
        const maxV = Number(pData.maxTickets || 0);
        const tickets = Array.isArray(pData.tickets) ? pData.tickets : [];

        if (maxV > 0 && tickets.length > 0 && tickets.length <= maxV && tickets.every(isValidTicketStructure)) {
            lockedPlayerTickets[pId] = JSON.parse(JSON.stringify(tickets));
        }
    });
}

function doesRowExistInPlayerTickets(pId, winningRow) {
    const tickets = lockedPlayerTickets[pId];
    if (!Array.isArray(tickets) || tickets.length === 0) return false;
    if (!Array.isArray(winningRow) || winningRow.length !== 5) return false;

    const claimSorted = winningRow.map(Number).slice().sort((a, b) => a - b);

    return tickets.some(ticket =>
        ticket.some(row => {
            const rowNums = row.filter(n => Number(n) !== 0).map(Number).sort((a, b) => a - b);
            if (rowNums.length !== claimSorted.length) return false;
            return rowNums.every((val, idx) => val === claimSorted[idx]);
        })
    );
}

// --- NÚT BẮT ĐẦU ---
function handleStartGame() {
    const btn = document.getElementById('btn-start');
    if (!startConfirmState) {
        startConfirmState = true;
        btn.innerText = "🛑 SẴN SÀNG?";
        btn.style.backgroundColor = "#f97316";
        setTimeout(() => {
            startConfirmState = false;
            if (!btn.disabled) {
                btn.innerText = "BẮT ĐẦU";
                btn.style.backgroundColor = "#16a34a";
            }
        }, 3000);
    } else {
        startConfirmState = false;
        startGame();
    }
}

// --- NÚT RESET ---
function forceResetGame() {
    const btn = document.getElementById('btn-reset-game');
    if (!resetConfirmState) {
        resetConfirmState = true;
        btn.innerText = "🔄 TẠO VÁN MỚI?";
        btn.classList.add('bg-orange-600', 'animate-pulse');
        setTimeout(() => {
            resetConfirmState = false;
            btn.innerText = "RESET";
            btn.classList.remove('bg-orange-600', 'animate-pulse');
        }, 3000);
    } else {
        resetConfirmState = false;
        isGameRunning = false;
        isSpinning = false;
        if (autoDrawInterval) {
            clearInterval(autoDrawInterval);
            autoDrawInterval = null;
        }
        document.getElementById('auto-draw-toggle').checked = false;

        clearAllVarTimers();
        isClaimWindowStarted = false;
        currentEvaluatedClaims = [];
        lockedPlayerTickets = {};
        document.getElementById('winner-modal').classList.add('hidden');

        db.ref(`rooms/${roomId}`).update({
            status: 'WAITING',
            current_number: 0,
            history: [],
            winner: null,
            claims: null,
            var_result: null
        });

        drawnHistory = [];
        allNumbersPool = [];
        initBoardUI();
        document.getElementById('current-num').classList.add('hidden');
        document.getElementById('btn-draw').disabled = true;
        updateProgressBar();
        renderRecentNumbers();

        const btnStart = document.getElementById('btn-start');
        btnStart.innerText = "BẮT ĐẦU";
        btnStart.disabled = false;
        btnStart.style.backgroundColor = "#16a34a";

        showToast("♻️ Reset thành công!");
    }
}

// --- NÚT XOÁ PHÒNG ---
function handleDeleteRoom() {
    const btn = document.getElementById('btn-delete');
    if (!deleteConfirmState) {
        deleteConfirmState = true;
        btn.innerText = "⚠️ XÁC NHẬN XOÁ?";
        btn.classList.add('bg-red-600', 'text-white', 'animate-pulse');
        setTimeout(() => {
            deleteConfirmState = false;
            btn.innerText = "XOÁ PHÒNG";
            btn.classList.remove('bg-red-600', 'text-white', 'animate-pulse');
        }, 3000);
    } else {
        clearAllVarTimers();
        if (cageAnimFrameId) cancelAnimationFrame(cageAnimFrameId);
        db.ref(`rooms/${roomId}`).remove().then(() => {
            window.location.href = 'index.html';
        });
    }
}

function startGame() {
    allNumbersPool = Array.from({ length: 90 }, (_, i) => i + 1);
    for (let i = allNumbersPool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [allNumbersPool[i], allNumbersPool[j]] = [allNumbersPool[j], allNumbersPool[i]];
    }

    drawnHistory = [];
    isGameRunning = true;

    clearAllVarTimers();
    isClaimWindowStarted = false;
    currentEvaluatedClaims = [];
    document.getElementById('winner-modal').classList.add('hidden');

    lockAllValidPlayerTickets();

    initBoardUI();
    document.getElementById('current-num').classList.add('hidden');
    document.getElementById('btn-draw').disabled = false;
    document.getElementById('btn-start').innerText = "VÁN ĐANG CHẠY";
    document.getElementById('btn-start').disabled = true;
    updateProgressBar();
    renderRecentNumbers();

    db.ref(`rooms/${roomId}`).update({
        status: 'PLAYING',
        history: [],
        current_number: 0,
        winner: null,
        claims: null,
        var_result: null
    });

    showToast("✨ VẠN SỰ NHƯ Ý - VÁN MỚI BẮT ĐẦU!");
}

// ==========================================
// MÔ PHỎNG VẬT LÝ LỒNG CẦU 2D (TRỌNG LỰC + XOÁY KHÍ)
// ==========================================

function initCageBalls() {
    const cage = document.getElementById('cage-balls');
    if (!cage) return;
    cage.innerHTML = '';

    const colors = [
        '#ff4d4d', '#ffdb4d', '#4d94ff', '#4dff88',
        '#ff944d', '#f8fafc', '#ef4444', '#facc15',
        '#3b82f6', '#22c55e', '#f97316', '#e879f9'
    ];

    cageBallsData = [];
    cageBallsInitialized = false;

    for (let i = 0; i < CAGE_BALL_COUNT; i++) {
        const ballEl = document.createElement('div');
        ballEl.className = "cage-ball";

        const color = colors[i % colors.length];
        ballEl.style.background = `radial-gradient(circle at 32% 28%, #ffffff 0%, ${color} 35%, #111827 100%)`;
        cage.appendChild(ballEl);

        cageBallsData.push({
            el: ballEl,
            x: 0,
            y: 0,
            vx: 0,
            vy: 0
        });
    }

    if (cageAnimFrameId) cancelAnimationFrame(cageAnimFrameId);
    lastPhysicsTime = performance.now();
    cageAnimFrameId = requestAnimationFrame(stepCagePhysics);
}

function kickoffSpinImpulse() {
    cageBallsData.forEach((b) => {
        b.vy -= (4.5 + Math.random() * 5.5);
        b.vx += (Math.random() - 0.5) * 7;
    });
}

function stepCagePhysics(now) {
    const cage = document.getElementById('cage-balls');
    if (!cage) return;

    const dt = Math.min((now - lastPhysicsTime) / 16.67, 2);
    lastPhysicsTime = now;

    const size = cage.clientWidth;
    if (size > 0) {
        const radius = size / 2;
        const cx = radius;
        const cy = radius;
        const r = CAGE_BALL_RADIUS;
        const maxDist = radius - r - 1;

        // Khởi tạo vị trí ban đầu ở nửa trên để rơi xuống đáy khi vừa mở trang
        if (!cageBallsInitialized) {
            cageBallsInitialized = true;
            cageBallsData.forEach((b, idx) => {
                const angle = (idx / CAGE_BALL_COUNT) * Math.PI * 2;
                const spread = (0.2 + Math.random() * 0.5) * maxDist;
                b.x = cx + Math.cos(angle) * spread;
                b.y = cy + Math.sin(angle) * spread * 0.6 - 10;
                b.vx = (Math.random() - 0.5) * 2;
                b.vy = Math.random() * 1.5;
            });
        }

        const gravity = isSpinning ? 0.34 : 0.48;
        const damping = isSpinning ? 0.985 : 0.92;
        const wallRestitution = isSpinning ? 0.78 : 0.32;
        const ballRestitution = isSpinning ? 0.72 : 0.25;

        // 1. Cập nhật vận tốc & vị trí
        for (let i = 0; i < cageBallsData.length; i++) {
            const b = cageBallsData[i];

            b.vy += gravity * dt;

            if (isSpinning) {
                const dx = b.x - cx;
                const dy = b.y - cy;
                const dist = Math.hypot(dx, dy) || 1;

                // Lực xoáy tròn quanh tâm lồng cầu
                const tx = -dy / dist;
                const ty = dx / dist;
                b.vx += tx * 0.62 * dt;
                b.vy += ty * 0.62 * dt;

                // Luồng khí thổi từ đáy đẩy bóng bay tung lên
                if (b.y > cy - 12) {
                    b.vy -= (1.1 + Math.random() * 0.85) * dt;
                    b.vx += (Math.random() - 0.5) * 1.3 * dt;
                }
            }

            b.vx *= damping;
            b.vy *= damping;

            b.x += b.vx * dt;
            b.y += b.vy * dt;
        }

        // 2. Xử lý va chạm giữa các bóng + thành tròn (lặp 3 lần để xếp chồng chắc chắn ở đáy)
        const minBallDist = r * 2;
        for (let iter = 0; iter < 3; iter++) {
            for (let i = 0; i < cageBallsData.length; i++) {
                for (let j = i + 1; j < cageBallsData.length; j++) {
                    const b1 = cageBallsData[i];
                    const b2 = cageBallsData[j];

                    const dx = b2.x - b1.x;
                    const dy = b2.y - b1.y;
                    const dist = Math.hypot(dx, dy);

                    if (dist > 0 && dist < minBallDist) {
                        const nx = dx / dist;
                        const ny = dy / dist;
                        const overlap = (minBallDist - dist) * 0.5;

                        b1.x -= nx * overlap;
                        b1.y -= ny * overlap;
                        b2.x += nx * overlap;
                        b2.y += ny * overlap;

                        if (iter === 0) {
                            const rvx = b2.vx - b1.vx;
                            const rvy = b2.vy - b1.vy;
                            const velAlongNormal = rvx * nx + rvy * ny;
                            if (velAlongNormal < 0) {
                                const impulse = -(1 + ballRestitution) * velAlongNormal * 0.5;
                                b1.vx -= impulse * nx;
                                b1.vy -= impulse * ny;
                                b2.vx += impulse * nx;
                                b2.vy += impulse * ny;
                            }
                        }
                    } else if (dist === 0) {
                        b2.x += 0.5;
                    }
                }
            }

            // Giữ tất cả bóng nằm gọn bên trong thành tròn lồng cầu
            for (let i = 0; i < cageBallsData.length; i++) {
                const b = cageBallsData[i];
                const dx = b.x - cx;
                const dy = b.y - cy;
                const dist = Math.hypot(dx, dy);

                if (dist > maxDist && dist > 0) {
                    const nx = dx / dist;
                    const ny = dy / dist;
                    b.x = cx + nx * maxDist;
                    b.y = cy + ny * maxDist;

                    if (iter === 0) {
                        const dot = b.vx * nx + b.vy * ny;
                        if (dot > 0) {
                            b.vx -= (1 + wallRestitution) * dot * nx;
                            b.vy -= (1 + wallRestitution) * dot * ny;
                        }
                    }
                }
            }
        }

        // 3. Render lên DOM
        for (let i = 0; i < cageBallsData.length; i++) {
            const b = cageBallsData[i];
            b.el.style.transform = `translate3d(${(b.x - r).toFixed(2)}px, ${(b.y - r).toFixed(2)}px, 0)`;
        }
    }

    cageAnimFrameId = requestAnimationFrame(stepCagePhysics);
}

// Quay số với hiệu ứng lồng cầu xoáy khí
function drawNumber() {
    if (isSpinning || !isGameRunning || allNumbersPool.length === 0) return;

    isSpinning = true;
    const display = document.getElementById('current-num');
    const loading = document.getElementById('draw-loading');

    kickoffSpinImpulse();
    display.classList.add('hidden');
    loading.classList.remove('hidden');

    setTimeout(() => {
        const nextNum = allNumbersPool.pop();
        drawnHistory.push(nextNum);
        db.ref(`rooms/${roomId}`).update({ current_number: nextNum, history: drawnHistory });

        loading.classList.add('hidden');
        display.innerText = nextNum;
        display.classList.remove('hidden');
        display.classList.add('ball-pop');

        document.getElementById(`cell-${nextNum}`).classList.add('active');
        updateProgressBar();
        renderRecentNumbers();

        // Tắt gió -> trọng lực kéo bóng rơi xuống đáy lồng cầu
        isSpinning = false;

        if (document.getElementById('voice-toggle').checked) speakNumber(nextNum);
    }, 1200);
}

function updateSpeedDisplay() {
    const speed = document.getElementById('speed-range').value;
    document.getElementById('speed-val').innerText = speed + 's';
    if (autoDrawInterval) {
        clearInterval(autoDrawInterval);
        autoDrawInterval = null;
        const isAuto = document.getElementById('auto-draw-toggle').checked;
        if (isAuto) toggleAutoDraw();
    }
}

function toggleAutoDraw() {
    const isAuto = document.getElementById('auto-draw-toggle').checked;
    const speed = document.getElementById('speed-range').value * 1000;

    if (isAuto) {
        if (autoDrawInterval) clearInterval(autoDrawInterval);
        autoDrawInterval = setInterval(() => {
            if (isGameRunning && !isSpinning) drawNumber();
        }, speed);
    } else {
        clearInterval(autoDrawInterval);
        autoDrawInterval = null;
    }
}

function updateProgressBar() {
    const bar = document.getElementById('progress-bar');
    if (bar) bar.innerText = `ĐÃ GỌI: ${drawnHistory.length}/90`;
}

function renderRecentNumbers() {
    const container = document.getElementById('recent-numbers');
    if (!container) return;
    container.innerHTML = drawnHistory.slice(-10).reverse().map(n => `
        <div class="w-10 h-10 bg-yellow-500 text-red-900 rounded-full flex items-center justify-center font-bold shadow-md border-2 border-yellow-200">
            ${n}
        </div>
    `).join('');
}

function speakNumber(num) {
    window.speechSynthesis.cancel();

    const speech = new SpeechSynthesisUtterance();
    speech.text = `Số... ${num}`;

    const voices = window.speechSynthesis.getVoices();
    const vietnameseVoice = voices.find(v =>
        v.lang.indexOf('vi-VN') !== -1 ||
        v.name.toLowerCase().indexOf('vietnamese') !== -1
    );

    if (vietnameseVoice) {
        speech.voice = vietnameseVoice;
    } else {
        speech.lang = 'vi-VN';
    }

    speech.rate = 0.85;
    speech.pitch = 1;

    window.speechSynthesis.speak(speech);
}

window.speechSynthesis.onvoiceschanged = () => {
    window.speechSynthesis.getVoices();
};

// ==========================================
// HỆ THỐNG VAR ĐA NGƯỜI CHƠI + CHỐNG GIAN LẬN
// ==========================================

function clearAllVarTimers() {
    if (varTimeout) {
        clearTimeout(varTimeout);
        varTimeout = null;
    }
    if (claimWindowTimer) {
        clearInterval(claimWindowTimer);
        claimWindowTimer = null;
    }
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function evaluateSingleClaim(claim) {
    const serverHistory = drawnHistory;
    const winningRow = Array.isArray(claim.winningRow) ? claim.winningRow.map(Number) : [];
    const safeName = escapeHtml(claim.name || 'Ẩn danh');

    if (!doesRowExistInPlayerTickets(claim.playerId, winningRow)) {
        return {
            playerId: claim.playerId,
            name: claim.name || 'Ẩn danh',
            winningRow,
            timestamp: claim.timestamp || 0,
            status: 'CHEAT',
            reason: 'GIAN LẬN!',
            description: `${safeName} báo bộ số KHÔNG KHỚP với vé đã chốt đầu ván!`,
            badgeClass: 'text-rose-300 bg-rose-950 border-rose-500'
        };
    }

    const isLegit = winningRow.length === 5 && winningRow.every(num => serverHistory.includes(num));

    if (!isLegit) {
        return {
            playerId: claim.playerId,
            name: claim.name || 'Ẩn danh',
            winningRow,
            timestamp: claim.timestamp || 0,
            status: 'INVALID_NUM',
            reason: 'KINH SAI!',
            description: `${safeName} báo hàng số có số chưa xổ!`,
            badgeClass: 'text-red-400 bg-red-950/80 border-red-500'
        };
    }

    let calculatedLastIndex = -1;
    winningRow.forEach(num => {
        const idx = serverHistory.indexOf(num);
        if (idx > calculatedLastIndex) {
            calculatedLastIndex = idx;
        }
    });

    const currentServerIndex = serverHistory.length - 1;

    if (calculatedLastIndex >= currentServerIndex - 1) {
        return {
            playerId: claim.playerId,
            name: claim.name || 'Ẩn danh',
            winningRow,
            timestamp: claim.timestamp || 0,
            status: 'VALID',
            reason: 'THẮNG CUỘC!',
            description: `Hợp lệ! Bộ số: ${winningRow.join(' - ')}`,
            badgeClass: 'text-green-400 bg-green-950/80 border-green-500'
        };
    }

    const missedNum = serverHistory[calculatedLastIndex];
    const lateCount = currentServerIndex - calculatedLastIndex;

    return {
        playerId: claim.playerId,
        name: claim.name || 'Ẩn danh',
        winningRow,
        timestamp: claim.timestamp || 0,
        status: 'LATE',
        reason: 'KINH TRỄ!',
        description: `Đã đủ từ số [${missedNum}], báo trễ ${lateCount} lượt.`,
        badgeClass: 'text-orange-400 bg-orange-950/80 border-orange-500'
    };
}

function handleClaimsUpdate(claimsObj) {
    const winnerModal = document.getElementById('winner-modal');

    if (!claimsObj || Object.keys(claimsObj).length === 0) {
        currentEvaluatedClaims = [];
        isClaimWindowStarted = false;
        if (claimWindowTimer) {
            clearInterval(claimWindowTimer);
            claimWindowTimer = null;
        }
        winnerModal.classList.add('hidden');
        return;
    }

    if (varTimeout) {
        clearTimeout(varTimeout);
        varTimeout = null;
    }

    isGameRunning = false;
    document.getElementById('btn-draw').disabled = true;
    if (autoDrawInterval) {
        clearInterval(autoDrawInterval);
        autoDrawInterval = null;
        document.getElementById('auto-draw-toggle').checked = false;
    }

    const claimsList = Object.entries(claimsObj)
        .map(([key, val]) => ({ ...val, playerId: key }))
        .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

    currentEvaluatedClaims = claimsList.map(evaluateSingleClaim);

    if (!isClaimWindowStarted) {
        isClaimWindowStarted = true;
        claimWindowRemaining = CLAIM_WAIT_SECONDS;
        updateWindowStatusUI();

        claimWindowTimer = setInterval(() => {
            claimWindowRemaining--;
            if (claimWindowRemaining <= 0) {
                clearInterval(claimWindowTimer);
                claimWindowTimer = null;
                claimWindowRemaining = 0;
            }
            updateWindowStatusUI();
            updateVerifyButtons();
        }, 1000);
    } else {
        updateWindowStatusUI();
    }

    renderClaimsModalList();
    updateVerifyButtons();
    winnerModal.classList.remove('hidden');
}

function updateWindowStatusUI() {
    const statusEl = document.getElementById('var-window-status');
    if (!statusEl) return;

    const validCount = currentEvaluatedClaims.filter(c => c.status === 'VALID').length;
    if (claimWindowRemaining > 0) {
        statusEl.innerText = `⏳ Đang chờ thêm người đồng Kinh (${claimWindowRemaining}s)... Đã nhận: ${currentEvaluatedClaims.length}`;
        statusEl.className = "inline-block bg-yellow-500/20 border border-yellow-400/50 text-yellow-300 text-xs font-bold px-4 py-1.5 rounded-full mb-4 animate-pulse";
    } else if (validCount > 1) {
        statusEl.innerText = `👑 PHÁT HIỆN ${validCount} NGƯỜI ĐỒNG CHIẾN THẮNG!`;
        statusEl.className = "inline-block bg-green-500/20 border border-green-400 text-green-300 text-xs font-black px-4 py-1.5 rounded-full mb-4";
    } else {
        statusEl.innerText = `✅ Đã chốt danh sách kiểm vé (${currentEvaluatedClaims.length} người)`;
        statusEl.className = "inline-block bg-slate-800 border border-yellow-600/50 text-yellow-200 text-xs font-bold px-4 py-1.5 rounded-full mb-4";
    }
}

function renderClaimsModalList() {
    const winnerNameEl = document.getElementById('winner-name');
    if (!winnerNameEl) return;

    winnerNameEl.innerHTML = currentEvaluatedClaims.map((item, idx) => `
        <div class="p-3 rounded-2xl border-2 ${item.badgeClass} flex flex-col gap-1">
            <div class="flex justify-between items-center gap-2">
                <span class="font-bold text-white text-base uppercase">#${idx + 1}. ${escapeHtml(item.name)}</span>
                <span class="text-xs font-sigmar px-2 py-0.5 rounded bg-black/40">${item.reason}</span>
            </div>
            <div class="text-xs text-slate-200 font-goldman">${item.description}</div>
        </div>
    `).join('');
}

function updateVerifyButtons() {
    const btnWin = document.getElementById('btn-verify-win');
    const btnReject = document.getElementById('btn-verify-reject');
    if (!btnWin || !btnReject) return;

    const validCount = currentEvaluatedClaims.filter(c => c.status === 'VALID').length;

    if (validCount > 0) {
        btnWin.classList.remove('hidden');
        if (claimWindowRemaining > 0) {
            btnWin.disabled = true;
            btnWin.innerText = `⏳ CHỜ GOM THÊM (${claimWindowRemaining}s)...`;
        } else {
            btnWin.disabled = false;
            btnWin.innerText = validCount > 1
                ? `✅ XÁC NHẬN ${validCount} NGƯỜI ĐỒNG THẮNG`
                : `✅ XÁC NHẬN TRÚNG`;
        }
        btnReject.innerText = "❌ HỦY & CHO CHƠI TIẾP";
    } else {
        btnWin.classList.add('hidden');
        btnWin.disabled = true;
        btnReject.innerText = "❌ XÁC NHẬN KINH SAI / GIAN LẬN (CHƠI TIẾP)";
    }
}

function verifyWinner(isValid) {
    if (claimWindowTimer) {
        clearInterval(claimWindowTimer);
        claimWindowTimer = null;
    }
    if (varTimeout) {
        clearTimeout(varTimeout);
        varTimeout = null;
    }

    const validWinners = currentEvaluatedClaims.filter(c => c.status === 'VALID');
    const invalidClaims = currentEvaluatedClaims.filter(c => c.status !== 'VALID');

    if (isValid && validWinners.length > 0) {
        const payload = {
            status: 'VERIFIED',
            winners: validWinners.map(w => ({
                playerId: w.playerId,
                name: w.name,
                winningRow: w.winningRow
            })),
            rejected: invalidClaims.map(r => ({
                playerId: r.playerId,
                name: r.name,
                reason: r.reason,
                description: r.description
            })),
            timestamp: Date.now()
        };

        db.ref(`rooms/${roomId}`).update({
            status: 'ENDED',
            var_result: payload,
            claims: null,
            winner: null
        });

        isGameRunning = false;
        showToast(validWinners.length > 1
            ? `🧧 ĐÃ XÁC NHẬN ${validWinners.length} NGƯỜI ĐỒNG THẮNG!`
            : `🧧 ĐÃ XÁC NHẬN NGƯỜI THẮNG!`);
    } else {
        const rejectedList = currentEvaluatedClaims.map(c => ({
            playerId: c.playerId,
            name: c.name,
            reason: c.reason,
            description: c.description
        }));

        db.ref(`rooms/${roomId}`).update({
            var_result: {
                status: 'REJECTED',
                rejected: rejectedList,
                timestamp: Date.now()
            },
            claims: null,
            winner: null
        }).then(() => {
            showToast("⚠️ Đang hiển thị kết quả VAR cho toàn phòng (8s)...");

            varTimeout = setTimeout(() => {
                db.ref(`rooms/${roomId}/var_result`).remove();
                isGameRunning = true;
                document.getElementById('btn-draw').disabled = false;
                showToast("🏁 TRẬN ĐẤU TIẾP TỤC! MỜI CÁC THÁNH DÒ TIẾP...");
                varTimeout = null;
            }, 8000);
        });
    }

    isClaimWindowStarted = false;
    currentEvaluatedClaims = [];
    document.getElementById('winner-modal').classList.add('hidden');
}

function closeWinnerModal() {
    document.getElementById('winner-modal').classList.add('hidden');
}

function showToast(msg) {
    const toast = document.getElementById('toast');
    const msgEl = document.getElementById('toast-msg');
    if (msgEl) msgEl.innerText = msg;
    if (toast) {
        toast.classList.remove('hidden');
        setTimeout(() => toast.classList.add('hidden'), 3000);
    }
}

function kickPlayer(pId) {
    if (confirm("Bạn muốn mời người chơi này ra khỏi phòng?")) {
        db.ref(`rooms/${roomId}/players/${pId}`).remove();
        delete lockedPlayerTickets[pId];
    }
}
