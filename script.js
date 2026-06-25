const imageInput = document.getElementById("imageInput");
const gallery = document.getElementById("gallery");
const slideImage = document.getElementById("slideImage");
const slideCaption = document.getElementById("slideCaption");
const prevBtn = document.getElementById("prevBtn");
const nextBtn = document.getElementById("nextBtn");
const fullscreenBtn = document.getElementById("fullscreenBtn");
const clearStorage = document.getElementById("clearStorage");
const startSlideshow = document.getElementById("startSlideshow");
const adminPasswordInput = document.getElementById("adminPassword");
const adminBtn = document.getElementById("adminBtn");
const logoutBtn = document.getElementById("logoutBtn");
const adminStatus = document.getElementById("adminStatus");
const adminOnlySections = document.querySelectorAll(".admin-only");
const adminSection = document.getElementById("adminSection");
const slideDisplay = document.querySelector(".slide-display");
const slideBg = document.getElementById("slideBg");
const headerLoginBtn = document.getElementById("headerLoginBtn");
const headerShareBtn = document.getElementById("headerShareBtn");
const headerMusicBtn = document.getElementById("headerMusicBtn");
const shareStatus = document.getElementById("shareStatus");
const backgroundMusic = document.getElementById("backgroundMusic");
const musicFileInput = document.getElementById("musicFileInput");
const musicHandleBtn = document.getElementById("musicHandleBtn");
const supportsFileHandles = typeof window.showOpenFilePicker === "function";

const ADMIN_PASSWORD = "1000ngay";
const DB_NAME = "memento-images-db";
const STORE_NAME = "images";
const MUSIC_STORE_NAME = "music";
const DB_VERSION = 2;

let images = [];
let currentIndex = 0;
let slideshowInterval = null;
let dbPromise = null;
let musicLibrary = [];
let savedMusic = null; // legacy default/background selection

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(MUSIC_STORE_NAME)) {
          db.createObjectStore(MUSIC_STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  return dbPromise;
}

function getImageUrl(item) {
  if (!item) return "";
  if (item.url) return item.url;
  if (item.data instanceof Blob) {
    item.url = URL.createObjectURL(item.data);
    return item.url;
  }
  if (typeof item.data === "string") {
    return item.data;
  }
  return "";
}

function getSupportedAudioMimeType() {
  const types = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/ogg",
    "audio/mp4",
  ];
  return types.find((type) => {
    try {
      return typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  }) || "audio/webm";
}

async function extractAudioBlob(file) {
  if (!file) return null;
  if (file.type.startsWith("audio/")) {
    return file;
  }

  const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(file.name);
  if (!isVideo) {
    return file;
  }

  const videoUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.crossOrigin = "anonymous";
  video.style.display = "none";
  document.body.appendChild(video);

  await new Promise((resolve, reject) => {
    video.onloadedmetadata = resolve;
    video.onerror = () => reject(new Error("Không thể đọc clip video."));
  });

  let audioStream = null;
  if (typeof video.captureStream === "function") {
    const stream = video.captureStream();
    const tracks = stream.getAudioTracks();
    if (!tracks.length) {
      URL.revokeObjectURL(videoUrl);
      video.remove();
      throw new Error("Clip không chứa audio.");
    }
    audioStream = new MediaStream(tracks);
  } else {
    const audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const source = audioContext.createMediaElementSource(video);
    const destination = audioContext.createMediaStreamDestination();
    source.connect(destination);
    source.connect(audioContext.destination);
    audioStream = destination.stream;
  }

  const mimeType = getSupportedAudioMimeType();
  const recorder = new MediaRecorder(audioStream, { mimeType });
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) {
      chunks.push(event.data);
    }
  };

  const stopPromise = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = (event) => reject(event.error || new Error("Lỗi ghi âm audio."));
  });

  recorder.start();
  try {
    await video.play();
  } catch (error) {
    console.warn("Không thể phát clip để trích audio:", error);
  }

  const duration = isFinite(video.duration) && video.duration > 0 ? video.duration * 1000 + 500 : 5000;
  const finishRecording = () => {
    if (recorder.state === "recording") {
      recorder.stop();
    }
  };
  video.onended = finishRecording;
  setTimeout(finishRecording, duration);

  await stopPromise;

  const audioBlob = new Blob(chunks, { type: mimeType });
  URL.revokeObjectURL(videoUrl);
  video.pause();
  video.src = "";
  video.remove();
  return audioBlob;
}

