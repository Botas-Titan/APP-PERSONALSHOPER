/* ============================================================
   ARMADIUSA · Envíos USA → Colombia
   Lógica de la aplicación (Firebase compat + modo prueba local)
   ============================================================ */

/* ---------- Usuarios y roles ----------
   Estos son los usuarios por defecto (respaldo). Desde la app, el admin puede
   crear más usuarios y cambiar claves en la sección "Usuarios" (se guardan en
   Firebase y se sincronizan). Si Firebase no responde, se usan estos. */
const DEFAULT_USERS = {
  admin:  { pass: "110826",     role: "admin",    nombre: "Administrador" },
  armadi: { pass: "armadi2026", role: "colombia", nombre: "Colaboradora Colombia" },
};
let USERS = { ...DEFAULT_USERS };
const ROLE_LABELS = { admin: "Administrador (ve todo)", colombia: "Colaborador Colombia (solo envíos)" };

/* ---------- Flujo de estados ----------
   Hay DOS entradas según el tipo de compra (Online / Tienda) que luego convergen. */
const STATUSES = [
  { key: "por_comprar_online", label: "Por comprar Online", color: "#a1a1aa" },
  { key: "por_comprar_tienda", label: "Por comprar Tienda", color: "#a1a1aa" },
  { key: "compra_directa", label: "Compra Directa", color: "#2563eb" },
  { key: "por_empacar",  label: "Por empacar",  color: "#8b8b93" },
  { key: "por_enviar",   label: "Por enviar",   color: "#71717a" },
  { key: "enviado",      label: "Enviado a Col", color: "#5c5c64" },
  { key: "recibido_col", label: "Recibido Col", color: "#46464d" },
  { key: "enviado_col",  label: "Por despachar", color: "#2f2f35" },
  { key: "entregado",    label: "Entregado",    color: "#18181b" },
];
const STATUS_MAP = Object.fromEntries(STATUSES.map(s => [s.key, s]));
const statusIndex = k => STATUSES.findIndex(s => s.key === k);
const statusLabel = k => (STATUS_MAP[k] ? STATUS_MAP[k].label : k);
const statusColor = k => (STATUS_MAP[k] ? STATUS_MAP[k].color : "#8b95b0");

/* Secuencia real de cada pedido según su tipo de compra */
function pipeline(o) {
  // Compra Directa: se compra en EE.UU. pero llega directo a Cúcuta → salta empaque/envío
  if (o && o.tipoCompra === "directa") return ["compra_directa", "recibido_col", "enviado_col", "entregado"];
  const first = (o && o.tipoCompra === "online") ? "por_comprar_online" : "por_comprar_tienda";
  return [first, "por_empacar", "por_enviar", "enviado", "recibido_col", "enviado_col", "entregado"];
}
function nextStatus(o) { const p = pipeline(o); const i = p.indexOf(o.status); return (i >= 0 && i < p.length - 1) ? p[i + 1] : null; }
function prevStatus(o) { const p = pipeline(o); const i = p.indexOf(o.status); return i > 0 ? p[i - 1] : null; }

/* Normaliza pedidos antiguos (antes del split Online/Tienda) */
function normalizeOrder(o) {
  if (o.status === "por_comprar") o.status = "por_comprar_tienda";
  if (!o.tipoCompra) o.tipoCompra = "tienda";
  return o;
}

/* El colaborador en Colombia solo ve desde "Enviado (a Col)" en adelante */
const COLOMBIA_START = "enviado";

/* ---------- Departamentos de Colombia ---------- */
const DEPARTAMENTOS = [
  "Amazonas","Antioquia","Arauca","Atlántico","Bogotá D.C.","Bolívar","Boyacá",
  "Caldas","Caquetá","Casanare","Cauca","Cesar","Chocó","Córdoba","Cundinamarca",
  "Guainía","Guaviare","Huila","La Guajira","Magdalena","Meta","Nariño",
  "Norte de Santander","Putumayo","Quindío","Risaralda","San Andrés y Providencia",
  "Santander","Sucre","Tolima","Valle del Cauca","Vaupés","Vichada",
];

/* ---------- Utilidades de formato ---------- */
const COP = n => "$" + NF_CO.format(Number(n) || 0);
const onlyDigits = s => (s || "").toString().replace(/\D/g, "");
const parseNum = s => Number(onlyDigits(s)) || 0;
const fmtThousands = s => { const d = onlyDigits(s); return d ? Number(d).toLocaleString("es-CO") : ""; };
// Formateadores reutilizados: crear uno por cada fecha/valor es muy lento en celulares
const NF_CO = new Intl.NumberFormat("es-CO");
const DF_FECHA = new Intl.DateTimeFormat("es-CO", { day: "2-digit", month: "short", year: "numeric" });
const DF_HORA = new Intl.DateTimeFormat("es-CO", { hour: "2-digit", minute: "2-digit" });
const DF_DIA = new Intl.DateTimeFormat("es-CO", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
const DF_DMY = new Intl.DateTimeFormat("es-CO", { day: "2-digit", month: "2-digit", year: "numeric" });
const tsMillis = ts => {
  if (!ts) return 0;
  if (ts.toDate) return ts.toDate().getTime();
  if (typeof ts === "number") return ts;
  const d = new Date(ts); return isNaN(d) ? 0 : d.getTime();
};
const fmtDate = ts => {
  const m = tsMillis(ts); if (!m) return "";
  const d = new Date(m);
  return DF_FECHA.format(d) + " " + DF_HORA.format(d);
};
const fmtDay = ts => {
  const m = tsMillis(ts); if (!m) return "Sin fecha";
  return DF_DIA.format(new Date(m));
};
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
// Fecha y hora actual (para el momento de imprimir la factura)
const fmtPrintNow = () => {
  const d = new Date();
  return d.toLocaleDateString("es-CO", { day: "2-digit", month: "2-digit", year: "numeric" }) +
         " " + d.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
};
// Fecha corta DD/MM/AAAA (para mostrar en la tarjeta cuándo se creó la orden)
const fmtDateDMY = ts => {
  const m = tsMillis(ts); if (!m) return "";
  return DF_DMY.format(new Date(m));
};
// Días en el proceso "Por despachar" (máx. 15 días de espera)
const DIAS_MAX_DESPACHO = 15;
function diasEnDespacho(o) {
  const t = tsMillis(o.historial && o.historial.enviado_col) || tsMillis(o.updatedAt) || tsMillis(o.createdAt);
  if (!t) return { dias: 0, restantes: DIAS_MAX_DESPACHO };
  const dias = Math.floor((Date.now() - t) / 86400000);
  return { dias, restantes: DIAS_MAX_DESPACHO - dias };
}
const escapeHtml = s => (s == null ? "" : String(s).replace(/[&<>"']/g,
  c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
// Enlace de WhatsApp (asume móvil colombiano de 10 dígitos → agrega 57)
function waLink(phone) {
  let d = onlyDigits(phone);
  if (d.length === 10 && d[0] === "3") d = "57" + d;
  return "https://wa.me/" + d;
}
// Ícono de WhatsApp (verde) para los botones de la interfaz
const WA_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" style="vertical-align:-2px" fill="#25d366"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm0 18.15c-1.53 0-3.02-.41-4.32-1.19l-.31-.18-3.2.84.85-3.12-.2-.32a8.2 8.2 0 0 1-1.26-4.37c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.19 8.19 0 0 1 2.41 5.83c0 4.55-3.7 8.25-8.25 8.25zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.15.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.42h-.48a.92.92 0 0 0-.66.31c-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.57.12.17 1.75 2.67 4.25 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.14-1.18-.06-.11-.22-.17-.47-.29z"/></svg>';

/* ---------- Abonos ---------- */
function getAbonos(o) {
  if (Array.isArray(o.abonos)) return o.abonos;
  if (o.abono) return [{ monto: o.abono, fecha: o.createdAt || Date.now() }];
  return [];
}
const abonoTotal = o => getAbonos(o).reduce((a, x) => a + (Number(x.monto) || 0), 0);
const saldoDe = o => (o.valor || 0) - abonoTotal(o);

/* Medio de pago de un abono: "transferencia" | "efectivo" (los abonos antiguos no lo tienen) */
const MEDIO_LABEL = { transferencia: "🏦 Transferencia", efectivo: "💵 Efectivo" };
const medioLabel = m => MEDIO_LABEL[m] || "Sin medio";
// Lee el medio elegido en un grupo de radios (devuelve null si no se eligió)
function readMedio(name) {
  const el = document.querySelector(`input[name='${name}']:checked`);
  return el ? el.value : null;
}
// Selector "Transferencia / Efectivo" reutilizable (HTML)
function medioSegHTML(name) {
  return `<span class="pay-seg">
    <label class="pay-opt"><input type="radio" name="${name}" value="transferencia" /><span>🏦 Transferencia</span></label>
    <label class="pay-opt"><input type="radio" name="${name}" value="efectivo" /><span>💵 Efectivo</span></label>
  </span>`;
}

/* Orden automático para aplicar abonos generales:
   1° pedidos que ya están en Cúcuta · 2° pedidos viajando · 3° pedidos por comprar.
   (Dentro de cada grupo, el más antiguo primero.) */
function prioridadAbono(o) {
  if (o.status === "recibido_col" || o.status === "enviado_col") return 1;   // en Cúcuta
  // Viajando = ya comprado y enviado, aún sin entregar: en camino a Colombia ("Enviado a Col"),
  // o comprado y todavía sin recibir (compra online / directa marcada como comprada).
  if (o.status === "enviado") return 2;
  if ((o.status === "por_comprar_online" || o.status === "compra_directa") && o.compradoOnline) return 2;
  // Ya comprados pero aún en EE.UU. sin enviar: se abonan antes que los no comprados (el más antiguo primero)
  if (o.status === "por_empacar" || o.status === "por_enviar") return 3;
  return 4;                                                                   // por comprar
}
const PRIORIDAD_LABEL = { 1: "En Cúcuta", 2: "Viajando", 3: "Por empacar", 4: "Por comprar" };

/* Fecha en que se COMPRÓ un producto (para "Compras por fecha").
   Nuevos: o.fechaCompra. Antiguos: se deduce del historial. */
function compraTs(o) {
  const h = o.historial || {};
  const t = tsMillis(o.fechaCompra) || tsMillis(h.por_empacar) ||
    (o.tipoCompra === "directa" ? tsMillis(h.recibido_col) : 0);
  return t || 0;
}
// "YYYY-MM-DD" en hora local
const ymd = ts => { const d = new Date(tsMillis(ts)); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

/* ---------- ¿Está archivado (entregado en un día anterior)? ---------- */
function isArchived(o) {
  if (o.status !== "entregado") return false;
  const t = tsMillis(o.historial && o.historial.entregado);
  return t > 0 && t < startOfToday();
}

/* ---------- Estado global ---------- */
let db, auth;
let ORDERS = [];
let CLIENTS = [];
let editingOrderId = null;
let selectedClientId = null;        // cliente elegido del desplegable (para reutilizarlo)
let unsubOrders = null, unsubClients = null;
let listenersStarted = false;
let FIREBASE_READY = false;
let CURRENT = { user: null, role: "admin" };
let boxMode = false;               // modo "armar caja" en la columna Por enviar
let boxSelection = new Set();       // ids seleccionados para la caja
let expandedBoxes = new Set();      // grupos desplegados en el tablero (cajas / clientes)
let colSearch = {};                 // búsqueda por columna (todas las columnas)
let clientFilter = null;            // filtrar tablero por N° de cliente ("Ver pedidos")
let invoiceSelection = new Set();    // productos marcados para facturar / avanzar en grupo
let currentView = "tablero";         // vista activa (para redibujar solo lo necesario)
const USD = n => "US$" + (Number(n) || 0).toLocaleString("en-US");

/* ---------- Roles ----------
   admin = ve y gestiona todo. colombia (armadi) = gestiona todo IGUAL que admin,
   pero SIN Dashboard, SIN Usuarios y SIN los totales de dinero (saldo por cobrar /
   total recaudado). Solo hay dos roles, así que "gestionar" lo pueden ambos. */
const isAdminRole = () => CURRENT.role === "admin";
const canManage = () => true;   // cualquier usuario autenticado gestiona pedidos/clientes

/* ============================================================
   INICIALIZACIÓN DE FIREBASE
   ============================================================ */
function initFirebase() {
  const cfg = window.__FIREBASE_CONFIG__;
  if (!cfg || cfg.apiKey === "PEGA_AQUI_TU_API_KEY") {
    document.getElementById("loginError").textContent =
      "⚠ Sin Firebase configurado: puedes ver la interfaz, pero los datos aún no se guardan.";
    return false;
  }
  if (typeof firebase === "undefined") {
    document.getElementById("loginError").textContent =
      "⚠ No cargaron las librerías (¿sin internet?). Revisa tu conexión.";
    return false;
  }
  firebase.initializeApp(cfg);
  auth = firebase.auth();
  db = firebase.firestore();
  // Persistencia offline: guarda una copia local para que al reabrir se vean los
  // datos de inmediato (aunque haya mala señal) y NUNCA aparezca "todo en cero".
  try { db.enablePersistence({ synchronizeTabs: true }).catch(() => {}); } catch (e) {}
  return true;
}

/* ============================================================
   AUTENTICACIÓN Y ROLES
   ============================================================ */
function showApp() {
  document.getElementById("loginScreen").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  document.getElementById("userEmail").textContent =
    (USERS[CURRENT.user] ? USERS[CURRENT.user].nombre : CURRENT.user) + " · " + CURRENT.user;
  applyRole();
  renderUsuarios();
  if (!listenersStarted) {
    if (FIREBASE_READY) startListeners();
    else startLocal();
    listenersStarted = true;
  } else {
    // Ya había datos cargados (p. ej. cambio de usuario): redibuja con el rol actual
    renderAll();
  }
}
function showLogin() {
  document.getElementById("app").classList.add("hidden");
  document.getElementById("loginScreen").classList.remove("hidden");
}

// Muestra/oculta pestañas y botones según el rol.
function applyRole() {
  const isAdmin = CURRENT.role === "admin";
  document.querySelectorAll("[data-role='admin']").forEach(el => {
    el.style.display = isAdmin ? "" : "none";
  });
}

function offlineNote(msg) {
  const stats = document.getElementById("statsRow");
  if (stats) stats.innerHTML = "";
  const board = document.getElementById("board");
  if (board) board.innerHTML =
    `<div style="padding:18px 20px;color:var(--amber);background:var(--card);
      border:1px solid var(--line);border-radius:12px;max-width:640px;line-height:1.5">
      ⚠ ${escapeHtml(msg)}</div>`;
}

function wireLogin() {
  document.getElementById("loginForm").addEventListener("submit", async e => {
    e.preventDefault();
    const user = document.getElementById("loginEmail").value.trim().toLowerCase();
    const pass = document.getElementById("loginPassword").value;
    const err = document.getElementById("loginError");
    const btn = document.getElementById("loginBtn");
    err.textContent = "";

    const u = USERS[user];
    if (!u || u.pass !== pass) {
      err.textContent = "Usuario o clave incorrectos.";
      return;
    }
    CURRENT = { user, role: u.role };

    localStorage.setItem("armadiusa_ok", "1");
    localStorage.setItem("armadiusa_user", user);
    localStorage.setItem("armadiusa_role", u.role);
    btn.disabled = true; btn.textContent = "Ingresando…";
    try {
      if (FIREBASE_READY && auth && !auth.currentUser) await auth.signInAnonymously();
      showApp();
    } catch (ex) {
      const code = ex.code || ex.message || "";
      showApp();
      offlineNote(code.includes("operation-not-allowed")
        ? "Activa 'Anónimo' en Firebase → Authentication → Sign-in method para guardar datos."
        : "Sin conexión con Firebase (" + code + "). La interfaz funciona, pero los datos no se guardarán hasta resolverlo.");
    } finally {
      btn.disabled = false; btn.textContent = "Ingresar";
    }
  });

  document.getElementById("logoutBtn").addEventListener("click", () => {
    localStorage.removeItem("armadiusa_ok");
    localStorage.removeItem("armadiusa_user");
    localStorage.removeItem("armadiusa_role");
    if (unsubOrders) { unsubOrders(); unsubOrders = null; }
    if (unsubClients) { unsubClients(); unsubClients = null; }
    listenersStarted = false;
    ORDERS = []; CLIENTS = [];
    CURRENT = { user: null, role: "admin" };
    showLogin();
  });
}

function restoreSession() {
  // Restaura la sesión INMEDIATAMENTE desde el dispositivo (no espera a Firebase),
  // así no pide login cada vez que se abre la app.
  const restore = () => {
    if (localStorage.getItem("armadiusa_ok") !== "1") return false;
    const user = localStorage.getItem("armadiusa_user");
    if (!user) return false;
    const role = (USERS[user] && USERS[user].role) || localStorage.getItem("armadiusa_role") || "colombia";
    CURRENT = { user, role };
    showApp();
    return true;
  };
  restore();
  // Si Firebase reconecta o cambia de estado, mantener la sesión mostrada.
  auth.onAuthStateChanged(() => { restore(); });
}

/* ============================================================
   LISTENERS EN TIEMPO REAL (Firestore)
   ============================================================ */
function startListeners() {
  connBanner("Cargando datos…");
  unsubOrders = db.collection("ordenes").orderBy("createdAt", "desc")
    .onSnapshot(snap => {
      ORDERS = snap.docs.map(d => normalizeOrder({ id: d.id, ...d.data() }));
      connBanner(null);
      renderAll();
    }, err => {
      console.error("Órdenes:", err);
      connBanner("⚠ Sin conexión con la base de datos. Tus datos están a salvo; reintentando…");
    });

  unsubClients = db.collection("clientes").orderBy("numero")
    .onSnapshot(snap => {
      CLIENTS = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.id.startsWith("_"));
      renderClientDatalist();
      if (currentView === "clientes") renderClientsTable();
    }, err => console.error("Clientes:", err));
}

// Aviso de conexión/carga en la parte superior
function connBanner(msg) {
  let b = document.getElementById("connBanner");
  if (!msg) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement("div");
    b.id = "connBanner";
    b.style.cssText = "background:var(--panel);border-bottom:1px solid var(--line);" +
      "color:var(--muted);font-size:12.5px;padding:8px 22px;text-align:center;letter-spacing:.01em";
    const tb = document.querySelector(".topbar");
    if (tb) tb.insertAdjacentElement("afterend", b); else return;
  }
  b.textContent = msg;
}

function renderAll() {
  // Solo se redibuja la vista activa; las demás se dibujan al entrar en ellas (showView)
  if (currentView === "tablero") { renderBoard(); renderStats(); }
  if (currentView === "clientes") renderClientsTable();
  if (currentView === "historial") renderHistorialTabs();
  if (currentView === "dashboard") renderDashboard();
  if (currentView === "arqueo") renderArqueo();
}

/* ============================================================
   MODO DE PRUEBA (sin Firebase) — datos en este navegador
   ============================================================ */
function lsGet(key, def) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? def : v; }
  catch { return def; }
}
function lsSet(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
function saveLocal() { lsSet("armadiusa_orders", ORDERS); lsSet("armadiusa_clients", CLIENTS); }
function renderAllLocal() {
  renderAll(); renderClientDatalist();
}
function newLocalId() { return "loc_" + Date.now() + "_" + Math.random().toString(36).slice(2); }

function startLocal() {
  localBanner("Modo de prueba: los datos se guardan solo en este navegador. Configura Firebase para producción y sincronizar EE.UU.↔Colombia.");
  ORDERS = lsGet("armadiusa_orders", []).map(normalizeOrder);
  CLIENTS = lsGet("armadiusa_clients", []);
  renderAllLocal();
}

function localBanner(msg) {
  if (document.getElementById("localBanner")) return;
  const b = document.createElement("div");
  b.id = "localBanner";
  b.style.cssText = "background:var(--panel);border-bottom:1px solid var(--line);" +
    "color:var(--muted);font-size:12.5px;padding:8px 22px;text-align:center;letter-spacing:.01em";
  b.textContent = "🧪 " + msg;
  document.querySelector(".topbar").insertAdjacentElement("afterend", b);
}

function blobToDataURL(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(new Error("No se pudo leer la imagen"));
    r.readAsDataURL(blob);
  });
}
// Convierte la foto a un dato incrustado (comprimida). Si la compresión falla
// (p. ej. fotos HEIC de iPhone que el canvas no decodifica), guarda el archivo
// original tal cual para NO perder la imagen.
async function fileToDataURL(file) {
  try {
    const blob = await compressImage(file, 760, 0.55);
    return await blobToDataURL(blob);
  } catch (e) {
    return await blobToDataURL(file);
  }
}

/* ---------- Fotos separadas del pedido (para carga rápida) ----------
   Se guardan como documentos en la colección "clientes" con id "_foto_<orderId>"
   (permitido por las reglas actuales y excluidos de la lista de clientes). */
async function savePhoto(orderId, dataUrl) {
  await db.collection("clientes").doc("_foto_" + orderId).set({ data: dataUrl });
}
function savePhotoLocal(orderId, dataUrl) {
  const store = lsGet("armadiusa_fotos", {}); store[orderId] = dataUrl; lsSet("armadiusa_fotos", store);
}
// Caché de fotos en memoria (no volver a descargar la misma foto)
const photoCache = {};
let photoObserver = null;

async function fetchPhoto(orderId) {
  if (photoCache[orderId] !== undefined) return photoCache[orderId];
  let v = null;
  if (!FIREBASE_READY) {
    v = lsGet("armadiusa_fotos", {})[orderId] || null;
  } else {
    try {
      const d = await db.collection("clientes").doc("_foto_" + orderId).get();
      v = (d.exists && d.data() && d.data().data) ? d.data().data : null;
    } catch (e) { v = null; }
  }
  photoCache[orderId] = v;
  return v;
}

// Miniaturas del tablero: cargan SOLO cuando la tarjeta aparece en pantalla
function setupPhotoObserver() {
  if (photoObserver) photoObserver.disconnect();
  photoObserver = new IntersectionObserver(entries => {
    entries.forEach(async en => {
      if (!en.isIntersecting) return;
      const el = en.target; photoObserver.unobserve(el);
      const data = await fetchPhoto(el.dataset.photo);
      if (data) { el.style.backgroundImage = `url("${data}")`; el.classList.add("loaded"); }
    });
  }, { rootMargin: "150px" });
}

async function loadOrderPhoto(orderId, imgEl) {
  const data = await fetchPhoto(orderId);
  if (data) imgEl.src = data; else imgEl.remove();
}

// Migración única: mueve las fotos incrustadas (fotoURL) fuera de los pedidos.
async function migrarFotos(onProgress) {
  if (!FIREBASE_READY) return 0;
  const snap = await db.collection("ordenes").get();
  const conFoto = snap.docs.filter(d => d.data().fotoURL);
  let n = 0;
  for (let i = 0; i < conFoto.length; i += 15) {
    const batch = db.batch();
    conFoto.slice(i, i + 15).forEach(d => {
      batch.set(db.collection("clientes").doc("_foto_" + d.id), { data: d.data().fotoURL });
      batch.update(db.collection("ordenes").doc(d.id), {
        fotoURL: firebase.firestore.FieldValue.delete(), tieneFoto: true });
    });
    await batch.commit();
    n += Math.min(15, conFoto.length - i);
    if (onProgress) onProgress(n, conFoto.length);
  }
  return n;
}

/* ============================================================
   NÚMERO DE CLIENTE
   ============================================================ */
function nextClientNumber() {
  const max = CLIENTS.reduce((m, c) => Math.max(m, Number(c.numero) || 0), 0);
  return max + 1;
}

/* ============================================================
   NAVEGACIÓN
   ============================================================ */
function setupNav() {
  document.querySelectorAll(".tab").forEach(tab => {
    tab.addEventListener("click", () => {
      // Al hacer clic en la pestaña "Nueva orden" SIEMPRE se empieza una orden en blanco
      // (evita quedar "atrapado" editando un pedido anterior o con datos viejos).
      if (tab.dataset.view === "nueva") resetOrderForm();
      showView(tab.dataset.view);
    });
  });
}
function showView(view) {
  // Bloquea solo Dashboard y Usuarios para la colaboradora (lo demás sí lo puede usar)
  if (CURRENT.role !== "admin" && (view === "dashboard" || view === "usuarios")) view = "tablero";
  currentView = view;
  document.querySelectorAll(".tab").forEach(t =>
    t.classList.toggle("active", t.dataset.view === view));
  document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
  document.getElementById("view-" + view).classList.remove("hidden");
  if (view === "nueva" && !editingOrderId) resetOrderForm();
  // Redibujar cada vista al entrar en ella
  if (view === "tablero") { renderBoard(); renderStats(); }
  if (view === "historial") renderHistorialTabs();
  if (view === "dashboard") renderDashboard();
  if (view === "arqueo") renderArqueo();
  if (view === "clientes") renderClientsTable();
}

