// Cấu hình Firebase cho project LoTo (Chuẩn SDK v8)
const firebaseConfig = {
    apiKey: "AIzaSyDjYc7mRakhWAf6D27mV9fB9S46mTEWBq8",
    authDomain: "loto-a6da0.firebaseapp.com",
    databaseURL: "https://loto-a6da0-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "loto-a6da0",
    storageBucket: "loto-a6da0.firebasestorage.app",
    messagingSenderId: "771779994135",
    appId: "1:771779994135:web:2e739ce9c56dead0cbf252",
    measurementId: "G-QHX1DEQ07R"
};

// Khởi tạo (Initialize)
firebase.initializeApp(firebaseConfig);
const db = firebase.database();
const auth = firebase.auth();

let authPromise = null;

/**
 * Đảm bảo trình duyệt đã đăng nhập ẩn danh trước khi đọc/ghi Database
 */
function ensureAnonymousAuth() {
    if (auth.currentUser) return Promise.resolve(auth.currentUser);
    if (authPromise) return authPromise;

    authPromise = new Promise((resolve, reject) => {
        const unsubscribe = auth.onAuthStateChanged((user) => {
            unsubscribe();
            if (user) {
                resolve(user);
            } else {
                auth.signInAnonymously()
                    .then((cred) => resolve(cred.user))
                    .catch((err) => {
                        authPromise = null;
                        reject(err);
                    });
            }
        }, (err) => {
            unsubscribe();
            authPromise = null;
            reject(err);
        });
    });

    return authPromise;
}