async function saveImages() {
  try {
    const db = await openDb();
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);

    for (let i = 0; i < images.length; i += 1) {
      const item = images[i];
      store.put({
        id: item.id || `img-${i}`,
        name: item.name || `Ảnh ${i + 1}`,
        data: item.data,
        musicId: item.musicId || null,
      });
    }

    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });

    return true;
  } catch (error) {
    console.warn("Không lưu được ảnh vào IndexedDB:", error);
    if (adminStatus) {
      adminStatus.textContent = "Không thể lưu ảnh vì bộ nhớ trình duyệt đã đầy. Hãy xóa bớt ảnh hoặc chọn ảnh nhỏ hơn.";
    }
    return false;
  }
}

async function loadImages() {
  try {
    const db = await openDb();
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();

    const result = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });

    images = result
      .filter((item) => item && item.data)
      .map((item) => ({
        id: item.id,
        name: item.name,
        data: item.data,
        musicId: item.musicId || null,
      }));
  } catch (error) {
    console.warn("Không thể đọc dữ liệu ảnh từ IndexedDB:", error);
  }
}
function isAdmin() {
  return sessionStorage.getItem("isAdmin") === "true";
}

function setAdminMode(enabled) {
  if (enabled) {
    sessionStorage.setItem("isAdmin", "true");
  } else {
    sessionStorage.removeItem("isAdmin");
  }
  localStorage.removeItem("isAdmin");
  updateUiForMode();
}

function updateUiForMode() {
  const admin = isAdmin();
  adminOnlySections.forEach((section) => {
    section.style.display = admin ? "block" : "none";
  });

  if (adminSection) {
    adminSection.classList.toggle("hidden", !admin && !adminPasswordInput.value.trim());
  }

  imageInput.disabled = !admin;
  clearStorage.disabled = !admin;
  if (startSlideshow) {
    startSlideshow.disabled = !admin;
    startSlideshow.style.display = admin ? "inline-flex" : "none";
  }
  if (headerMusicBtn) {
    headerMusicBtn.hidden = false;
  }
  if (musicHandleBtn) {
    musicHandleBtn.style.display = admin && supportsFileHandles ? "inline-flex" : "none";
  }

  if (admin) {
    if (adminSection) {
      adminSection.classList.add("hidden");
    }
    adminStatus.textContent = "Bạn đang ở chế độ admin. Có thể thêm và quản lý ảnh.";
    logoutBtn.classList.remove("hidden");
    adminBtn.textContent = "Đã đăng nhập";
    adminBtn.disabled = true;
    adminPasswordInput.value = "";
  } else {
    logoutBtn.classList.add("hidden");
    adminBtn.textContent = "Đăng nhập";
    adminBtn.disabled = false;
  }

  showGallery();
}

function showGallery() {
  gallery.innerHTML = "";
  if (!images.length) {
    gallery.innerHTML = "<p>Chưa có ảnh nào. Hãy thêm ảnh để bắt đầu.</p>";
    slideImage.src = "";
    slideCaption.textContent = "";
    return;
  }

  currentIndex = Math.min(currentIndex, images.length - 1);

  images.forEach((item, index) => {
    const thumb = document.createElement("div");
    thumb.className = "thumb";

    const img = document.createElement("img");
    img.src = getImageUrl(item);
    img.alt = item.name ? "Ảnh kỷ niệm" : `Ảnh ${index + 1}`;

    // music button on thumbnail
    const musicBtn = document.createElement("button");
    musicBtn.className = "music-btn";
    musicBtn.textContent = "♪";
    if (item.musicId) musicBtn.classList.add("active");
    musicBtn.title = item.musicId ? "Phát nhạc gắn với ảnh" : "Gán nhạc cho ảnh (admin)";
    musicBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (item.musicId) {
        playMusicById(item.musicId);
        return;
      }
      if (!isAdmin()) {
        adminStatus.textContent = "Nhạc chưa được gán cho ảnh này. Chỉ admin mới có thể gán nhạc.";
        return;
      }
      if (!musicLibrary.length) {
        adminStatus.textContent = "Thư viện nhạc rỗng. Hãy thêm nhạc trước khi gán.";
        return;
      }
      const list = musicLibrary.map((m, i) => `${i + 1}. ${m.name}`).join("\n");
      const choice = prompt("Chọn số của nhạc để gán cho ảnh:\n" + list + "\n(Nhập 0 để bỏ gán)");
      if (choice === null) return;
      const num = parseInt(choice, 10);
      if (Number.isNaN(num)) return;
      if (num === 0) {
        assignMusicToImage(item.id, null);
        return;
      }
      const sel = musicLibrary[num - 1];
      if (sel) {
        assignMusicToImage(item.id, sel.id);
      }
    });

    thumb.appendChild(img);
    thumb.appendChild(musicBtn);

    thumb.addEventListener("click", () => {
      openSlide(index);
    });

    // admin controls per thumbnail
    if (isAdmin()) {
      const adminCtr = document.createElement("div");
      adminCtr.className = "admin-controls";
      const delBtn = document.createElement("button");
      delBtn.textContent = "✕";
      delBtn.title = "Xóa ảnh";
      delBtn.addEventListener("click", async (ev) => {
        ev.stopPropagation();
        if (!confirm("Xóa ảnh này?")) return;
        images.splice(index, 1);
        await saveImages();
        showGallery();
      });
      adminCtr.appendChild(delBtn);
      thumb.appendChild(adminCtr);
    }

    gallery.appendChild(thumb);
  });

  openSlide(currentIndex);
}

