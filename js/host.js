/**
 * HOST.JS - LÔ TÔ TẾT ĐẠI CÁT
 * Bản nâng cấp: Hỗ trợ nhiều người cùng "Kinh" (Đồng chiến thắng) + VAR từng vé
 */

let roomId = null;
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
const CLAIM_WAIT_SECONDS = 4; // Thời gian chờ gom thêm người cùng Kinh (giây)
let claimWindowTimer = null;
let claimWindowRemaining = 0;
let isClaimWindowStarted = false;
let currentEvaluatedClaims = [];

// Đợi trang web tải xong mới chạy
document.addEventListener('DOMContentLoaded', () => {
    initRoom();
    initBoardUI();
    initCageBalls();
});

function initRoom() {
    const urlParams = new URLSearchParams(window.location.search);
    roomId = urlParams.get('room');

    if (!roomId) {
        roomId = Math.floor(100000 + Math.random() * 900000).toString();
        db.ref(`rooms/${roomId}`).set({
            status: 'WAITING',
            current_number: 0,
            history: [],
            created_at: Date.now()
        }).then(() => {
            window.history.pushState({}, '', `?room=${roomId}`);
            setupListeners();
        });
    } else {
        setupListeners();
    }
    document.getElementById('display-room-id').innerText = roomId;
}

function setupListeners() {
    db.ref(`rooms/${roomId}/players`).on('value', (snapshot) => {
        renderPlayerList(snapshot.val());
    });

    db.ref(`rooms/${roomId}/claims`).on('value', (snapshot) => {
        handleClaimsUpdate(snapshot.val());
    });
}

function initBoardUI() {
    const board = document.getElementById('loto-board');
    if (!board) return;
    board.innerHTML = '';
    for (let i = 1; i <= 90; i++) {
        const cell = document.createElement('div');
        cell.id = `cell-${i}`;
        cell.className = "number-cell";
        cell.innerText = i;
        board.appendChild(cell);
    }
}

function renderPlayerList(players) {
    const listContainer = document.getElementById('player-list');
    const countDisplay = document.getElementById('player-count');
    if (!listContainer) return;

    listContainer.innerHTML = '';
    if (!players) {
        countDisplay.innerText = "0";
        listContainer.innerHTML = '<p class="text-center text-[10px] text-yellow-900/50 italic py-4">Chưa có khách vào...</p>';
        return;
    }

    const entries = Object.entries(players);
    countDisplay.innerText = entries.length;

    entries.forEach(([id, data]) => {
        const maxV = data.maxTickets || 0;
        const isApproved = maxV > 0;
        const isReady = data.status === 'READY'; // Kiểm tra xem khách đã chọn vé xong chưa

        const item = document.createElement('div');
        // Trạng thái: Đỏ nhấp nháy (Chưa cấp) -> Đỏ nhạt (Đã cấp nhưng đang chọn) -> Xanh (Đã xong)
        let statusClass = '';
        if (!isApproved) statusClass = 'bg-red-600/20 border-red-500 animate-pulse';
        else if (isReady) statusClass = 'bg-green-900/30 border-green-500 shadow-[0_0_10px_rgba(34,197,94,0.2)]';
        else statusClass = 'bg-red-950/20 border-red-900/50';

        item.className = `flex justify-between items-center p-2 rounded-xl border mb-2 transition-all ${statusClass}`;

        item.innerHTML = `
            <div class="flex flex-col flex-1">
                <div class="flex items-center gap-2">
                    <!-- Đèn báo trạng thái -->
                    <div class="w-1.5 h-1.5 rounded-full ${isReady ? 'bg-green-400 shadow-[0_0_5px_#4ade80]' : 'bg-slate-600'}"></div>
                    <span class="font-bold text-xs ${isApproved ? 'text-green-100' : 'text-red-400'}">${escapeHtml(data.name)}</span>
                </div>
                <span class="text-[8px] font-bold uppercase mt-0.5 ${isApproved ? 'text-yellow-600' : 'text-red-500'}">
                    ${isApproved ? (isReady ? '✅ ĐÃ CHỐT VÉ' : `Hạn mức: ${maxV} vé`) : '⚠️ CHỜ CẤP VÉ'}
                </span>
            </div>
            
            <div class="flex items-center gap-1 bg-black/40 p-1 rounded-lg ml-2">
                <!-- Nút Giảm Vé (-) -->
                <button onclick="changeMaxTickets('${id}', ${Math.max(0, maxV - 1)})" 
                    class="bg-red-700 hover:bg-red-600 text-white w-6 h-6 rounded border border-red-500 flex items-center justify-center font-bold transition-colors">-</button>
                
                <span class="text-xs font-bold w-5 text-center text-white">${maxV}</span>
                
                <!-- Nút Tăng Vé (+) -->
                <button onclick="changeMaxTickets('${id}', ${Math.min(6, maxV + 1)})" 
                    class="bg-green-700 hover:bg-green-600 text-white w-6 h-6 rounded border border-green-500 flex items-center justify-center font-bold transition-colors">+</button>

                <!-- Nút Đá Người Chơi (x) -->
                <button onclick="kickPlayer('${id}')" 
                    class="ml-1 bg-slate-700 hover:bg-slate-600 text-white w-6 h-6 rounded border border-slate-500 flex items-center justify-center font-bold transition-colors" title="Đuổi khỏi phòng">
                    ✕
                </button>
            </div>
        `;
        listContainer.appendChild(item);
    });
}

// Hàm gửi lệnh đổi hạn mức lên Firebase
function changeMaxTickets(pId, newVal) {
    if (newVal < 1 || newVal > 6) return; // Giới hạn 1-6 vé
    db.ref(`rooms/${roomId}/players/${pId}`).update({ maxTickets: newVal });
}

