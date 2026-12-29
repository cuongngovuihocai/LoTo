/**
 * PLAYER.JS - PHIÊN BẢN LÔ TÔ TẾT ĐẠI CÁT 2026
 * Bản nâng cấp: Hỗ trợ nhiều người cùng "Kinh" (Đồng chiến thắng)
 * TÍNH NĂNG:
 * - Chống nhân đôi người chơi (Dùng 1 ID duy nhất)
 * - Khống chế số vé tối đa từ Nhà cái (Real-time)
 * - Chế độ Dò Thủ công / Tự động (Manual / Auto)
 * - Hiệu ứng Missed-pulse (Nhắc số khi dò sót)
 * - Tự động tô màu Vàng hàng đủ 5 số
 * - Hỗ trợ nhiều người cùng hô Kinh & hiển thị kết quả Đồng chiến thắng
 */

// ==========================================
// 1. KHAI BÁO BIẾN TOÀN CỤC (GLOBAL STATES)
// ==========================================
let currentRoomId = null;
let playerId = null;
let playerName = "";
let myTickets = [];              // Chứa dữ liệu 1-6 vé người chơi chọn
let currentSheet = [];           // Chứa bộ 6 vé đang hiển thị ở sảnh chọn
let selectedIndices = new Set(); // Lưu index các vé đang được click chọn (0-5)
let myMaxTickets = 0;            // Hạn mức vé Nhà cái cấp (Mặc định 0 để chờ duyệt)

let isAutoMode = false;          // Trạng thái nút gạt Dò tự động
let serverNumbers = [];          // Danh sách các số Nhà cái đã gọi (Array of Numbers)
let myMarkedNumbers = new Set(); // Danh sách các số người chơi đã click (Set of Numbers)

let isMusicPlaying = false;
let lastSpokenNum = null;        // Để tránh máy đọc lặp đi lặp lại một số
let wakeLock = null;             // Để quản lý việc giữ màn hình luôn sáng

// Trạng thái VAR đa người chơi
let currentClaims = {};          // Danh sách những người đang hô Kinh trong lượt hiện tại
let currentVarResult = null;     // Kết quả VAR chính thức từ Nhà cái
let listeningRoomId = null;      // Tránh gắn trùng listener khi sang ván mới