/* ============================================================
   TABLERO (KANBAN)
   ============================================================ */
function visibleStatuses() {
  // Ambos roles ven el tablero completo. (La colaboradora ahora tiene acceso general.)
  return STATUSES;
}

function getFilteredOrders() {
  const stEl = document.getElementById("filterStatus");
  const st = stEl ? stEl.value : "";
  return ORDERS.filter(o => {
    if (isArchived(o)) return false;            // los archivados van al Historial
    if (st && o.status !== st) return false;
    if (clientFilter != null) {
      if ((o.cliente || {}).numero !== clientFilter) return false;
      if (o.status === "entregado") return false;   // "Ver pedidos" solo muestra lo que sigue en proceso
    }
    return true;
  });
}

// ¿Coincide una orden con el texto de búsqueda? El N° de cliente es EXACTO ("#32"→solo 32).
function orderMatches(o, q) {
  if (!q) return true;
  const c = (o && o.cliente) || {};
  if (q.charAt(0) === "#") return String(c.numero) === q.slice(1).trim();
  const hay = [o.productName, c.nombre, c.ciudad, c.telefono, o.guiaUsa, o.guia]
    .filter(Boolean).join(" ").toLowerCase();
  if (/^\d+$/.test(q)) return String(c.numero) === q || hay.includes(q);
  return hay.includes(q);
}

// Filtra las tarjetas de una columna. En columnas agrupadas (cajas / clientes)
// oculta también los grupos que no coinciden, aunque estén plegados.
function applyColSearch(colKey) {
  const q = (colSearch[colKey] || "").toLowerCase().trim();
  const colEl = [...document.querySelectorAll("#board .col")].find(c => c.dataset.status === colKey);
  if (!colEl) return;
  const colOrders = getFilteredOrders().filter(o => o.status === colKey);
  const porId = new Map(colOrders.map(o => [o.id, o]));

  // Tarjetas sueltas (columnas sin agrupar y cajas sin guía)
  const body = colEl.querySelector(".col-body");
  if (body) body.querySelectorAll(":scope > .card").forEach(card => {
    const o = porId.get(card.dataset.id);
    card.style.display = orderMatches(o, q) ? "" : "none";
  });

  // Grupos (cajas o clientes)
  colEl.querySelectorAll(".box-group").forEach(g => {
    const head = g.querySelector(".box-group-head");
    const gkey = head ? head.dataset.gkey : "";
    let orders = [];
    if (colKey === "enviado") orders = colOrders.filter(o => o.guiaUsa === gkey);
    else if (gkey && gkey.indexOf("cli:") === 0) {
      const num = gkey.split(":")[2];
      orders = colOrders.filter(o => String((o.cliente || {}).numero) === num);
    }
    const match = !q || (gkey && gkey.toLowerCase().includes(q)) || orders.some(o => orderMatches(o, q));
    g.style.display = match ? "" : "none";
    // Si el grupo está abierto, filtra también sus tarjetas internas
    g.querySelectorAll(".card").forEach(card => {
      const o = porId.get(card.dataset.id);
      card.style.display = orderMatches(o, q) ? "" : "none";
    });
  });
}

// En Despachado y Recibido Col se agrupan las órdenes que comparten guía de
// EE.UU. (van en la misma caja). En el resto de columnas se listan sueltas.
function boxArmPanelHTML() {
  return `<div class="box-arm">
    <input id="boxGuideInput" placeholder="Guía BoxExpress (opcional)" autocomplete="off" />
    <div class="box-arm-actions">
      <button id="enviarCajaBtn" class="btn-primary" ${boxSelection.size ? "" : "disabled"}>Enviar caja (${boxSelection.size})</button>
      <button id="cancelCajaBtn" class="btn-ghost">Cancelar</button>
    </div>
    <div class="box-arm-hint">Marca los productos que van en esta caja.</div>
  </div>`;
}

// Barra de búsqueda propia de cada columna
function colSearchBar(statusKey) {
  return `<input class="col-search" data-col="${statusKey}" placeholder="Buscar por cliente, producto o guía…" autocomplete="off" value="${escapeHtml(colSearch[statusKey] || "")}" />`;
}
// Fecha (inmutable) de creación de una caja: DD/MM
function fmtDayShort(ts) {
  const m = tsMillis(ts); if (!m) return "";
  const d = new Date(m);
  return d.getDate() + "/" + String(d.getMonth() + 1).padStart(2, "0");
}
function boxFechaLabel(items) {
  const ts = items.map(o => o.fechaCaja || (o.historial && o.historial.enviado))
    .map(tsMillis).filter(Boolean);
  return ts.length ? fmtDayShort(Math.min(...ts)) : "";
}
// ¿Cuántos productos seleccionados hay en esta columna (para avance múltiple)?
function selCountIn(statusKey) {
  return [...invoiceSelection].filter(id => { const o = ORDERS.find(x => x.id === id); return o && o.status === statusKey; }).length;
}
// ids de un grupo (caja o cliente), aunque esté plegado
function groupOrderIds(statusKey, gkey) {
  const list = getFilteredOrders().filter(o => o.status === statusKey);
  if (statusKey === "enviado") return list.filter(o => o.guiaUsa === gkey).map(o => o.id);
  if (gkey && gkey.indexOf("cli:") === 0) {
    const num = gkey.split(":")[2];
    return list.filter(o => String((o.cliente || {}).numero) === num).map(o => o.id);
  }
  return [];
}
// Barra de "avanzar en grupo" para Enviado a Col / Recibido Col / Despachado
function advanceBarHTML(statusKey) {
  const n = selCountIn(statusKey);
  const nk = nextStatus({ status: statusKey, tipoCompra: "tienda" });
  const lbl = nk ? statusLabel(nk) : "";
  const extra = statusKey === "enviado_col"
    ? `<button class="btn-notify" data-notify="${statusKey}" ${n ? "" : "disabled"} title="Notificar por WhatsApp el vencimiento de los marcados">💬 Notificar (${n})</button>`
    : "";
  return `<div class="col-advance">
    <div class="col-advance-btns">
      <button class="btn-advance" data-adv="${statusKey}" ${n ? "" : "disabled"}>Avanzar (${n}) → ${lbl}</button>
      <button class="btn-back" data-back="${statusKey}" ${n ? "" : "disabled"}>← Regresar (${n})</button>
      <button class="btn-clear" data-clear="${statusKey}" ${n ? "" : "disabled"} title="Deseleccionar todo lo marcado en esta columna">🧹</button>
    </div>
    ${extra}
    <span class="col-advance-hint">Marca ✓ los productos y avánzalos, regrésalos o límpialos juntos.</span>
  </div>`;
}

function colBodyHTML(list, statusKey) {
  const bar = colSearchBar(statusKey);
  // Compra / empaque / compra directa: lista simple con buscador
  if (["por_comprar_online", "por_comprar_tienda", "por_empacar", "compra_directa"].includes(statusKey)) {
    const cards = list.map(o => cardHTML(o)).join("") || `<div class="col-empty">—</div>`;
    return bar + cards;
  }
  // Por enviar: armar caja
  if (statusKey === "por_enviar") {
    const top = boxMode
      ? boxArmPanelHTML()
      : `<button class="box-toggle" id="boxToggleBtn">📦 Armar caja</button>`;
    const cards = list.map(o => cardHTML(o, boxMode ? boxSelection.has(o.id) : undefined)).join("")
      || `<div class="col-empty">—</div>`;
    return bar + top + cards;
  }
  // Enviado a Col: agrupar por CAJA (guía de EE.UU.) + avance múltiple
  if (statusKey === "enviado") {
    const forceOpen = clientFilter != null || (colSearch[statusKey] || "").trim() !== "";
    const groups = {}; const solos = [];
    list.forEach(o => { if (o.guiaUsa) (groups[o.guiaUsa] = groups[o.guiaUsa] || []).push(o); else solos.push(o); });
    let html = Object.keys(groups).map(g => {
      const open = expandedBoxes.has(g) || forceOpen;
      const fecha = boxFechaLabel(groups[g]);
      const allSel = groups[g].every(o => invoiceSelection.has(o.id));
      return `
      <div class="box-group ${open ? "open" : ""}">
        <div class="box-group-head" data-gkey="${escapeHtml(g)}">
          <span class="box-caret">${open ? "▾" : "▸"}</span>
          <span class="box-selall ${allSel ? "on" : ""}" data-selall="${escapeHtml(g)}" data-selstatus="enviado" title="Seleccionar toda la caja">${allSel ? "✓" : ""}</span>
          <span class="box-name">📦 ${fecha ? fecha + " · " : ""}${escapeHtml(g)}</span>
          <span class="box-count">${groups[g].length}</span>
          <span class="box-actions">
            <button class="box-back" data-backgroup="${escapeHtml(g)}" data-backstatus="enviado" title="Regresar toda la caja al proceso anterior">⬅</button>
            <button class="box-advance" data-advgroup="${escapeHtml(g)}" data-advstatus="enviado" title="Avanzar toda la caja al siguiente proceso">➡</button>
            <button class="box-edit" data-boxedit="${escapeHtml(g)}" title="Editar nombre / N° de guía de la caja">✎</button>
          </span>
        </div>
        ${open ? `<div class="box-items">${groups[g].map(o => cardHTML(o, undefined, invoiceSelection.has(o.id))).join("")}</div>` : ""}
      </div>`;
    }).join("");
    html += solos.map(o => cardHTML(o, undefined, invoiceSelection.has(o.id))).join("");
    return bar + advanceBarHTML(statusKey) + (html || `<div class="col-empty">—</div>`);
  }
  // Recibido Col y Despachado: agrupar por CLIENTE (n° + nombre) + avance múltiple
  if (statusKey === "recibido_col" || statusKey === "enviado_col") {
    return bar + advanceBarHTML(statusKey) + groupedByClient(list, statusKey);
  }
  return bar + (list.map(o => cardHTML(o)).join("") || `<div class="col-empty">—</div>`);
}

function groupedByClient(list, statusKey) {
  const groups = {};
  list.forEach(o => {
    const k = ((o.cliente || {}).numero != null) ? String(o.cliente.numero) : "sin";
    (groups[k] = groups[k] || []).push(o);
  });
  const withInvoice = statusKey === "enviado_col";
  const selectable = statusKey === "recibido_col" || statusKey === "enviado_col";  // checkbox para avanzar en grupo
  // Con un filtro por cliente o una búsqueda activa, los grupos se muestran ABIERTOS
  const forceOpen = clientFilter != null || (colSearch[statusKey] || "").trim() !== "";
  const html = Object.keys(groups).map(k => {
    const items = groups[k];
    const c = items[0].cliente || {};
    const gkey = "cli:" + statusKey + ":" + k;
    const open = expandedBoxes.has(gkey) || forceOpen;
    const allSel = selectable && items.every(o => invoiceSelection.has(o.id));
    return `
      <div class="box-group ${open ? "open" : ""}">
        <div class="box-group-head" data-gkey="${escapeHtml(gkey)}">
          <span class="box-caret">${open ? "▾" : "▸"}</span>
          ${selectable ? `<span class="box-selall ${allSel ? "on" : ""}" data-selall="${escapeHtml(gkey)}" data-selstatus="${statusKey}" title="Seleccionar todo el cliente">${allSel ? "✓" : ""}</span>` : ""}
          <span class="box-name">👤 #${c.numero ?? "—"} ${escapeHtml(c.nombre || "")}</span>
          <span class="box-count">${items.length}</span>
          <span class="box-actions">
            ${selectable ? `<button class="box-back" data-backgroup="${escapeHtml(gkey)}" data-backstatus="${statusKey}" title="Regresar todo el cliente al proceso anterior">⬅</button>
            <button class="box-advance" data-advgroup="${escapeHtml(gkey)}" data-advstatus="${statusKey}" title="Avanzar todo el cliente al siguiente proceso">➡</button>` : ""}
            ${withInvoice ? `<button class="box-invoice" data-invcli="${escapeHtml(k)}" title="Imprimir factura (marcados o todos)">🧾</button>
            <button class="box-wa" data-wacli="${escapeHtml(k)}" title="Enviar factura por WhatsApp">${WA_ICON}</button>
            <button class="box-retiro" data-retirocli="${escapeHtml(k)}" title="Notificar al cliente que tiene productos listos para retirar">📣</button>` : ""}
          </span>
        </div>
        ${open ? `<div class="box-items">${items.map(o => cardHTML(o, undefined, selectable ? invoiceSelection.has(o.id) : undefined)).join("")}</div>` : ""}
      </div>`;
  }).join("");
  return html || `<div class="col-empty">—</div>`;
}

function renderBoard() {
  const board = document.getElementById("board");
  const cols = visibleStatuses();
  const orders = getFilteredOrders();
  renderClientFilterChip();

  // Guardar el scroll actual (por columna y horizontal) para restaurarlo tras redibujar
  const prevScroll = {};
  board.querySelectorAll(".col").forEach(c => {
    const b = c.querySelector(".col-body");
    if (b) prevScroll[c.dataset.status] = b.scrollTop;
  });
  const prevLeft = board.scrollLeft;

  board.innerHTML = cols.map(s => {
    const list = orders.filter(o => o.status === s.key);
    return `
      <div class="col" data-status="${s.key}">
        <div class="col-head">
          <span class="title"><span class="dot" style="background:${s.color}"></span>${s.label}</span>
          <span class="count">${list.length}</span>
        </div>
        <div class="col-body">
          ${colBodyHTML(list, s.key)}
        </div>
      </div>`;
  }).join("");

  board.querySelectorAll(".card").forEach(el =>
    el.addEventListener("click", () => {
      const id = el.dataset.id;
      const ord = ORDERS.find(o => o.id === id);
      if (boxMode && ord && ord.status === "por_enviar") toggleBoxSelect(id);
      else openOrderModal(id);
    }));

  // Botones del modo "armar caja"
  const bt = document.getElementById("boxToggleBtn");
  if (bt) bt.addEventListener("click", toggleBoxMode);
  const ec = document.getElementById("enviarCajaBtn");
  if (ec) ec.addEventListener("click", enviarCaja);
  const cc = document.getElementById("cancelCajaBtn");
  if (cc) cc.addEventListener("click", () => { boxMode = false; boxSelection.clear(); renderBoard(); });

  // Plegar/desplegar grupos (cajas o clientes)
  board.querySelectorAll(".box-group-head").forEach(h =>
    h.addEventListener("click", e => {
      if (e.target.closest(".box-edit") || e.target.closest(".box-invoice") || e.target.closest(".box-wa") || e.target.closest(".box-retiro") || e.target.closest(".box-selall") || e.target.closest(".box-advance") || e.target.closest(".box-back")) return;
      const g = h.dataset.gkey;
      // Solo UNA caja abierta a la vez: al abrir otra, se cierra la anterior
      if (expandedBoxes.has(g)) { expandedBoxes.delete(g); }
      else { expandedBoxes.clear(); expandedBoxes.add(g); }
      renderBoard();
    }));
  board.querySelectorAll(".box-edit").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); editBoxByName(b.dataset.boxedit); }));
  board.querySelectorAll(".box-invoice").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); printInvoiceClient(b.dataset.invcli); }));
  board.querySelectorAll(".box-wa").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); whatsappInvoiceClient(b.dataset.wacli); }));
  board.querySelectorAll(".box-retiro").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); notifyRetiro(b.dataset.retirocli); }));
  board.querySelectorAll(".wa-venc").forEach(el =>
    el.addEventListener("click", e => { e.stopPropagation(); notifyVencimiento(idsParaNotificar(el.dataset.waventid)); }));
  board.querySelectorAll(".inv-check").forEach(el =>
    el.addEventListener("click", e => { e.stopPropagation(); toggleInvSelect(el.dataset.inv); }));
  board.querySelectorAll(".btn-advance").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); advanceSelected(b.dataset.adv); }));
  board.querySelectorAll(".btn-back").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); regresarSelected(b.dataset.back); }));
  board.querySelectorAll(".btn-clear").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); clearSelection(b.dataset.clear); }));
  board.querySelectorAll(".btn-notify").forEach(b =>
    b.addEventListener("click", e => {
      e.stopPropagation();
      const ids = [...invoiceSelection].filter(id => { const o = ORDERS.find(x => x.id === id); return o && o.status === b.dataset.notify; });
      notifyVencimiento(ids);
    }));
  board.querySelectorAll(".box-selall").forEach(el =>
    el.addEventListener("click", e => {
      e.stopPropagation();
      const ids = groupOrderIds(el.dataset.selstatus, el.dataset.selall);
      const allSel = ids.length && ids.every(id => invoiceSelection.has(id));
      if (allSel) ids.forEach(id => invoiceSelection.delete(id));
      else ids.forEach(id => invoiceSelection.add(id));
      renderBoard();
    }));
  board.querySelectorAll(".box-advance").forEach(el =>
    el.addEventListener("click", e => { e.stopPropagation(); advanceGroup(el.dataset.advstatus, el.dataset.advgroup); }));
  board.querySelectorAll(".box-back").forEach(el =>
    el.addEventListener("click", e => { e.stopPropagation(); regresarGroup(el.dataset.backstatus, el.dataset.backgroup); }));

  // Búsqueda por columna
  board.querySelectorAll(".col-search").forEach(inp =>
    inp.addEventListener("input", () => { colSearch[inp.dataset.col] = inp.value; applyColSearch(inp.dataset.col); }));
  Object.keys(colSearch).filter(k => (colSearch[k] || "").trim()).forEach(applyColSearch);

  // Restaurar el scroll para que no salte al inicio al abrir/cerrar una caja
  board.querySelectorAll(".col").forEach(c => {
    const b = c.querySelector(".col-body");
    if (b && prevScroll[c.dataset.status] != null) b.scrollTop = prevScroll[c.dataset.status];
  });
  board.scrollLeft = prevLeft;

  // Miniaturas: mostrar las ya cacheadas y cargar el resto al aparecer en pantalla
  setupPhotoObserver();
  board.querySelectorAll(".thumb[data-photo]").forEach(el => {
    const id = el.dataset.photo;
    if (photoCache[id]) { el.style.backgroundImage = `url("${photoCache[id]}")`; el.classList.add("loaded"); }
    else if (!el.style.backgroundImage) photoObserver.observe(el);
  });
}

// Chip que indica que se está viendo un solo cliente (desde "Ver pedidos")
function renderClientFilterChip() {
  const chip = document.getElementById("clientFilterChip");
  if (!chip) return;
  if (clientFilter == null) { chip.classList.add("hidden"); chip.innerHTML = ""; return; }
  const c = CLIENTS.find(x => x.numero === clientFilter);
  chip.classList.remove("hidden");
  chip.innerHTML = `Viendo pedidos de #${clientFilter} ${escapeHtml(c ? c.nombre : "")} <button id="clearClientFilter">✕</button>`;
  const b = document.getElementById("clearClientFilter");
  if (b) b.addEventListener("click", () => { clientFilter = null; renderBoard(); });
}

function editBoxByName(name) {
  const o = ORDERS.find(x => x.guiaUsa === name);
  if (o) editBoxGuide(o, false);
}

function toggleBoxMode() { boxMode = !boxMode; boxSelection.clear(); renderBoard(); }

// Marcar/desmarcar un producto (factura del cliente y/o avance múltiple)
function toggleInvSelect(id) {
  if (invoiceSelection.has(id)) invoiceSelection.delete(id); else invoiceSelection.add(id);
  const card = document.querySelector(`.card[data-id="${id}"]`);
  if (card) {
    const on = invoiceSelection.has(id);
    card.classList.toggle("inv-selected", on);
    const chk = card.querySelector(".inv-check");
    if (chk) chk.textContent = on ? "✓" : "";
  }
  updateAdvanceBars();
}

// Actualiza el texto/estado de los botones "Avanzar (N)" sin redibujar todo
function updateAdvanceBars() {
  document.querySelectorAll(".btn-advance").forEach(btn => {
    const st = btn.dataset.adv;
    const n = selCountIn(st);
    const nk = nextStatus({ status: st, tipoCompra: "tienda" });
    btn.textContent = `Avanzar (${n}) → ${nk ? statusLabel(nk) : ""}`;
    btn.disabled = n === 0;
  });
  document.querySelectorAll(".btn-back").forEach(btn => {
    const n = selCountIn(btn.dataset.back);
    btn.textContent = `← Regresar (${n})`;
    btn.disabled = n === 0;
  });
  document.querySelectorAll(".btn-clear").forEach(btn => {
    const n = selCountIn(btn.dataset.clear);
    btn.disabled = n === 0;
  });
  document.querySelectorAll(".btn-notify").forEach(btn => {
    const n = selCountIn(btn.dataset.notify);
    btn.textContent = `💬 Notificar (${n})`;
    btn.disabled = n === 0;
  });
}

// Deselecciona ("brocha") todo lo marcado de una columna, sin cambiar su estado
function clearSelection(statusKey) {
  [...invoiceSelection].forEach(id => {
    const o = ORDERS.find(x => x.id === id);
    if (o && o.status === statusKey) invoiceSelection.delete(id);
  });
  renderBoard();
}

// Avanza una lista de productos (ids) de una columna al siguiente proceso
async function advanceOrders(ids, statusKey) {
  ids = ids.filter(id => { const o = ORDERS.find(x => x.id === id); return o && o.status === statusKey; });
  if (!ids.length) return;
  const nk = nextStatus({ status: statusKey, tipoCompra: "tienda" });
  if (!nk) return;
  if (!confirm(`¿Avanzar ${ids.length} producto(s) de "${statusLabel(statusKey)}" a "${statusLabel(nk)}"?`)) return;

  // Al despachar (pasar de "Por despachar" a "Entregado") se marca el envío por defecto (Interrapidísimo)
  const setEnvio = nk === "entregado";

  if (!FIREBASE_READY) {
    const now = Date.now();
    ids.forEach(id => {
      const i = ORDERS.findIndex(o => o.id === id); if (i < 0) return;
      ORDERS[i].status = nk; ORDERS[i].updatedAt = now;
      ORDERS[i].historial = { ...(ORDERS[i].historial || {}), [nk]: now };
      if (setEnvio && !ORDERS[i].tipoEnvio) { ORDERS[i].tipoEnvio = "interrapidisimo"; ORDERS[i].rastreoActivo = true; }
    });
    ids.forEach(id => invoiceSelection.delete(id));
    saveLocal(); renderAllLocal();
    return;
  }
  try {
    for (let j = 0; j < ids.length; j += 400) {
      const batch = db.batch();
      ids.slice(j, j + 400).forEach(id => {
        const upd = {
          status: nk,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
          [`historial.${nk}`]: firebase.firestore.FieldValue.serverTimestamp(),
        };
        if (setEnvio) {
          const o = ORDERS.find(x => x.id === id) || {};
          if (!o.tipoEnvio) { upd.tipoEnvio = "interrapidisimo"; upd.rastreoActivo = true; }
        }
        batch.update(db.collection("ordenes").doc(id), upd);
      });
      await batch.commit();
    }
    ids.forEach(id => invoiceSelection.delete(id));
  } catch (e) { alert("No se pudieron avanzar: " + e.message); }
}

// Avanza TODOS los productos MARCADOS de una columna (con check individual o de grupo)
function advanceSelected(statusKey) {
  const ids = [...invoiceSelection].filter(id => {
    const o = ORDERS.find(x => x.id === id); return o && o.status === statusKey;
  });
  return advanceOrders(ids, statusKey);
}

// Avanza TODO un grupo (cliente o caja) de un solo clic, sin tener que marcarlo
function advanceGroup(statusKey, gkey) {
  return advanceOrders(groupOrderIds(statusKey, gkey), statusKey);
}