function openSlide(index) {
  if (!images.length) return;
  currentIndex = (index + images.length) % images.length;
  const item = images[currentIndex];

  const newImageUrl = getImageUrl(item);
  const oldImageUrl = slideImage.src;

  slideImage.style.opacity = "0";
  slideImage.style.transform = "scale(1.02)";

  setTimeout(() => {
    slideImage.src = newImageUrl;
    slideImage.alt = item.name ? "Ảnh kỷ niệm" : `Ảnh ${currentIndex + 1}`;
    slideCaption.textContent = "";
    if (slideBg) {
      slideBg.style.backgroundImage = `url(${newImageUrl})`;
    }
    slideImage.style.opacity = "1";
    slideImage.style.transform = "scale(1)";
  }, 180);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    if (slideDisplay.requestFullscreen) {
      slideDisplay.requestFullscreen();
    }
  } else if (document.exitFullscreen) {
    document.exitFullscreen();
  }
}

async function sharePage() {
  const shareData = {
    title: document.title,
    text: "Xem kỷ niệm của mình ở đây",
    url: window.location.href,
  };

  try {
    if (navigator.share) {
      await navigator.share(shareData);
      if (shareStatus) {
        shareStatus.textContent = "Đã mở chức năng chia sẻ.";
      }
      return;
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(window.location.href);
      if (shareStatus) {
        shareStatus.textContent = "Đã sao chép liên kết thành công.";
      }
      return;
    }

    if (shareStatus) {
      shareStatus.textContent = "Trình duyệt không hỗ trợ chia sẻ tự động. Hãy sao chép liên kết thủ công.";
    }
  } catch (error) {
    console.warn("Không thể chia sẻ trang:", error);
    if (shareStatus) {
      shareStatus.textContent = "Đã hủy chia sẻ.";
    }
  }
}

async function toggleMusic() {
  if (!headerMusicBtn) return;

  if (!backgroundMusic.src || !backgroundMusic.src.trim()) {
    if (isAdmin() && musicFileInput) {
      adminStatus.textContent = "Chọn file nhạc hoặc video...";
      musicFileInput.click();
      return;
    }
    if (!isAdmin()) {
      adminStatus.textContent = "Không có nhạc được lưu. Chả admin mới có thể thay đổi nhạc.";
      return;
    }
  }

  try {
    if (backgroundMusic.paused) {
      await backgroundMusic.play();
      backgroundMusic.loop = true;
      headerMusicBtn.classList.add("active");
    } else {
      backgroundMusic.pause();
      headerMusicBtn.classList.remove("active");
    }
  } catch (error) {
    console.warn("Không phát được nhạc nền:", error);
  }
}

async function handleMusicFileSelection(event) {
  const file = event.target.files && event.target.files[0];
  if (!file || !backgroundMusic) return;

  try {
    const audioBlob = await extractAudioBlob(file);
    if (!audioBlob) {
      adminStatus.textContent = "Không thể đọc file nhạc.";
      return;
    }

    const url = URL.createObjectURL(audioBlob);
    backgroundMusic.src = url;
    backgroundMusic.load();
    backgroundMusic.loop = true;
    await backgroundMusic.play().catch(() => {});
    headerMusicBtn?.classList.add("active");
    adminStatus.textContent = `Đã tải nhạc: ${file.name}`;
    if (musicFileInput) {
      musicFileInput.value = "";
    }
  } catch (error) {
    console.warn("Lỗi xử lý file nhạc:", error);
    adminStatus.textContent = "Không thể tải nhạc. Hãy thử file khác.";
  }
}