// Bộ màu sắc rực rỡ cho 6 vé khác nhau
const TICKET_THEMES = [
    { name: 'Hồng', bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-900', numColor: 'text-rose-700', dot: 'bg-rose-300' },
    { name: 'Xanh Lá', bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-900', numColor: 'text-emerald-700', dot: 'bg-emerald-300' },
    { name: 'Xanh Dương', bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-900', numColor: 'text-blue-700', dot: 'bg-blue-300' },
    { name: 'Tím', bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-900', numColor: 'text-purple-700', dot: 'bg-purple-300' },
    { name: 'Cam', bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-900', numColor: 'text-orange-700', dot: 'bg-orange-300' },
    { name: 'Ngọc', bg: 'bg-cyan-50', border: 'border-cyan-200', text: 'text-cyan-900', numColor: 'text-cyan-700', dot: 'bg-cyan-300' },
];

// 8 màu tươi sáng cho ô trống (Empty cells)
const TICKET_COLORS = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#FFEEAD', '#D4A5A5', '#9B59B6', '#F39C12'];
let currentEmptyColor = TICKET_COLORS[0];

// ==========================================
// 2. MÀN HÌNH 1 & 2: VÀO PHÒNG & CHỌN VÉ
// ==========================================

/**
 * Xử lý khi người chơi nhập tên và mã phòng
 */
function handleJoinRoom() {
    // GỌI NGAY LẬP TỨC KHI BẤM NÚT
    primeSpeechForIOS();

    playerName = document.getElementById('input-name').value.trim();
    currentRoomId = document.getElementById('input-room').value.trim();

    // 1. Kiểm tra đầu vào
    if (!playerName || !currentRoomId) return showToast("Vui lòng nhập đủ tên và mã phòng!");

    // 2. Lấy thông tin đã lưu trong bộ nhớ trình duyệt (LocalStorage) để tránh nick ảo
    const savedRoom = localStorage.getItem('loto_room_id');
    const savedId = localStorage.getItem('loto_player_id');
    const savedName = localStorage.getItem('loto_player_name');

    // 3. Truy cập Firebase để kiểm tra sự tồn tại của phòng
    db.ref(`rooms/${currentRoomId}`).once('value', (snapshot) => {
        if (!snapshot.exists()) return showToast("Phòng này không tồn tại!");

        // 4. LOGIC XÁC ĐỊNH ID NGƯỜI CHƠI
        // Nếu trùng mã phòng + trùng tên đã lưu -> Lấy lại ID cũ (khôi phục trạng thái)
        if (savedRoom === currentRoomId && savedName === playerName && savedId) {
            playerId = savedId;
        } else {
            // Nếu là người mới hoàn toàn -> Tạo mã ID mới trên Firebase
            const playerRef = db.ref(`rooms/${currentRoomId}/players`).push();
            playerId = playerRef.key;

            // Lưu lại thông tin mới vào máy người dùng
            localStorage.setItem('loto_room_id', currentRoomId);
            localStorage.setItem('loto_player_id', playerId);
            localStorage.setItem('loto_player_name', playerName);
        }

        const myRef = db.ref(`rooms/${currentRoomId}/players/${playerId}`);

        // 5. Cập nhật thông tin lên Server (Dùng .update để không làm mất dữ liệu vé cũ nếu có)
        myRef.update({ name: playerName });

        // 6. Lắng nghe dữ liệu cá nhân (Real-time)
        myRef.on('value', (pSnapshot) => {
            const data = pSnapshot.val();
            if (!data) return;

            // Cập nhật hạn mức vé từ Nhà cái
            myMaxTickets = data.maxTickets || 0;
            const maxDisplay = document.getElementById('max-ticket-display');
            if (maxDisplay) maxDisplay.innerText = myMaxTickets;

            // Xử lý Lớp phủ chờ Nhà cái phê duyệt vé
            const waitOverlay = document.getElementById('selection-waiting-overlay');
            if (waitOverlay) {
                // Nếu đã được cấp vé (max > 0) hoặc đã có vé trong tay -> Ẩn lớp phủ
                if (myMaxTickets > 0 || (data.tickets && data.tickets.length > 0)) {
                    waitOverlay.classList.add('hidden');
                } else {
                    waitOverlay.classList.remove('hidden');
                }
            }

            // --- LOGIC ĐIỀU HƯỚNG MÀN HÌNH THÔNG MINH ---

            // TRƯỜNG HỢP A: Nếu người chơi đã có vé (do quay lại ván đang chơi)
            if (data.tickets && data.tickets.length > 0) {
                myTickets = data.tickets;

                // Nếu đang ở màn hình Đăng nhập (vừa mới vào lại)
                if (!document.getElementById('screen-join').classList.contains('hidden')) {
                    document.getElementById('screen-join').classList.add('hidden');
                    document.getElementById('screen-game').classList.remove('hidden');

                    // Khởi động dò lại số và vẽ lại vé
                    startListeningToFirebase();
                    renderMyGameTickets();
                }
            }
            // TRƯỜNG HỢP B: Người mới chưa có vé
            else {
                // Nếu đang đứng ở màn hình Đăng nhập
                if (!document.getElementById('screen-join').classList.contains('hidden')) {
                    document.getElementById('screen-join').classList.add('hidden');
                    document.getElementById('screen-selection').classList.remove('hidden');

                    // Chỉ render bộ vé mới nếu màn hình lựa chọn đang trống (tránh lặp vé)
                    if (document.getElementById('sheet-container').innerHTML === "") {
                        renderNewSheet();
                    }
                }
            }
        });

        // 7. KHỞI TẠO CÁC TÍNH NĂNG BỔ TRỢ
        if (typeof playBackgroundMusic === "function") {
            playBackgroundMusic();
        }

        if (typeof requestWakeLock === "function") {
            requestWakeLock();
        }
    });
}

/**
 * Sinh bộ 6 vé mới và hiển thị ở Sảnh chọn
 */
function renderNewSheet() {
    currentSheet = generateLotoSheet(); // Thuật toán từ loto-logic.js
    selectedIndices.clear();            // Xóa các lựa chọn cũ

    // Chọn ngẫu nhiên màu cho ô trống của bộ vé này
    currentEmptyColor = TICKET_COLORS[Math.floor(Math.random() * TICKET_COLORS.length)];

    const container = document.getElementById('sheet-container');
    container.innerHTML = '';

    currentSheet.forEach((ticket, idx) => {
        const ticketDiv = document.createElement('div');
        ticketDiv.id = `select-ticket-${idx}`;
        ticketDiv.className = `mini-ticket-box cursor-pointer bg-white rounded-lg border-2 border-slate-300 overflow-hidden flex flex-col transition-all`;

        ticketDiv.onclick = () => {
            if (selectedIndices.has(idx)) {
                selectedIndices.delete(idx);
                ticketDiv.classList.remove('selected', 'ring-4', 'ring-yellow-500');
            } else {
                if (selectedIndices.size >= myMaxTickets) {
                    return showToast(`Bạn chỉ được Nhà cái cấp tối đa ${myMaxTickets} vé!`);
                }
                selectedIndices.add(idx);
                ticketDiv.classList.add('selected', 'ring-4', 'ring-yellow-500');
            }
        };

        ticketDiv.innerHTML = `
            <div class="ticket-header-text bg-red-700 text-yellow-300 py-1 px-2 text-center font-black text-[9px] uppercase border-b border-black">
                VÉ #${idx + 1}
            </div>
            <div class="p-1 bg-slate-50">
                ${renderMiniTable(ticket)}
            </div>
        `;
        container.appendChild(ticketDiv);
    });
}

/**
 * Xác nhận các vé đã chọn và bắt đầu vào trận
 */
function confirmTickets() {
    primeSpeechForIOS();
    if (selectedIndices.size === 0) {
        return showToast("Vui lòng chọn ít nhất 1 vé!");
    }

    // Lọc ra danh sách vé người dùng đã chọn
    myTickets = Array.from(selectedIndices).map(idx => currentSheet[idx]);

    // Cập nhật trạng thái READY và danh sách vé lên Firebase
    const playerRef = db.ref(`rooms/${currentRoomId}/players/${playerId}`);
    playerRef.update({
        tickets: myTickets,
        status: 'READY'
    }, (error) => {
        if (error) {
            showToast("Lỗi đồng bộ dữ liệu!");
        } else {
            document.getElementById('screen-selection').classList.add('hidden');
            document.getElementById('screen-game').classList.remove('hidden');

            startListeningToFirebase();
            renderMyGameTickets();
        }
    });
}

// ==========================================
// 3. MÀN HÌNH 3: TRONG TRẬN ĐẤU (GAMEPLAY)
// ==========================================

/**
 * Lắng nghe toàn bộ thay đổi từ Nhà cái (Số xổ, Claims, Kết quả VAR, Reset game)
 */
function startListeningToFirebase() {
    // Nếu đã gắn listener cho phòng này rồi (sang ván mới), chỉ cập nhật lại UI
    if (listeningRoomId === currentRoomId) {
        updateGameUI();
        renderAnnouncementState();
        return;
    }
    listeningRoomId = currentRoomId;

    // 1. LẮNG NGHE LỊCH SỬ SỐ TỪ HOST
    db.ref(`rooms/${currentRoomId}/history`).on('value', (snapshot) => {
        try {
            const data = snapshot.val();

            // Bước A: Chuẩn hóa dữ liệu từ Firebase (Xử lý cả mảng và Object)
            let rawList = [];
            if (Array.isArray(data)) {
                rawList = data;
            } else if (data && typeof data === 'object') {
                rawList = Object.values(data);
            }

            // =============================================================
            // LOGIC PHÁT HIỆN LỆNH RESET
            // =============================================================
            if (rawList.length === 0 && serverNumbers.length > 0) {
                const screenGame = document.getElementById('screen-game');

                if (!screenGame.classList.contains('hidden')) {
                    showToast("♻️ VÁN MỚI! MỜI BẠN CHỌN VÉ...");

                    // 1. Dọn dẹp dữ liệu cũ trong máy
                    serverNumbers = [];
                    myMarkedNumbers.clear();
                    myTickets = [];
                    selectedIndices.clear();
                    lastSpokenNum = null;
                    currentClaims = {};
                    currentVarResult = null;
                    document.getElementById('announcement-modal').classList.add('hidden');

                    // 2. Chuyển đổi giao diện về Sảnh Chọn Vé
                    screenGame.classList.add('hidden');
                    document.getElementById('screen-selection').classList.remove('hidden');

                    // 3. Báo cáo trạng thái lên Server
                    db.ref(`rooms/${currentRoomId}/players/${playerId}`).update({
                        status: 'WAITING_FOR_HOST',
                        tickets: []
                    });

                    // 4. Sinh bộ 6 vé mới cho ván mới
                    renderNewSheet();
                    return;
                }
            }

            // =============================================================
            // LOGIC CẬP NHẬT SỐ BÌNH THƯỜNG
            // =============================================================
            if (rawList.length > 0) {
                serverNumbers = rawList.map(n => Number(n));

                const latestNum = serverNumbers[serverNumbers.length - 1];
                if (latestNum) {
                    speakNumber(latestNum);
                }

                if (isAutoMode) {
                    serverNumbers.forEach(n => myMarkedNumbers.add(Number(n)));
                }

                requestAnimationFrame(() => {
                    updateGameUI();
                    renderMyGameTickets();
                });

                if (window.navigator && window.navigator.vibrate) {
                    try { window.navigator.vibrate(200); } catch (e) {}
                }
            } else {
                serverNumbers = [];
                updateGameUI();
                renderMyGameTickets();
            }
        } catch (err) {
            console.error("Lỗi đồng bộ lịch sử số:", err);
        }
    });

    // 2. LẮNG NGHE DANH SÁCH NGƯỜI HÔ KINH (CLAIMS)
    db.ref(`rooms/${currentRoomId}/claims`).on('value', (snapshot) => {
        currentClaims = snapshot.val() || {};
        renderAnnouncementState();
    });

    // 3. LẮNG NGHE KẾT QUẢ VAR TỪ NHÀ CÁI (VAR_RESULT)
    db.ref(`rooms/${currentRoomId}/var_result`).on('value', (snapshot) => {
        const prevStatus = currentVarResult ? currentVarResult.status : null;
        currentVarResult = snapshot.val();
        renderAnnouncementState(prevStatus);
    });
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
 * Hiển thị đồng bộ trạng thái VAR (Đang gom Kinh / Đồng thắng / Phạt VAR)
 */
function renderAnnouncementState(prevVarStatus = null) {
    const modal = document.getElementById('announcement-modal');
    const msg = document.getElementById('announce-msg');
    const title = document.getElementById('announce-title');
    const icon = document.getElementById('announce-icon');
    const closeBtn = document.getElementById('btn-close-announce');
    const meTooBtn = document.getElementById('btn-me-too-kinh');

    if (!modal || !msg || !title || !icon || !closeBtn) return;

    // TRƯỜNG HỢP 1: Nhà cái đã chốt kết quả VAR (VERIFIED hoặc REJECTED)
    if (currentVarResult) {
        modal.classList.remove('hidden');
        if (meTooBtn) meTooBtn.classList.add('hidden');

        if (currentVarResult.status === 'VERIFIED') {
            const winners = Array.isArray(currentVarResult.winners) ? currentVarResult.winners : [];
            const rejected = Array.isArray(currentVarResult.rejected) ? currentVarResult.rejected : [];

            icon.innerText = "👑";
            title.innerText = winners.length > 1
                ? `ĐỒNG CHIẾN THẮNG! (${winners.length} NGƯỜI)`
                : "THẮNG CUỘC!";
            title.className = "text-2xl md:text-3xl font-sigmar text-green-600 mb-3 animate-bounce uppercase";

            let html = winners.map(w => {
                const safeName = escapeHtml((w.name || 'ẨN DANH').toUpperCase());
                const safeRow = Array.isArray(w.winningRow) ? w.winningRow.join(' - ') : 'Đã xác nhận';
                const isMe = w.playerId === playerId;
                return `
                    <div class="p-3 rounded-xl border-2 ${isMe ? 'bg-yellow-50 border-yellow-400' : 'bg-green-50 border-green-200'} text-left">
                        <div class="text-base md:text-lg text-red-600 font-black">
                            🎉 ${safeName} ${isMe ? '<span class="text-xs bg-red-600 text-white px-2 py-0.5 rounded-full ml-1">BẠN</span>' : ''}
                        </div>
                        <div class="text-xs text-slate-600 font-bold mt-1">
                            Bộ số may mắn: ${safeRow}
                        </div>
                    </div>
                `;
            }).join('');

            if (rejected.length > 0) {
                html += `
                    <div class="text-[11px] text-orange-600 bg-orange-50 border border-orange-200 rounded-xl p-2 text-left mt-2">
                        <b>VAR loại cùng lượt:</b> ${rejected.map(r => `${escapeHtml(r.name)} (${escapeHtml(r.reason)})`).join(', ')}
                    </div>
                `;
            }

            msg.innerHTML = html;
            closeBtn.classList.remove('hidden');
            return;
        }

        if (currentVarResult.status === 'REJECTED') {
            const rejected = Array.isArray(currentVarResult.rejected) ? currentVarResult.rejected : [];

            icon.innerText = "❌";
            title.innerText = "VAR TỪ CHỐI!";
            title.className = "text-2xl md:text-3xl font-sigmar text-orange-600 mb-3 uppercase";

            msg.innerHTML = rejected.map(r => `
                <div class="p-3 rounded-xl bg-orange-50 border border-orange-200 text-left">
                    <div class="text-sm font-black text-red-600 uppercase">${escapeHtml(r.name)} — ${escapeHtml(r.reason)}</div>
                    <div class="text-xs text-slate-700 font-medium mt-1">${escapeHtml(r.description || 'VAR không duyệt!')}</div>
                </div>
            `).join('') + `<div class="text-slate-500 uppercase text-[10px] italic mt-2">Ván chơi sẽ tiếp tục sau giây lát...</div>`;

            closeBtn.classList.add('hidden');
            return;
        }
    }

    // TRƯỜNG HỢP 2: Chưa chốt, đang có 1 hoặc nhiều người hô Kinh
    const claimList = Object.values(currentClaims || {}).sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    if (claimList.length > 0) {
        modal.classList.remove('hidden');
        closeBtn.classList.add('hidden');

        icon.innerText = "🔔";
        title.innerText = claimList.length > 1
            ? `CÓ ${claimList.length} NGƯỜI HÔ KINH!`
            : "CÓ NGƯỜI KINH!";
        title.className = "text-2xl md:text-3xl font-sigmar text-red-600 mb-3 animate-pulse uppercase";

        const alreadyClaimed = Boolean(currentClaims[playerId]);

        msg.innerHTML = `
            <div class="space-y-1.5">
                ${claimList.map((c, i) => `
                    <div class="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-red-700 font-black text-sm">
                        #${i + 1}. ${escapeHtml((c.name || 'MỘT THÁNH').toUpperCase())}
                    </div>
                `).join('')}
            </div>
            <div class="text-xs text-slate-500 mt-3 italic">
                ${alreadyClaimed
                    ? '✅ Bạn đã gửi vé! Đang chờ Nhà cái kiểm tra VAR...'
                    : 'Đang chờ Nhà cái đối soát... Nếu bạn cũng đủ số, hãy bấm nút bên dưới!'}
            </div>
        `;

        if (meTooBtn) {
            if (alreadyClaimed) {
                meTooBtn.classList.add('hidden');
            } else {
                meTooBtn.classList.remove('hidden');
            }
        }
        return;
    }

    // TRƯỜNG HỢP 3: Không có claim và không có kết quả -> Đóng modal
    if (meTooBtn) meTooBtn.classList.add('hidden');
    if (!modal.classList.contains('hidden')) {
        modal.classList.add('hidden');
        if (prevVarStatus === 'REJECTED') {
            showToast("🏁 MỜI CÁC THÁNH DÒ TIẾP...");
        }
    }
}

// Vẽ lại danh sách vé người chơi đang sở hữu
function renderMyGameTickets() {
    const container = document.getElementById('my-game-tickets');
    if (!container) return;

    const scrollPos = container.scrollTop;
    container.innerHTML = '';

    const serverSet = new Set(serverNumbers.map(n => Number(n)));
    const activeNumbers = isAutoMode ? serverSet : myMarkedNumbers;

    myTickets.forEach((ticket, tIdx) => {
        const ticketCard = document.createElement('div');
        ticketCard.className = "bg-white border-[6px] sm:border-8 border-white shadow-2xl rounded-2xl overflow-hidden flex flex-col h-fit transition-all";

        let rowsHtml = '';
        ticket.forEach((row) => {
            const rowNums = row.filter(n => n !== 0).map(n => Number(n));
            const isWinnerRow = rowNums.length > 0 && rowNums.every(n => activeNumbers.has(n));

            rowsHtml += `<div class="grid grid-cols-9 border-b border-black/20 ${isWinnerRow ? 'bg-yellow-100' : ''}">`;

            row.forEach(num => {
                const n = Number(num);
                const isMarked = n !== 0 && activeNumbers.has(n);
                const isMissed = n !== 0 && !isMarked && serverSet.has(n);

                let cellBg = n === 0 ? currentEmptyColor : '#FFFFFF';
                if (isWinnerRow && n !== 0) cellBg = '#fef08a';

                rowsHtml += `
                    <div class="loto-cell"
                         style="background-color: ${cellBg}"
                         onclick="handleCellClick(${n})">
                        ${n !== 0 ? `
                            <div class="cell-num-box transition-all duration-200
                                ${isMarked ? 'bg-red-600 !text-white' : 'text-black'}
                                ${isMissed && !isAutoMode ? 'missed-pulse' : ''}
                            ">
                                ${n}
                            </div>
                        ` : ''}
                    </div>`;
            });
            rowsHtml += `</div>`;
        });

        ticketCard.innerHTML = `
            <div class="bg-red-800 text-yellow-300 py-0.5 px-2 flex justify-between items-center font-black uppercase text-[8px] sm:text-[10px] border-b border-black">
                <span>VÉ #${tIdx + 1}</span>
                <span class="opacity-40 font-normal">${isAutoMode ? 'AUTO' : 'MANUAL'}</span>
            </div>
            <div class="flex-1">${rowsHtml}</div>
        `;
        container.appendChild(ticketCard);
    });

    container.scrollTop = scrollPos;
}

/**
 * Xử lý khi người chơi tự tay click vào một ô số
 */
function handleCellClick(num) {
    if (isAutoMode) return; // Đang Auto thì không cho click tay

    const n = Number(num);
    if (serverNumbers.map(s => Number(s)).includes(n)) {
        if (myMarkedNumbers.has(n)) {
            myMarkedNumbers.delete(n);
        } else {
            myMarkedNumbers.add(n);
        }
        renderMyGameTickets();
    } else {
        showToast("Số này chưa xổ mà bạn ơi!");
    }
}

/**
 * Chuyển đổi qua lại giữa Dò tay và Dò tự động
 */
function toggleAutoMode() {
    isAutoMode = document.getElementById('auto-toggle').checked;
    const label = document.getElementById('mode-label');

    if (isAutoMode) {
        label.innerText = "CHẾ ĐỘ: DÒ TỰ ĐỘNG";
        label.classList.replace('text-yellow-500', 'text-green-400');
        serverNumbers.forEach(n => myMarkedNumbers.add(Number(n)));
    } else {
        label.innerText = "CHẾ ĐỘ: DÒ THỦ CÔNG";
        label.classList.replace('text-green-400', 'text-yellow-500');
    }
    renderMyGameTickets();
}

/**
 * Hàm hô KINH !!! Gửi lệnh lên Nhà cái (Hỗ trợ nhiều người cùng Kinh)
 */
function callKinh() {
    // 1. Nếu Nhà cái đã chốt kết quả VAR (thắng hoặc đang phạt 8s), không cho gửi thêm
    if (currentVarResult) {
        return showToast("Đang hiển thị kết quả VAR! Vui lòng chờ giây lát...");
    }

    // 2. Nếu chính người chơi này đã gửi trong đợt hiện tại rồi thì không gửi trùng
    if (currentClaims && currentClaims[playerId]) {
        return showToast("Bạn đã hô Kinh rồi! Đang chờ Nhà cái kiểm tra...");
    }

    // 3. Sử dụng hàm đối soát chuẩn từ loto-logic.js
    const result = checkWin(myTickets, serverNumbers);

    if (result.isWin) {
        // Ghi vào nhánh riêng theo playerId để không ghi đè người chơi khác
        db.ref(`rooms/${currentRoomId}/claims/${playerId}`).set({
            name: playerName,
            playerId: playerId,
            winningRow: result.winningRow,
            ticketIndex: result.ticketIndex,
            rowIndex: result.rowIndex,
            lastNumIndex: result.lastNumIndex,
            timestamp: Date.now()
        });
        showToast("🔥 ĐÃ HÔ KINH! ĐANG CHỜ NHÀ CÁI XÁC NHẬN... 🔥");
    } else {
        showToast("⚠️ Chưa đủ số đâu! Đừng kinh bậy nha Thánh.");
    }
}

/**
 * Hàm xử lý Bật/Tắt nhạc nền Tết
 */
function toggleMusic() {
    const music = document.getElementById('bg-music');
    const musicToggle = document.getElementById('music-toggle');

    const isChecked = musicToggle.checked;

    if (isChecked) {
        music.volume = 0.3;

        music.play()
            .then(() => {
                isMusicPlaying = true;
                console.log("Nhạc nền Tết đã bắt đầu phát.");
            })
            .catch(error => {
                console.warn("Phát nhạc thất bại (Cần tương tác người dùng):", error);
                musicToggle.checked = false;
                isMusicPlaying = false;
                showToast("Vui lòng tương tác với trang web để phát nhạc!");
            });
    } else {
        music.pause();
        isMusicPlaying = false;
        console.log("Nhạc nền Tết đã tạm dừng.");
    }
}

/**
 * Hàm khởi động nhạc nền hệ thống
 */
function playBackgroundMusic() {
    const music = document.getElementById('bg-music');
    const musicToggle = document.getElementById('music-toggle');

    if (music && !isMusicPlaying) {
        music.volume = 0.3;

        music.play()
            .then(() => {
                isMusicPlaying = true;
                if (musicToggle) {
                    musicToggle.checked = true;
                }
                console.log("Khởi động nhạc nền thành công.");
            })
            .catch(error => {
                console.warn("Nhạc nền bị chặn bởi chính sách trình duyệt:", error);
                isMusicPlaying = false;
                if (musicToggle) {
                    musicToggle.checked = false;
                }
            });
    }
}

// ==========================================
// 4. HÀM HỖ TRỢ (UI HELPERS)
// ==========================================

/**
 * Vẽ bảng số nhỏ cho Sảnh chọn vé
 */
function renderMiniTable(ticket) {
    let html = '<div class="border border-black/20 rounded overflow-hidden shadow-inner">';
    ticket.forEach(row => {
        html += `<div class="grid grid-cols-9 border-b border-black/10">`;
        row.forEach(num => {
            const bgColor = num === 0 ? currentEmptyColor : '#FFFFFF';
            html += `
                <div class="loto-cell" style="background-color: ${bgColor}">
                    ${num !== 0 ? `<span class="cell-num-box text-black">${num}</span>` : ''}
                </div>`;
        });
        html += `</div>`;
    });
    html += '</div>';
    return html;
}

/**
 * Cập nhật Header: Số to vừa xổ và hiệu ứng nhảy số
 */
function updateGameUI() {
    const currentNum = serverNumbers[serverNumbers.length - 1] || "--";
    const currentNumDisplay = document.getElementById('display-current-num');

    if (currentNumDisplay && currentNumDisplay.innerText !== currentNum.toString()) {
        currentNumDisplay.innerText = currentNum;
        currentNumDisplay.classList.remove('ball-pop');
        void currentNumDisplay.offsetWidth;
        currentNumDisplay.classList.add('ball-pop');
    }
}

/**
 * Hiển thị thông báo nhỏ (Toast)
 */
function showToast(msg, duration = 3000) {
    const toast = document.getElementById('toast');
    if (toast) {
        toast.innerText = msg;
        toast.classList.remove('hidden');
        setTimeout(() => toast.classList.add('hidden'), duration);
    }
}

/**
 * Đóng Modal thông báo
 */
function closeAnnounce() {
    document.getElementById('announcement-modal').classList.add('hidden');
}

/**
 * Lấy mã phòng từ URL (Nếu có)
 */
function getUrlParam(name) {
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get(name);
}

/**
 * Hàm đọc số bằng giọng nói (Global Voice)
 * @param {number} num - Con số vừa mới xổ từ Nhà cái
 */
function speakNumber(num) {
    const voiceToggle = document.getElementById('voice-toggle');
    const music = document.getElementById('bg-music');

    if (!voiceToggle || !num || num === lastSpokenNum) return;

    const isVoiceOn = voiceToggle.checked;
    if (!isVoiceOn) return;

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;

    window.speechSynthesis.cancel();

    const speech = new SpeechSynthesisUtterance();
    speech.text = `Số... ${num}`;
    speech.lang = 'vi-VN';
    speech.rate = isIOS ? 1.0 : 0.9;
    speech.pitch = 1;

    speech.onstart = () => {
        if (!isIOS && music && isMusicPlaying) {
            music.volume = 0.05;
        }
    };
    speech.onend = () => {
        if (!isIOS && music && isMusicPlaying) {
            music.volume = 0.3;
        }
    };

    const voices = window.speechSynthesis.getVoices();
    const viVoice = voices.find(v => v.lang.includes('vi-VN'));
    if (viVoice) {
        speech.voice = viVoice;
    }

    window.speechSynthesis.speak(speech);
    lastSpokenNum = num;
}

if (window.speechSynthesis) {
    speechSynthesis.onvoiceschanged = () => {
        const voices = speechSynthesis.getVoices();
        console.log("Đã nạp " + voices.length + " giọng đọc.");
    };
    speechSynthesis.getVoices();
}

/**
 * Hàm yêu cầu giữ màn hình luôn sáng (Screen Wake Lock)
 */
async function requestWakeLock() {
    if ('wakeLock' in navigator) {
        try {
            wakeLock = await navigator.wakeLock.request('screen');
            console.log('✅ Chế độ chống tắt màn hình đã được kích hoạt.');

            wakeLock.addEventListener('release', () => {
                console.log('⚠️ Chế độ chống tắt màn hình đã bị tạm dừng.');
            });
        } catch (err) {
            console.warn(`❌ Không thể giữ màn hình sáng: ${err.name}, ${err.message}`);
        }
    } else {
        console.log('🚫 Trình duyệt của bạn không hỗ trợ API Wake Lock.');
    }
}

// Hàm "mồi" giọng nói cho iPhone
function primeSpeechForIOS() {
    const dummy = new SpeechSynthesisUtterance(" ");
    window.speechSynthesis.speak(dummy);
    console.log("iOS Speech Engine Primed!");
}

/**
 * TỰ ĐỘNG XIN LẠI QUYỀN KHI QUAY LẠI TRÌNH DUYỆT
 */
document.addEventListener('visibilitychange', async () => {
    if (wakeLock !== null && document.visibilityState === 'visible') {
        requestWakeLock();
    }
});

// Hết file player.js