// Regresa una lista de productos (ids) al proceso ANTERIOR (según su propio recorrido)
async function regresarOrders(ids, statusKey) {
  ids = ids.filter(id => { const o = ORDERS.find(x => x.id === id); return o && o.status === statusKey; });
  if (!ids.length) return;
  if (!confirm(`¿Regresar ${ids.length} producto(s) al proceso anterior?`)) return;
  const cambios = ids.map(id => { const o = ORDERS.find(x => x.id === id); return { o, prev: prevStatus(o) }; })
    .filter(u => u.prev);
  if (!cambios.length) return;

  if (!FIREBASE_READY) {
    const now = Date.now();
    cambios.forEach(({ o, prev }) => {
      const i = ORDERS.findIndex(x => x.id === o.id); if (i < 0) return;
      ORDERS[i].status = prev; ORDERS[i].updatedAt = now;
      if (statusIndex(prev) < statusIndex("enviado") && ORDERS[i].guiaUsa) ORDERS[i].guiaUsa = "";  // desligar de la caja
    });
    ids.forEach(id => invoiceSelection.delete(id));
    saveLocal(); renderAllLocal();
    return;
  }
  try {
    for (let j = 0; j < cambios.length; j += 400) {
      const batch = db.batch();
      cambios.slice(j, j + 400).forEach(({ o, prev }) => {
        const upd = { status: prev, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
        if (statusIndex(prev) < statusIndex("enviado") && o.guiaUsa) upd.guiaUsa = firebase.firestore.FieldValue.delete();
        batch.update(db.collection("ordenes").doc(o.id), upd);
      });
      await batch.commit();
    }
    ids.forEach(id => invoiceSelection.delete(id));
  } catch (e) { alert("No se pudieron regresar: " + e.message); }
}
function regresarSelected(statusKey) {
  const ids = [...invoiceSelection].filter(id => { const o = ORDERS.find(x => x.id === id); return o && o.status === statusKey; });
  return regresarOrders(ids, statusKey);
}
function regresarGroup(statusKey, gkey) {
  return regresarOrders(groupOrderIds(statusKey, gkey), statusKey);
}

function toggleBoxSelect(id) {
  if (boxSelection.has(id)) boxSelection.delete(id); else boxSelection.add(id);
  const card = document.querySelector(`.card[data-id="${id}"]`);
  if (card) {
    const on = boxSelection.has(id);
    card.classList.toggle("selected", on);
    const chk = card.querySelector(".card-check");
    if (chk) chk.textContent = on ? "✓" : "";
  }
  const btn = document.getElementById("enviarCajaBtn");
  if (btn) { btn.textContent = `Enviar caja (${boxSelection.size})`; btn.disabled = boxSelection.size === 0; }
}

// Código automático de caja si no se escribe guía (CAJA-1, CAJA-2, …)
function nextBoxCode() {
  const nums = ORDERS.map(o => { const m = /^CAJA-(\d+)$/.exec(o.guiaUsa || ""); return m ? +m[1] : 0; });
  return "CAJA-" + (Math.max(0, ...nums, 0) + 1);
}

// Envía juntos todos los productos seleccionados como una caja → "Enviado a Col"
async function enviarCaja() {
  if (boxSelection.size === 0) return;
  let guia = (document.getElementById("boxGuideInput")?.value || "").trim();
  if (!guia) guia = nextBoxCode();
  const ids = [...boxSelection].filter(id => {
    const o = ORDERS.find(x => x.id === id); return o && o.status === "por_enviar";
  });
  if (!ids.length) return;

  if (!FIREBASE_READY) {
    const now = Date.now();
    ids.forEach(id => {
      const i = ORDERS.findIndex(o => o.id === id);
      ORDERS[i].status = "enviado"; ORDERS[i].guiaUsa = guia; ORDERS[i].updatedAt = now;
      ORDERS[i].fechaCaja = now;
      ORDERS[i].historial = { ...(ORDERS[i].historial || {}), enviado: now };
    });
    boxMode = false; boxSelection.clear();
    saveLocal(); renderAllLocal();
    return;
  }
  try {
    const batch = db.batch();
    ids.forEach(id => batch.update(db.collection("ordenes").doc(id), {
      status: "enviado", guiaUsa: guia,
      fechaCaja: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      "historial.enviado": firebase.firestore.FieldValue.serverTimestamp(),
    }));
    await batch.commit();
    boxMode = false; boxSelection.clear();
  } catch (e) { alert("No se pudo enviar la caja: " + e.message); }
}

// Editar / poner la guía real de una caja (admin) — se aplica a toda la caja
async function editBoxGuide(o, fromModal = true) {
  const actual = o.guiaUsa || "";
  const nueva = prompt("Nombre / guía de la caja (BoxExpress).\nSe aplica a TODOS los productos de esta caja:", actual);
  if (nueva === null) return;
  const val = nueva.trim();
  if (!val) return;
  const ids = ORDERS.filter(x => (actual ? x.guiaUsa === actual : x.id === o.id)).map(x => x.id);

  // Conservar el estado de desplegado bajo el nuevo nombre
  if (actual && expandedBoxes.has(actual)) { expandedBoxes.delete(actual); expandedBoxes.add(val); }

  if (!FIREBASE_READY) {
    ids.forEach(id => { const i = ORDERS.findIndex(x => x.id === id); if (i >= 0) ORDERS[i].guiaUsa = val; });
    saveLocal(); renderAllLocal();
    if (fromModal) openOrderModal(o.id);
    return;
  }
  try {
    const batch = db.batch();
    ids.forEach(id => batch.update(db.collection("ordenes").doc(id), {
      guiaUsa: val, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }));
    await batch.commit();
    if (fromModal) setTimeout(() => openOrderModal(o.id), 250);
  } catch (e) { alert("No se pudo actualizar la guía: " + e.message); }
}

// Etiqueta de días en "Por despachar" (máx 15 días) + icono WhatsApp para notificar al cliente
function porDespacharTagHTML(o) {
  const { dias, restantes } = diasEnDespacho(o);
  const vencido = restantes <= 0;
  const urgente = restantes <= 3;   // rojo cuando quedan 3 días o menos (incluye vencido)
  const txt = vencido
    ? `⏰ Vencido hace ${Math.abs(restantes)} día(s)`
    : `⏰ ${restantes} día(s) restantes (de ${DIAS_MAX_DESPACHO})`;
  return `<div class="guia despacho-dias ${urgente ? "venc-rojo" : ""}">
      <span>${txt}</span>
      <span class="wa-venc" data-waventid="${o.id}" title="Notificar al cliente por WhatsApp">${WA_ICON}</span>
    </div>`;
}

// Texto de notificación de VENCIMIENTO (15 días) para uno o varios productos del mismo cliente
function buildVencimientoText(orders, c) {
  const L = [];
  L.push("✨ ¡Hola " + (c.nombre || "") + "! Te escribimos de *ARMADIUSA* 💖");
  L.push("");
  L.push("📦 Tu(s) producto(s) llevan más del tiempo máximo de espera (15 días) en nuestra bodega para ser retirados, o están a punto de vencer ese plazo:");
  L.push("");
  orders.forEach(o => {
    const { restantes } = diasEnDespacho(o);
    const estado = restantes <= 0 ? `⏰ Vencido hace ${Math.abs(restantes)} día(s)` : `⏰ ${restantes} día(s) restantes`;
    L.push("• " + o.productName + " — " + estado);
    L.push("   Abonado: " + COP(abonoTotal(o)) + " · Saldo: " + COP(Math.max(0, saldoDe(o))));
  });
  const tS = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  L.push("");
  L.push("*Saldo pendiente total:* " + COP(tS));
  L.push("");
  L.push("Por favor coordina el retiro y/o el pago pendiente lo antes posible. 🙏");
  L.push("");
  L.push("💕 ¡Gracias por confiar en Armadiusa!");
  return L.join("\n");
}

// Notifica por WhatsApp el vencimiento de uno o varios productos (deben ser del MISMO cliente)
// Si el producto que tocaste está marcado (✓) y hay más marcados del mismo cliente
// y proceso, junta todos esos ids; si no, devuelve solo el suyo (comportamiento normal).
function idsParaNotificar(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o || !invoiceSelection.has(id)) return [id];
  const numero = (o.cliente || {}).numero;
  const juntos = [...invoiceSelection].filter(sid => {
    const so = ORDERS.find(x => x.id === sid);
    return so && so.status === o.status && (so.cliente || {}).numero === numero;
  });
  return juntos.length ? juntos : [id];
}

function notifyVencimiento(ids) {
  const orders = ids.map(id => ORDERS.find(o => o.id === id)).filter(Boolean);
  if (!orders.length) return;
  const numeros = [...new Set(orders.map(o => (o.cliente || {}).numero))];
  if (numeros.length > 1) {
    alert("Los productos seleccionados son de varios clientes distintos. Selecciona productos de un solo cliente para enviar la notificación.");
    return;
  }
  const c = orders[0].cliente || {};
  if (!c.telefono) { alert("Este cliente no tiene teléfono registrado."); return; }
  const url = waLink(c.telefono) + "?text=" + encodeURIComponent(buildVencimientoText(orders, c));
  window.open(url, "_blank");
}

// Texto para avisar que hay productos LISTOS PARA RETIRAR (grupo completo del cliente)
function buildRetiroText(orders, c) {
  const L = [];
  L.push("✨ ¡Hola " + (c.nombre || "") + "! Te escribimos de *ARMADIUSA* 💖");
  L.push("");
  L.push(`📦 Tienes *${orders.length}* producto(s) listo(s) para retirar:`);
  L.push("");
  orders.forEach(o => L.push("• " + o.productName + " — Saldo: " + COP(Math.max(0, saldoDe(o)))));
  const tS = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  L.push("");
  L.push("*Saldo pendiente total:* " + COP(tS));
  L.push("");
  L.push("Quedamos atentas para coordinar el retiro. 💕");
  return L.join("\n");
}
function notifyRetiro(numero) {
  const grupo = ORDERS.filter(o => o.status === "enviado_col"
    && String((o.cliente || {}).numero) === String(numero) && !isArchived(o));
  if (!grupo.length) { alert("Ese cliente no tiene productos en Por despachar."); return; }
  const c = grupo[0].cliente || {};
  if (!c.telefono) { alert("Ese cliente no tiene teléfono registrado."); return; }
  const url = waLink(c.telefono) + "?text=" + encodeURIComponent(buildRetiroText(grupo, c));
  window.open(url, "_blank");
}

function cardHTML(o, sel, invSel) {
  const saldo = saldoDe(o);
  const favor = saldo < 0;
  const paid = saldo === 0;
  const saldoTag = favor ? "A favor " + COP(-saldo) : (paid ? "Pagado ✓" : "Debe " + COP(saldo));
  const saldoCls = favor ? "favor" : (paid ? "paid" : "pend");
  const c = o.cliente || {};
  const selectable = sel !== undefined;   // en modo "armar caja"
  const invSelectable = invSel !== undefined;  // selección para factura / avance en grupo
  const compradoOnline = o.status === "por_comprar_online" && o.compradoOnline;   // verde
  const compradoDirecta = o.status === "compra_directa" && o.compradoOnline;       // azul
  const comprado = compradoOnline || compradoDirecta;
  const hasPhoto = !!(o.fotoURL || o.tieneFoto);
  const thumb = hasPhoto
    ? `<div class="thumb" data-photo="${o.id}"${o.fotoURL ? ` style="background-image:url('${o.fotoURL}')"` : ""}></div>`
    : `<div class="thumb empty"></div>`;
  return `
    <div class="card ${selectable ? "selectable" : ""} ${sel ? "selected" : ""} ${invSelectable ? "inv-selectable" : ""} ${invSel ? "inv-selected" : ""} ${compradoOnline ? "comprado" : ""} ${compradoDirecta ? "comprado-directa" : ""}" data-id="${o.id}">
      ${selectable ? `<span class="card-check">${sel ? "✓" : ""}</span>` : ""}
      ${invSelectable ? `<span class="inv-check" data-inv="${o.id}" title="Marcar para facturar">${invSel ? "✓" : ""}</span>` : ""}
      <div class="row1">
        ${thumb}
        <div>
          <div class="pname">${escapeHtml(o.productName)}</div>
          <div class="cname">${c.numero ? "#" + c.numero + " · " : ""}${escapeHtml(c.nombre || "—")}</div>
        </div>
      </div>
      <div class="meta">
        <span class="city">${escapeHtml(c.ciudad || "")}</span>
        <span class="saldo-tag ${saldoCls}">${saldoTag}</span>
      </div>
      ${o.createdAt ? `<div class="guia fecha-creada">🗓️ Creada: ${fmtDateDMY(o.createdAt)}</div>` : ""}
      ${o.status === "enviado_col" ? porDespacharTagHTML(o) : ""}
      ${compradoOnline ? `<div class="guia comprado-tag">✅ Comprado · falta recibir</div>` : ""}
      ${compradoDirecta ? `<div class="guia comprado-tag azul">✈️ Comprado · viaja directo a Cúcuta</div>` : ""}
      ${o.tienda && (o.status === "por_comprar_online" || o.status === "por_comprar_tienda" || o.status === "compra_directa") ? `<div class="guia">🛍️ ${escapeHtml(o.tienda)}</div>` : ""}
      ${o.guiaUsa ? `<div class="guia">📦 EE.UU.: ${escapeHtml(o.guiaUsa)}</div>` : ""}
      ${o.guia ? `<div class="guia">Guía: ${escapeHtml(o.guia)}</div>`
        : (o.tipoEnvio === "domicilio" ? `<div class="guia">Domicilio</div>` : "")}
    </div>`;
}

function renderStats() {
  // La colaboradora ve el conteo de órdenes, pero NO los totales de dinero
  if (CURRENT.role !== "admin") {
    const activos = ORDERS.filter(o => o.status !== "entregado" && !isArchived(o));
    document.getElementById("statsRow").innerHTML = `
      <div class="stat"><div class="num">${ORDERS.filter(o => !isArchived(o)).length}</div><div class="lbl">Órdenes totales</div></div>
      <div class="stat"><div class="num">${activos.length}</div><div class="lbl">En proceso</div></div>`;
    return;
  }
  // Administrador: todas las órdenes
  const activos = ORDERS.filter(o => o.status !== "entregado");
  const porCobrar = ORDERS.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  const recaudado = ORDERS.reduce((a, o) => a + abonoTotal(o), 0);
  document.getElementById("statsRow").innerHTML = `
    <div class="stat"><div class="num">${ORDERS.length}</div><div class="lbl">Órdenes totales</div></div>
    <div class="stat"><div class="num">${activos.length}</div><div class="lbl">En proceso</div></div>
    <div class="stat money"><div class="num">${COP(porCobrar)}</div><div class="lbl">Saldo por cobrar</div></div>
    <div class="stat money"><div class="num">${COP(recaudado)}</div><div class="lbl">Total recaudado</div></div>`;
}

function setupFilters() {
  const sel = document.getElementById("filterStatus");
  if (!sel) return;   // el filtro se quitó del tablero
  STATUSES.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s.key; opt.textContent = s.label;
    sel.appendChild(opt);
  });
  sel.addEventListener("change", renderBoard);
}

/* ============================================================
   MODAL DE DETALLE + AVANCE + ABONOS
   ============================================================ */
function openOrderModal(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o) return;
  const saldo = saldoDe(o);
  const isAdmin = CURRENT.role === "admin";

  // Recorrido según el tipo de compra (Online o Tienda)
  const pl = pipeline(o);
  const curIdx = pl.indexOf(o.status);
  const timeline = pl.map((k, i) => {
    const cls = i < curIdx ? "done" : i === curIdx ? "current" : "";
    const when = o.historial && o.historial[k];
    return `<div class="tl-step ${cls}">
      <span class="tl-dot"></span>
      <span class="tl-label">${statusLabel(k)}</span>
      <span class="tl-date">${when ? fmtDate(when) : ""}</span>
    </div>`;
  }).join("");

  const c = o.cliente || {};
  const nextKey = nextStatus(o);

  // Listado de abonos
  const abonos = getAbonos(o);
  const abonosHTML = abonos.length
    ? abonos.map((a, i) => `<div class="detail-row"><span class="k">Abono ${i + 1} · ${fmtDate(a.fecha)}<br><small>${medioLabel(a.medio)}</small></span><span>${COP(a.monto)} <button class="mini-btn abono-edit" data-editabono="${i}" title="Corregir, cambiar medio o pasar a otro producto">✎</button></span></div>`).join("")
    : `<div class="detail-row"><span class="k">Sin abonos aún</span><span></span></div>`;

  const abonoAddUI = saldo > 0 ? `
    <div class="guia-input-row" style="margin-top:8px">
      <input type="text" inputmode="numeric" id="nuevoAbono" placeholder="Registrar nuevo abono (COP)" />
      <button class="btn-primary" id="addAbonoBtn">Abonar</button>
    </div>
    ${medioSegHTML("nuevoAbonoMedio")}` : "";

  // Casilla de costo (USD) — se captura al avanzar a "Por empacar" (solo admin)
  const costInput = isAdmin ? `
    <div class="detail-section-title">Costo del producto (USD) — contabilidad</div>
    <input type="text" inputmode="decimal" id="costoAdvInput" class="cost-adv" placeholder="Costo en dólares (US$)" value="${o.costoUsd || ""}" />` : "";

  // Avance de estado
  let advanceUI = "";
  if (o.status === "entregado") {
    advanceUI = `<span class="badge done">✓ Proceso completo</span>`;
  } else if (o.status === "por_comprar_online" || o.status === "compra_directa") {
    // 2 pasos: 1) marcar comprado (aún no lo tenemos)  2) confirmar recibido físico
    // Compra Directa salta a "Recibido Col" (llega directo a Cúcuta); Online va a "Por empacar".
    const destino = statusLabel(nextStatus(o));
    if (!o.compradoOnline) {
      advanceUI = `<button class="btn-primary" id="compradoBtn">✅ Marcar como comprado</button>`;
    } else {
      advanceUI = `
        <div style="width:100%">
          <span class="badge done" style="display:inline-block;margin-bottom:6px">✅ Comprado</span>
          <button class="btn-ghost" id="desmarcarBtn" type="button" style="margin-left:8px">↩ Desmarcar comprado</button>
          ${costInput}
          <button class="btn-primary" id="advanceBtn">📦 Confirmar recibido físico → ${destino}</button>
        </div>`;
    }
  } else if (o.status === "por_comprar_tienda") {
    advanceUI = `
      <div style="width:100%">
        ${costInput}
        <button class="btn-primary" id="advanceBtn">Avanzar a: Por empacar →</button>
      </div>`;
  } else if (o.status === "por_enviar") {
    // Paso a "Despachado": guía de la transportadora de EE.UU. (BoxExpress), opcional
    const guides = [...new Set(ORDERS.map(x => x.guiaUsa).filter(Boolean))];
    advanceUI = `
      <div style="width:100%">
        <div class="detail-section-title">Guía transportadora EE.UU. (BoxExpress)</div>
        <div class="guia-input-row">
          <input type="text" id="guiaUsaInput" list="guiaUsaList" placeholder="N° de guía BoxExpress (opcional)" value="${escapeHtml(o.guiaUsa || "")}" />
          <button class="btn-primary" id="advanceBtn">Marcar ${statusLabel("enviado")} →</button>
        </div>
        <datalist id="guiaUsaList">${guides.map(g => `<option value="${escapeHtml(g)}"></option>`).join("")}</datalist>
        <span class="file-note">Si varios productos van en la misma caja, usa el mismo número: se agruparán juntos.</span>
      </div>`;
  } else if (o.status === "recibido_col") {
    // Paso a "Por despachar" (el tipo de envío se elige YA en Por despachar)
    advanceUI = `<button class="btn-primary" id="advanceBtn">Avanzar a: ${statusLabel("enviado_col")} →</button>`;
  } else if (o.status === "enviado_col") {
    // En "Por despachar" se elige cómo se despacha: Interrapidísimo o Domicilio (+ guía)
    const envSel = o.tipoEnvio === "domicilio" ? "domicilio" : "interrapidisimo";
    advanceUI = `
      <div style="width:100%">
        <div class="detail-section-title">Envío en Colombia</div>
        <div class="radio-row">
          <label class="radio"><input type="radio" name="tipoEnvio" value="interrapidisimo" ${envSel === "interrapidisimo" ? "checked" : ""} /> Interrapidísimo</label>
          <label class="radio"><input type="radio" name="tipoEnvio" value="domicilio" ${envSel === "domicilio" ? "checked" : ""} /> Domicilio</label>
        </div>
        <div class="guia-input-row" style="margin-top:8px">
          <input type="text" id="guiaInput" placeholder="N° de guía (opcional)" value="${escapeHtml(o.guia || "")}" />
          <button class="btn-primary" id="advanceBtn">📮 Despachar → ${statusLabel("entregado")}</button>
        </div>
      </div>`;
  } else {
    advanceUI = `<button class="btn-primary" id="advanceBtn">Avanzar a: ${statusLabel(nextKey)} →</button>`;
  }

  const envioInfo = o.tipoEnvio
    ? `<div class="detail-row"><span class="k">Tipo de envío</span><span>${o.tipoEnvio === "domicilio" ? "Domicilio" : "Interrapidísimo"}</span></div>`
    : "";

  document.getElementById("orderModalBody").innerHTML = `
    ${(o.fotoURL || o.tieneFoto) ? `<img class="detail-photo" id="detailPhoto" alt="Foto del producto" />` : ""}
    <h2 style="margin:0 0 6px">${escapeHtml(o.productName)}</h2>
    <span class="badge">${statusLabel(o.status)}</span>
    ${o.tienda ? `<div class="detail-row" style="margin-top:10px"><span class="k">🛍️ Comprar en</span><span>${escapeHtml(o.tienda)}</span></div>` : ""}

    <div class="detail-section-title">Pago</div>
    <div class="detail-row"><span class="k">Valor del producto</span><span>${COP(o.valor)}</span></div>
    ${abonosHTML}
    <div class="detail-row"><span class="k">Total abonado</span><span>${COP(abonoTotal(o))}</span></div>
    <div class="detail-row"><span class="k">${saldo < 0 ? "Saldo a favor" : "Saldo pendiente"}</span>
      <span style="font-weight:700">
        ${saldo > 0 ? COP(saldo) : (saldo < 0 ? "A favor " + COP(-saldo) : "Pagado ✓")}</span></div>
    ${abonoAddUI}

    <div class="detail-section-title">Cliente</div>
    <div class="detail-row"><span class="k">N° de cliente</span><span>${c.numero ? "#" + c.numero : "—"}</span></div>
    <div class="detail-row"><span class="k">Nombre</span><span>${escapeHtml(c.nombre)}</span></div>
    <div class="detail-row"><span class="k">Teléfono</span><span>${escapeHtml(c.telefono)}</span></div>
    ${c.telefono ? `<div class="detail-row"><span class="k">WhatsApp</span><span><a class="wa-btn" href="${waLink(c.telefono)}" target="_blank" rel="noopener">💬 Abrir chat</a></span></div>` : ""}
    ${c.cedula ? `<div class="detail-row"><span class="k">Cédula</span><span>${escapeHtml(c.cedula)}</span></div>` : ""}
    ${c.red ? `<div class="detail-row"><span class="k">Red social</span><span>${escapeHtml(c.red)}</span></div>` : ""}
    <div class="detail-row"><span class="k">Dirección</span><span>${escapeHtml(c.direccion)}</span></div>
    <div class="detail-row"><span class="k">Barrio</span><span>${escapeHtml(c.barrio)}</span></div>
    ${c.referencia ? `<div class="detail-row"><span class="k">Referencia</span><span>${escapeHtml(c.referencia)}</span></div>` : ""}
    <div class="detail-row"><span class="k">Ciudad</span><span>${escapeHtml(c.ciudad)}</span></div>
    <div class="detail-row"><span class="k">Departamento</span><span>${escapeHtml(c.departamento || c.municipio || "")}</span></div>
    ${o.guiaUsa ? `<div class="detail-row"><span class="k">Guía EE.UU. (BoxExpress)</span><span>${escapeHtml(o.guiaUsa)}</span></div>` : ""}
    ${envioInfo}
    ${o.guia ? `<div class="detail-row"><span class="k">Guía Colombia</span><span>${escapeHtml(o.guia)}</span></div>` : ""}

    <div class="detail-section-title">Recorrido</div>
    <div class="timeline">${timeline}</div>

    <div class="modal-actions">
      ${advanceUI}
      ${o.status === "enviado_col" ? `<button class="btn-secondary" id="printBtn">🧾 Imprimir factura</button>` : ""}
      ${o.status === "enviado_col" ? `<button class="btn-secondary" id="waInvBtn">${WA_ICON} Factura WhatsApp</button>` : ""}
      ${o.guia ? `<button class="btn-secondary" id="trackBtn">🚚 Rastrear guía</button>` : ""}
      ${(o.status === "enviado" || o.status === "recibido_col") ? `<button class="btn-secondary" id="boxGuideBtn">✎ Guía de caja</button>` : ""}
      ${prevStatus(o) ? `<button class="btn-ghost" id="backBtn">← Regresar proceso</button>` : ""}
      <button class="btn-secondary" id="editOrderBtn">✎ Editar</button>
      <button class="btn-ghost" id="deleteOrderBtn" style="color:var(--red);border-color:var(--red)">Eliminar</button>
    </div>`;

  document.getElementById("orderModal").classList.remove("hidden");

  // Cargar la foto solo al abrir el detalle (no en la carga inicial)
  const dp = document.getElementById("detailPhoto");
  if (dp) { if (o.fotoURL) dp.src = o.fotoURL; else loadOrderPhoto(o.id, dp); }

  const advBtn = document.getElementById("advanceBtn");
  if (advBtn) advBtn.addEventListener("click", () => advanceStatus(o));
  const compradoBtn = document.getElementById("compradoBtn");
  if (compradoBtn) compradoBtn.addEventListener("click", () => marcarComprado(o.id));
  const desmarcarBtn = document.getElementById("desmarcarBtn");
  if (desmarcarBtn) desmarcarBtn.addEventListener("click", () => desmarcarComprado(o.id));
  const backBtn = document.getElementById("backBtn");
  if (backBtn) backBtn.addEventListener("click", () => regresarStatus(o));
  const printBtn = document.getElementById("printBtn");
  if (printBtn) printBtn.addEventListener("click", () => printInvoice(o.id));
  const waInvBtn = document.getElementById("waInvBtn");
  if (waInvBtn) waInvBtn.addEventListener("click", () => whatsappInvoiceOrder(o.id));
  const boxGuideBtn = document.getElementById("boxGuideBtn");
  if (boxGuideBtn) boxGuideBtn.addEventListener("click", () => editBoxGuide(o));
  const trackBtn = document.getElementById("trackBtn");
  if (trackBtn) trackBtn.addEventListener("click", () => rastrearGuia(o.guia));
  const addAb = document.getElementById("addAbonoBtn");
  if (addAb) addAb.addEventListener("click", () => addAbono(o.id));
  document.getElementById("orderModalBody").querySelectorAll("[data-editabono]").forEach(b =>
    b.addEventListener("click", () => editAbono(o.id, Number(b.dataset.editabono), () => setTimeout(() => openOrderModal(o.id), 250))));
  const nuevoAb = document.getElementById("nuevoAbono");
  if (nuevoAb) nuevoAb.addEventListener("input", e => { e.target.value = fmtThousands(e.target.value); });
  const editB = document.getElementById("editOrderBtn");
  if (editB) editB.addEventListener("click", () => { closeModal(); editOrder(o.id); });
  const delB = document.getElementById("deleteOrderBtn");
  if (delB) delB.addEventListener("click", () => deleteOrder(o.id));
}