// --- NÚT BẮT ĐẦU ---
function handleStartGame() {
    const btn = document.getElementById('btn-start');
    if (!startConfirmState) {
        startConfirmState = true;
        btn.innerText = "🛑 SẴN SÀNG?";
        btn.style.backgroundColor = "#f97316"; // Màu cam
        setTimeout(() => {
            startConfirmState = false;
            btn.innerText = "BẮT ĐẦU";
            btn.style.backgroundColor = "#16a34a"; // Màu xanh gốc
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
        // Thực hiện logic Reset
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

    initBoardUI();
    document.getElementById('current-num').classList.add('hidden');
    document.getElementById('btn-draw').disabled = false;
    document.getElementById('btn-start').innerText = "VÁN ĐANG CHẠY";
    document.getElementById('btn-start').disabled = true;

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

// 1. Tạo bóng với các biến quỹ đạo ngẫu nhiên (CSS Variables)
function initCageBalls() {
    const cage = document.getElementById('cage-balls');
    cage.innerHTML = '';
    const colors = ['#ff4d4d', '#ffdb4d', '#4d94ff', '#4dff88', '#ff944d', '#ffffff', '#ef4444', '#facc15', '#3b82f6', '#22c55e', '#f97316', '#ffffff'];

    for (let i = 0; i < 40; i++) {
        const ball = document.createElement('div');
        ball.className = "cage-ball";

        const color = colors[i % colors.length];
        ball.style.background = `radial-gradient(circle at 30% 30%, ${color}, #000)`;

        ball.style.top = `${Math.random() * 65 + 18}%`;
        ball.style.left = `${Math.random() * 75 + 18}%`;

        for (let j = 1; j <= 3; j++) {
            ball.style.setProperty(`--x${j}`, Math.random() * 80 - 40);
            ball.style.setProperty(`--y${j}`, Math.random() * 80 - 40);
        }
        cage.appendChild(ball);
    }
}

// 2. Quay số với hiệu ứng bóng nhảy loạn xạ
function drawNumber() {
    if (isSpinning || !isGameRunning || allNumbersPool.length === 0) return;

    isSpinning = true;
    const balls = document.querySelectorAll('#cage-balls div');
    const display = document.getElementById('current-num');
    const loading = document.getElementById('draw-loading');

    balls.forEach(b => b.classList.add('animate-popcorn'));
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

        balls.forEach(b => b.classList.remove('animate-popcorn'));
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
// HỆ THỐNG VAR ĐA NGƯỜI CHƠI (ĐỒNG KINH)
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

/**
 * Chấm điểm VAR cho từng người chơi trong danh sách claims
 */
function evaluateSingleClaim(claim) {
    const serverHistory = drawnHistory;
    const winningRow = Array.isArray(claim.winningRow) ? claim.winningRow.map(Number) : [];
    const safeName = escapeHtml(claim.name || 'Ẩn danh');

    const isLegit = winningRow.length > 0 && winningRow.every(num => serverHistory.includes(num));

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

    // Host tự tính lại vị trí số cuối cùng của hàng trúng để tránh lệch thiết bị
    let calculatedLastIndex = -1;
    winningRow.forEach(num => {
        const idx = serverHistory.indexOf(num);
        if (idx > calculatedLastIndex) {
            calculatedLastIndex = idx;
        }
    });

    const currentServerIndex = serverHistory.length - 1;

    // Kiểm tra trễ (Dung sai 1 số)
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

/**
 * Xử lý real-time khi có 1 hoặc nhiều người báo Kinh
 */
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

    // Hủy bộ đếm 8 giây của lệnh phạt cũ nếu có VAR mới đến
    if (varTimeout) {
        clearTimeout(varTimeout);
        varTimeout = null;
    }

    // 1. Tạm dừng quay số để gom & kiểm tra vé
    isGameRunning = false;
    document.getElementById('btn-draw').disabled = true;
    if (autoDrawInterval) {
        clearInterval(autoDrawInterval);
        autoDrawInterval = null;
        document.getElementById('auto-draw-toggle').checked = false;
    }

    // 2. Sắp xếp theo thời gian bấm và chấm điểm VAR từng người
    const claimsList = Object.values(claimsObj).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    currentEvaluatedClaims = claimsList.map(evaluateSingleClaim);

    // 3. Khởi động cửa sổ chờ 4 giây (chỉ chạy 1 lần khi nhận người đầu tiên)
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

    // 4. Vẽ danh sách người báo Kinh lên Modal Host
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
        btnReject.innerText = "❌ XÁC NHẬN KINH SAI / TRỄ (CHƠI TIẾP)";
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
        // CHỐT THẮNG THẬT (1 hoặc nhiều người đồng thắng)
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
            var_result: payload,
            claims: null,
            winner: null
        });

        isGameRunning = false;
        showToast(validWinners.length > 1
            ? `🧧 ĐÃ XÁC NHẬN ${validWinners.length} NGƯỜI ĐỒNG THẮNG!`
            : `🧧 ĐÃ XÁC NHẬN NGƯỜI THẮNG!`);
    } else {
        // TRƯỜNG HỢP TẤT CẢ KINH SAI HOẶC KINH TRỄ (HOẶC HOST HỦY CHƠI TIẾP)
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

// Chức năng Đá người chơi
function kickPlayer(pId) {
    if (confirm("Bạn muốn mời người chơi này ra khỏi phòng?")) {
        db.ref(`rooms/${roomId}/players/${pId}`).remove();
    }
}