function renderMusicLibrary() {
  // Music library UI removed - not needed anymore
}

function addFiles(files) {
  if (!isAdmin()) {
    adminStatus.textContent = "Bạn cần đăng nhập admin trước khi thêm ảnh.";
    return;
  }

  const fileArray = Array.from(files);
  const readers = fileArray.map((file) => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const blob = new Blob([reader.result], { type: file.type || "image/jpeg" });
        resolve({
          id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
          name: file.name,
          data: blob,
        });
      };
      reader.onerror = () => {
        resolve(null);
      };
      reader.readAsArrayBuffer(file);
    });
  });

  Promise.all(readers).then(async (results) => {
    const validResults = results.filter(Boolean);
    if (!validResults.length) {
      adminStatus.textContent = "Không thể đọc ảnh. Vui lòng thử lại với ảnh khác.";
      return;
    }

    images = images.concat(validResults);
    currentIndex = images.length - 1;

    const saved = await saveImages();
    if (saved) {
      adminStatus.textContent = `Đã thêm ${validResults.length} ảnh vào thư viện.`;
    } else {
      adminStatus.textContent = `Đã thêm ${validResults.length} ảnh vào thư viện, nhưng chưa lưu được hoàn toàn.`;
    }

    showGallery();
  });
}

async function clearAll() {
  images = [];
  currentIndex = 0;

  try {
    const db = await openDb();
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    store.clear();
    await new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (error) {
    console.warn("Không thể xóa ảnh khỏi IndexedDB:", error);
  }

  localStorage.removeItem("mementoImages");
  showGallery();
}

function startAutoSlideshow() {
  if (!images.length) return;
  if (slideshowInterval) {
    clearInterval(slideshowInterval);
    slideshowInterval = null;
    startSlideshow.textContent = "Bắt đầu trình chiếu";
    return;
  }

  const delay = 3500;
  slideshowInterval = setInterval(() => {
    openSlide(currentIndex + 1);
  }, delay);
  startSlideshow.textContent = "Dừng trình chiếu";
}

function submitAdminLogin() {
  const value = adminPasswordInput.value.trim();
  if (value === ADMIN_PASSWORD) {
    setAdminMode(true);
  } else {
    adminStatus.textContent = "Mật khẩu sai. Vui lòng thử lại.";
    adminPasswordInput.focus();
  }
}

adminBtn.addEventListener("click", submitAdminLogin);

adminPasswordInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    submitAdminLogin();
  }
});

logoutBtn.addEventListener("click", () => {
  setAdminMode(false);
});

headerLoginBtn.addEventListener("click", () => {
  if (isAdmin()) {
    setAdminMode(false);
    return;
  }
  if (adminSection) {
    adminSection.classList.remove("hidden");
  }
  adminPasswordInput.focus();
  adminStatus.textContent = "Nhập mật khẩu admin rồi nhấn Enter hoặc nút Đăng nhập.";
});

if (headerShareBtn) {
  headerShareBtn.addEventListener("click", sharePage);
}

if (headerMusicBtn) {
  headerMusicBtn.addEventListener("click", async (event) => {
    event.preventDefault();
    await toggleMusic();
  });
}

if (musicFileInput) {
  musicFileInput.addEventListener("change", handleMusicFileSelection);
}

imageInput.addEventListener("change", (event) => {
  const files = event.target.files;
  if (!files.length) return;
  addFiles(files);
  imageInput.value = "";
});

prevBtn.addEventListener("click", () => openSlide(currentIndex - 1));
nextBtn.addEventListener("click", () => openSlide(currentIndex + 1));
fullscreenBtn.addEventListener("click", toggleFullscreen);
clearStorage.addEventListener("click", () => {
  if (!isAdmin()) return;
  clearAll();
});
startSlideshow.addEventListener("click", startAutoSlideshow);

async function init() {
  await loadImages();
  localStorage.removeItem("isAdmin");
  sessionStorage.removeItem("isAdmin");
  updateUiForMode();
  showGallery();
}

init();