function closeModal() { document.getElementById("orderModal").classList.add("hidden"); }

/* ---------- Reparto de abonos (con vínculo para poder corregirlos) ----------
   Cada abono nuevo lleva un "gid". Si sobra dinero, se reparte a los otros pedidos pendientes del
   cliente (mismas entradas, mismo gid) y lo que aún sobre se anota como "credito" en el abono y se suma
   al saldo a favor. Así, si luego se corrige o elimina el abono, TODO lo que generó se revierte. */
const sumAb = arr => (arr || []).reduce((s, x) => s + (Number(x.monto) || 0), 0);
// Copia de trabajo de los abonos de todos los pedidos de un cliente: { idPedido: abonos[] }
function abonosWork(numero) {
  const w = {};
  ORDERS.filter(o => (o.cliente || {}).numero === numero).forEach(o => { w[o.id] = getAbonos(o).map(a => ({ ...a })); });
  return w;
}
// Reparte `monto` en la copia de trabajo. Devuelve lo que sobra (→ saldo a favor).
function repartirAbono(numero, work, monto, o) {   // o: { primero, medio, fecha, gid, tipo }
  const pend = ORDERS.filter(x => (x.cliente || {}).numero === numero && !isArchived(x) && (x.valor || 0) - sumAb(work[x.id]) > 0)
    .sort((a, b) => (prioridadAbono(a) - prioridadAbono(b)) || (tsMillis(a.createdAt) - tsMillis(b.createdAt)));
  if (o.primero) { const i = pend.findIndex(x => x.id === o.primero); if (i > 0) pend.unshift(pend.splice(i, 1)[0]); }
  let pool = monto, primera = null;
  for (const x of pend) {
    if (pool <= 0) break;
    const pay = Math.min(pool, (x.valor || 0) - sumAb(work[x.id]));
    const e = { monto: pay, fecha: o.fecha, medio: o.medio, gid: o.gid };
    if (o.tipo) e.tipo = o.tipo;
    (work[x.id] = work[x.id] || []).push(e);
    if (!primera) primera = e;
    pool -= pay;
  }
  if (pool > 0 && primera) primera.credito = pool;
  return pool;
}
// Guarda los pedidos que cambiaron y ajusta el saldo a favor del cliente (creditoDelta puede ser negativo)
async function guardarTrabajoAbonos(numero, work, creditoDelta) {
  const cambiados = ORDERS.filter(o => (o.cliente || {}).numero === numero && work[o.id] && JSON.stringify(work[o.id]) !== JSON.stringify(getAbonos(o)));
  const cli = CLIENTS.find(c => c.numero === numero);
  const nuevoCred = (cli && creditoDelta) ? Math.max(0, (Number(cli.creditoFavor) || 0) + creditoDelta) : null;
  if (!FIREBASE_READY) {
    cambiados.forEach(o => { const i = ORDERS.findIndex(x => x.id === o.id); ORDERS[i].abonos = work[o.id]; ORDERS[i].abono = sumAb(work[o.id]); ORDERS[i].updatedAt = Date.now(); });
    if (nuevoCred != null) { const ci = CLIENTS.findIndex(c => c.id === cli.id); if (ci >= 0) CLIENTS[ci].creditoFavor = nuevoCred; }
    saveLocal(); renderAllLocal();
    return;
  }
  const batch = db.batch();
  cambiados.forEach(o => batch.update(db.collection("ordenes").doc(o.id), {
    abonos: work[o.id], abono: sumAb(work[o.id]), updatedAt: firebase.firestore.FieldValue.serverTimestamp() }));
  if (nuevoCred != null) batch.update(db.collection("clientes").doc(cli.id), { creditoFavor: nuevoCred });
  await batch.commit();
}

async function addAbono(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o) return;
  const monto = parseNum(document.getElementById("nuevoAbono").value);
  if (!monto) { alert("Escribe el valor del abono."); return; }
  const medio = readMedio("nuevoAbonoMedio");
  if (!medio) { alert("Elige cómo pagó: Transferencia o Efectivo."); return; }
  // El abono se aplica primero a este pedido hasta cubrir su saldo; lo que sobre va a los otros pedidos
  // pendientes del cliente y, si aún sobra, queda como saldo a favor.
  const numero = (o.cliente || {}).numero;
  const work = abonosWork(numero);
  const antes = sumAb(work[id]);
  const pool = repartirAbono(numero, work, monto, { primero: id, medio, fecha: Date.now(), gid: "g" + Date.now() + "|" + id });
  const aEste = sumAb(work[id]) - antes, aOtros = monto - pool - aEste;
  try {
    await guardarTrabajoAbonos(numero, work, pool);
    if (aOtros > 0 || pool > 0) alert(`Se aplicó ${COP(aEste)} a este pedido` + (aOtros > 0 ? `, ${COP(aOtros)} a otros pedidos pendientes del cliente` : "") + (pool > 0 ? ` y ${COP(pool)} quedó como saldo a favor.` : "."));
    setTimeout(() => openOrderModal(id), FIREBASE_READY ? 250 : 0);
  } catch (e) { alert("No se pudo registrar el abono: " + e.message); }
}

// Corregir o eliminar un abono ya registrado (por si se escribió un monto equivocado)
function abonoEditModalEl() {
  let m = document.getElementById("abonoEditModal");
  if (m) return m;
  m = document.createElement("div");
  m.id = "abonoEditModal";
  m.className = "modal hidden";
  m.innerHTML = `<div class="modal-card" style="max-width:440px">
    <div class="modal-head"><button class="modal-close" id="closeAbonoEdit" aria-label="Cerrar">✕</button></div>
    <div id="abonoEditBody"></div></div>`;
  document.body.appendChild(m);
  m.addEventListener("click", e => { if (e.target.id === "abonoEditModal") m.classList.add("hidden"); });
  m.querySelector("#closeAbonoEdit").addEventListener("click", () => m.classList.add("hidden"));
  return m;
}

// Modifica un abono: monto, medio de pago, o lo pasa a OTRO producto del mismo cliente.
// (reopen = función a llamar después para refrescar la pantalla desde donde se abrió)
function editAbono(orderId, idx, reopen) {
  const o = ORDERS.find(x => x.id === orderId);
  if (!o) return;
  const abonos = getAbonos(o);
  if (idx < 0 || idx >= abonos.length) return;
  const a = abonos[idx];
  // Abono vinculado: su "monto" es el TOTAL que se pagó (lo aplicado a este pedido + lo repartido a otros + el saldo a favor)
  const grp = a.gid ? ORDERS.flatMap(x => getAbonos(x).filter(e => e.gid === a.gid).map(e => ({ x, e }))) : null;
  const grupal = !!(grp && (grp.length > 1 || grp.some(g => Number(g.e.credito) > 0)));
  const totalGrupo = grp ? grp.reduce((s, g) => s + (Number(g.e.monto) || 0) + (Number(g.e.credito) || 0), 0) : Number(a.monto);
  const numero = (o.cliente || {}).numero;
  const hermanos = ORDERS.filter(x => (x.cliente || {}).numero === numero && x.status !== "entregado" || x.id === orderId)
    .filter((x, i, arr) => arr.findIndex(y => y.id === x.id) === i);
  const m = abonoEditModalEl();
  m.querySelector("#abonoEditBody").innerHTML = `
    <h2 style="margin:0 0 4px">Modificar abono</h2>
    <div class="file-note" style="margin-bottom:10px">${fmtDate(a.fecha)} · de "${escapeHtml(o.productName)}"</div>
    <label>Monto (COP)
      <input type="text" inputmode="numeric" id="aeMonto" value="${fmtThousands(String(totalGrupo))}" />
    </label>
    <div class="field" style="margin-top:10px"><span class="field-cap">Medio de pago</span>
      <span class="pay-seg">
        <label class="pay-opt"><input type="radio" name="aeMedio" value="transferencia" ${a.medio === "transferencia" ? "checked" : ""}/><span>🏦 Transferencia</span></label>
        <label class="pay-opt"><input type="radio" name="aeMedio" value="efectivo" ${a.medio === "efectivo" ? "checked" : ""}/><span>💵 Efectivo</span></label>
      </span>
    </div>
    ${grupal ? `<div class="file-note" style="margin-top:10px">Este abono se repartió así: ${grp.map(g => COP(g.e.monto) + " en «" + escapeHtml(g.x.productName) + "»").join(", ")}${grp.some(g => Number(g.e.credito) > 0) ? ", " + COP(grp.reduce((s, g) => s + (Number(g.e.credito) || 0), 0)) + " a saldo a favor" : ""}. Al cambiar el monto se <b>vuelve a repartir solo</b>; al eliminarlo se deshace todo (también lo que pasó a otros pedidos o a saldo a favor).</div>` : ""}
    <label style="margin-top:10px${grupal ? ";display:none" : ""}">Asignar este dinero a:
      <select id="aeDestino">
        ${hermanos.map(x => `<option value="${x.id}" ${x.id === orderId ? "selected" : ""}>${escapeHtml(x.productName)} · ${statusLabel(x.status)} · ${saldoDe(x) > 0 ? "debe " + COP(saldoDe(x)) : "pagado"}</option>`).join("")}
      </select>
    </label>
    <p id="aeMsg" class="form-msg"></p>
    <div class="modal-actions">
      <button class="btn-primary" id="aeGuardar">Guardar cambios</button>
      <button class="btn-ghost" id="aeEliminar" style="color:var(--red);border-color:var(--red)">Eliminar abono</button>
    </div>`;
  m.classList.remove("hidden");
  const monto = m.querySelector("#aeMonto");
  monto.addEventListener("input", e => { e.target.value = fmtThousands(e.target.value); });

  const refrescar = () => {
    m.classList.add("hidden");
    if (typeof reopen === "function") reopen(); else setTimeout(() => openOrderModal(orderId), 250);
  };
  m.querySelector("#aeGuardar").onclick = () => {
    const nuevoMonto = parseNum(monto.value);
    if (nuevoMonto <= 0) { m.querySelector("#aeMsg").className = "form-msg err"; m.querySelector("#aeMsg").textContent = "Escribe un monto (o usa Eliminar abono)."; return; }
    const medio = readMedio("aeMedio") || a.medio || null;
    guardarAbonoEditado(orderId, idx, { ...a, monto: nuevoMonto, medio }, grupal ? orderId : m.querySelector("#aeDestino").value).then(refrescar);
  };
  m.querySelector("#aeEliminar").onclick = () => {
    if (!confirm(grupal ? "¿Eliminar este abono completo? Se deshace también lo que se repartió a otros pedidos y lo que pasó a saldo a favor." : "¿Eliminar este abono? El dinero deja de contarse en el pedido.")) return;
    guardarAbonoEditado(orderId, idx, null, orderId).then(refrescar);
  };
}

// Aplica el cambio: nuevo=null elimina; destino distinto mueve el abono a otro producto.
// Si el abono tiene "vínculo" (gid), se DESHACE todo lo que generó (lo repartido a otros pedidos y el
// saldo a favor) y, si se está cambiando el monto, se vuelve a repartir con el monto correcto.
async function guardarAbonoEditado(orderId, idx, nuevo, destinoId) {
  const src = ORDERS.find(x => x.id === orderId);
  if (!src) return;
  const numero = (src.cliente || {}).numero;
  const a = getAbonos(src)[idx];
  if (!a) return;
  const work = abonosWork(numero);
  let creditoDelta = 0;
  if (a.gid && (nuevo === null || destinoId === orderId)) {
    let quitado = 0;
    Object.keys(work).forEach(id => { work[id] = work[id].filter(e => { if (e.gid === a.gid) { quitado += Number(e.credito) || 0; return false; } return true; }); });
    let pool = 0;
    if (nuevo !== null) {
      const prim = a.gid.split("|")[1];
      pool = repartirAbono(numero, work, nuevo.monto, { primero: prim && prim !== "gen" ? prim : null, medio: nuevo.medio, fecha: a.fecha, gid: a.gid, tipo: a.tipo });
    }
    creditoDelta = pool - quitado;
  } else {
    const arr = work[orderId];
    if (nuevo === null) { arr.splice(idx, 1); if (a.tipo === "credito") creditoDelta = Number(a.monto) || 0; }
    else if (destinoId === orderId) { arr[idx] = nuevo; if (a.tipo === "credito") creditoDelta = (Number(a.monto) || 0) - (Number(nuevo.monto) || 0); }
    else {
      const dst = ORDERS.find(x => x.id === destinoId);
      if (!dst || !work[destinoId]) return;
      arr.splice(idx, 1);
      work[destinoId].push({ ...nuevo, movidoDe: src.productName });
    }
  }
  try { await guardarTrabajoAbonos(numero, work, creditoDelta); }
  catch (e) { alert("No se pudo modificar el abono: " + e.message); }
}

async function advanceStatus(o) {
  const next = nextStatus(o);
  if (!next) return;

  let guia = null, tipoEnvio = null, guiaUsa = null, costoUsd = null;
  // Costo en USD: se captura siempre que el campo esté presente (Por empacar o Compra Directa)
  const cv = document.getElementById("costoAdvInput");
  if (cv) costoUsd = Number((cv.value || "").replace(/[^0-9.]/g, "")) || 0;
  if (next === "enviado") {
    guiaUsa = (document.getElementById("guiaUsaInput")?.value || "").trim();  // opcional
  }
  // El tipo de envío (Interrapidísimo/Domicilio) y la guía se eligen en "Por despachar",
  // es decir al despachar (paso enviado_col → entregado).
  if (o.status === "enviado_col" && next === "entregado") {
    const t = document.querySelector("input[name='tipoEnvio']:checked");
    tipoEnvio = t ? t.value : "interrapidisimo";
    guia = (document.getElementById("guiaInput")?.value || "").trim();  // opcional
  }

  if (!FIREBASE_READY) {
    const i = ORDERS.findIndex(x => x.id === o.id);
    if (i >= 0) {
      ORDERS[i].status = next;
      ORDERS[i].updatedAt = Date.now();
      ORDERS[i].historial = { ...(ORDERS[i].historial || {}), [next]: Date.now() };
      if (costoUsd != null) ORDERS[i].costoUsd = costoUsd;
      if (o.tipoCompra === "tienda" && next === "por_empacar" && !ORDERS[i].fechaCompra) ORDERS[i].fechaCompra = Date.now();
      if (guiaUsa) ORDERS[i].guiaUsa = guiaUsa;
      if (tipoEnvio) ORDERS[i].tipoEnvio = tipoEnvio;
      if (guia) { ORDERS[i].guia = guia; ORDERS[i].rastreoActivo = tipoEnvio === "interrapidisimo"; }
    }
    saveLocal(); renderAllLocal(); closeModal();
    return;
  }

  const update = {
    status: next,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    [`historial.${next}`]: firebase.firestore.FieldValue.serverTimestamp(),
  };
  if (costoUsd != null) update.costoUsd = costoUsd;
  if (o.tipoCompra === "tienda" && next === "por_empacar" && !o.fechaCompra) update.fechaCompra = firebase.firestore.FieldValue.serverTimestamp();
  if (guiaUsa) update.guiaUsa = guiaUsa;
  if (tipoEnvio) update.tipoEnvio = tipoEnvio;
  if (guia) { update.guia = guia; update.rastreoActivo = tipoEnvio === "interrapidisimo"; }

  try {
    await db.collection("ordenes").doc(o.id).update(update);
    closeModal();
  } catch (e) { alert("No se pudo actualizar: " + e.message); }
}

// Compra Online: marcar como comprado (aún no se recibe físicamente) → tarjeta verde
async function marcarComprado(id) {
  if (!FIREBASE_READY) {
    const i = ORDERS.findIndex(x => x.id === id);
    if (i >= 0) { ORDERS[i].compradoOnline = true; ORDERS[i].fechaCompra = Date.now(); ORDERS[i].updatedAt = Date.now(); }
    saveLocal(); renderAllLocal(); openOrderModal(id);
    return;
  }
  try {
    await db.collection("ordenes").doc(id).update({
      compradoOnline: true, fechaCompra: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    setTimeout(() => openOrderModal(id), 250);
  } catch (e) { alert("No se pudo marcar como comprado: " + e.message); }
}

// Deshacer "comprado" (la tienda canceló / no había existencias): vuelve a "por comprar"
async function desmarcarComprado(id) {
  if (!confirm("¿Desmarcar este producto como comprado? Volverá a quedar como pendiente por comprar.")) return;
  if (!FIREBASE_READY) {
    const i = ORDERS.findIndex(x => x.id === id);
    if (i >= 0) { ORDERS[i].compradoOnline = false; delete ORDERS[i].fechaCompra; ORDERS[i].updatedAt = Date.now(); }
    saveLocal(); renderAllLocal(); openOrderModal(id);
    return;
  }
  try {
    await db.collection("ordenes").doc(id).update({
      compradoOnline: false, fechaCompra: firebase.firestore.FieldValue.delete(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
    setTimeout(() => openOrderModal(id), 250);
  } catch (e) { alert("No se pudo desmarcar: " + e.message); }
}

// Regresar el pedido al proceso anterior (solo admin)
async function regresarStatus(o) {
  const prev = prevStatus(o);
  if (!prev) return;
  if (!confirm(`¿Regresar este pedido a "${statusLabel(prev)}"?`)) return;

  // Si vuelve ANTES de "Enviado a Col", se desliga de la caja (deja de aparecer en ella)
  const dejaCaja = statusIndex(prev) < statusIndex("enviado") && !!o.guiaUsa;

  if (!FIREBASE_READY) {
    const i = ORDERS.findIndex(x => x.id === o.id);
    if (i >= 0) {
      ORDERS[i].status = prev; ORDERS[i].updatedAt = Date.now();
      if (dejaCaja) { ORDERS[i].guiaUsa = ""; }
    }
    saveLocal(); renderAllLocal(); closeModal();
    return;
  }
  try {
    const upd = { status: prev, updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
    if (dejaCaja) upd.guiaUsa = firebase.firestore.FieldValue.delete();
    await db.collection("ordenes").doc(o.id).update(upd);
    closeModal();
  } catch (e) { alert("No se pudo regresar: " + e.message); }
}

async function deleteOrder(id) {
  const o = ORDERS.find(x => x.id === id);
  // El dinero ya abonado a un pedido que se elimina NO se pierde: pasa a saldo a favor del cliente
  const abonado = o ? abonoTotal(o) : 0;
  const cli = o ? CLIENTS.find(c => c.numero === (o.cliente || {}).numero) : null;
  const devolver = abonado > 0 && cli ? abonado : 0;
  if (!confirm("¿Eliminar esta orden? Esta acción no se puede deshacer." +
    (devolver ? `\n\nTiene ${COP(devolver)} abonados: ese dinero pasará a saldo a favor del cliente #${cli.numero}.` : ""))) return;
  const nuevoCredito = (Number(cli && cli.creditoFavor) || 0) + devolver;
  if (!FIREBASE_READY) {
    ORDERS = ORDERS.filter(o => o.id !== id);
    if (devolver) { const ci = CLIENTS.findIndex(c => c.id === cli.id); if (ci >= 0) CLIENTS[ci].creditoFavor = nuevoCredito; }
    saveLocal(); renderAllLocal(); closeModal();
    return;
  }
  try {
    const batch = db.batch();
    batch.delete(db.collection("ordenes").doc(id));
    if (devolver) batch.update(db.collection("clientes").doc(cli.id), { creditoFavor: nuevoCredito });
    await batch.commit();
    db.collection("clientes").doc("_foto_" + id).delete().catch(() => {});
    closeModal();
  } catch (e) { alert("No se pudo eliminar: " + e.message); }
}

/* ============================================================
   FORMULARIO DE NUEVA / EDITAR ORDEN
   ============================================================ */
function setupOrderForm() {
  // Poblar departamentos
  const dep = document.getElementById("cDepartamento");
  dep.innerHTML = `<option value="">Selecciona…</option>` +
    DEPARTAMENTOS.map(d => `<option value="${d}">${d}</option>`).join("");

  const valEl = document.getElementById("productValue");
  const abEl = document.getElementById("abono");
  const saldoEl = document.getElementById("saldoView");
  const recalc = () => {
    valEl.value = fmtThousands(valEl.value);
    abEl.value = fmtThousands(abEl.value);
    const saldo = parseNum(valEl.value) - parseNum(abEl.value);
    saldoEl.value = COP(Math.max(0, saldo)) + (saldo < 0 ? " (a favor)" : "");
  };
  valEl.addEventListener("input", recalc);
  abEl.addEventListener("input", recalc);

  document.getElementById("productPhoto").addEventListener("change", e => {
    const file = e.target.files[0];
    const wrap = document.getElementById("photoPreviewWrap");
    if (!file) { wrap.classList.add("hidden"); return; }
    document.getElementById("photoPreview").src = URL.createObjectURL(file);
    wrap.classList.remove("hidden");
  });

  // Combobox de clientes: desplegable + búsqueda en la misma barra
  const cs = document.getElementById("clientSearch");
  cs.addEventListener("focus", () => renderClientCombo(cs.value));
  // Al escribir en la barra se considera cliente nuevo (hasta que elija uno)
  cs.addEventListener("input", () => { selectedClientId = null; renderClientCombo(cs.value); });
  cs.addEventListener("keydown", e => {
    if (e.key === "Escape") document.getElementById("clientComboList").classList.add("hidden");
  });
  document.addEventListener("click", e => {
    const combo = document.getElementById("clientCombo");
    if (combo && !combo.contains(e.target))
      document.getElementById("clientComboList").classList.add("hidden");
  });

  document.getElementById("cancelOrderBtn").addEventListener("click", () => {
    resetOrderForm(); showView("tablero");
  });
  document.getElementById("orderForm").addEventListener("submit", saveOrder);
}

function fillClient(c) {
  document.getElementById("cNombre").value = c.nombre || "";
  document.getElementById("cTelefono").value = c.telefono || "";
  document.getElementById("cCedula").value = c.cedula || "";
  document.getElementById("cRed").value = c.red || "";
  document.getElementById("cDireccion").value = c.direccion || "";
  document.getElementById("cBarrio").value = c.barrio || "";
  document.getElementById("cReferencia").value = c.referencia || "";
  document.getElementById("cCiudad").value = c.ciudad || "";
  document.getElementById("cDepartamento").value = c.departamento || c.municipio || "";
}

function readClientForm() {
  return {
    nombre: document.getElementById("cNombre").value.trim(),
    telefono: document.getElementById("cTelefono").value.trim(),
    cedula: document.getElementById("cCedula").value.trim(),
    red: document.getElementById("cRed").value.trim(),
    direccion: document.getElementById("cDireccion").value.trim(),
    barrio: document.getElementById("cBarrio").value.trim(),
    referencia: document.getElementById("cReferencia").value.trim(),
    ciudad: document.getElementById("cCiudad").value.trim(),
    departamento: document.getElementById("cDepartamento").value,
  };
}

function resetOrderForm() {
  editingOrderId = null;
  selectedClientId = null;
  document.getElementById("orderForm").reset();
  document.getElementById("orderFormTitle").textContent = "Nueva orden";
  document.getElementById("saveOrderBtn").textContent = "Guardar orden";
  // Limpiar explícitamente foto, vista previa, combo de cliente y saldo
  const photo = document.getElementById("productPhoto"); if (photo) photo.value = "";
  const prev = document.getElementById("photoPreview"); if (prev) prev.removeAttribute("src");
  document.getElementById("photoPreviewWrap").classList.add("hidden");
  const cs = document.getElementById("clientSearch"); if (cs) cs.value = "";
  const ab = document.getElementById("abono"); if (ab) ab.placeholder = "200.000";
  document.getElementById("orderFormMsg").textContent = "";
  document.getElementById("saldoView").value = "";
}

function editOrder(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o) return;
  editingOrderId = id;
  showView("nueva");
  document.getElementById("orderFormTitle").textContent = "Editar orden";
  document.getElementById("saveOrderBtn").textContent = "Guardar cambios";
  document.getElementById("productName").value = o.productName || "";
  document.getElementById("tienda").value = o.tienda || "";
  document.getElementById("productValue").value = fmtThousands(String(o.valor || ""));
  // El abono inicial no se re-edita aquí (se maneja con "Abonar" en el detalle)
  document.getElementById("abono").value = "";
  document.getElementById("abono").placeholder = "Abono inicial ya registrado";
  const saldo = saldoDe(o);
  document.getElementById("saldoView").value = COP(Math.max(0, saldo));
  // Tipo de compra y costo USD
  const tc = o.tipoCompra === "online" ? "online" : "tienda";
  const tcEl = document.querySelector(`input[name='tipoCompra'][value='${tc}']`);
  if (tcEl) tcEl.checked = true;
  fillClient(o.cliente || {});
  // Al editar, reutiliza el mismo cliente del pedido (no crea uno nuevo)
  const oc = o.cliente || {};
  selectedClientId = (CLIENTS.find(c => c.numero === oc.numero) || {}).id || null;
  const prev = document.getElementById("photoPreview");
  const wrap = document.getElementById("photoPreviewWrap");
  if (o.fotoURL) {
    prev.src = o.fotoURL; wrap.classList.remove("hidden");
  } else if (o.tieneFoto && FIREBASE_READY) {
    db.collection("clientes").doc("_foto_" + o.id).get()
      .then(d => { if (d.exists && d.data() && d.data().data) { prev.src = d.data().data; wrap.classList.remove("hidden"); } })
      .catch(() => {});
  }
}

function compressImage(file, maxW = 1200, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxW / img.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error("No se pudo procesar la imagen")),
        "image/jpeg", quality);
    };
    img.onerror = () => reject(new Error("Imagen inválida"));
    img.src = URL.createObjectURL(file);
  });
}

async function saveOrder(e) {
  e.preventDefault();
  const msg = document.getElementById("orderFormMsg");
  const btn = document.getElementById("saveOrderBtn");
  msg.className = "form-msg"; msg.textContent = "";

  const cliente = readClientForm();
  const valor = parseNum(document.getElementById("productValue").value);
  const abonoIni = parseNum(document.getElementById("abono").value);
  const productName = document.getElementById("productName").value.trim();
  const tienda = document.getElementById("tienda").value.trim();
  const file = document.getElementById("productPhoto").files[0];
  const tipoCompraEl = document.querySelector("input[name='tipoCompra']:checked");
  const tipoCompra = tipoCompraEl ? tipoCompraEl.value : null;

  if (!productName || !cliente.nombre || !valor) {
    msg.className = "form-msg err"; msg.textContent = "Completa producto, valor y nombre del cliente.";
    return;
  }
  if (!tipoCompra) {
    msg.className = "form-msg err"; msg.textContent = "Marca si es Compra en tienda, Compra Online o Compra Directa.";
    return;
  }
  const abonoMedio = readMedio("abonoMedio");
  if (!editingOrderId && abonoIni > 0 && !abonoMedio) {
    msg.className = "form-msg err"; msg.textContent = "Elige cómo pagó el abono: Transferencia o Efectivo.";
    return;
  }
  if (!cliente.departamento) {
    msg.className = "form-msg err"; msg.textContent = "Selecciona el departamento del cliente.";
    return;
  }
  // Resolver el cliente de ESTA orden por TELÉFONO (la selección del desplegable solo
  // se usa si el teléfono está vacío). Así, al editar un producto: si el teléfono es NUEVO
  // → se crea cliente nuevo y se reasigna SOLO ese producto; si es el mismo → no se toca el
  // cliente compartido ni los demás productos.
  let existing = null;
  if (onlyDigits(cliente.telefono)) {
    existing = CLIENTS.find(c => onlyDigits(c.telefono) === onlyDigits(cliente.telefono));
  } else if (selectedClientId) {
    existing = CLIENTS.find(c => c.id === selectedClientId);
  }

  // Al CREAR una orden nueva, si el teléfono ya existe y no se eligió del desplegable → bloquear duplicado
  if (!editingOrderId && !selectedClientId && existing) {
    msg.className = "form-msg err";
    msg.textContent = `Ese teléfono ya existe: cliente #${existing.numero} ${existing.nombre}. Selecciónalo del desplegable de "Buscar cliente existente".`;
    return;
  }

  cliente.numero = existing ? existing.numero : nextClientNumber();
  const esClienteNuevo = !existing;   // solo se agrega a la base si de verdad es nuevo
  const initStatus = tipoCompra === "online" ? "por_comprar_online"
    : tipoCompra === "directa" ? "compra_directa" : "por_comprar_tienda";

  // Saldo a favor del cliente: al crear una orden nueva, se aplica el crédito acumulado
  // como abono automático (hasta el valor del producto). Solo aplica a órdenes nuevas.
  let creditoUsado = 0;
  if (!editingOrderId && existing && Number(existing.creditoFavor) > 0) {
    creditoUsado = Math.min(Number(existing.creditoFavor), valor);
  }

  btn.disabled = true; btn.textContent = "Guardando…";
  try {
    // Foto (opcional): se guarda APARTE (no dentro del pedido) para que el tablero
    // cargue liviano; el pedido solo lleva la marca "tieneFoto".
    let fotoData = null;
    if (file) {
      msg.className = "form-msg"; msg.textContent = "Procesando foto…";
      try { fotoData = await fileToDataURL(file); }
      catch { fotoData = null; msg.textContent = "No se pudo procesar la foto; se guarda sin ella."; }
    }

    // Estados que aún permiten cambiar el tipo de compra al editar (aún no comprado)
    const enCompra = st => ["por_comprar_online", "por_comprar_tienda", "compra_directa"].includes(st);
    // Abonos de una orden nueva: primero el crédito a favor, luego el abono inicial
    const abonosNuevos = [];
    if (creditoUsado > 0) abonosNuevos.push({ monto: creditoUsado, fecha: Date.now(), tipo: "credito" });
    if (abonoIni > 0) abonosNuevos.push({ monto: abonoIni, fecha: Date.now(), medio: abonoMedio });
    const abonoSum = creditoUsado + abonoIni;

    if (FIREBASE_READY) {
      // Editar una orden NO modifica el cliente compartido; solo se agrega si es nuevo
      if (esClienteNuevo) await upsertClient(cliente, null);
      if (editingOrderId) {
        const cur = ORDERS.find(x => x.id === editingOrderId) || {};
        const update = { productName, tienda, valor, cliente, tipoCompra,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp() };
        if (enCompra(cur.status)) update.status = initStatus;
        // La foto se guarda ANTES; tieneFoto solo se marca si realmente quedó guardada
        if (fotoData) {
          try { await savePhoto(editingOrderId, fotoData); update.tieneFoto = true; photoCache[editingOrderId] = fotoData; }
          catch (e) { msg.textContent = "La orden se guardó, pero la foto no se pudo subir. Reintenta editándola."; }
        }
        await db.collection("ordenes").doc(editingOrderId).update(update);
      } else {
        const ref = db.collection("ordenes").doc();   // id primero, para guardar la foto antes
        let photoOk = false;
        if (fotoData) {
          try { await savePhoto(ref.id, fotoData); photoOk = true; photoCache[ref.id] = fotoData; }
          catch (e) { photoOk = false; }
        }
        await ref.set({
          productName, tienda, valor, cliente, tieneFoto: photoOk,
          abonos: abonosNuevos, abono: abonoSum, tipoCompra, costoUsd: 0, compradoOnline: false,
          status: initStatus, guia: "", tipoEnvio: null,
          historial: { [initStatus]: firebase.firestore.FieldValue.serverTimestamp() },
          createdAt: firebase.firestore.FieldValue.serverTimestamp(),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        });
        // Descontar el crédito a favor usado del cliente
        if (creditoUsado > 0 && existing) {
          await db.collection("clientes").doc(existing.id).update({
            creditoFavor: Math.max(0, Number(existing.creditoFavor || 0) - creditoUsado) });
        }
      }
    } else {
      if (esClienteNuevo) upsertClientLocal(cliente, null);
      if (editingOrderId) {
        const i = ORDERS.findIndex(o => o.id === editingOrderId);
        if (i >= 0) {
          const inCompra = enCompra(ORDERS[i].status);
          let photoOk = false;
          if (fotoData) { savePhotoLocal(editingOrderId, fotoData); photoCache[editingOrderId] = fotoData; photoOk = true; }
          ORDERS[i] = { ...ORDERS[i], productName, tienda, valor, cliente, tipoCompra,
            updatedAt: Date.now(), ...(photoOk ? { tieneFoto: true } : {}), ...(inCompra ? { status: initStatus } : {}) };
        }
      } else {
        const id = newLocalId();
        let photoOk = false;
        if (fotoData) { savePhotoLocal(id, fotoData); photoCache[id] = fotoData; photoOk = true; }
        ORDERS.unshift({
          id, productName, tienda, valor, cliente, tieneFoto: photoOk,
          abonos: abonosNuevos, abono: abonoSum, tipoCompra, costoUsd: 0, compradoOnline: false,
          status: initStatus, guia: "", tipoEnvio: null,
          historial: { [initStatus]: Date.now() },
          createdAt: Date.now(), updatedAt: Date.now(),
        });
        if (creditoUsado > 0 && existing) {
          const ci = CLIENTS.findIndex(c => c.id === existing.id);
          if (ci >= 0) CLIENTS[ci].creditoFavor = Math.max(0, Number(existing.creditoFavor || 0) - creditoUsado);
        }
      }
      saveLocal(); renderAllLocal();
    }

    msg.className = "form-msg ok";
    msg.textContent = editingOrderId ? "✓ Orden actualizada."
      : (creditoUsado > 0 ? `✓ Orden creada. Se aplicó ${COP(creditoUsado)} del saldo a favor del cliente.` : "✓ Orden creada.");
    resetOrderForm();
    setTimeout(() => showView("tablero"), 500);
  } catch (ex) {
    msg.className = "form-msg err"; msg.textContent = "Error: " + ex.message;
  } finally {
    btn.disabled = false;
    btn.textContent = editingOrderId ? "Guardar cambios" : "Guardar orden";
  }
}

/* ============================================================
   CLIENTES
   ============================================================ */
async function upsertClient(cliente, existingId) {
  if (existingId) {
    await db.collection("clientes").doc(existingId).set(
      { ...cliente, updatedAt: firebase.firestore.FieldValue.serverTimestamp() },
      { merge: true });
  } else {
    await db.collection("clientes").add({
      ...cliente,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }
}
function upsertClientLocal(cliente, existingId) {
  const i = existingId ? CLIENTS.findIndex(c => c.id === existingId) : -1;
  if (i >= 0) CLIENTS[i] = { ...CLIENTS[i], ...cliente };
  else CLIENTS.push({ id: newLocalId(), ...cliente, createdAt: Date.now() });
  CLIENTS.sort((a, b) => (Number(a.numero) || 0) - (Number(b.numero) || 0));
}

// ¿Coincide un cliente con la búsqueda? El N° de cliente se busca EXACTO:
// "#32" (o "32") trae solo el 32, NO el 321/322. El texto (nombre/ciudad/tel) por coincidencia.
function clientMatches(c, q) {
  if (!q) return true;
  if (q.charAt(0) === "#") return String(c.numero) === q.slice(1).trim();
  const text = [c.nombre, c.telefono, c.ciudad, c.departamento, c.barrio].filter(Boolean).join(" ").toLowerCase();
  if (/^\d+$/.test(q)) return String(c.numero) === q || text.includes(q);
  return text.includes(q);
}

// Combobox de clientes: muestra la lista y filtra por lo que se escribe
function renderClientCombo(filter) {
  const box = document.getElementById("clientComboList");
  if (!box) return;
  const q = (filter || "").toLowerCase().trim();
  const list = CLIENTS.filter(c => clientMatches(c, q));

  if (!list.length) {
    box.innerHTML = `<div class="combo-empty">Sin coincidencias — se guardará como cliente nuevo</div>`;
  } else {
    box.innerHTML = list.map(c => `
      <div class="combo-item" data-id="${c.id}">
        <span class="ci-num">#${c.numero ?? "—"}</span>
        <span class="ci-name">${escapeHtml(c.nombre)}</span>
        <span class="ci-city">${escapeHtml(c.ciudad || "")}</span>
      </div>`).join("");
  }
  box.classList.remove("hidden");
  box.querySelectorAll(".combo-item").forEach(el =>
    el.addEventListener("click", () => {
      const c = CLIENTS.find(x => x.id === el.dataset.id);
      if (c) {
        fillClient(c);
        document.getElementById("clientSearch").value = c.nombre;
        selectedClientId = c.id;   // reutilizar este cliente (mismo N°)
      }
      box.classList.add("hidden");
    }));
}

// Mantiene el combo al día si cambian los clientes mientras está abierto
function renderClientDatalist() {
  const box = document.getElementById("clientComboList");
  if (box && !box.classList.contains("hidden")) {
    renderClientCombo(document.getElementById("clientSearch").value);
  }
}

// Fechas de compra (creación de pedidos) de un cliente, más reciente primero
// Pedidos de un cliente. El índice se arma una vez por dibujado (lo invalida renderClientsTable)
let idxCliente = null;
function pedidosDeCliente(numero) {
  if (!idxCliente) return ORDERS.filter(o => (o.cliente || {}).numero === numero);
  return idxCliente.get(numero) || [];
}
function indexarPorCliente() {
  const m = new Map();
  ORDERS.forEach(o => { const n = (o.cliente || {}).numero; if (m.has(n)) m.get(n).push(o); else m.set(n, [o]); });
  return m;
}
function comprasDeCliente(numero) {
  return pedidosDeCliente(numero).map(o => tsMillis(o.createdAt)).filter(Boolean).sort((a, b) => b - a);
}
// Clientes que cumplen búsqueda de texto + filtro "compraron entre fechas"
function clientesFiltrados() {
  const q = (document.getElementById("searchClients").value || "").toLowerCase().trim();
  const from = document.getElementById("cliBuyFrom").value;
  const to = document.getElementById("cliBuyTo").value;
  const f = from ? new Date(from + "T00:00:00").getTime() : null;
  const t = to ? new Date(to + "T23:59:59").getTime() : null;
  return CLIENTS.filter(c => {
    if (!clientMatches(c, q)) return false;
    if (f == null && t == null) return true;
    return comprasDeCliente(c.numero).some(ts => (f == null || ts >= f) && (t == null || ts <= t));
  });
}

function renderClientsTable() {
  idxCliente = indexarPorCliente();
  try { dibujarTablaClientes(); } finally { idxCliente = null; }
}
function dibujarTablaClientes() {
  const list = clientesFiltrados();
  const filtrando = !!(document.getElementById("cliBuyFrom").value || document.getElementById("cliBuyTo").value);
  const cnt = document.getElementById("cliBuyCount");
  if (cnt) cnt.textContent = filtrando ? `${list.length} cliente(s) compraron en ese periodo` : "";

  if (!list.length) {
    document.getElementById("clientsTableWrap").innerHTML =
      `<div class="empty-box">${filtrando ? "Ningún cliente compró en ese periodo." : "Sin clientes todavía."}</div>`;
    return;
  }
  const isAdmin = CURRENT.role === "admin";
  document.getElementById("clientsTableWrap").innerHTML = `
    <table>
      <thead><tr>
        <th>N°</th><th>Nombre</th><th>Teléfono</th><th>Ciudad</th><th>Última compra</th><th>Saldo</th><th>Pedidos</th><th></th>
      </tr></thead>
      <tbody>
        ${list.map(c => {
          const cuenta = cuentaCliente(c.numero);
          const saldoTxt = cuenta.saldo > 0 ? `<span class="saldo-tag pend">Debe ${COP(cuenta.saldo)}</span>${cuenta.creditoStored > 0 && cuenta.deuda > cuenta.saldo ? `<br><small>Pedidos ${COP(cuenta.deuda)} − ${COP(cuenta.creditoStored)} a favor</small>` : ""}`
            : cuenta.credito > 0 ? `<span class="saldo-tag favor">A favor ${COP(cuenta.credito)}</span>`
            : `<span class="saldo-tag paid">Al día ✓</span>`;
          return `<tr>
          <td><strong>#${c.numero ?? "—"}</strong></td>
          <td>${escapeHtml(c.nombre)}</td>
          <td>${escapeHtml(c.telefono)}</td>
          <td>${escapeHtml(c.ciudad || "")}</td>
          <td>${(() => { const u = comprasDeCliente(c.numero)[0]; return u ? fmtDateDMY(u) : "—"; })()}</td>
          <td>${saldoTxt}</td>
          <td><button class="mini-btn ver" data-ver="${c.numero}">Ver (${cuenta.count})</button></td>
          <td><div class="user-actions">
            <button class="mini-btn cuenta" data-cuenta="${c.numero}">💳 Cuenta</button>
            <button class="mini-btn" data-hist="${c.numero}">🕘 Historial</button>
            <button class="mini-btn" data-edit="${c.id}">Editar</button>
            ${isAdmin ? `<button class="mini-btn del" data-del="${c.id}">Eliminar</button>` : ""}
          </div></td>
        </tr>`; }).join("")}
      </tbody>
    </table>`;

  // Ver pedidos del cliente → filtra el tablero por su N° de cliente
  document.querySelectorAll("[data-ver]").forEach(b =>
    b.addEventListener("click", () => {
      clientFilter = Number(b.dataset.ver);
      showView("tablero");
    }));

  // Historial del cliente → todos sus pedidos (en proceso y entregados)
  document.querySelectorAll("[data-hist]").forEach(b =>
    b.addEventListener("click", () => {
      document.getElementById("searchHistorial").value = "#" + b.dataset.hist;
      histTab = "entregados"; histMax = HIST_PAGINA;
      showView("historial");
    }));

  document.querySelectorAll("[data-cuenta]").forEach(b =>
    b.addEventListener("click", () => openClientAccount(Number(b.dataset.cuenta))));

  document.querySelectorAll("[data-edit]").forEach(b =>
    b.addEventListener("click", () => openClientEdit(b.dataset.edit)));

  document.querySelectorAll("[data-del]").forEach(b =>
    b.addEventListener("click", async () => {
      if (!confirm("¿Eliminar este cliente de la base de datos?")) return;
      if (!FIREBASE_READY) {
        CLIENTS = CLIENTS.filter(c => c.id !== b.dataset.del);
        saveLocal(); renderAllLocal();
      } else {
        await db.collection("clientes").doc(b.dataset.del).delete();
      }
    }));
}

/* ============================================================
   EDITAR CLIENTE
   ============================================================ */
let editingClientId = null;

function setupClientEdit() {
  const dep = document.getElementById("eDepartamento");
  if (dep) dep.innerHTML = `<option value="">Selecciona…</option>` +
    DEPARTAMENTOS.map(d => `<option value="${d}">${d}</option>`).join("");
  const close = document.getElementById("closeClientModal");
  if (close) close.addEventListener("click", closeClientModal);
  const modal = document.getElementById("clientModal");
  if (modal) modal.addEventListener("click", e => { if (e.target.id === "clientModal") closeClientModal(); });
  const save = document.getElementById("saveClientBtn");
  if (save) save.addEventListener("click", saveClientEdit);
}
function closeClientModal() { document.getElementById("clientModal").classList.add("hidden"); }

function openClientEdit(id) {
  const c = CLIENTS.find(x => x.id === id);
  if (!c) return;
  editingClientId = id;
  document.getElementById("clientModalTitle").textContent = "Editar cliente #" + (c.numero ?? "");
  document.getElementById("eNombre").value = c.nombre || "";
  document.getElementById("eTelefono").value = c.telefono || "";
  document.getElementById("eCedula").value = c.cedula || "";
  document.getElementById("eRed").value = c.red || "";
  document.getElementById("eDireccion").value = c.direccion || "";
  document.getElementById("eBarrio").value = c.barrio || "";
  document.getElementById("eReferencia").value = c.referencia || "";
  document.getElementById("eCiudad").value = c.ciudad || "";
  document.getElementById("eDepartamento").value = c.departamento || c.municipio || "";
  document.getElementById("clientEditMsg").textContent = "";
  document.getElementById("clientModal").classList.remove("hidden");
}

async function saveClientEdit() {
  const c = CLIENTS.find(x => x.id === editingClientId);
  if (!c) return;
  const msg = document.getElementById("clientEditMsg"); msg.className = "form-msg";
  const data = {
    numero: c.numero,
    nombre: document.getElementById("eNombre").value.trim(),
    telefono: document.getElementById("eTelefono").value.trim(),
    cedula: document.getElementById("eCedula").value.trim(),
    red: document.getElementById("eRed").value.trim(),
    direccion: document.getElementById("eDireccion").value.trim(),
    barrio: document.getElementById("eBarrio").value.trim(),
    referencia: document.getElementById("eReferencia").value.trim(),
    ciudad: document.getElementById("eCiudad").value.trim(),
    departamento: document.getElementById("eDepartamento").value,
  };
  if (!data.nombre || !data.telefono || !data.departamento) {
    msg.className = "form-msg err"; msg.textContent = "Completa nombre, teléfono y departamento.";
    return;
  }
  const btn = document.getElementById("saveClientBtn");
  btn.disabled = true; btn.textContent = "Guardando…";
  try {
    if (!FIREBASE_READY) {
      const i = CLIENTS.findIndex(x => x.id === editingClientId);
      if (i >= 0) CLIENTS[i] = { ...CLIENTS[i], ...data };
      ORDERS.forEach(o => { if ((o.cliente || {}).numero === c.numero) o.cliente = { ...data }; });
      saveLocal(); renderAllLocal();
    } else {
      await db.collection("clientes").doc(editingClientId).set(
        { ...data, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      // Propagar los datos nuevos a las órdenes de ese cliente
      const afectadas = ORDERS.filter(o => (o.cliente || {}).numero === c.numero);
      for (let j = 0; j < afectadas.length; j += 400) {
        const batch = db.batch();
        afectadas.slice(j, j + 400).forEach(o =>
          batch.update(db.collection("ordenes").doc(o.id), { cliente: data }));
        await batch.commit();
      }
    }
    msg.className = "form-msg ok"; msg.textContent = "✓ Cliente actualizado.";
    setTimeout(closeClientModal, 500);
  } catch (e) {
    msg.className = "form-msg err"; msg.textContent = "Error: " + (e.message || e.code);
  } finally {
    btn.disabled = false; btn.textContent = "Guardar cambios";
  }
}

/* ============================================================
   ESTADO DE CUENTA DEL CLIENTE (unificado)
   Total que debe + total abonado + saldo a favor. Permite un ABONO GENERAL que se
   reparte entre los pedidos pendientes (del más antiguo al más nuevo); el sobrante
   queda como "saldo a favor" para futuras compras. Factura general de todo.
   ============================================================ */
function cuentaCliente(numero) {
  const allOrders = pedidosDeCliente(numero);
  const orders = allOrders.filter(o => !isArchived(o));
  // "En proceso" = todavía no entregado. El botón "Ver (N)" de Clientes cuenta esto,
  // para que coincida con lo que realmente se ve al abrir "Ver pedidos" en el tablero.
  const enProceso = allOrders.filter(o => o.status !== "entregado");
  const valor = orders.reduce((a, o) => a + (o.valor || 0), 0);
  const abonado = orders.reduce((a, o) => a + abonoTotal(o), 0);
  const deuda = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  const cli = CLIENTS.find(c => c.numero === numero) || {};
  const creditoStored = Number(cli.creditoFavor) || 0;
  const sobreAbono = orders.reduce((a, o) => a + Math.max(0, -saldoDe(o)), 0);  // datos antiguos con sobre-abono
  const net = deuda - creditoStored - sobreAbono;   // >0 debe · <0 a favor
  return {
    orders, allOrders, valor, abonado, deuda, count: enProceso.length, cli, creditoStored,
    saldo: Math.max(0, net), credito: Math.max(0, -net),
  };
}

function accountModalEl() {
  let m = document.getElementById("accountModal");
  if (m) return m;
  m = document.createElement("div");
  m.id = "accountModal";
  m.className = "modal hidden";
  m.innerHTML = `<div class="modal-card">
    <div class="modal-head"><button class="modal-close" id="closeAccountModal" aria-label="Cerrar">✕</button></div>
    <div id="accountBody"></div>
  </div>`;
  document.body.appendChild(m);
  m.addEventListener("click", e => { if (e.target.id === "accountModal") m.classList.add("hidden"); });
  m.querySelector("#closeAccountModal").addEventListener("click", () => m.classList.add("hidden"));
  return m;
}

let accountClientNum = null;
function openClientAccount(numero) {
  accountClientNum = numero;
  const m = accountModalEl();
  const q = cuentaCliente(numero);
  const c = q.cli;
  const pendientes = q.orders.filter(o => saldoDe(o) > 0).sort((a, b) => tsMillis(a.createdAt) - tsMillis(b.createdAt));
  const rows = q.orders.length
    ? q.orders.map(o => {
        const s = saldoDe(o);
        const tag = s > 0 ? `Debe ${COP(s)}` : (s < 0 ? "A favor " + COP(-s) : "Pagado ✓");
        return `<div class="detail-row"><span class="k">${escapeHtml(o.productName)} · ${statusLabel(o.status)}</span><span>${tag}</span></div>`;
      }).join("")
    : `<div class="detail-row"><span class="k">Sin pedidos activos</span><span></span></div>`;

  // Desglose: cada abono por producto, con fecha y medio de pago (desplegable)
  const desglose = q.orders.filter(o => getAbonos(o).length).map(o => `
    <div class="abono-prod">${escapeHtml(o.productName)} <small>· ${statusLabel(o.status)}</small></div>
    ${getAbonos(o).map((a, i) => `
      <div class="detail-row abono-line">
        <span class="k">${fmtDate(a.fecha)}<br><small>${medioLabel(a.medio)}${a.tipo === "credito" ? " · saldo a favor" : ""}${a.movidoDe ? " · movido de " + escapeHtml(a.movidoDe) : ""}</small></span>
        <span>${COP(a.monto)} <button class="mini-btn" data-acc-edit="${o.id}|${i}" title="Modificar este abono">✎</button></span>
      </div>`).join("")}`).join("");
  const abonadoRow = `
    <details class="abonos-det">
      <summary><span>Total abonado</span><span>${COP(q.abonado)}</span></summary>
      ${desglose || `<div class="file-note" style="padding:8px 0">Sin abonos todavía.</div>`}
    </details>`;

  const saldoLine = q.saldo > 0
    ? `<div class="detail-row"><span class="k" style="font-weight:700">Saldo pendiente TOTAL</span><span style="font-weight:800;color:var(--red)">${COP(q.saldo)}</span></div>`
    : q.credito > 0
      ? `<div class="detail-row"><span class="k" style="font-weight:700">Saldo a favor</span><span style="font-weight:800;color:var(--green,#16a34a)">${COP(q.credito)}</span></div>`
      : `<div class="detail-row"><span class="k" style="font-weight:700">Estado</span><span style="font-weight:700">Al día ✓</span></div>`;

  m.querySelector("#accountBody").innerHTML = `
    <h2 style="margin:0 0 2px">💳 Cuenta de #${numero} ${escapeHtml(c.nombre || "")}</h2>
    <div class="file-note" style="margin-bottom:10px">${escapeHtml(c.telefono || "")}${c.ciudad ? " · " + escapeHtml(c.ciudad) : ""}</div>

    <div class="detail-section-title">Resumen</div>
    <div class="detail-row"><span class="k">Total productos (${q.orders.length})</span><span>${COP(q.valor)}</span></div>
    ${abonadoRow}
    ${q.creditoStored > 0 || isAdminRole() ? `<div class="detail-row"><span class="k">Saldo a favor del cliente (sin aplicar a un pedido)</span><span style="color:var(--green,#16a34a)">${q.creditoStored > 0 ? "− " : ""}${COP(q.creditoStored)} ${isAdminRole() ? `<button class="mini-btn" id="corregirCreditoBtn" type="button" title="Corregir el saldo a favor">✎</button>` : ""}</span></div>` : ""}
    ${saldoLine}

    ${q.creditoStored > 0 && pendientes.length ? `<div class="file-note" style="margin:6px 0"><b>¿Por qué el total es menor que lo que debe cada pedido?</b><br>Los pedidos suman ${COP(q.deuda)} de deuda, pero el cliente tiene ${COP(q.creditoStored)} a favor (dinero que pagó de más antes y no se había aplicado a un pedido). Total: ${COP(q.deuda)} − ${COP(q.creditoStored)} = <b>${COP(q.saldo)}</b>. Al pulsar el botón, ese dinero se descuenta de los pedidos y todo queda igual en ambos lados.</div><button class="btn-secondary" id="aplicarCreditoBtn" type="button">✅ Aplicar saldo a favor a los pedidos pendientes</button>` : ""}
    <div class="detail-section-title">Pedidos</div>
    ${rows}

    <div class="detail-section-title">Registrar abono general</div>
    <div class="file-note" style="margin-bottom:6px">Se aplica en este orden: <b>1° pedidos en Cúcuta</b>, <b>2° pedidos viajando</b>, <b>3° pedidos por empacar</b>, <b>4° pedidos por comprar</b> (el más antiguo primero en cada grupo). Lo que sobre queda como saldo a favor.</div>
    <div class="guia-input-row">
      <input type="text" inputmode="numeric" id="abonoGeneralInput" placeholder="Monto del abono (COP)" />
      <button class="btn-primary" id="aplicarAbonoGeneral">Aplicar</button>
    </div>
    ${medioSegHTML("abonoGeneralMedio")}
    <p id="accountMsg" class="form-msg"></p>

    <div class="modal-actions" style="margin-top:14px">
      <button class="btn-secondary" id="accountPrintBtn">🧾 Factura general</button>
      ${c.telefono ? `<button class="btn-secondary" id="accountWaBtn">${WA_ICON} Enviar por WhatsApp</button>` : ""}
    </div>`;

  m.classList.remove("hidden");

  const inp = m.querySelector("#abonoGeneralInput");
  if (inp) inp.addEventListener("input", e => { e.target.value = fmtThousands(e.target.value); });
  m.querySelector("#aplicarAbonoGeneral").addEventListener("click", () => aplicarAbonoGeneral(numero));
  const ccb = m.querySelector("#corregirCreditoBtn");
  if (ccb) ccb.addEventListener("click", () => corregirCredito(numero));
  const acb = m.querySelector("#aplicarCreditoBtn");
  if (acb) acb.addEventListener("click", () => aplicarCreditoCuenta(numero));
  m.querySelectorAll("[data-acc-edit]").forEach(b => b.addEventListener("click", () => {
    const [oid, i] = b.dataset.accEdit.split("|");
    editAbono(oid, Number(i), () => setTimeout(() => openClientAccount(numero), 250));
  }));
  m.querySelector("#accountPrintBtn").addEventListener("click", () => printAccountInvoice(numero));
  const wab = m.querySelector("#accountWaBtn");
  if (wab) wab.addEventListener("click", () => whatsappAccountInvoice(numero));
}

// Corrige a mano el saldo a favor guardado de un cliente (solo admin), por si quedó un valor que no es real
async function corregirCredito(numero) {
  const q = cuentaCliente(numero);
  if (!q.cli.id) return;
  const txt = prompt(`Saldo a favor actual: ${COP(q.creditoStored)}\n\nEscribe el valor CORRECTO del saldo a favor (0 si no tiene):`, String(q.creditoStored));
  if (txt === null) return;
  const nuevo = Math.max(0, parseNum(txt) || 0);
  if (nuevo === q.creditoStored) return;
  if (!confirm(`El saldo a favor pasará de ${COP(q.creditoStored)} a ${COP(nuevo)}. ¿Confirmar?`)) return;
  try {
    if (!FIREBASE_READY) { const ci = CLIENTS.findIndex(c => c.id === q.cli.id); if (ci >= 0) CLIENTS[ci].creditoFavor = nuevo; saveLocal(); renderAllLocal(); }
    else await db.collection("clientes").doc(q.cli.id).update({ creditoFavor: nuevo });
    setTimeout(() => openClientAccount(numero), 300);
  } catch (e) { alert("No se pudo corregir: " + e.message); }
}

// Aplica el saldo a favor guardado del cliente a sus pedidos pendientes (mismo orden que el abono general).
// Queda registrado en cada pedido como abono "saldo a favor" (no cuenta como dinero recibido en el arqueo).
async function aplicarCreditoCuenta(numero) {
  const q = cuentaCliente(numero);
  let pool = Number(q.creditoStored) || 0;
  if (pool <= 0) return;
  const pendientes = q.orders.filter(o => saldoDe(o) > 0)
    .sort((a, b) => (prioridadAbono(a) - prioridadAbono(b)) || (tsMillis(a.createdAt) - tsMillis(b.createdAt)));
  const cambios = [];
  for (const o of pendientes) {
    if (pool <= 0) break;
    const pay = Math.min(pool, saldoDe(o));
    if (pay <= 0) continue;
    const abonos = getAbonos(o).slice(); abonos.push({ monto: pay, fecha: Date.now(), tipo: "credito" });
    cambios.push({ id: o.id, abonos, total: abonos.reduce((a, x) => a + (Number(x.monto) || 0), 0) });
    pool -= pay;
  }
  if (!cambios.length) return;
  if (!confirm(`Se aplicarán ${COP((Number(q.creditoStored) || 0) - pool)} del saldo a favor a los pedidos pendientes. ¿Continuar?`)) return;
  try {
    if (!FIREBASE_READY) {
      cambios.forEach(ch => { const i = ORDERS.findIndex(o => o.id === ch.id); if (i >= 0) { ORDERS[i].abonos = ch.abonos; ORDERS[i].abono = ch.total; } });
      if (q.cli.id) { const ci = CLIENTS.findIndex(c => c.id === q.cli.id); if (ci >= 0) CLIENTS[ci].creditoFavor = pool; }
      saveLocal(); renderAllLocal();
    } else {
      const batch = db.batch();
      cambios.forEach(ch => batch.update(db.collection("ordenes").doc(ch.id), {
        abonos: ch.abonos, abono: ch.total, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }));
      if (q.cli.id) batch.update(db.collection("clientes").doc(q.cli.id), { creditoFavor: pool });
      await batch.commit();
    }
    setTimeout(() => openClientAccount(numero), 400);
  } catch (e) { alert("No se pudo aplicar el saldo a favor: " + e.message); }
}

// Reparte un abono general entre los pedidos pendientes; el sobrante → saldo a favor
async function aplicarAbonoGeneral(numero) {
  const monto = parseNum(document.getElementById("abonoGeneralInput").value);
  const msg = document.getElementById("accountMsg"); msg.className = "form-msg";
  if (!monto) { msg.className = "form-msg err"; msg.textContent = "Escribe el monto del abono."; return; }

  const medio = readMedio("abonoGeneralMedio");
  if (!medio) { msg.className = "form-msg err"; msg.textContent = "Elige cómo pagó: Transferencia o Efectivo."; return; }

  // Orden: 1° en Cúcuta, 2° viajando, 3° por empacar, 4° por comprar; dentro de cada grupo, el más antiguo primero
  const work = abonosWork(numero);
  const pool = repartirAbono(numero, work, monto, { primero: null, medio, fecha: Date.now(), gid: "g" + Date.now() + "|gen", tipo: "general" });
  try {
    await guardarTrabajoAbonos(numero, work, pool);
    msg.className = "form-msg ok";
    msg.textContent = pool > 0
      ? `✓ Abono aplicado. Quedan ${COP(pool)} como saldo a favor.`
      : "✓ Abono aplicado a los pedidos pendientes.";
    setTimeout(() => openClientAccount(numero), 400);
  } catch (e) { msg.className = "form-msg err"; msg.textContent = "Error: " + (e.message || e.code); }
}

function printAccountInvoice(numero) {
  const q = cuentaCliente(numero);
  if (!q.orders.length) { alert("Este cliente no tiene pedidos activos."); return; }
  const t = invoiceTicketMulti(q.orders, q.cli);
  printDocsSeparadas([t, t]);
}
function whatsappAccountInvoice(numero) {
  const q = cuentaCliente(numero);
  if (!q.orders.length) { alert("Este cliente no tiene pedidos activos."); return; }
  if (!q.cli.telefono) { alert("Este cliente no tiene teléfono registrado."); return; }
  const url = waLink(q.cli.telefono) + "?text=" + encodeURIComponent(buildInvoiceText(q.orders, q.cli));
  window.open(url, "_blank");
}

/* ============================================================
   USUARIOS (gestión por el administrador)
   ============================================================ */
// Los usuarios se guardan dentro de un doc de "clientes" (que las reglas ya permiten),
// en el campo "usuarios". Así funciona sin tener que tocar las reglas de Firestore.
const USERS_DOC = () => db.collection("clientes").doc("_appconfig");

function startUsuariosListener() {
  USERS_DOC().onSnapshot(doc => {
    const u = (doc.exists && doc.data() && doc.data().usuarios) ? doc.data().usuarios : {};
    if (!u || Object.keys(u).length === 0) {
      // Sin internet la copia local puede venir vacía: no pisar las claves guardadas con las de fábrica
      if (!doc.metadata.fromCache) seedDefaultUsers();
      return;
    }
    USERS = u;
    if (CURRENT.user && USERS[CURRENT.user]) CURRENT.role = USERS[CURRENT.user].role;
    renderUsuarios();
  }, err => console.warn("usuarios:", err.message));  // si falla, se usan los DEFAULT_USERS
}
function seedDefaultUsers() {
  USERS_DOC().set({ usuarios: DEFAULT_USERS }, { merge: true }).catch(() => {});
}

async function saveUser(username, data) {
  if (!FIREBASE_READY) {
    const store = lsGet("armadiusa_users", {}); store[username] = data; lsSet("armadiusa_users", store);
    USERS[username] = data; renderUsuarios(); return;
  }
  await USERS_DOC().set({ usuarios: { [username]: data } }, { merge: true });
}
async function removeUser(username) {
  if (!FIREBASE_READY) {
    const store = lsGet("armadiusa_users", {}); delete store[username]; lsSet("armadiusa_users", store);
    delete USERS[username]; renderUsuarios(); return;
  }
  await USERS_DOC().update({ [`usuarios.${username}`]: firebase.firestore.FieldValue.delete() });
}

function renderUsuarios() {
  const wrap = document.getElementById("usuariosWrap");
  if (!wrap) return;
  const rows = Object.keys(USERS).sort().map(u => {
    const d = USERS[u];
    return `<tr>
      <td><strong>${escapeHtml(u)}</strong></td>
      <td>${escapeHtml(d.nombre || "")}</td>
      <td>${ROLE_LABELS[d.role] || d.role}</td>
      <td>
        <div class="user-actions">
          <input class="mini-input" type="text" data-passfor="${escapeHtml(u)}" placeholder="Nueva clave" autocomplete="off" />
          <button class="mini-btn" data-clave="${escapeHtml(u)}">Guardar</button>
          ${u === CURRENT.user ? "" : `<button class="mini-btn del" data-deluser="${escapeHtml(u)}">Eliminar</button>`}
        </div>
      </td>
    </tr>`;
  }).join("");

  wrap.innerHTML = `
    <div class="form-card" style="max-width:680px;margin:0 auto 20px">
      <h2>Usuarios</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
    <div class="form-card" style="max-width:680px;margin:0 auto">
      <h2>Crear nuevo usuario</h2>
      <div class="grid-2">
        <label>Usuario (para ingresar) <input id="nuUser" autocomplete="off" placeholder="ej: vendedora" /></label>
        <label>Nombre <input id="nuNombre" placeholder="Nombre de la persona" /></label>
      </div>
      <div class="grid-2">
        <label>Clave <input id="nuPass" autocomplete="off" /></label>
        <label>Rol
          <select id="nuRole">
            <option value="colombia">Colaborador Colombia (solo envíos)</option>
            <option value="admin">Administrador (ve todo)</option>
          </select>
        </label>
      </div>
      <div class="form-actions"><button class="btn-primary" id="crearUserBtn">Crear usuario</button></div>
      <p id="usuariosMsg" class="form-msg"></p>
    </div>`;

  wrap.querySelectorAll("[data-clave]").forEach(b => b.addEventListener("click", () => cambiarClave(b.dataset.clave)));
  wrap.querySelectorAll("[data-deluser]").forEach(b => b.addEventListener("click", () => eliminarUsuario(b.dataset.deluser)));
  document.getElementById("crearUserBtn").addEventListener("click", crearUsuario);
}

async function crearUsuario() {
  const u = document.getElementById("nuUser").value.trim().toLowerCase();
  const nombre = document.getElementById("nuNombre").value.trim();
  const pass = document.getElementById("nuPass").value.trim();
  const role = document.getElementById("nuRole").value;
  const msg = document.getElementById("usuariosMsg"); msg.className = "form-msg";
  if (!u || !pass) { msg.className = "form-msg err"; msg.textContent = "Escribe usuario y clave."; return; }
  if (!/^[a-z0-9_.-]+$/.test(u)) { msg.className = "form-msg err"; msg.textContent = "El usuario solo puede tener letras, números, . _ -"; return; }
  if (USERS[u]) { msg.className = "form-msg err"; msg.textContent = "Ese usuario ya existe."; return; }
  try {
    await saveUser(u, { pass, role, nombre: nombre || u });
    msg.className = "form-msg ok"; msg.textContent = "✓ Usuario creado.";
    document.getElementById("nuUser").value = "";
    document.getElementById("nuNombre").value = "";
    document.getElementById("nuPass").value = "";
  } catch (e) { msg.className = "form-msg err"; msg.textContent = "Error: " + e.message; }
}

async function cambiarClave(u) {
  const inp = document.querySelector(`.mini-input[data-passfor="${u}"]`);
  const val = inp ? inp.value.trim() : "";
  if (!val) { alert("Escribe la nueva clave en la casilla antes de guardar."); return; }
  try {
    await saveUser(u, { ...(USERS[u] || {}), pass: val });
    if (inp) inp.value = "";
    alert("✓ Clave actualizada para " + u + ".");
  } catch (e) {
    alert("No se pudo cambiar la clave: " + (e.message || e.code));
  }
}

async function eliminarUsuario(u) {
  if (u === CURRENT.user) { alert("No puedes eliminar tu propio usuario."); return; }
  const admins = Object.values(USERS).filter(x => x.role === "admin").length;
  if (USERS[u] && USERS[u].role === "admin" && admins <= 1) { alert("Debe quedar al menos un administrador."); return; }
  if (!confirm(`¿Eliminar el usuario "${u}"?`)) return;
  try { await removeUser(u); } catch (e) { alert("No se pudo eliminar: " + e.message); }
}

/* ============================================================
   HISTORIAL (entregados de días anteriores)
   ============================================================ */
const HIST_PAGINA = 100;      // pedidos entregados que se dibujan de una vez
let histMax = HIST_PAGINA;
function setupHistorial() {
  let espera = null;
  document.getElementById("searchHistorial").addEventListener("input", () => {
    clearTimeout(espera);     // espera a que termine de escribir
    espera = setTimeout(() => { histMax = HIST_PAGINA; renderHistorial(); }, 200);
  });
}
function histTablaHTML(items, conEstado) {
  return `<div class="table-wrap">
    <table>
      <thead><tr><th>N°</th><th>Cliente</th><th>Producto</th>${conEstado ? "<th>Estado</th>" : ""}<th>Ciudad</th><th>Guía</th><th>Valor</th><th>Saldo</th></tr></thead>
      <tbody>
        ${items.map(o => {
          const c = o.cliente || {}; const saldo = saldoDe(o);
          return `<tr class="hist-row" data-id="${o.id}">
            <td>#${c.numero ?? "—"}</td>
            <td>${escapeHtml(c.nombre || "")}</td>
            <td>${escapeHtml(o.productName)}</td>
            ${conEstado ? `<td><span class="status-pill st-${o.status}">${statusLabel(o.status)}</span></td>` : ""}
            <td>${escapeHtml(c.ciudad || "")}</td>
            <td>${escapeHtml(o.guia || (o.tipoEnvio === "domicilio" ? "Domicilio" : ""))}</td>
            <td>${COP(o.valor)}</td>
            <td>${saldo > 0 ? COP(saldo) : "Pagado ✓"}</td>
          </tr>`; }).join("")}
      </tbody>
    </table>
  </div>`;
}
function renderHistorial() {
  const wrap = document.getElementById("historialWrap");
  if (!wrap) return;
  const q = document.getElementById("searchHistorial").value.toLowerCase().trim();
  const list = ORDERS.filter(o => isArchived(o) && orderMatches(o, q));
  // Al buscar, también aparecen los pedidos que siguen en el tablero, para poder ver su recorrido
  const activos = q ? ORDERS.filter(o => !isArchived(o) && orderMatches(o, q)) : [];

  if (!list.length && !activos.length) {
    wrap.innerHTML = `<div class="empty-box">${q ? "Ningún pedido coincide con la búsqueda." : "Aún no hay pedidos en el historial."}</div>`;
    return;
  }

  let html = "";
  if (activos.length) html += `
    <div class="hist-day">
      <div class="hist-day-head">
        <span>En el tablero</span>
        <span class="hist-count">${activos.length} pedido(s)${activos.length > histMax ? ` · se muestran ${histMax}` : ""}</span>
      </div>
      ${histTablaHTML(activos.slice(0, histMax), true)}
    </div>`;

  // Agrupar por día de entrega (hora local)
  const groups = {};
  list.forEach(o => {
    const key = ymd(o.historial.entregado);
    (groups[key] = groups[key] || []).push(o);
  });
  let n = 0;
  for (const day of Object.keys(groups).sort().reverse()) {
    if (n >= histMax) break;      // siempre días completos, para que el total del día sea correcto
    const items = groups[day];
    n += items.length;
    html += `
      <div class="hist-day">
        <div class="hist-day-head">
          <span>${fmtDay(items[0].historial.entregado)}</span>
          <span class="hist-count">${items.length} pedido(s) · ${COP(items.reduce((s, o) => s + (o.valor || 0), 0))}</span>
        </div>
        ${histTablaHTML(items, false)}
      </div>`;
  }
  if (n < list.length || activos.length > histMax)
    html += `<button class="btn-secondary" id="histMasBtn" type="button">Ver más (${n} de ${list.length} entregados)</button>`;
  wrap.innerHTML = html;

  wrap.querySelectorAll(".hist-row").forEach(r =>
    r.addEventListener("click", () => openOrderModal(r.dataset.id)));
  const mas = document.getElementById("histMasBtn");
  if (mas) mas.addEventListener("click", () => { histMax += HIST_PAGINA; renderHistorial(); });
}

/* ============================================================
   HISTORIAL — pestañas: Entregados · Cajas recibidas (30 días) · Compras por fecha
   ============================================================ */
let histTab = "entregados";
function setupHistorialTabs() {
  document.querySelectorAll(".hist-tab").forEach(t => t.addEventListener("click", () => {
    histTab = t.dataset.htab;
    renderHistorialTabs();
  }));
  document.getElementById("searchCajas").addEventListener("input", renderCajasRecibidas);
  const d = document.getElementById("comprasDesde");
  const h = document.getElementById("comprasHasta");
  d.addEventListener("change", renderComprasPorFecha);
  h.addEventListener("change", renderComprasPorFecha);
  document.getElementById("comprasHoy").addEventListener("click", () => { d.value = h.value = ymd(Date.now()); renderComprasPorFecha(); });
  document.getElementById("comprasExport").addEventListener("click", exportComprasPorFecha);
  document.getElementById("comprasAyer").addEventListener("click", () => { d.value = h.value = ymd(Date.now() - 86400000); renderComprasPorFecha(); });
}
function renderHistorialTabs() {
  document.querySelectorAll(".hist-tab").forEach(t => t.classList.toggle("active", t.dataset.htab === histTab));
  ["entregados", "cajas", "compras"].forEach(k =>
    document.getElementById("htab-" + k).classList.toggle("hidden", k !== histTab));
  if (histTab === "entregados") renderHistorial();
  if (histTab === "cajas") renderCajasRecibidas();
  if (histTab === "compras") {
    const d = document.getElementById("comprasDesde");
    const h = document.getElementById("comprasHasta");
    if (!d.value) d.value = ymd(Date.now());
    if (!h.value) h.value = ymd(Date.now());
    renderComprasPorFecha();
  }
}

// ¿El pedido ya llegó a Colombia (Recibido Col o más adelante)?
const llegoAColombia = o => statusIndex(o.status) >= statusIndex("recibido_col");
const DIAS_CAJA_HISTORIAL = 30;

// Cajas recibidas en los últimos 30 días, con todos sus productos y dónde está cada uno hoy
function renderCajasRecibidas() {
  const wrap = document.getElementById("cajasWrap");
  if (!wrap) return;
  const q = document.getElementById("searchCajas").value.toLowerCase().trim();
  const limite = Date.now() - DIAS_CAJA_HISTORIAL * 86400000;

  // Agrupa por caja (guía + fecha de armado, para no mezclar dos cajas con el mismo nombre)
  const cajas = {};
  ORDERS.filter(o => o.guiaUsa).forEach(o => {
    const dia = o.fechaCaja ? ymd(o.fechaCaja) : "s/f";
    const key = o.guiaUsa + "|" + dia;
    (cajas[key] = cajas[key] || { guia: o.guiaUsa, fecha: o.fechaCaja || (o.historial && o.historial.enviado), items: [] }).items.push(o);
  });

  let lista = Object.values(cajas).map(c => {
    const recibidos = c.items.filter(llegoAColombia).map(o => tsMillis(o.historial && o.historial.recibido_col)).filter(Boolean);
    c.recibidaTs = recibidos.length ? Math.min(...recibidos) : 0;
    return c;
  }).filter(c => c.recibidaTs && (q || c.recibidaTs >= limite));   // al buscar, también las más antiguas

  if (q) lista = lista.filter(c =>
    (c.guia + " " + c.items.map(o => [o.productName, (o.cliente || {}).nombre].join(" ")).join(" ")).toLowerCase().includes(q));
  lista.sort((a, b) => b.recibidaTs - a.recibidaTs);

  if (!lista.length) {
    wrap.innerHTML = `<div class="empty-box">${q ? "Ninguna caja recibida coincide con la búsqueda." : `No hay cajas recibidas en los últimos ${DIAS_CAJA_HISTORIAL} días.`}</div>`;
    return;
  }
  wrap.innerHTML = lista.map((c, ci) => {
    return `
    <div class="caja-hist">
      <div class="caja-hist-head" data-ci="${ci}">
        <span class="box-caret">▸</span>
        <span class="caja-hist-name">📦 ${c.fecha ? fmtDayShort(c.fecha) + " · " : ""}${escapeHtml(c.guia)}
          <small>Recibida en Colombia el ${fmtDateDMY(c.recibidaTs)}</small></span>
        <span class="box-count">${c.items.length}</span>
      </div>
      <div class="caja-hist-items hidden">
        ${c.items.map(o => `
          <div class="caja-hist-item">
            <div class="info"><div class="pname">${escapeHtml(o.productName)}</div>
              <div class="cname">#${(o.cliente || {}).numero ?? "—"} · ${escapeHtml((o.cliente || {}).nombre || "")}</div></div>
            <span class="status-pill st-${o.status}">${statusLabel(o.status)}</span>
            <button class="eye-btn" data-eye="${o.id}" title="Ver dónde está este producto">👁</button>
          </div>`).join("")}
      </div>
    </div>`;
  }).join("");

  wrap.querySelectorAll(".caja-hist-head").forEach(h => h.addEventListener("click", () => {
    const body = h.nextElementSibling; const open = body.classList.toggle("hidden") === false;
    h.querySelector(".box-caret").textContent = open ? "▾" : "▸";
  }));
  wrap.querySelectorAll("[data-eye]").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); openOrderModal(b.dataset.eye); }));
}

// Productos comprados en un rango de fechas (Desde - Hasta)
// Compras dentro del rango Desde/Hasta elegido (ordenadas por fecha de compra)
function comprasEnRango() {
  let desde = document.getElementById("comprasDesde").value;
  let hasta = document.getElementById("comprasHasta").value;
  if (!desde && !hasta) return { desde: "", hasta: "", lista: [] };
  if (!desde) desde = hasta;
  if (!hasta) hasta = desde;
  if (desde > hasta) { const t = desde; desde = hasta; hasta = t; }
  const lista = ORDERS.filter(o => compraTs(o) && ymd(compraTs(o)) >= desde && ymd(compraTs(o)) <= hasta)
    .sort((a, b) => compraTs(a) - compraTs(b));
  return { desde, hasta, lista };
}
// Excel de las compras del rango: producto, precio, fecha de compra y si el cliente debe o no
function exportComprasPorFecha() {
  const { desde, hasta, lista } = comprasEnRango();
  if (!lista.length) { alert("No hay compras en el rango elegido para exportar."); return; }
  const isAdmin = CURRENT.role === "admin";
  const rows = lista.map(o => {
    const c = o.cliente || {}; const s = Math.max(0, saldoDe(o));
    const r = {
      "Fecha de compra": fmtDateDMY(compraTs(o)),
      "N° cliente": c.numero ?? "", Cliente: c.nombre || "",
      Producto: o.productName, Tienda: o.tienda || "",
      Tipo: o.tipoCompra === "online" ? "Online" : o.tipoCompra === "directa" ? "Directa" : "Tienda",
      "Precio (COP)": o.valor || 0, Abonado: abonoTotal(o),
      "¿Debe?": s > 0 ? "Sí" : "No", "Saldo que debe": s,
      "Estado hoy": statusLabel(o.status),
    };
    if (isAdmin) r["Costo USD"] = o.costoUsd || 0;
    return r;
  });
  downloadXlsx(rows, "Compras", `compras_${desde}_a_${hasta}`);
}

function renderComprasPorFecha() {
  const wrap = document.getElementById("comprasWrap");
  let desde = document.getElementById("comprasDesde").value;
  let hasta = document.getElementById("comprasHasta").value;
  if (!wrap) return;
  if (!desde && !hasta) { wrap.innerHTML = `<div class="empty-box">Elige una fecha de inicio y una fecha de fin.</div>`; return; }
  if (!desde) desde = hasta;
  if (!hasta) hasta = desde;
  if (desde > hasta) { const t = desde; desde = hasta; hasta = t; } // por si las ponen al revés
  const fmtF = x => x.split("-").reverse().join("/");
  const rango = desde === hasta ? fmtF(desde) : fmtF(desde) + " al " + fmtF(hasta);
  const lista = ORDERS.filter(o => compraTs(o) && ymd(compraTs(o)) >= desde && ymd(compraTs(o)) <= hasta)
    .sort((a, b) => compraTs(a) - compraTs(b));
  const isAdmin = CURRENT.role === "admin";
  if (!lista.length) { wrap.innerHTML = `<div class="empty-box">No se registraron compras del ${rango}.</div>`; return; }
  const totalUsd = lista.reduce((a, o) => a + (Number(o.costoUsd) || 0), 0);
  // Agrupar por día de compra (el más reciente primero)
  const grupos = {};
  lista.forEach(o => { const k = ymd(compraTs(o)); (grupos[k] = grupos[k] || []).push(o); });
  const dias = Object.keys(grupos).sort().reverse();
  const resumen = dias.length > 1 ? `<p class="section-note">${rango}: <strong>${lista.length}</strong> producto(s) comprados${isAdmin ? " · " + USD(totalUsd) : ""}</p>` : "";
  wrap.innerHTML = resumen + dias.map(dia => {
    const items = grupos[dia];
    const diaUsd = items.reduce((a, o) => a + (Number(o.costoUsd) || 0), 0);
    return `
    <div class="hist-day">
      <div class="hist-day-head">
        <span>${fmtDay(compraTs(items[0]))}</span>
        <span class="hist-count">${items.length} producto(s) comprados${isAdmin ? " · " + USD(diaUsd) : ""}</span>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>N°</th><th>Cliente</th><th>Producto</th><th>Tienda</th><th>Tipo</th><th>Estado hoy</th>${isAdmin ? "<th>Costo USD</th>" : ""}</tr></thead>
        <tbody>${items.map(o => { const c = o.cliente || {}; return `
          <tr class="hist-row" data-id="${o.id}">
            <td>#${c.numero ?? "—"}</td><td>${escapeHtml(c.nombre || "")}</td><td>${escapeHtml(o.productName)}</td>
            <td>${escapeHtml(o.tienda || "")}</td>
            <td>${o.tipoCompra === "online" ? "Online" : o.tipoCompra === "directa" ? "Directa" : "Tienda"}</td>
            <td>${statusLabel(o.status)}</td>
            ${isAdmin ? `<td>${o.costoUsd ? USD(o.costoUsd) : "—"}</td>` : ""}
          </tr>`; }).join("")}</tbody>
      </table></div>
    </div>`;
  }).join("");
  wrap.querySelectorAll(".hist-row").forEach(r => r.addEventListener("click", () => openOrderModal(r.dataset.id)));
}

/* ============================================================
   ARQUEO DIARIO (solo admin)
   Por cada día: productos ENTREGADOS ese día + dinero que debe haber
   (abonos recibidos ese día, separados en efectivo / transferencia).
   No guarda nada aparte: se arma con las fechas de entrega y de cada abono,
   así cada día queda consultable mientras existan los pedidos.
   ============================================================ */
let arqDay = null;
const diaCorto = s => s.split("-").reverse().join("/");

// Dinero recibido en un día: abonos con fecha de ese día (el saldo a favor aplicado NO cuenta como dinero nuevo)
function abonosDelDia(day) {
  const out = [];
  ORDERS.forEach(o => getAbonos(o).forEach(a => {
    if (a.tipo === "credito") return;
    if (a.fecha && ymd(a.fecha) === day) out.push({ o, a });
    if (a.fecha && ymd(a.fecha) === day && Number(a.credito) > 0) out.push({ o, a: { monto: a.credito, fecha: a.fecha, medio: a.medio, extra: true } });
  }));
  return out;
}
const entregadosDelDia = day => ORDERS.filter(o => o.status === "entregado" && o.historial && o.historial.entregado && ymd(o.historial.entregado) === day);
function totalesMedio(lista) {
  const t = { efectivo: 0, transferencia: 0, sin: 0 };
  lista.forEach(({ a }) => { const m = a.medio === "efectivo" || a.medio === "transferencia" ? a.medio : "sin"; t[m] += Number(a.monto) || 0; });
  return t;
}

/* ---------- Gastos de caja del día (los digita quien cuadra la caja) ----------
   Se guardan en un documento por día: clientes/_gastos_AAAA-MM-DD  { items:[{id,concepto,monto,por,ts}] }
   (mismo patrón que las fotos "_foto_": no aparece en la lista de clientes). */
const GASTOS = {};
let gastosUnsub = null, gastosDia = null;
function watchGastos(day) {
  if (gastosDia === day) return;
  gastosDia = day;
  if (gastosUnsub) { gastosUnsub(); gastosUnsub = null; }
  if (!FIREBASE_READY) { GASTOS[day] = (lsGet("armadiusa_gastos", {})[day]) || []; return; }
  gastosUnsub = db.collection("clientes").doc("_gastos_" + day).onSnapshot(d => {
    GASTOS[day] = d.exists ? (d.data().items || []) : [];
    if (currentView === "arqueo" && arqDay === day) renderArqueo();
  }, () => {});
}
async function saveGastos(day, items) {
  GASTOS[day] = items;
  if (!FIREBASE_READY) { const all = lsGet("armadiusa_gastos", {}); all[day] = items; lsSet("armadiusa_gastos", all); renderArqueo(); return; }
  try { await db.collection("clientes").doc("_gastos_" + day).set({ items }); }
  catch (e) { alert("No se pudo guardar el gasto: " + e.message); }
}
function addGasto() {
  const c = document.getElementById("gastoConcepto").value.trim();
  const m = parseNum(document.getElementById("gastoMonto").value);
  if (!c || !(m > 0)) { alert("Escribe el concepto y el valor del gasto."); return; }
  saveGastos(arqDay, [...(GASTOS[arqDay] || []), { id: "g" + Date.now(), concepto: c, monto: m, por: CURRENT.user || CURRENT.role, ts: Date.now() }]);
}
function delGasto(id) {
  if (!confirm("¿Eliminar este gasto?")) return;
  saveGastos(arqDay, (GASTOS[arqDay] || []).filter(g => g.id !== id));
}

function setupArqueo() {
  const f = document.getElementById("arqDay");
  f.addEventListener("change", () => { arqDay = f.value || ymd(Date.now()); renderArqueo(); });
  document.getElementById("arqHoy").addEventListener("click", () => { arqDay = ymd(Date.now()); renderArqueo(); });
  document.getElementById("arqAyer").addEventListener("click", () => { arqDay = ymd(Date.now() - 86400000); renderArqueo(); });
  document.getElementById("arqPrint").addEventListener("click", () => window.print());
}

function renderArqueo() {
  const wrap = document.getElementById("arqDayWrap");
  if (!wrap) return;
  if (!arqDay) arqDay = ymd(Date.now());
  document.getElementById("arqDay").value = arqDay;
  watchGastos(arqDay);
  const esAdmin = CURRENT.role === "admin";
  const gastos = GASTOS[arqDay] || [];
  const totGastos = gastos.reduce((s, g) => s + (Number(g.monto) || 0), 0);
  const hdr = document.getElementById("arqPrintHdr");
  if (hdr) hdr.innerHTML = `<h2>ARMADIUSA · Arqueo de caja</h2><p>Fecha: <strong>${diaCorto(arqDay)}</strong> · Responsable: ${escapeHtml((USERS[CURRENT.user] && USERS[CURRENT.user].nombre) || CURRENT.user || "")}</p>`;

  const abonos = abonosDelDia(arqDay).sort((x, y) => tsMillis(x.a.fecha) - tsMillis(y.a.fecha));
  const tot = totalesMedio(abonos);
  const entregados = entregadosDelDia(arqDay);
  const totalDinero = tot.efectivo + tot.transferencia + tot.sin;
  const usd = entregados.reduce((s, o) => s + (Number(o.costoUsd) || 0), 0);
  const valorEnt = entregados.reduce((s, o) => s + (o.valor || 0), 0);

  document.getElementById("arqStats").innerHTML = `
    <div class="stat money"><div class="num">${COP(tot.efectivo)}</div><div class="lbl">💵 Debe haber en efectivo</div></div>
    <div class="stat money"><div class="num">${COP(tot.transferencia)}</div><div class="lbl">🏦 Debe haber por transferencia</div></div>
    <div class="stat money"><div class="num">${COP(totalDinero)}</div><div class="lbl">Total recibido${tot.sin ? " (incluye " + COP(tot.sin) + " sin medio)" : ""}</div></div>
    <div class="stat money"><div class="num">${COP(totGastos)}</div><div class="lbl">🧾 Gastos del día</div></div>
    <div class="stat money"><div class="num">${COP(tot.efectivo - totGastos)}</div><div class="lbl">💰 Efectivo que debe quedar en caja</div></div>
    <div class="stat"><div class="num">${entregados.length}</div><div class="lbl">Productos entregados · ${COP(valorEnt)}</div></div>`;

  const entHTML = entregados.length ? `
    <table>
      <thead><tr><th>Cliente</th><th>Producto</th><th>Valor</th><th>Abonado</th><th>Saldo</th>${esAdmin ? "<th>Costo (USD)</th>" : ""}</tr></thead>
      <tbody>${entregados.map(o => { const c = o.cliente || {}, s = saldoDe(o); return `
        <tr class="hist-row" data-id="${o.id}">
          <td>#${c.numero ?? "—"} ${escapeHtml(c.nombre || "")}</td><td>${escapeHtml(o.productName)}</td>
          <td>${COP(o.valor)}</td><td>${COP(abonoTotal(o))}</td>
          <td>${s > 0 ? COP(s) : "Pagado ✓"}</td>
          ${esAdmin ? `<td>${Number(o.costoUsd) > 0 ? USD(o.costoUsd) : "—"}</td>` : ""}</tr>`; }).join("")}
        <tr class="arq-total"><td colspan="2">Total entregado</td><td>${COP(valorEnt)}</td><td></td><td></td>${esAdmin ? `<td>${usd ? USD(Math.round(usd * 100) / 100) : "—"}</td>` : ""}</tr>
      </tbody></table>` : `<div class="empty-box">Ningún producto se entregó el ${diaCorto(arqDay)}.</div>`;

  const abHTML = abonos.length ? `
    <table>
      <thead><tr><th>Hora</th><th>Cliente</th><th>Producto</th><th>Medio</th><th>Monto</th></tr></thead>
      <tbody>${abonos.map(({ o, a }) => { const c = o.cliente || {}; return `
        <tr class="hist-row" data-id="${o.id}">
          <td>${new Date(tsMillis(a.fecha)).toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" })}</td>
          <td>#${c.numero ?? "—"} ${escapeHtml(c.nombre || "")}</td><td>${a.extra ? "Saldo a favor (sobrante)" : escapeHtml(o.productName)}</td>
          <td>${medioLabel(a.medio)}</td><td>${COP(a.monto)}</td></tr>`; }).join("")}
      </tbody></table>` : `<div class="empty-box">No se registraron abonos el ${diaCorto(arqDay)}.</div>`;

  // Registro de los últimos 30 días con movimiento
  const dias = {};
  const limite = ymd(Date.now() - 29 * 86400000);
  ORDERS.forEach(o => {
    if (o.status === "entregado" && o.historial && o.historial.entregado) { const d = ymd(o.historial.entregado); if (d >= limite) (dias[d] = dias[d] || { ent: 0, ef: 0, tr: 0, sin: 0 }).ent++; }
    getAbonos(o).forEach(a => {
      if (a.tipo === "credito" || !a.fecha) return;
      const d = ymd(a.fecha); if (d < limite) return;
      const x = dias[d] = dias[d] || { ent: 0, ef: 0, tr: 0, sin: 0 };
      if (a.medio === "efectivo") x.ef += Number(a.monto) || 0; else if (a.medio === "transferencia") x.tr += Number(a.monto) || 0; else x.sin += Number(a.monto) || 0;
    });
  });
  const regHTML = Object.keys(dias).sort().reverse().map(d => { const x = dias[d]; return `
    <tr class="arq-dia ${d === arqDay ? "sel" : ""}" data-day="${d}">
      <td>${diaCorto(d)}</td><td>${x.ent}</td><td>${COP(x.ef)}</td><td>${COP(x.tr)}</td><td>${COP(x.ef + x.tr + x.sin)}</td></tr>`; }).join("");

  wrap.innerHTML = `
    <div class="detail-section-title">Dinero recibido el ${diaCorto(arqDay)}</div>
    <div class="table-wrap">${abHTML}</div>
    <div class="detail-section-title" style="margin-top:22px">Productos entregados el ${diaCorto(arqDay)}</div>
    <div class="table-wrap">${entHTML}</div>
    <div class="detail-section-title" style="margin-top:22px">Gastos del día (salen del efectivo)</div>
    <div class="table-wrap">${gastos.length ? `<table>
      <thead><tr><th>Concepto</th><th>Valor</th><th class="no-print"></th></tr></thead>
      <tbody>${gastos.map(g => `<tr><td>${escapeHtml(g.concepto)}</td><td>${COP(g.monto)}</td><td class="no-print"><button class="mini-btn del" data-delgasto="${g.id}">Quitar</button></td></tr>`).join("")}
        <tr class="arq-total"><td>Total gastos</td><td>${COP(totGastos)}</td><td class="no-print"></td></tr></tbody></table>` : `<div class="empty-box">Sin gastos registrados este día.</div>`}</div>
    <div class="guia-input-row no-print" style="margin-top:10px">
      <input type="text" id="gastoConcepto" placeholder="Concepto (domicilio, papelería, bolsas…)" />
      <input type="text" inputmode="numeric" id="gastoMonto" placeholder="Valor (COP)" style="max-width:160px" />
      <button class="btn-primary" id="gastoAddBtn" type="button">Agregar gasto</button>
    </div>
    <div class="arq-cuadre">
      <div><span>Efectivo recibido</span><strong>${COP(tot.efectivo)}</strong></div>
      <div><span>− Gastos</span><strong>${COP(totGastos)}</strong></div>
      <div class="tot"><span>= Efectivo que debe quedar en caja</span><strong>${COP(tot.efectivo - totGastos)}</strong></div>
      <div><span>Transferencias recibidas</span><strong>${COP(tot.transferencia)}</strong></div>
      <div class="print-only firma"><span>Efectivo contado: ____________________</span><span>Firma: ____________________</span></div>
    </div>
    ${esAdmin ? `<div class="detail-section-title no-print" style="margin-top:22px">Registro de arqueos (últimos 30 días)</div>
    ${regHTML ? `<div class="table-wrap"><table>
      <thead><tr><th>Día</th><th>Entregados</th><th>Efectivo</th><th>Transferencia</th><th>Total</th></tr></thead>
      <tbody>${regHTML}</tbody></table></div><p class="section-note">Toca un día para ver su detalle.</p>` : `<div class="empty-box">Aún no hay movimientos.</div>`}` : ""}`;

  wrap.querySelectorAll(".hist-row").forEach(r => r.addEventListener("click", () => openOrderModal(r.dataset.id)));
  wrap.querySelectorAll(".arq-dia").forEach(r => r.addEventListener("click", () => { arqDay = r.dataset.day; renderArqueo(); window.scrollTo(0, 0); }));
  const gm = document.getElementById("gastoMonto");
  gm.addEventListener("input", e => { e.target.value = fmtThousands(e.target.value); });
  document.getElementById("gastoAddBtn").addEventListener("click", addGasto);
  wrap.querySelectorAll("[data-delgasto]").forEach(b => b.addEventListener("click", () => delGasto(b.dataset.delgasto)));
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function setupDashboard() {
  ["dashFrom", "dashTo"].forEach(id =>
    document.getElementById(id).addEventListener("change", renderDashboard));
  document.getElementById("dashClearBtn").addEventListener("click", () => {
    document.getElementById("dashFrom").value = "";
    document.getElementById("dashTo").value = "";
    renderDashboard();
  });
}

function dashInRange(o) {
  const from = document.getElementById("dashFrom").value;
  const to = document.getElementById("dashTo").value;
  const m = tsMillis(o.createdAt);
  if (from && m < new Date(from + "T00:00:00").getTime()) return false;
  if (to && m > new Date(to + "T23:59:59").getTime()) return false;
  return true;
}

function renderDashboard() {
  const statsEl = document.getElementById("dashStats");
  const breakEl = document.getElementById("dashBreakdown");
  if (!statsEl) return;

  const orders = ORDERS.filter(dashInRange);
  const facturado = orders.reduce((a, o) => a + (o.valor || 0), 0);
  const recaudado = orders.reduce((a, o) => a + abonoTotal(o), 0);
  const activos = orders.filter(o => o.status !== "entregado");
  const enProceso = activos.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  const entregados = orders.filter(o => o.status === "entregado");
  const valorEntregado = entregados.reduce((a, o) => a + (o.valor || 0), 0);
  const porCobrarTotal = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  const invertidoUsd = orders.reduce((a, o) => a + (Number(o.costoUsd) || 0), 0);

  statsEl.innerHTML = `
    <div class="stat money"><div class="num">${COP(recaudado)}</div><div class="lbl">Dinero recaudado</div></div>
    <div class="stat money"><div class="num">${COP(enProceso)}</div><div class="lbl">Dinero en proceso (saldo activos)</div></div>
    <div class="stat money"><div class="num">${COP(porCobrarTotal)}</div><div class="lbl">Total por cobrar</div></div>
    <div class="stat money"><div class="num">${COP(facturado)}</div><div class="lbl">Total facturado</div></div>
    <div class="stat money"><div class="num">${USD(invertidoUsd)}</div><div class="lbl">Invertido en productos (USD)</div></div>
    <div class="stat"><div class="num">${orders.length}</div><div class="lbl">Pedidos (en el rango)</div></div>
    <div class="stat"><div class="num">${entregados.length}</div><div class="lbl">Entregados exitosamente</div></div>
    <div class="stat money"><div class="num">${COP(valorEntregado)}</div><div class="lbl">Valor de entregados</div></div>`;

  const perStatus = STATUSES.map(s => {
    const list = orders.filter(o => o.status === s.key);
    const monto = list.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
    return { s, n: list.length, monto };
  });

  breakEl.innerHTML = `
    <div class="detail-section-title" style="margin-top:24px">Pedidos por proceso</div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Proceso</th><th>Pedidos</th><th>Saldo por cobrar</th></tr></thead>
        <tbody>
          ${perStatus.map(r => `<tr>
            <td><span class="dot" style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${r.s.color};margin-right:8px"></span>${r.s.label}</td>
            <td>${r.n}</td>
            <td>${COP(r.monto)}</td>
          </tr>`).join("")}
        </tbody>
      </table>
    </div>
    <p class="section-note">“Dinero recaudado” = suma de todos los abonos recibidos. Para ver utilidad neta habría que registrar el costo de compra en cada pedido.</p>`;
}

/* ============================================================
   EXPORTAR A EXCEL (SheetJS)
   ============================================================ */
function exportClients() {
  const lista = clientesFiltrados();   // respeta búsqueda y filtro por fecha de compra
  if (!lista.length) { alert("No hay clientes para exportar."); return; }
  const rows = lista.map(c => ({
    "N° cliente": c.numero, Nombre: c.nombre, Cédula: c.cedula || "", Teléfono: c.telefono, "Red social": c.red || "",
    "Última compra": (() => { const u = comprasDeCliente(c.numero)[0]; return u ? fmtDateDMY(u) : ""; })(),
    Dirección: c.direccion, Barrio: c.barrio, "Punto de referencia": c.referencia || "",
    Ciudad: c.ciudad, Departamento: c.departamento || c.municipio || "",
  }));
  downloadXlsx(rows, "Clientes", `clientes_${hoy()}`);
}

function orderRows(list) {
  return list.map(o => {
    const c = o.cliente || {}; const saldo = saldoDe(o);
    return {
      "N° cliente": c.numero, Producto: o.productName, Tienda: o.tienda || "", Estado: statusLabel(o.status),
      "Tipo compra": o.tipoCompra === "online" ? "Online" : "Tienda",
      Valor: o.valor || 0, "Costo USD": o.costoUsd || 0, Abonado: abonoTotal(o), Saldo: Math.max(0, saldo),
      "Guía EE.UU.": o.guiaUsa || "",
      "Tipo envío": o.tipoEnvio === "domicilio" ? "Domicilio" : (o.tipoEnvio ? "Interrapidísimo" : ""),
      "Guía Colombia": o.guia || "", Cliente: c.nombre, Cédula: c.cedula || "", Teléfono: c.telefono, "Red social": c.red || "",
      Dirección: c.direccion, Barrio: c.barrio, Referencia: c.referencia || "",
      Ciudad: c.ciudad, Departamento: c.departamento || c.municipio || "",
      Creada: fmtDate(o.createdAt), Entregada: o.historial && o.historial.entregado ? fmtDate(o.historial.entregado) : "",
    };
  });
}
function exportOrders() {
  if (!ORDERS.length) { alert("No hay órdenes para exportar."); return; }
  downloadXlsx(orderRows(ORDERS.filter(o => !isArchived(o))), "Órdenes", `ordenes_${hoy()}`);
}
function exportHistorial() {
  const list = ORDERS.filter(isArchived);
  if (!list.length) { alert("No hay historial para exportar."); return; }
  downloadXlsx(orderRows(list), "Historial", `historial_${hoy()}`);
}
// Carga la librería de Excel SOLO cuando se necesita (aligera la carga inicial)
let xlsxLoading = null;
function ensureXlsx() {
  if (window.XLSX) return Promise.resolve();
  if (xlsxLoading) return xlsxLoading;
  xlsxLoading = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload = res; s.onerror = () => rej(new Error("No se pudo cargar la librería de Excel."));
    document.head.appendChild(s);
  });
  return xlsxLoading;
}
async function downloadXlsx(rows, sheet, name) {
  try { await ensureXlsx(); } catch (e) { alert(e.message); return; }
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  XLSX.writeFile(wb, name + ".xlsx");
}
const hoy = () => new Date().toISOString().slice(0, 10);

/* ============================================================
   FACTURA TÉRMICA 80 mm (impresora térmica, 1 tinta / negro)
   ============================================================ */
const LOGO_SVG = `<svg viewBox="0 0 120 132" xmlns="http://www.w3.org/2000/svg"><g stroke="#000" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="M22 112 L60 34"/><path d="M98 112 L60 34"/><path d="M35 86 L85 86"/><path d="M60 34 C60 22 55 12 66 11 C77 10 77 27 63 26"/></g></svg>`;
const IG_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2"><rect x="2.5" y="2.5" width="19" height="19" rx="5"/><circle cx="12" cy="12" r="4.3"/><circle cx="17.4" cy="6.6" r="1.1" fill="#000" stroke="none"/></svg>`;
const WA_SVG = `<svg viewBox="0 0 24 24" fill="#000"><path d="M12.04 2c-5.46 0-9.91 4.45-9.91 9.91 0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91S17.5 2 12.04 2zm0 18.15c-1.53 0-3.02-.41-4.32-1.19l-.31-.18-3.2.84.85-3.12-.2-.32a8.2 8.2 0 0 1-1.26-4.37c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.19 8.19 0 0 1 2.41 5.83c0 4.55-3.7 8.25-8.25 8.25zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.15.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.42h-.48a.92.92 0 0 0-.66.31c-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.57.12.17 1.75 2.67 4.25 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.68-1.18.21-.58.21-1.07.14-1.18-.06-.11-.22-.17-.47-.29z"/></svg>`;

function invoiceTicket(o) {
  const c = o.cliente || {};
  const abonos = getAbonos(o);
  const abonosRows = abonos.map((a, i) =>
    `<div class="ln"><span>Abono ${i + 1}</span><span>${COP(a.monto)}</span></div>`).join("");
  const saldo = Math.max(0, saldoDe(o));
  return `
    <div class="ticket">
      <div class="logo">${LOGO_SVG}</div>
      <div class="brand">ARMADIUSA</div>
      <div class="tag">PERSONAL SHOPPER</div>
      <div class="fecha-print">Impreso: ${fmtPrintNow()}</div>
      <div class="rule"></div>
      <div class="prod">${escapeHtml(o.productName)}</div>
      <div class="ln"><span>Valor del producto</span><span>${COP(o.valor)}</span></div>
      ${abonosRows}
      <div class="ln"><span>Total abonado</span><span>${COP(abonoTotal(o))}</span></div>
      <div class="ln strong"><span>SALDO PENDIENTE</span><span>${COP(saldo)}</span></div>
      <div class="rule"></div>
      <div class="chdr">CLIENTE</div>
      <div class="cl"><b>${escapeHtml(c.nombre || "")}</b>${c.numero ? " · #" + c.numero : ""}</div>
      <div class="cl">Tel: ${escapeHtml(c.telefono || "")}</div>
      <div class="cl">${escapeHtml(c.direccion || "")}</div>
      <div class="cl">Barrio: ${escapeHtml(c.barrio || "")}</div>
      ${c.referencia ? `<div class="cl">Ref: ${escapeHtml(c.referencia)}</div>` : ""}
      <div class="cl">${escapeHtml(c.ciudad || "")} — ${escapeHtml(c.departamento || c.municipio || "")}</div>
      ${o.guia ? `<div class="cl">Guía: ${escapeHtml(o.guia)}</div>` : ""}
      <div class="rule"></div>
      <div class="chdr">MEDIOS DE PAGO</div>
      <div class="cl">Bancolombia: 59406114709</div>
      <div class="cl">Nequi: 3242197444</div>
      <div class="cl">Daviplata: 3242197444</div>
      <div class="cl">Bre-B: 60330087</div>
      <div class="cl" style="margin-top:1mm">Envía el comprobante con tu Nombre y Apellido.</div>
      <div class="rule"></div>
      <div class="foot">
        <div class="fr">${IG_SVG}<span>@Armadiusa</span></div>
        <div class="fr">${WA_SVG}<span>318 914 6539</span></div>
      </div>
    </div>`;
}

// Factura con VARIOS productos de un mismo cliente (para el proceso "Despachado")
function invoiceTicketMulti(orders, c) {
  const prodRows = orders.map(o => `
    <div class="ln"><span>${escapeHtml(o.productName)}</span><span>${COP(o.valor)}</span></div>
    <div class="ln sub"><span>Abonado / saldo</span><span>${COP(abonoTotal(o))} / ${COP(Math.max(0, saldoDe(o)))}</span></div>`).join("");
  const tV = orders.reduce((a, o) => a + (o.valor || 0), 0);
  const tA = orders.reduce((a, o) => a + abonoTotal(o), 0);
  const tS = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  return `
    <div class="ticket">
      <div class="logo">${LOGO_SVG}</div>
      <div class="brand">ARMADIUSA</div>
      <div class="tag">PERSONAL SHOPPER</div>
      <div class="fecha-print">Impreso: ${fmtPrintNow()}</div>
      <div class="rule"></div>
      <div class="chdr">PRODUCTOS (${orders.length})</div>
      ${prodRows}
      <div class="rule"></div>
      <div class="ln"><span>Total productos</span><span>${COP(tV)}</span></div>
      <div class="ln"><span>Total abonado</span><span>${COP(tA)}</span></div>
      <div class="ln strong"><span>SALDO PENDIENTE</span><span>${COP(tS)}</span></div>
      <div class="rule"></div>
      <div class="chdr">CLIENTE</div>
      <div class="cl"><b>${escapeHtml(c.nombre || "")}</b>${c.numero ? " · #" + c.numero : ""}</div>
      <div class="cl">Tel: ${escapeHtml(c.telefono || "")}</div>
      <div class="cl">${escapeHtml(c.direccion || "")}</div>
      <div class="cl">Barrio: ${escapeHtml(c.barrio || "")}</div>
      ${c.referencia ? `<div class="cl">Ref: ${escapeHtml(c.referencia)}</div>` : ""}
      <div class="cl">${escapeHtml(c.ciudad || "")} — ${escapeHtml(c.departamento || c.municipio || "")}</div>
      <div class="rule"></div>
      <div class="chdr">MEDIOS DE PAGO</div>
      <div class="cl">Bancolombia: 59406114709</div>
      <div class="cl">Nequi: 3242197444</div>
      <div class="cl">Daviplata: 3242197444</div>
      <div class="cl">Bre-B: 60330087</div>
      <div class="cl" style="margin-top:1mm">Envía el comprobante con tu Nombre y Apellido.</div>
      <div class="rule"></div>
      <div class="foot">
        <div class="fr">${IG_SVG}<span>@Armadiusa</span></div>
        <div class="fr">${WA_SVG}<span>318 914 6539</span></div>
      </div>
    </div>`;
}

function invoiceDocWrap(inner) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Factura</title><style>
    *{box-sizing:border-box;} html,body{margin:0;padding:0;}
    @page{ size:80mm auto; margin:0; }
    body{ width:80mm; color:#000; background:#fff;
      font-family:'Segoe UI',Arial,sans-serif; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    .ticket{ width:72mm; margin:0 auto; padding:4mm 0 3mm; page-break-after:always; }
    .ticket:last-child{ page-break-after:auto; }
    .logo{ text-align:center; line-height:0; }
    .logo svg{ height:15mm; }
    .brand{ text-align:center; font-weight:800; font-size:15pt; letter-spacing:2px; margin-top:1mm; }
    .tag{ text-align:center; font-size:7.5pt; letter-spacing:2px; margin-bottom:1mm; }
    .fecha-print{ text-align:center; font-size:7.5pt; margin-bottom:1mm; }
    .rule{ border-top:1px dashed #000; margin:2.4mm 0; }
    .prod{ font-weight:700; font-size:11pt; text-align:center; margin-bottom:2mm; }
    .ln{ display:flex; justify-content:space-between; gap:4mm; font-size:9pt; padding:0.6mm 0; }
    .ln.sub{ font-size:7.5pt; padding:0 0 1mm; }
    .ln.strong{ font-weight:800; font-size:10.5pt; border-top:1px solid #000; margin-top:1mm; padding-top:1.4mm; }
    .chdr{ font-weight:800; font-size:8pt; letter-spacing:1px; margin-bottom:1mm; }
    .cl{ font-size:9pt; padding:0.4mm 0; }
    .foot{ margin-top:1.5mm; }
    .fr{ display:flex; align-items:center; justify-content:center; gap:2mm; font-size:9.5pt; padding:0.6mm 0; }
    .fr svg{ width:4.2mm; height:4.2mm; }
  </style></head><body>${inner}</body></html>`;
}

// Imprime en impresora térmica de 80 mm
function printDoc(inner) {
  const ifr = document.createElement("iframe");
  ifr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(ifr);
  ifr.onload = () => {
    try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) { alert("No se pudo imprimir: " + e.message); }
    setTimeout(() => ifr.remove(), 1500);
  };
  ifr.srcdoc = invoiceDocWrap(inner);
}

// Imprime varios tickets como trabajos de impresión SEPARADOS (cada uno es un
// recibo independiente en la impresora térmica, no todos pegados en una sola hoja).
function printDocsSeparadas(tickets) {
  let i = 0;
  const next = () => {
    if (i >= tickets.length) return;
    const inner = tickets[i++];
    const ifr = document.createElement("iframe");
    ifr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(ifr);
    ifr.onload = () => {
      try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) { alert("No se pudo imprimir: " + e.message); }
      setTimeout(() => { ifr.remove(); next(); }, 1200);   // siguiente copia tras cerrar la anterior
    };
    ifr.srcdoc = invoiceDocWrap(inner);
  };
  next();
}

function printInvoice(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o) return;
  const t = invoiceTicket(o);
  printDocsSeparadas([t, t]);   // 2 copias, cada una en su propio recibo
}

// Datos de contacto y pago de ARMADIUSA (Colombia)
const ARMADI_TEL_CO = "3189146539";
const ARMADI_MAP_URL = "https://tinyurl.com/292vmx74";   // ubicación Cúcuta (enlace corto)
const ARMADI_PAGOS = [
  ["🏦 Bancolombia", "59406114709"],
  ["📲 Nequi", "3242197444"],
  ["📲 Daviplata", "3242197444"],
  ["🔑 Bre-B", "60330087"],
];

// Texto de la factura para enviar por WhatsApp
function buildInvoiceText(orders, c) {
  const L = [];
  L.push("✨ ¡Hola! Bienvenid@ a ARMADIUSA 💖");
  L.push("");
  L.push("📦 ¡Tu encargo ya llegó! Aquí encontrarás el detalle de tus productos, los abonos realizados y el saldo pendiente.");
  L.push("");
  L.push("*ARMADIUSA · Personal Shopper*");
  L.push("Detalle de tu pedido");
  L.push("");
  L.push("*Cliente:* " + (c.nombre || "") + (c.numero ? " (#" + c.numero + ")" : ""));
  L.push("");
  orders.forEach(o => {
    const s = Math.max(0, saldoDe(o));
    L.push("• " + o.productName + " — " + COP(o.valor));
    L.push("   Abonado: " + COP(abonoTotal(o)) + " · Saldo: " + COP(s));
  });
  const tV = orders.reduce((a, o) => a + (o.valor || 0), 0);
  const tA = orders.reduce((a, o) => a + abonoTotal(o), 0);
  const tS = orders.reduce((a, o) => a + Math.max(0, saldoDe(o)), 0);
  L.push("");
  L.push("*Total productos:* " + COP(tV));
  L.push("*Total abonado:* " + COP(tA));
  L.push("*SALDO PENDIENTE:* " + COP(tS));
  L.push("");
  L.push("💳 *MEDIOS DE PAGO ARMADIUSA*");
  L.push("");
  ARMADI_PAGOS.forEach(([n, v]) => L.push(n + ": " + v));
  L.push("");
  L.push("✅ Una vez realizado el pago, envíanos el comprobante junto con tu Nombre y Apellido.");
  L.push("");
  L.push("📍 Nuestra ubicación: " + ARMADI_MAP_URL);
  L.push("");
  L.push("💕 ¡Gracias por confiar en Armadiusa y elegirnos para tus compras!");
  return L.join("\n");
}

function whatsappInvoiceClient(numero) {
  const grupo = ORDERS.filter(o => o.status === "enviado_col"
    && String((o.cliente || {}).numero) === String(numero) && !isArchived(o));
  if (!grupo.length) { alert("Ese cliente no tiene productos en Por despachar."); return; }
  const marcados = grupo.filter(o => invoiceSelection.has(o.id));
  const orders = marcados.length ? marcados : grupo;
  const c = orders[0].cliente || {};
  if (!c.telefono) { alert("Ese cliente no tiene teléfono registrado."); return; }
  const url = waLink(c.telefono) + "?text=" + encodeURIComponent(buildInvoiceText(orders, c));
  window.open(url, "_blank");
}

function whatsappInvoiceOrder(id) {
  const o = ORDERS.find(x => x.id === id);
  if (!o) return;
  const c = o.cliente || {};
  if (!c.telefono) { alert("Este cliente no tiene teléfono registrado."); return; }
  const url = waLink(c.telefono) + "?text=" + encodeURIComponent(buildInvoiceText([o], c));
  window.open(url, "_blank");
}

// Factura de un cliente en "Despachado": solo los productos marcados (o todos si no hay marcados)
function printInvoiceClient(numero) {
  const grupo = ORDERS.filter(o => o.status === "enviado_col"
    && String((o.cliente || {}).numero) === String(numero) && !isArchived(o));
  if (!grupo.length) { alert("Ese cliente no tiene productos en Por despachar."); return; }
  const marcados = grupo.filter(o => invoiceSelection.has(o.id));
  const orders = marcados.length ? marcados : grupo;
  const t = invoiceTicketMulti(orders, orders[0].cliente || {});
  printDocsSeparadas([t, t]);   // 2 copias, cada una en su propio recibo
}

/* ============================================================
   RASTREO DE GUÍAS (Interrapidísimo)
   Usa la Cloud Function ya desplegada (misma que Bodega Titan): solo consulta el
   estado de un número de guía en Interrapidísimo, no toca datos de este proyecto.
   ============================================================ */
const CF_RASTREO_URL = "https://us-central1-bodegatitan-2d932.cloudfunctions.net/rastrearGuiaHttp";

function trackModalEl() {
  let m = document.getElementById("trackModal");
  if (m) return m;
  m = document.createElement("div");
  m.id = "trackModal";
  m.className = "modal hidden";
  m.innerHTML = `
    <div class="modal-card" style="max-width:420px">
      <div class="modal-head"><button class="modal-close" id="closeTrackModal" aria-label="Cerrar">✕</button></div>
      <h2 style="margin:0 0 4px">🚚 Rastreo de guía</h2>
      <div id="trackSub" class="file-note" style="margin-bottom:10px"></div>
      <div id="trackContent" style="min-height:120px"></div>
      <div class="form-actions" style="margin-top:14px">
        <a id="trackWebLink" class="btn-secondary" target="_blank" rel="noopener" href="#">Ver en Interrapidísimo ↗</a>
      </div>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener("click", e => { if (e.target.id === "trackModal") m.classList.add("hidden"); });
  m.querySelector("#closeTrackModal").addEventListener("click", () => m.classList.add("hidden"));
  return m;
}

async function rastrearGuia(numero) {
  const num = String(numero || "").trim();
  if (!num) { alert("Este pedido no tiene número de guía."); return; }
  const m = trackModalEl();
  m.querySelector("#trackSub").textContent = "Guía " + num + " · Interrapidísimo";
  m.querySelector("#trackWebLink").href = "https://siguetuenvio.interrapidisimo.com/" + encodeURIComponent(num);
  m.querySelector("#trackContent").innerHTML =
    `<div style="text-align:center;padding:28px 12px;color:var(--muted)">⏳ Consultando Interrapidísimo…</div>`;
  m.classList.remove("hidden");

  try {
    const timeout = ms => new Promise((_, r) => setTimeout(() => r(new Error("timeout")), ms));
    const r = await Promise.race([fetch(`${CF_RASTREO_URL}?numero=${encodeURIComponent(num)}`), timeout(20000)]);
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    if (!data.ok) throw new Error(data.error || "Sin información");
    const estado = (data.estadoTexto || data.estadoActual || "En proceso").toString();
    const ciudad = data.ciudadDestino || "";
    const fecha = data.fechaEstimadaEntrega ? String(data.fechaEstimadaEntrega).slice(0, 10) : "";
    const entregado = /entregad/i.test(estado);
    m.querySelector("#trackContent").innerHTML = `
      <div style="text-align:center;padding:10px 6px">
        <div style="width:60px;height:60px;border-radius:50%;margin:0 auto 12px;display:flex;align-items:center;justify-content:center;font-size:26px;background:${entregado ? "#dcfce7" : "#e0e7ff"}">${entregado ? "✅" : "🚚"}</div>
        <div style="font-size:16px;font-weight:700">${escapeHtml(estado)}</div>
        ${ciudad ? `<div style="color:var(--muted);margin-top:4px">Destino: ${escapeHtml(ciudad)}</div>` : ""}
        ${fecha ? `<div style="color:var(--muted);margin-top:2px">Entrega estimada: ${escapeHtml(fecha)}</div>` : ""}
      </div>`;
  } catch (e) {
    m.querySelector("#trackContent").innerHTML =
      `<div style="text-align:center;padding:20px 12px;color:var(--red)">
        No se pudo consultar el estado automáticamente.<br>Usa el botón de abajo para verlo en Interrapidísimo.
      </div>`;
  }
}

/* ============================================================
   ARRANQUE
   ============================================================ */
// Registrar el Service Worker (PWA: instalable + offline)
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

document.addEventListener("DOMContentLoaded", () => {
  setupNav();
  setupFilters();
  setupOrderForm();
  setupHistorial();
  setupHistorialTabs();
  setupArqueo();
  setupDashboard();
  setupClientEdit();

  // Filtro "clientes que compraron" (por fechas / último mes)
  const cb = id => document.getElementById(id);
  ["cliBuyFrom", "cliBuyTo"].forEach(id => cb(id).addEventListener("change", renderClientsTable));
  cb("cliBuyMonth").addEventListener("click", () => {
    cb("cliBuyFrom").value = ymd(Date.now() - 30 * 86400000); cb("cliBuyTo").value = ymd(Date.now()); renderClientsTable();
  });
  cb("cliBuyClear").addEventListener("click", () => { cb("cliBuyFrom").value = ""; cb("cliBuyTo").value = ""; renderClientsTable(); });

  document.getElementById("closeModalBtn").addEventListener("click", closeModal);
  document.getElementById("orderModal").addEventListener("click", e => {
    if (e.target.id === "orderModal") closeModal();
  });
  document.getElementById("exportClientsBtn").addEventListener("click", exportClients);
  const expOrders = document.getElementById("exportOrdersBtn");
  if (expOrders) expOrders.addEventListener("click", exportOrders);
  document.getElementById("exportHistorialBtn").addEventListener("click", exportHistorial);
  document.getElementById("searchClients").addEventListener("input", renderClientsTable);

  wireLogin();
  FIREBASE_READY = initFirebase();
  if (FIREBASE_READY) {
    auth.signInAnonymously().catch(() => {});  // sesión anónima para leer usuarios
    startUsuariosListener();
    restoreSession();
  } else {
    USERS = { ...DEFAULT_USERS, ...lsGet("armadiusa_users", {}) };
  }
});
