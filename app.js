/* ===================== GADs — Gentle Angels Down Syndrome of Calamba =====================
   Firebase-backed version: real admin login (email/password), real member accounts,
   Firestore for events / registrations / members / rsvps / announcements / eventPhotos.
   See README.md for setup.
=========================================================================================== */

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut,
  createUserWithEmailAndPassword, sendPasswordResetEmail,
  EmailAuthProvider, reauthenticateWithCredential, deleteUser
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  getFirestore, collection, doc, setDoc, addDoc, updateDoc, deleteDoc, getDoc,
  onSnapshot, query, where, orderBy, limit, getDocs, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {
  getStorage, ref as storageRef, deleteObject
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-storage.js";

import * as firebaseConfigModule from "./firebase-config.js";
const { firebaseConfig, ADMIN_EMAILS: ADMIN_EMAILS_CONFIG, ADMIN_EMAIL: ADMIN_EMAIL_CONFIG } = firebaseConfigModule;

// Supports either a single ADMIN_EMAIL (legacy) or a list of ADMIN_EMAILS in
// firebase-config.js. Emails are compared case-insensitively.
const ADMIN_EMAILS = (Array.isArray(ADMIN_EMAILS_CONFIG) && ADMIN_EMAILS_CONFIG.length
  ? ADMIN_EMAILS_CONFIG
  : (ADMIN_EMAIL_CONFIG ? [ADMIN_EMAIL_CONFIG] : [])
).map(e => e.toLowerCase());

function isAdminEmail(email) {
  return !!email && ADMIN_EMAILS.includes(email.toLowerCase());
}

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);

const LOGO_SRC = "assets/logo.png";

const HERO_PHOTOS = [
  "assets/Photo1.jpg",
  "assets/Photo2.jpg",
  "assets/Photo3.jpg",
  "assets/Photo4.jpg",
  "assets/Photo5.jpg",
  "assets/Photo6.jpg"
];

/* ---------------------------- state ---------------------------- */


let state = {
  view: "home",
  booting: true,
  authChecked: false,
  isAdmin: false,
  currentMember: null,   // { id (=uid), guardianName, memberName, ... }
  events: [],
  registrations: [],     // admin-only, pending/declined applications
  members: [],           // admin-only, approved member accounts
  myRsvps: [],           // current member's own rsvps
  allRsvps: [],          // admin-only, all rsvps (for tallies)
  adminTab: "pending",
  editingEventId: null,
  editingAddress: false,
  deletingAccount: false,
  notice: null,
  modal: null,
  mobileNavOpen: false,
  announcements: [],
  eventPhotos: [],       // newest few, for the public gallery
  allEventPhotos: [],    // admin-only
  guestRsvps: [],        // admin-only, non-member sign-ups
  eventId: null,         // event shown on the public event page
  eventsLoaded: false,
  joined: {}             // events this visitor signed up for in this tab
};

let unsubEvents = null, unsubRegs = null, unsubMembers = null, unsubMyRsvps = null,
    unsubAllRsvps = null, unsubAnnouncements = null, unsubEventPhotos = null,
    unsubGuestRsvps = null, unsubAllPhotos = null;

/* ---------------------------- utilities ---------------------------- */

const ICONS = {"calendar": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M16 2v4M8 2v4M3 10h18\"/>", "pin": "<path d=\"M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0116 0z\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/>", "mail": "<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/><path d=\"m22 7-10 6L2 7\"/>", "phone": "<path d=\"M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L8.1 9.9a16 16 0 006 6l1.3-1.3a2 2 0 012.1-.4c.9.3 1.8.6 2.8.7a2 2 0 011.7 2z\"/>", "medal": "<circle cx=\"12\" cy=\"9\" r=\"6\"/><path d=\"M8.5 14.5 7 22l5-3 5 3-1.5-7.5\"/>", "users": "<path d=\"M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8\"/>", "trophy": "<path d=\"M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0zM17 5h3v2a3 3 0 01-3 3M7 5H4v2a3 3 0 003 3\"/>", "heart": "<path d=\"M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z\"/>", "check": "<path d=\"M20 6 9 17l-5-5\"/>", "x": "<path d=\"M18 6 6 18M6 6l12 12\"/>", "camera": "<path d=\"M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z\"/><circle cx=\"12\" cy=\"13\" r=\"4\"/>", "pause": "<path d=\"M8 5v14M16 5v14\"/>", "play": "<path d=\"M7 4.5v15l12-7.5z\"/>"};
function ico(name) {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function fmtDate(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString(undefined, { weekday: "short", year: "numeric", month: "short", day: "numeric" });
}

function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

function randomPassword() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

function icsEscape(str) {
  return String(str ?? "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

function addEventToCalendar(eventId) {
  const e = state.events.find(ev => ev.id === eventId);
  if (!e) return;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  let dtStart, dtEnd;
  if (e.time) {
    const [h, m] = e.time.split(":").map(Number);
    const start = new Date(e.date + "T00:00:00");
    start.setHours(h, m, 0, 0);
    const end = new Date(start.getTime() + 2 * 60 * 60 * 1000); // default 2-hour block
    const fmt = (d) => `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}T${String(d.getHours()).padStart(2,"0")}${String(d.getMinutes()).padStart(2,"0")}00`;
    dtStart = `DTSTART:${fmt(start)}`;
    dtEnd = `DTEND:${fmt(end)}`;
  } else {
    const d = e.date.replace(/-/g, "");
    const next = new Date(e.date + "T00:00:00");
    next.setDate(next.getDate() + 1);
    const dNext = `${next.getFullYear()}${String(next.getMonth()+1).padStart(2,"0")}${String(next.getDate()).padStart(2,"0")}`;
    dtStart = `DTSTART;VALUE=DATE:${d}`;
    dtEnd = `DTEND;VALUE=DATE:${dNext}`;
  }
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GADs Calamba//Events//EN",
    "BEGIN:VEVENT",
    `UID:${e.id}@gads-calamba`,
    `DTSTAMP:${stamp}`,
    dtStart, dtEnd,
    `SUMMARY:${icsEscape(e.title)}`,
    `LOCATION:${icsEscape(e.location)}`,
    e.description ? `DESCRIPTION:${icsEscape(e.description)}` : "",
    "END:VEVENT", "END:VCALENDAR"
  ].filter(Boolean).join("\r\n");

  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${e.title.replace(/[^a-z0-9]+/gi, "-")}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function setNotice(kind, text, ms = 4000) {
  state.notice = { kind, text };
  const live = document.getElementById("live");
  if (live) { live.textContent = ""; setTimeout(() => { live.textContent = text; }, 50); }
  render();
  clearTimeout(setNotice._t);
  setNotice._t = setTimeout(() => { state.notice = null; render(); }, ms);
}

// An event whose date has passed counts as completed, even if nobody
// changed its status by hand.
function effectiveStatus(e) {
  const n = new Date();
  const today = `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,"0")}-${String(n.getDate()).padStart(2,"0")}`;
  return e.date && e.date < today ? "completed" : e.status;
}

function readHash() {
  const [view, id] = location.hash.replace(/^#\/?/, "").split("/");
  state.view = view || "home";
  state.eventId = view === "event" ? id : null;
}

window.addEventListener("hashchange", () => {
  readHash();
  state.notice = null;
  state.mobileNavOpen = false;
  render();
  window.scrollTo({ top: 0 });
});

function setView(view) {
  state.view = view;
  history.replaceState(null, "", "#/" + view);
}

function goto(view) {
  state.view = view;
  state.eventId = null;
  history.pushState(null, "", "#/" + view);
  state.notice = null;
  state.mobileNavOpen = false;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

/* ---------------------------- auth state ---------------------------- */

onAuthStateChanged(auth, async (user) => {
  state.authChecked = true;
  detachMemberOnlyListeners();
  detachAdminOnlyListeners();
  detachAnnouncementsListener();

  if (!user) {
    state.isAdmin = false;
    state.currentMember = null;
  } else if (isAdminEmail(user.email)) {
    state.isAdmin = true;
    state.currentMember = null;
    attachAdminOnlyListeners();
    attachAnnouncementsListener();
    if (state.view === "home" || state.view === "adminLogin" || state.view === "login") setView("adminDashboard");
  } else {
    // a member account
    try {
      const snap = await getDoc(doc(db, "members", user.uid));
      if (snap.exists() && snap.data().status === "active") {
        state.currentMember = { id: user.uid, ...snap.data() };
        attachMemberOnlyListeners(user.uid);
        attachAnnouncementsListener();
        if (state.view === "home" || state.view === "login") setView("memberDashboard");
      } else {
        await signOut(auth);
        setNotice("error", "Your account isn't active. Please contact GADs.");
      }
    } catch (e) {
      console.error(e);
    }
  }
  state.booting = false;
  render();
});

/* ---------------------------- realtime listeners ---------------------------- */

function attachPublicListeners() {
  unsubEvents = onSnapshot(collection(db, "events"), (snap) => {
    state.events = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .map(e => ({ ...e, status: effectiveStatus(e) }));
    state.eventsLoaded = true;
    render();
  }, (err) => console.error("events listener", err));

  // Photos are stored inside the documents, so only fetch what the gallery shows.
  const latest = query(collection(db, "eventPhotos"), orderBy("createdAtMs", "desc"), limit(8));
  unsubEventPhotos = onSnapshot(latest, (snap) => {
    state.eventPhotos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("eventPhotos listener", err));
}

function eventPhotosFor(eventId) {
  return state.allEventPhotos.filter(p => p.eventId === eventId);
}

function attachAdminOnlyListeners() {
  unsubRegs = onSnapshot(collection(db, "registrations"), (snap) => {
    state.registrations = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("registrations listener", err));

  unsubMembers = onSnapshot(collection(db, "members"), (snap) => {
    state.members = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("members listener", err));

  unsubAllRsvps = onSnapshot(collection(db, "rsvps"), (snap) => {
    state.allRsvps = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("rsvps listener", err));

  unsubGuestRsvps = onSnapshot(collection(db, "guestRsvps"), (snap) => {
    state.guestRsvps = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("guest rsvps listener", err));

  unsubAllPhotos = onSnapshot(collection(db, "eventPhotos"), (snap) => {
    state.allEventPhotos = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    render();
  }, (err) => console.error("all photos listener", err));
}

function detachAdminOnlyListeners() {
  if (unsubRegs) { unsubRegs(); unsubRegs = null; }
  if (unsubMembers) { unsubMembers(); unsubMembers = null; }
  if (unsubAllRsvps) { unsubAllRsvps(); unsubAllRsvps = null; }
  if (unsubGuestRsvps) { unsubGuestRsvps(); unsubGuestRsvps = null; }
  if (unsubAllPhotos) { unsubAllPhotos(); unsubAllPhotos = null; }
  state.registrations = []; state.members = []; state.allRsvps = [];
  state.guestRsvps = []; state.allEventPhotos = [];
}

function attachMemberOnlyListeners(uid) {
  const q = query(collection(db, "rsvps"), where("memberId", "==", uid));
  unsubMyRsvps = onSnapshot(q, (snap) => {
    state.myRsvps = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => console.error("my rsvps listener", err));
}

function detachMemberOnlyListeners() {
  if (unsubMyRsvps) { unsubMyRsvps(); unsubMyRsvps = null; }
  state.myRsvps = [];
}

// Announcements are visible to any signed-in user (admin or an approved
// member) but not to anonymous public visitors — see firestore.rules.
function attachAnnouncementsListener() {
  unsubAnnouncements = onSnapshot(collection(db, "announcements"), (snap) => {
    state.announcements = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    render();
  }, (err) => console.error("announcements listener", err));
}

function detachAnnouncementsListener() {
  if (unsubAnnouncements) { unsubAnnouncements(); unsubAnnouncements = null; }
  state.announcements = [];
}

/* ---------------------------- actions: registration ---------------------------- */

async function submitRegistration(form) {
  const fd = new FormData(form);
  const guardianName = fd.get("guardianName").trim();
  const memberName = fd.get("memberName").trim();
  const relationship = fd.get("relationship").trim();
  const email = fd.get("email").trim().toLowerCase();
  const phone = fd.get("phone").trim();
  const address = fd.get("address").trim();
  const notes = fd.get("notes").trim();
  const password = fd.get("password");
  const confirmPassword = fd.get("confirmPassword");

  if (!guardianName || !memberName || !email || !phone || !address || !password) {
    setNotice("error", "Please fill in all required fields.");
    return;
  }
  if (!fd.get("consent")) {
    setNotice("error", "Please agree to the privacy notice.");
    return;
  }
  if (password.length < 6) {
    setNotice("error", "Password must be at least 6 characters.");
    return;
  }
  if (password !== confirmPassword) {
    setNotice("error", "Passwords don't match.");
    return;
  }

  // Create their login right now, on a secondary app instance so this
  // doesn't sign the browser in as a not-yet-approved account. The account
  // will just sit unapproved (no "members" doc) until an admin approves it.
  const secondaryApp = initializeApp(firebaseConfig, "secondary-" + Date.now());
  const secondaryAuth = getAuth(secondaryApp);
  let authUid = null;
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    authUid = cred.user.uid;
    await signOut(secondaryAuth);
  } catch (e) {
    // A declined or deleted family still has a login. If they know its
    // password, let them apply again with it.
    if (e.code === "auth/email-already-in-use") {
      try {
        const cred = await signInWithEmailAndPassword(secondaryAuth, email, password);
        authUid = cred.user.uid;
        await signOut(secondaryAuth);
      } catch (_) { /* wrong password: fall through to the message below */ }
    }
    if (authUid) {
      // reuse the existing login
    } else if (e.code === "auth/email-already-in-use") {
      setNotice("error", "That email already has an account. Log in, or enter that account's password to apply again.");
    } else if (e.code === "auth/weak-password") {
      setNotice("error", "Please choose a stronger password (at least 6 characters).");
    } else {
      console.error(e);
      setNotice("error", "Something went wrong submitting your registration. Please try again.");
    }
    if (!authUid) { await deleteApp(secondaryApp); return; }
  }
  await deleteApp(secondaryApp);

  try {
    await addDoc(collection(db, "registrations"), {
      guardianName, memberName, relationship, email, phone, address, notes, authUid,
      consent: true, status: "pending", createdAt: serverTimestamp()
    });
    goto("registerSuccess");
  } catch (e) {
    console.error(e);
    setNotice("error", "Something went wrong submitting your registration. Please try again.");
  }
}

/* ---------------------------- actions: admin auth ---------------------------- */

async function adminLogin(email, password) {
  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    if (!isAdminEmail(cred.user.email)) {
      await signOut(auth);
      setNotice("error", "This account isn't set up as the admin.");
    }
    // onAuthStateChanged handles the rest
  } catch (e) {
    setNotice("error", "Incorrect email or password.");
  }
}

/* ---------------------------- actions: approve / decline ---------------------------- */

async function approveRegistration(regId) {
  const reg = state.registrations.find(r => r.id === regId);
  if (!reg) return;

  // Families who registered after the self-service password feature shipped
  // already have an auth account (reg.authUid) — approving just activates it.
  // Older pending registrations from before that change won't have an
  // authUid, so we fall back to creating the account + emailing a reset link.
  if (reg.authUid) {
    try {
      await setDoc(doc(db, "members", reg.authUid), {
        guardianName: reg.guardianName, memberName: reg.memberName,
        relationship: reg.relationship || "", email: reg.email, phone: reg.phone, address: reg.address || "",
        status: "active", createdAt: serverTimestamp()
      });
      await updateDoc(doc(db, "registrations", regId), { status: "approved" });
      setNotice("success", `Approved. ${reg.email} can log in now with the password they set.`);
    } catch (e) {
      console.error(e);
      setNotice("error", "Couldn't approve — please try again.");
    }
    return;
  }

  // Legacy path: no self-set password on file for this registration.
  const secondaryApp = initializeApp(firebaseConfig, "secondary-" + Date.now());
  const secondaryAuth = getAuth(secondaryApp);
  try {
    const tempPassword = randomPassword();
    const cred = await createUserWithEmailAndPassword(secondaryAuth, reg.email, tempPassword);
    const uid = cred.user.uid;

    await setDoc(doc(db, "members", uid), {
      guardianName: reg.guardianName, memberName: reg.memberName,
      relationship: reg.relationship || "", email: reg.email, phone: reg.phone, address: reg.address || "",
      status: "active", createdAt: serverTimestamp()
    });

    await sendPasswordResetEmail(secondaryAuth, reg.email);
    await updateDoc(doc(db, "registrations", regId), { status: "approved" });
    await signOut(secondaryAuth);

    setNotice("success", `Approved. ${reg.email} will get an email to set their password.`);
  } catch (e) {
    console.error(e);
    if (e.code === "auth/email-already-in-use") {
      setNotice("error", "That email already has an account. Check the Members tab.");
    } else {
      setNotice("error", "Couldn't approve — please try again.");
    }
  } finally {
    await deleteApp(secondaryApp);
  }
}

async function declineRegistration(regId) {
  try {
    await updateDoc(doc(db, "registrations", regId), { status: "declined" });
  } catch (e) { console.error(e); setNotice("error", "Couldn't update — try again."); }
}

async function revokeMember(uid) {
  try {
    await updateDoc(doc(db, "members", uid), { status: "revoked" });
    setNotice("success", "Access revoked. (To fully delete their login, remove the user in the Firebase console under Authentication.)");
  } catch (e) { console.error(e); setNotice("error", "Couldn't update — try again."); }
}

async function deleteMember(uid) {
  try {
    await deleteDoc(doc(db, "members", uid));
    setNotice("success", "Member record deleted. (To fully remove their login, also delete the user in the Firebase console under Authentication.)");
  } catch (e) { console.error(e); setNotice("error", "Couldn't delete — try again."); }
}

async function deleteRegistration(regId) {
  try {
    await deleteDoc(doc(db, "registrations", regId));
    setNotice("success", "Registration removed.");
  } catch (e) { console.error(e); setNotice("error", "Couldn't delete — try again."); }
}

async function resendReset(email) {
  try {
    await sendPasswordResetEmail(auth, email);
    setNotice("success", `Password reset email sent to ${email}.`);
  } catch (e) { console.error(e); setNotice("error", "Couldn't send that email — try again."); }
}

/* ---------------------------- actions: member auth ---------------------------- */

async function memberLogin(email, password) {
  try {
    await signInWithEmailAndPassword(auth, email.trim(), password);
    // onAuthStateChanged handles the rest
  } catch (e) {
    setNotice("error", "Incorrect email or password.");
  }
}

async function forgotPassword(email) {
  if (!email) { setNotice("error", "Type your email above first, then click this again."); return; }
  try {
    await sendPasswordResetEmail(auth, email.trim());
    setNotice("success", "Check your email for a reset link.");
  } catch (e) {
    setNotice("error", "Couldn't send reset email — check the address and try again.");
  }
}

function logout() {
  signOut(auth);
  goto("home");
}

// Lets a family erase their own account and everything we hold about them.
async function deleteMyAccount(password) {
  const user = auth.currentUser;
  if (!user || !state.currentMember) return;
  if (!password) { setNotice("error", "Please type your password to confirm."); return; }
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
  } catch (e) { setNotice("error", "That password isn't right."); return; }
  try {
    const uid = user.uid;
    const refs = [doc(db, "members", uid)];
    for (const [name, field] of [["rsvps", "memberId"], ["registrations", "authUid"]]) {
      const snap = await getDocs(query(collection(db, name), where(field, "==", uid)));
      snap.docs.forEach(d => refs.push(d.ref));
    }
    for (let i = 0; i < refs.length; i += 20) {
      const batch = writeBatch(db);
      refs.slice(i, i + 20).forEach(r => batch.delete(r));
      await batch.commit();
    }
    state.deletingAccount = false;
    await deleteUser(user);
    goto("home");
    setNotice("success", "Your account and data have been deleted.", 6000);
  } catch (e) {
    console.error(e);
    setNotice("error", "Couldn't delete your account — please try again, or contact GADs.");
  }
}

async function updateMyAddress(address) {
  if (!state.currentMember) return;
  const trimmed = address.trim();
  if (!trimmed) { setNotice("error", "Address can't be empty."); return; }
  try {
    await updateDoc(doc(db, "members", state.currentMember.id), { address: trimmed });
    state.currentMember.address = trimmed;
    state.editingAddress = false;
    render();
    setNotice("success", "Address updated.");
  } catch (e) { console.error(e); setNotice("error", "Couldn't update — try again."); }
}

/* ---------------------------- actions: events ---------------------------- */

async function createOrUpdateEvent(form) {
  const fd = new FormData(form);
  const title = fd.get("title").trim();
  const description = fd.get("description").trim();
  const date = fd.get("date");
  const time = fd.get("time");
  const location = fd.get("location").trim();
  const openToPublic = !!fd.get("openToPublic");

  if (!title || !date || !location) {
    setNotice("error", "Please fill in the title, date, and location.");
    return;
  }
  try {
    if (state.editingEventId) {
      await updateDoc(doc(db, "events", state.editingEventId), { title, description, date, time, location, openToPublic });
      discardForm("event-form");
      state.editingEventId = null;
      setNotice("success", "Event updated.");
    } else {
      await addDoc(collection(db, "events"), {
        title, description, date, time, location, openToPublic, status: "upcoming", createdAt: serverTimestamp()
      });
      discardForm("event-form");
      setNotice("success", "Event created.");
    }
  } catch (e) { console.error(e); setNotice("error", "Couldn't save the event — try again."); }
}

function startEditEvent(id) {
  state.editingEventId = id;
  render();
  const el = document.getElementById("event-form-anchor");
  if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
}
function cancelEditEvent() { state.editingEventId = null; render(); }

async function setEventStatus(id, status) {
  try { await updateDoc(doc(db, "events", id), { status }); }
  catch (e) { console.error(e); setNotice("error", "Couldn't update status — try again."); }
}

async function deleteEvent(id) {
  try {
    // Remove the event together with its sign-ups and photos.
    const refs = [];
    for (const name of ["rsvps", "guestRsvps", "eventPhotos"]) {
      const snap = await getDocs(query(collection(db, name), where("eventId", "==", id)));
      snap.docs.forEach(d => refs.push(d.ref));
    }
    refs.push(doc(db, "events", id));
    for (let i = 0; i < refs.length; i += 20) {
      const batch = writeBatch(db);
      refs.slice(i, i + 20).forEach(r => batch.delete(r));
      await batch.commit();
    }
    setNotice("success", "Event deleted.");
  }
  catch (e) { console.error(e); setNotice("error", "Couldn't delete — try again."); }
}

/* ---------------------------- actions: event photos ---------------------------- */

// Photos are shrunk in the browser and saved straight into Firestore, so no
// paid Cloud Storage plan is needed. Keep this below the limit in firestore.rules.
const MAX_PHOTO_CHARS = 350000;

async function compressImage(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const canvas = document.createElement("canvas");
  for (let side = 1280; side >= 480; side -= 160) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.75);
    if (url.length <= MAX_PHOTO_CHARS) return url;
  }
  throw new Error("Could not shrink image enough");
}

async function uploadEventPhoto(eventId, file) {
  if (!file) return;
  if (!file.type.startsWith("image/")) { setNotice("error", "Please choose an image file."); return; }
  if (file.size > 20 * 1024 * 1024) { setNotice("error", "Image is too large (max 20MB)."); return; }
  try {
    setNotice("success", "Uploading photo…", 2000);
    const url = await compressImage(file);
    await addDoc(collection(db, "eventPhotos"), {
      eventId, url, createdAt: serverTimestamp(), createdAtMs: Date.now()
    });
    setNotice("success", "Photo uploaded.");
  } catch (e) {
    console.error(e);
    setNotice("error", "Couldn't upload the photo — try a JPG or PNG.");
  }
}

async function deleteEventPhoto(photoId, storagePath) {
  try {
    if (storagePath) {
      try { await deleteObject(storageRef(storage, storagePath)); } catch (err) { console.warn("storage delete failed", err); }
    }
    await deleteDoc(doc(db, "eventPhotos", photoId));
    setNotice("success", "Photo removed.");
  } catch (e) { console.error(e); setNotice("error", "Couldn't remove the photo — try again."); }
}

/* ---------------------------- actions: announcements ---------------------------- */

async function createAnnouncement(form) {
  const fd = new FormData(form);
  const title = fd.get("title").trim();
  const body = fd.get("body").trim();
  if (!title || !body) { setNotice("error", "Please fill in both the title and message."); return; }
  try {
    await addDoc(collection(db, "announcements"), {
      title, body, createdAt: serverTimestamp(), createdAtMs: Date.now()
    });
    discardForm("announcement-form");
    setNotice("success", "Announcement posted.");
  } catch (e) { console.error(e); setNotice("error", "Couldn't post — try again."); }
}

async function deleteAnnouncement(id) {
  try { await deleteDoc(doc(db, "announcements", id)); setNotice("success", "Announcement removed."); }
  catch (e) { console.error(e); setNotice("error", "Couldn't remove — try again."); }
}

/* ---------------------------- actions: rsvp ---------------------------- */

function openRsvpModal(eventId, title) { state.modal = { eventId, title }; render(); }
function closeModal() { state.modal = null; render(); }

async function submitRsvp(eventId, response) {
  if (!state.currentMember) return;
  try {
    await setDoc(doc(db, "rsvps", `${eventId}_${state.currentMember.id}`), {
      eventId, memberId: state.currentMember.id, response, respondedAt: serverTimestamp()
    }, { merge: true });
    state.modal = null;
    render();
    setNotice("success", response === "yes" ? "You're on the list!" : "Thanks for letting us know.");
  } catch (e) { console.error(e); setNotice("error", "Couldn't save your response — try again."); }
}

function getMyRsvp(eventId) {
  return state.myRsvps.find(r => r.eventId === eventId) || null;
}
function rsvpCounts(eventId) {
  const list = state.allRsvps.filter(r => r.eventId === eventId);
  return { yes: list.filter(r => r.response === "yes").length, no: list.filter(r => r.response === "no").length, list };
}

/* ---------------------------- actions: guest sign-up ---------------------------- */

let joining = false;
async function submitGuestRsvp(form) {
  const eventId = state.eventId;
  const fd = new FormData(form);
  const name = fd.get("name").trim();
  const phone = fd.get("phone").trim();
  const partySize = Number(fd.get("partySize"));
  if (!name || !phone || !Number.isInteger(partySize) || partySize < 1 || partySize > 10) {
    setNotice("error", "Please give your name, mobile number, and 1 to 10 people.");
    return;
  }
  if (!fd.get("consent")) { setNotice("error", "Please agree to the privacy notice."); return; }
  if (joining) return;
  joining = true;
  try {
    await addDoc(collection(db, "guestRsvps"), {
      eventId, name, phone, partySize, consent: true, createdAt: serverTimestamp()
    });
    state.joined[eventId] = true;
    render();
  } catch (e) { console.error(e); setNotice("error", "Couldn't sign you up — please try again."); }
  finally { joining = false; }
}

async function deleteGuest(id) {
  try { await deleteDoc(doc(db, "guestRsvps", id)); setNotice("success", "Guest removed."); }
  catch (e) { console.error(e); setNotice("error", "Couldn't remove — try again."); }
}

function renderEvent() {
  const e = state.events.find(ev => ev.id === state.eventId);
  let join = "";
  if (e) {
    if (e.status === "completed") join = `<p class="fine-print">This event has ended.</p>`;
    else if (state.currentMember) join = `<p><a class="link" href="#/memberDashboard">RSVP from your dashboard</a></p>`;
    else if (!e.openToPublic) join = `<p>This event is for registered families. <a class="link" href="#/login">Log in to RSVP</a>.</p>`;
    else if (state.joined[e.id]) join = `<div class="rsvp-status rsvp-yes">${ico("check")} You're on the list. See you there!</div>`;
    else join = `
      <form id="guest-form" data-key="${e.id}" class="card form-card">
        <h2>Join this event</h2>
        <label>Your full name *<input name="name" required maxlength="100" autocomplete="name" /></label>
        <label>Mobile number *<input type="tel" name="phone" required maxlength="30" autocomplete="tel" /></label>
        <label>How many people, including you? *<input type="number" name="partySize" min="1" max="10" value="1" required inputmode="numeric" autocomplete="off" /></label>
        <label class="check"><input type="checkbox" name="consent" required /> <span>I agree to the <a class="link" href="#/privacy" target="_blank">privacy notice</a>.</span></label>
        <button type="submit" class="btn btn-primary btn-lg full-width">Count me in</button>
      </form>`;
  }
  return `
  ${navBar("event")}
  <main id="main" tabindex="-1">
    <section class="section narrow-section">
      <div class="wrap wrap-narrow">
        ${e ? `${publicEventCard(e, false)}${join}`
            : `<p class="empty">${state.eventsLoaded ? "That event isn't available." : "Loading event…"}</p>`}
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderPrivacy() {
  return `
  ${navBar("privacy")}
  <main id="main" tabindex="-1">
    <section class="section narrow-section">
      <div class="wrap wrap-narrow">
        <h1>Privacy notice</h1>
        <p>Gentle Angels Down Syndrome of Calamba (GADs) collects only what you type into our forms.</p>
        <h3>What we collect</h3>
        <p>Family registration: names, relationship, email, phone, address, any notes you add, and that a family member has Down syndrome.
        Event sign-up: your name, mobile number, and how many people are coming.</p>
        <h3>Why, and who sees it</h3>
        <p>To review registrations, organize events, and contact you. Only GADs organizers can see it. It is stored with Google Firebase.</p>
        <h3>Your rights</h3>
        <p>Under the Data Privacy Act of 2012 you may ask to see, correct, or delete your information.
        Use the details on our <a class="link" href="#/contact">Contact page</a>.
        Registered families can delete their account and data at any time from their dashboard, or see
        <a class="link" href="delete-account.html">how to request deletion</a>.</p>
      </div>
    </section>
  </main>
  ${footer()}`;
}

/* ---------------------------- rendering ---------------------------- */

function statusPill(status) {
  const map = {
    pending: ["Pending", "pill-pending"], approved: ["Approved", "pill-approved"],
    declined: ["Declined", "pill-declined"], active: ["Active", "pill-approved"],
    revoked: ["Revoked", "pill-declined"], upcoming: ["Upcoming", "pill-upcoming"],
    ongoing: ["Ongoing", "pill-ongoing"], completed: ["Completed", "pill-completed"]
  };
  const [label, cls] = map[status] || [status, ""];
  return `<span class="pill ${cls}">${label}</span>`;
}

// Where a signed-in person's "dashboard" lives (null when signed out).
function dashView() {
  return state.isAdmin ? "adminDashboard" : state.currentMember ? "memberDashboard" : null;
}

function navBar(active) {
  const dash = dashView();
  return `
  <header class="site-header">
    <div class="wrap nav-inner">
      <a class="brand" href="#/home" data-nav="home">
        <img src="${LOGO_SRC}" alt="" class="brand-logo" width="42" height="42" />
        <div class="brand-text">
          <span class="brand-title">Gentle Angels</span>
          <span class="brand-sub">Down Syndrome of Calamba</span>
        </div>
      </a>
      <nav class="nav-links">
        <a href="#/home" data-nav="home" class="${active === 'home' ? 'active' : ''}">Home</a>
        <a href="#/about" data-nav="about" class="${active === 'about' ? 'active' : ''}">About</a>
        <a href="#/contact" data-nav="contact" class="${active === 'contact' ? 'active' : ''}">Contact</a>
      </nav>
      <div class="nav-actions nav-actions-public">
        ${dash
          ? `<button class="btn btn-ghost" data-logout="1">Log out</button>
             <button class="btn btn-primary" data-nav="${dash}">My dashboard</button>`
          : `<button class="btn btn-ghost" data-nav="login">Member Login</button>
             <button class="btn btn-primary" data-nav="register">Register</button>`}
      </div>
      <button class="mobile-menu-btn" data-mobile-toggle="1" aria-label="Menu" aria-expanded="${state.mobileNavOpen}" aria-controls="mobile-nav">
        <span></span><span></span><span></span>
      </button>
    </div>
    <div id="mobile-nav" class="mobile-nav-panel ${state.mobileNavOpen ? 'open' : ''}" ${state.mobileNavOpen ? "" : "inert"}>
      <a href="#/home" data-nav="home" class="${active === 'home' ? 'active' : ''}">Home</a>
      <a href="#/about" data-nav="about" class="${active === 'about' ? 'active' : ''}">About</a>
      <a href="#/contact" data-nav="contact" class="${active === 'contact' ? 'active' : ''}">Contact</a>
      ${dash
        ? `<a href="#/${dash}" data-nav="${dash}">My dashboard</a>
           <button class="btn btn-primary full-width" data-logout="1">Log out</button>`
        : `<a href="#/login" data-nav="login" class="${active === 'login' ? 'active' : ''}">Member Login</a>
           <button class="btn btn-primary full-width" data-nav="register">Register</button>`}
    </div>
  </header>`;
}

function noticeBanner() {
  if (!state.notice) return "";
  return `<div class="notice notice-${state.notice.kind}" aria-hidden="true">${escapeHtml(state.notice.text)}</div>`;
}

const MONTHS_SHORT = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
function dateParts(dateStr) {
  const [y, m, d] = String(dateStr || "").split("-").map(Number);
  if (!y || !m || !d) return { day: "", mon: "" };
  return { day: String(d).padStart(2, "0"), mon: MONTHS_SHORT[m - 1] };
}

function sortedOpenEvents() {
  return state.events
    .filter(e => e.status !== "completed")
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
}

function photoFigure(src, alt, eager) {
  return `<figure class="shot"><img src="${src}" alt="${escapeHtml(alt)}" width="1200" height="900" loading="${eager ? "eager" : "lazy"}" /></figure>`;
}

function fixtureRow(e) {
  const p = dateParts(e.date);
  return `
  <li class="fixture">
    <div class="fx-date" aria-hidden="true"><b>${p.day}</b><span>${p.mon}</span></div>
    <div class="fx-body">
      <h3>${escapeHtml(e.title)}</h3>
      <p class="event-meta">${ico("calendar")} ${fmtDate(e.date)}${e.time ? " · " + fmtTime(e.time) : ""}</p>
      <p class="event-meta">${ico("pin")} ${escapeHtml(e.location)}</p>
      ${e.description ? `<p class="event-desc">${escapeHtml(e.description)}</p>` : ""}
    </div>
    <a class="btn ${e.openToPublic ? "btn-primary" : "btn-outline"} btn-sm fx-go" href="#/event/${e.id}">${e.openToPublic ? "Join this event" : "View event"}</a>
  </li>`;
}

function renderHome() {
  const upcoming = sortedOpenEvents();
  const next = upcoming[0];
  const p = next ? dateParts(next.date) : null;
  const ticket = next ? `
    <a class="ticket" href="#/event/${next.id}">
      <span class="ticket-label">Next event</span>
      <span class="ticket-date" aria-hidden="true"><b>${p.day}</b><span>${p.mon}</span></span>
      <span class="ticket-main"><strong>${escapeHtml(next.title)}</strong>
        <span>${fmtDate(next.date)}${next.time ? " · " + fmtTime(next.time) : ""} · ${escapeHtml(next.location)}</span></span>
      <span class="ticket-go">${next.openToPublic ? "Join this event" : "View event"} →</span>
    </a>` : `
    <a class="ticket" href="#/register">
      <span class="ticket-label">Next event</span>
      <span class="ticket-main"><strong>No event posted yet</strong><span>Register your family and we'll welcome you at the next gathering.</span></span>
      <span class="ticket-go">Register →</span>
    </a>`;

  const gallery = state.eventPhotos.length
    ? state.eventPhotos.slice(0, 5).map(ph => photoFigure(ph.url, "Photo from a GADs event", false))
    : [HERO_PHOTOS[1], HERO_PHOTOS[3], HERO_PHOTOS[4], HERO_PHOTOS[5], HERO_PHOTOS[0]].map(src => photoFigure(src, "GADs members and families together", false));

  return `
  ${navBar("home")}
  <main id="main" tabindex="-1">
    <section class="cover">
      <div class="wrap">
        <h1>Every gentle angel deserves <span class="hl">a place to belong.</span></h1>
        <div class="cover-row">
          <p class="lead">Gentle Angels Down Syndrome of Calamba (GADs) is a community of families in Calamba, Laguna,
          supporting individuals with Down syndrome through friendship, advocacy, and shared milestones.</p>
          <div class="hero-actions">
            <button class="btn btn-primary btn-lg" data-nav="register">Join our community</button>
            <button class="btn btn-outline btn-lg" data-nav="about">Learn more</button>
          </div>
        </div>
        <div class="cover-photos">
          ${photoFigure(HERO_PHOTOS[0], "GADs members and families at an event", true)}
          ${photoFigure(HERO_PHOTOS[2], "GADs members hugging after a game", true)}
          ${photoFigure(HERO_PHOTOS[4], "GADs members celebrating together", true)}
        </div>
        ${ticket}
      </div>
    </section>

    <section class="section">
      <div class="wrap split">
        <div class="split-head">
          <h2>Proud members of Special Olympics</h2>
          <p class="lead">GADs is part of the Special Olympics movement, giving our members year-round access to sports
          training and competition, and a bigger stage to show what they can do.</p>
        </div>
        <ul class="pillars">
          <li><h3>Training</h3><p>Regular practices that build skill, confidence, and teamwork.</p></li>
          <li><h3>Inclusion</h3><p>A welcoming space where every family knows they're not alone.</p></li>
          <li><h3>Competition</h3><p>Chances to compete, celebrate, and be seen, on and off the field.</p></li>
        </ul>
      </div>
    </section>

    <section class="section section-paper">
      <div class="wrap">
        <div class="section-head">
          <h2>Upcoming events</h2>
          <button class="btn btn-ghost" data-nav="${dashView() || "login"}">${dashView() ? "Open your dashboard →" : "Members, log in to RSVP →"}</button>
        </div>
        ${upcoming.length ? `<ul class="fixtures">${upcoming.slice(0, 4).map(fixtureRow).join("")}</ul>` : `<p class="empty">No events posted yet. Check back soon.</p>`}
      </div>
    </section>

    <section class="section">
      <div class="wrap">
        <h2>Moments from our events</h2>
        <div class="mosaic">${gallery.join("")}</div>
      </div>
    </section>

    <section class="join">
      <div class="wrap join-inner">
        <div class="join-copy">
          <h2>Your family belongs here.</h2>
          <p>Register once and our team will review and welcome you in.</p>
          <button class="btn btn-primary btn-lg" data-nav="register">Register your family</button>
        </div>
        <ol class="steps">
          <li><strong>Register</strong><span>Tell us about your family and choose a password.</span></li>
          <li><strong>We review</strong><span>The GADs team approves each family personally.</span></li>
          <li><strong>Log in</strong><span>See events, RSVP, and read announcements.</span></li>
        </ol>
      </div>
    </section>
  </main>
  ${footer()}`;
}

// Used on a single event's own page.
function publicEventCard(e, withLink) {
  const H = withLink === false ? "h1" : "h3";
  const p = dateParts(e.date);
  return `
  <div class="event-card ticket-card">
    <div class="fx-date" aria-hidden="true"><b>${p.day}</b><span>${p.mon}</span></div>
    <div>
      <div class="event-top">${statusPill(e.status)}</div>
      <${H}>${escapeHtml(e.title)}</${H}>
      <p class="event-meta">${ico("calendar")} ${fmtDate(e.date)}${e.time ? " · " + fmtTime(e.time) : ""}</p>
      <p class="event-meta">${ico("pin")} ${escapeHtml(e.location)}</p>
      ${e.description ? `<p class="event-desc">${escapeHtml(e.description)}</p>` : ""}
      ${withLink !== false ? `<a class="${e.openToPublic ? "btn btn-primary btn-sm" : "link small"}" href="#/event/${e.id}">${e.openToPublic ? "Join this event" : "View event"}</a>` : ""}
    </div>
  </div>`;
}

function pageHead(title, lead) {
  return `
    <section class="page-head">
      <div class="wrap">
        <h1>${title}</h1>
        <p class="lead">${lead}</p>
      </div>
    </section>`;
}

function renderAbout() {
  return `
  ${navBar("about")}
  <main id="main" tabindex="-1">
    ${pageHead("Who we are", "GADs was formed in Calamba by families who wanted their loved ones with Down syndrome to grow up surrounded by community: not in spite of their diagnosis, but celebrated alongside it.")}
    <section class="section">
      <div class="wrap about-grid">
        ${photoFigure(HERO_PHOTOS[2], "GADs members hugging after a game", false)}
        <div class="about-text">
          <h2>Our mission</h2>
          <p>To support individuals with Down syndrome and their families in Calamba through fellowship,
          advocacy, learning sessions, and sports, so no family walks this journey alone.</p>
          <h2>Special Olympics</h2>
          <p>As part of the Special Olympics movement, GADs gives our members access to organized training
          and competition, building confidence, fitness, and friendship through sport.</p>
          <button class="btn btn-primary" data-nav="register">Join our community</button>
        </div>
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderContact() {
  return `
  ${navBar("contact")}
  <main id="main" tabindex="-1">
    ${pageHead("We'd love to hear from you", "Questions about joining, events, or partnering with GADs? Reach out any time.")}
    <section class="section">
      <div class="wrap contact-grid">
        <div class="contact-card"><div class="contact-icon">${ico("pin")}</div><h2>Location</h2><p>Calamba, Laguna, Philippines</p></div>
        <a class="contact-card" href="mailto:alicealzona.016@gmail.com"><div class="contact-icon">${ico("mail")}</div><h2>Email</h2><p>alicealzona.016@gmail.com</p></a>
        <a class="contact-card" href="tel:+639173037810"><div class="contact-icon">${ico("phone")}</div><h2>Phone / Messenger</h2><p>(+63917-303-7810)</p></a>
      </div>
    </section>
  </main>
  ${footer()}`;
}

function footer() {
  return `
  <footer class="site-footer">
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <img src="${LOGO_SRC}" alt="" class="brand-logo" width="42" height="42" />
        <div><strong>Gentle Angels Down Syndrome of Calamba</strong>
        <p>Calamba, Laguna, Philippines</p></div>
      </div>
      <div class="footer-links">
        <a href="#/about" data-nav="about">About</a>
        <a href="#/contact" data-nav="contact">Contact</a>
        <a href="#/${dashView() || 'login'}" data-nav="${dashView() || 'login'}">${dashView() ? "My dashboard" : "Member Login"}</a>
        <a href="#/privacy" data-nav="privacy">Privacy</a>
        <a href="#/adminLogin" data-nav="adminLogin" class="footer-admin">Admin</a>
      </div>
    </div>
  </footer>`;
}

function authAside() {
  return `
  <aside class="auth-aside">
    ${photoFigure(HERO_PHOTOS[3], "GADs members and families together", false)}
    <ol class="steps steps-compact">
      <li><strong>Register</strong><span>Tell us about your family and choose a password.</span></li>
      <li><strong>We review</strong><span>The GADs team approves each family.</span></li>
      <li><strong>Log in</strong><span>See events, RSVP, and read announcements.</span></li>
    </ol>
  </aside>`;
}

function renderRegister() {
  return `
  ${navBar("register")}
  <main id="main" tabindex="-1">
    <section class="section">
      <div class="wrap auth">
        <div class="auth-main">
          <h1>Register your family</h1>
          <p class="lead">Fill this in and choose a password now. Our team will review your registration, and once
          approved you can log in right away with the password you set below.</p>
          <form id="register-form" class="card form-card">
            <label>Parent / Guardian full name *<input name="guardianName" required autocomplete="name" /></label>
            <label>Name of family member with Down syndrome *<input name="memberName" required autocomplete="off" /></label>
            <label>Relationship to member<input name="relationship" placeholder="e.g. Mother, Father, Sibling…" autocomplete="off" /></label>
            <div class="two-col">
              <label>Email address *<input type="email" name="email" required autocomplete="email" spellcheck="false" /></label>
              <label>Phone number *<input type="tel" name="phone" required autocomplete="tel" inputmode="tel" /></label>
            </div>
            <label>Home address *<input name="address" required placeholder="House/Street, Barangay, City…" autocomplete="street-address" /></label>
            <div class="two-col">
              <label>Create a password *<input type="password" name="password" minlength="6" required autocomplete="new-password" /></label>
              <label>Confirm password *<input type="password" name="confirmPassword" minlength="6" required autocomplete="new-password" /></label>
            </div>
            <p class="fine-print">At least 6 characters. You'll use this to log in once you're approved.</p>
            <label>Anything you'd like us to know<textarea name="notes" rows="3"></textarea></label>
            <label class="check"><input type="checkbox" name="consent" required /> <span>I agree to the <a class="link" href="#/privacy" target="_blank">privacy notice</a>, including GADs keeping information about my family member with Down syndrome.</span></label>
            <button type="submit" class="btn btn-primary btn-lg full-width">Submit registration</button>
          </form>
        </div>
        ${authAside()}
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderRegisterSuccess() {
  return `
  ${navBar("register")}
  <main id="main" tabindex="-1">
    <section class="section center-section">
      <div class="wrap wrap-narrow center">
        <div class="big-emoji">${ico("heart")}</div>
        <h1>Thank you!</h1>
        <p class="lead">Your registration is in. Our team will review it, and once you're approved you can log in
        to the member dashboard right away with the password you just created.</p>
        <button class="btn btn-outline" data-nav="home">Back to home</button>
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderLogin() {
  return `
  ${navBar("login")}
  <main id="main" tabindex="-1">
    <section class="section">
      <div class="wrap auth">
        <div class="auth-main">
          <h1>Log in to your dashboard</h1>
          <p class="lead">Use the email you registered with, and the password you set.</p>
          <form id="login-form" class="card form-card">
            <label>Email address<input type="email" name="email" required autocomplete="email" spellcheck="false" /></label>
            <label>Password<input type="password" name="password" required autocomplete="current-password" /></label>
            <button type="submit" class="btn btn-primary btn-lg full-width">Log in</button>
          </form>
          <p class="fine-print"><button class="link small" id="forgot-btn" type="button">Forgot your password?</button></p>
          <p class="fine-print">Not registered yet? <a href="#/register" data-nav="register" class="link">Register here</a>.</p>
        </div>
        <aside class="auth-aside">${photoFigure(HERO_PHOTOS[1], "GADs members and families together", false)}</aside>
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderAdminLogin() {
  return `
  ${navBar("adminLogin")}
  <main id="main" tabindex="-1">
    <section class="section">
      <div class="wrap wrap-narrow">
        <h1>Organizer login</h1>
        <form id="admin-login-form" class="card form-card">
          <label>Admin email<input type="email" name="email" required autocomplete="email" spellcheck="false" /></label>
          <label>Password<input type="password" name="password" required autocomplete="current-password" /></label>
          <button type="submit" class="btn btn-primary btn-lg full-width">Log in</button>
        </form>
      </div>
    </section>
  </main>
  ${footer()}`;
}

function renderMemberDashboard() {
  const m = state.currentMember;
  const sorted = [...state.events].sort((a, b) => (a.date + (a.time||"")).localeCompare(b.date + (b.time||"")));
  const groups = { upcoming: [], ongoing: [], completed: [] };
  sorted.forEach(e => groups[e.status] && groups[e.status].push(e));

  const nextUp = [...groups.ongoing, ...groups.upcoming]
    .sort((a, b) => (a.date + (a.time||"")).localeCompare(b.date + (b.time||"")))[0] || null;

  const card = (e) => {
    const mine = getMyRsvp(e.id);
    const canRsvp = e.status !== "completed";
    return `
    <div class="event-card dash-card">
      <div class="event-top">${statusPill(e.status)}</div>
      <h3>${escapeHtml(e.title)}</h3>
      <p class="event-meta">${ico("calendar")} ${fmtDate(e.date)}${e.time ? " · " + fmtTime(e.time) : ""}</p>
      <p class="event-meta">${ico("pin")} ${escapeHtml(e.location)}</p>
      ${e.description ? `<p class="event-desc">${escapeHtml(e.description)}</p>` : ""}
      ${canRsvp ? `
        ${mine
          ? `<div class="rsvp-status rsvp-${mine.response}">
               ${mine.response === "yes" ? `${ico("check")} You're going!` : `${ico("x")} Not attending`}
               <button class="link small" data-rsvp-open="${e.id}" data-rsvp-title="${escapeHtml(e.title)}">Change</button>
             </div>`
          : `<button class="btn btn-primary full-width" data-rsvp-open="${e.id}" data-rsvp-title="${escapeHtml(e.title)}">Will you join?</button>`}
        <button class="link small ics-link" data-ics="${e.id}">${ico("calendar")} Add to Calendar</button>
        <a class="link small" href="#/event/${e.id}">Event link</a>
      ` : `<p class="fine-print">This event has ended.</p>`}
    </div>`;
  };

  const nextUpBannerHTML = () => {
    if (!nextUp) return "";
    const mine = getMyRsvp(nextUp.id);
    return `
    <div class="next-up-banner">
      <span class="next-up-label">${nextUp.status === "ongoing" ? "Happening now" : "Next up"}</span>
      <h2>${escapeHtml(nextUp.title)}</h2>
      <p class="next-up-meta">${ico("calendar")} ${fmtDate(nextUp.date)}${nextUp.time ? " · " + fmtTime(nextUp.time) : ""} &nbsp;·&nbsp; ${ico("pin")} ${escapeHtml(nextUp.location)}</p>
      <div class="next-up-actions">
        ${mine
          ? `<span class="rsvp-status rsvp-${mine.response} inline">${mine.response === "yes" ? `${ico("check")} You're going!` : `${ico("x")} Not attending`}</span>
             <button class="link small light" data-rsvp-open="${nextUp.id}" data-rsvp-title="${escapeHtml(nextUp.title)}">Change</button>`
          : `<button class="btn btn-primary" data-rsvp-open="${nextUp.id}" data-rsvp-title="${escapeHtml(nextUp.title)}">Will you join?</button>`}
        <button class="btn btn-outline light" data-ics="${nextUp.id}">${ico("calendar")} Add to Calendar</button>
      </div>
    </div>`;
  };

  const announcementsHTML = () => {
    if (!state.announcements.length) return "";
    return `
    <div class="announcements-block">
      <h2 class="section-sub">Announcements</h2>
      <div class="announcement-list">
        ${state.announcements.slice(0, 5).map(a => `
          <div class="announcement-card">
            <h3>${escapeHtml(a.title)}</h3>
            <p>${escapeHtml(a.body)}</p>
          </div>`).join("")}
      </div>
    </div>`;
  };

  const addressHTML = () => {
    if (state.editingAddress) {
      return `
      <div class="address-block card form-card">
        <h2 class="section-sub">My address</h2>
        <form id="address-form">
          <label>Home address<textarea name="address" rows="2" required>${escapeHtml(m.address || "")}</textarea></label>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary btn-sm">Save</button>
            <button type="button" class="btn btn-outline btn-sm" data-cancel-address="1">Cancel</button>
          </div>
        </form>
      </div>`;
    }
    return `
    <div class="address-block card form-card">
      <h2 class="section-sub">My address</h2>
      <p>${m.address ? escapeHtml(m.address) : `<span class="fine-print">No address on file.</span>`}</p>
      <button class="link small" data-edit-address="1">${m.address ? "Edit address" : "Add address"}</button>
    </div>`;
  };

  const deleteHTML = () => state.deletingAccount ? `
    <div class="address-block card form-card danger-card">
      <h2 class="section-sub">Delete my account</h2>
      <p>This permanently deletes your login, your family's details and all your RSVPs. It can't be undone.</p>
      <form id="delete-account-form" data-key="del">
        <label>Type your password to confirm<input type="password" name="password" autocomplete="current-password" required /></label>
        <div class="form-actions">
          <button type="submit" class="btn btn-danger btn-sm">Yes, delete everything</button>
          <button type="button" class="btn btn-outline btn-sm" data-cancel-delete="1">Cancel</button>
        </div>
      </form>
    </div>` : `
    <p class="fine-print delete-line">Need to leave GADs? <button class="link small" data-start-delete="1">Delete my account and data</button></p>`;

  return `
  <header class="site-header">
    <div class="wrap nav-inner">
      <a class="brand" href="#/home" data-nav="home" aria-label="Gentle Angels, Member Dashboard, go to home"><img src="${LOGO_SRC}" class="brand-logo" alt="" width="42" height="42"/>
        <div class="brand-text"><span class="brand-title">Gentle Angels</span><span class="brand-sub">Member Dashboard</span></div>
      </a>
      <div class="nav-actions nav-actions-dash">
        <span class="welcome-name">Hi, ${escapeHtml(m.guardianName.split(" ")[0])}</span>
        <button class="btn btn-ghost" data-logout="1">Log out</button>
      </div>
    </div>
  </header>
  <main id="main" tabindex="-1">
    <section class="section">
      <div class="wrap">
        <h1 class="sr-only">Member dashboard</h1>
        ${nextUpBannerHTML()}
        ${announcementsHTML()}
        ${addressHTML()}
        <h2 class="section-sub">Upcoming events</h2>
        ${groups.upcoming.length ? `<div class="event-grid">${groups.upcoming.map(card).join("")}</div>` : `<p class="empty">No upcoming events right now — check back soon.</p>`}
        ${groups.ongoing.length ? `<h2 class="section-sub">Happening now</h2><div class="event-grid">${groups.ongoing.map(card).join("")}</div>` : ""}
        ${groups.completed.length ? `<h2 class="section-sub">Past events</h2><div class="event-grid">${groups.completed.map(card).join("")}</div>` : ""}
        ${deleteHTML()}
      </div>
    </section>
  </main>
  ${rsvpModal()}`;
}

/* RSVP modal — closes only on overlay-background click or explicit Cancel,
   never on clicks inside the card, so Yes/No buttons always reach the
   delegated document click listener. */
function rsvpModal() {
  if (!state.modal) return "";
  return `
  <div class="modal-overlay" id="modal-overlay">
    <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <h3 id="modal-title">Will you join</h3>
      <p class="modal-event-title">${escapeHtml(state.modal.title)}?</p>
      <div class="modal-actions">
        <button class="btn btn-primary" data-rsvp-yes="${state.modal.eventId}">Yes, count me in</button>
        <button class="btn btn-outline" data-rsvp-no="${state.modal.eventId}">Can't make it</button>
      </div>
      <button class="link small modal-cancel" data-modal-close="1">Cancel</button>
    </div>
  </div>`;
}

function renderAdminDashboard() {
  const pending = state.registrations.filter(r => r.status === "pending");
  const decidedRegs = state.registrations.filter(r => r.status !== "pending");
  const active = state.members.filter(m => m.status === "active");
  const revoked = state.members.filter(m => m.status === "revoked");

  const tabs = `
  <div class="admin-tabs">
    <button class="tab ${state.adminTab === 'pending' ? 'active' : ''}" data-admin-tab="pending">
      Pending ${pending.length ? `<span class="tab-count">${pending.length}</span>` : ""}
    </button>
    <button class="tab ${state.adminTab === 'members' ? 'active' : ''}" data-admin-tab="members">Members</button>
    <button class="tab ${state.adminTab === 'events' ? 'active' : ''}" data-admin-tab="events">Events</button>
    <button class="tab ${state.adminTab === 'announcements' ? 'active' : ''}" data-admin-tab="announcements">Announcements</button>
  </div>`;

  let body = "";
  if (state.adminTab === "pending") {
    body = pending.length ? `
      <div class="table-wrap"><table class="admin-table">
        <thead><tr><th>Guardian</th><th>Member</th><th>Contact</th><th>Address</th><th>Notes</th><th>Action</th></tr></thead>
        <tbody>
          ${pending.map(r => `
            <tr>
              <td>${escapeHtml(r.guardianName)}<br><span class="fine-print">${escapeHtml(r.relationship||"")}</span></td>
              <td>${escapeHtml(r.memberName)}</td>
              <td>${escapeHtml(r.email)}<br><span class="fine-print">${escapeHtml(r.phone)}</span></td>
              <td class="notes-cell">${escapeHtml(r.address || "—")}</td>
              <td class="notes-cell">${escapeHtml(r.notes || "—")}</td>
              <td class="actions-cell">
                <button class="btn btn-primary btn-sm" data-approve="${r.id}">Approve</button>
                <button class="btn btn-outline btn-sm" data-decline="${r.id}">Decline</button>
              </td>
            </tr>`).join("")}
        </tbody>
      </table></div>` : `<p class="empty">No pending registrations.</p>`;

    if (decidedRegs.length) {
      body += `<h3 class="section-sub">Past applications</h3><div class="table-wrap"><table class="admin-table">
        <thead><tr><th>Guardian</th><th>Member</th><th>Status</th><th></th></tr></thead>
        <tbody>${decidedRegs.map(r => `<tr><td>${escapeHtml(r.guardianName)}</td><td>${escapeHtml(r.memberName)}</td><td>${statusPill(r.status)}</td><td class="actions-cell"><button class="btn btn-outline btn-sm" data-delete-registration="${r.id}">Delete</button></td></tr>`).join("")}</tbody>
      </table></div>`;
    }
  }

  if (state.adminTab === "members") {
    const row = (m, showActions) => `
      <tr>
        <td>${escapeHtml(m.guardianName)}<br><span class="fine-print">${escapeHtml(m.relationship||"")}</span></td>
        <td>${escapeHtml(m.memberName)}</td>
        <td>${escapeHtml(m.email)}<br><span class="fine-print">${escapeHtml(m.phone)}</span></td>
        <td class="fine-print">${escapeHtml(m.address || "—")}</td>
        <td>${statusPill(m.status)}</td>
        <td class="actions-cell">${showActions ? `
          <button class="btn btn-outline btn-sm" data-resend="${escapeHtml(m.email)}">Resend reset email</button>
          <button class="btn btn-outline btn-sm" data-revoke="${m.id}">Revoke</button>` : ""}
          <button class="btn btn-outline btn-sm" data-delete-member="${m.id}">Delete</button></td>
      </tr>`;
    body = `
      <div class="table-wrap"><table class="admin-table">
        <thead><tr><th>Guardian</th><th>Member</th><th>Contact</th><th>Address</th><th>Status</th><th></th></tr></thead>
        <tbody>${active.map(m => row(m, true)).join("")}${revoked.map(m => row(m, false)).join("")}</tbody>
      </table></div>
      ${!active.length && !revoked.length ? `<p class="empty">No members yet.</p>` : ""}
      <p class="fine-print" style="margin-top:14px">To fully delete a revoked member's login, remove them in the
        Firebase console under <strong>Authentication → Users</strong>.</p>`;
  }

  if (state.adminTab === "events") {
    const editing = state.editingEventId ? state.events.find(e => e.id === state.editingEventId) : null;
    const sorted = [...state.events].sort((a, b) => (a.date + (a.time||"")).localeCompare(b.date + (b.time||"")));

    body = `
      <div id="event-form-anchor" class="card form-card event-form">
        <h3>${editing ? "Edit event" : "Create a new event"}</h3>
        <form id="event-form" data-key="${editing ? editing.id : "new"}">
          <label>Title *<input name="title" required autocomplete="off" value="${editing ? escapeHtml(editing.title) : ""}" /></label>
          <div class="two-col">
            <label>Date *<input type="date" name="date" required value="${editing ? editing.date : ""}" /></label>
            <label>Time<input type="time" name="time" value="${editing ? (editing.time||"") : ""}" /></label>
          </div>
          <label>Location *<input name="location" required autocomplete="off" value="${editing ? escapeHtml(editing.location) : ""}" /></label>
          <label>Description<textarea name="description" rows="3">${editing ? escapeHtml(editing.description||"") : ""}</textarea></label>
          <label class="check"><input type="checkbox" name="openToPublic" ${editing?.openToPublic ? "checked" : ""} /> <span>Open to the public (people without an account can join)</span></label>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">${editing ? "Save changes" : "Create event"}</button>
            ${editing ? `<button type="button" class="btn btn-outline" data-cancel-edit="1">Cancel</button>` : ""}
          </div>
        </form>
      </div>

      <h3 class="section-sub">All events</h3>
      ${sorted.length ? sorted.map(e => {
        const c = rsvpCounts(e.id);
        const attendees = c.list.filter(r => r.response === "yes")
          .map(r => state.members.find(m => m.id === r.memberId)?.memberName || "—");
        const guests = state.guestRsvps.filter(g => g.eventId === e.id);
        const guestTotal = guests.reduce((n, g) => n + (g.partySize || 1), 0);
        return `
        <div class="admin-event-row">
          <div class="admin-event-info">
            <div class="event-top">${statusPill(e.status)}${e.openToPublic ? ` <span class="pill pill-ongoing">Public</span>` : ""}</div>
            <h4>${escapeHtml(e.title)}</h4>
            <p class="event-meta">${ico("calendar")} ${fmtDate(e.date)}${e.time ? " · " + fmtTime(e.time) : ""} &nbsp;·&nbsp; ${ico("pin")} ${escapeHtml(e.location)}</p>
            <p class="rsvp-tally">${ico("check")} ${c.yes} going &nbsp; ${ico("x")} ${c.no} not going</p>
            ${attendees.length ? `<p class="fine-print">Going: ${attendees.map(escapeHtml).join(", ")}</p>` : ""}
            ${e.openToPublic || guests.length ? `<p class="rsvp-tally">${ico("users")} ${guestTotal} guest${guestTotal === 1 ? "" : "s"}</p>` : ""}
            ${guests.map(g => `<p class="fine-print">${escapeHtml(g.name)} · ${escapeHtml(g.phone)} · ${Number(g.partySize)} coming <button class="link small" data-delete-guest="${g.id}">Remove</button></p>`).join("")}
            <p><a class="link small" href="#/event/${e.id}">Event link (open, then copy the address to share)</a></p>
          </div>
          <div class="admin-event-actions">
            <select data-status-select="${e.id}">
              <option value="upcoming" ${e.status==="upcoming"?"selected":""}>Upcoming</option>
              <option value="ongoing" ${e.status==="ongoing"?"selected":""}>In progress</option>
              <option value="completed" ${e.status==="completed"?"selected":""}>Completed</option>
            </select>
            <button class="btn btn-outline btn-sm" data-edit-event="${e.id}">Edit</button>
            <button class="btn btn-outline btn-sm" data-delete-event="${e.id}">Delete</button>
          </div>
          <div class="admin-event-photos">
            <label class="btn btn-outline btn-sm photo-upload-btn">
              ${ico("camera")} Upload Photo
              <input type="file" accept="image/*" data-photo-upload="${e.id}" hidden />
            </label>
            ${eventPhotosFor(e.id).length ? `<div class="photo-thumb-row">
              ${eventPhotosFor(e.id).map(p => `
                <div class="photo-thumb">
                  <img src="${p.url}" alt="" width="72" height="72" />
                  <button class="photo-thumb-remove" data-delete-photo="${p.id}" data-photo-path="${escapeHtml(p.storagePath)}">✕</button>
                </div>`).join("")}
            </div>` : `<p class="fine-print">No photos yet — upload some to showcase this event.</p>`}
          </div>
        </div>`;
      }).join("") : `<p class="empty">No events yet — create the first one above.</p>`}
    `;
  }

  if (state.adminTab === "announcements") {
    body = `
      <div class="card form-card">
        <h3>Post a new announcement</h3>
        <form id="announcement-form">
          <label>Title *<input name="title" required autocomplete="off" /></label>
          <label>Message *<textarea name="body" rows="3" required></textarea></label>
          <button type="submit" class="btn btn-primary">Post announcement</button>
        </form>
      </div>
      <h3 class="section-sub">Posted announcements</h3>
      ${state.announcements.length ? state.announcements.map(a => `
        <div class="admin-event-row">
          <div class="admin-event-info">
            <h4>${escapeHtml(a.title)}</h4>
            <p class="event-desc">${escapeHtml(a.body)}</p>
          </div>
          <div class="admin-event-actions">
            <button class="btn btn-outline btn-sm" data-delete-announcement="${a.id}">Delete</button>
          </div>
        </div>`).join("") : `<p class="empty">No announcements yet.</p>`}
    `;
  }

  return `
  <header class="site-header">
    <div class="wrap nav-inner">
      <a class="brand" href="#/home" data-nav="home" aria-label="Gentle Angels, Admin Panel, go to home"><img src="${LOGO_SRC}" class="brand-logo" alt="" width="42" height="42"/>
        <div class="brand-text"><span class="brand-title">Gentle Angels</span><span class="brand-sub">Admin Panel</span></div>
      </a>
      <div class="nav-actions nav-actions-dash"><button class="btn btn-ghost" data-logout="1">Log out</button></div>
    </div>
  </header>
  <main id="main" tabindex="-1">
    <section class="section">
      <div class="wrap">
        <h1 class="dash-title">Organizer dashboard</h1>
        ${tabs}
        <div class="admin-body">${body}</div>
      </div>
    </section>
  </main>`;
}

/* ---------------------------- decorative SVGs ---------------------------- */

function wingHeartSVG() {
  return `
  <svg viewBox="0 0 400 320" xmlns="http://www.w3.org/2000/svg">
    <path d="M200 90 C 170 40, 90 40, 70 100 C 50 160, 110 210, 200 270 C 290 210, 350 160, 330 100 C 310 40, 230 40, 200 90 Z"
      fill="none" stroke="var(--yellow-deep)" stroke-width="10" stroke-linecap="round"/>
    <path d="M120 150 C 60 130, 30 150, 10 180 C 50 185, 70 175, 90 190 C 60 195, 45 205, 30 225 C 70 225, 95 215, 115 200"
      fill="var(--navy)" opacity="0.9"/>
    <path d="M280 150 C 340 130, 370 150, 390 180 C 350 185, 330 175, 310 190 C 340 195, 355 205, 370 225 C 330 225, 305 215, 285 200"
      fill="var(--navy)" opacity="0.9"/>
    <ellipse cx="200" cy="185" rx="70" ry="55" fill="var(--coral)"/>
    <ellipse cx="200" cy="150" rx="78" ry="18" fill="var(--coral)" opacity="0.85"/>
  </svg>`;
}
function wingDivider() {
  return `<svg class="wing-divider" viewBox="0 0 1200 60" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M0,30 C 300,80 900,-20 1200,30 L1200,60 L0,60 Z" fill="var(--bg)"/>
  </svg>`;
}

/* ---------------------------- main render + events ---------------------------- */

// render() rebuilds the whole page, so remember what the visitor has typed
// and put it back afterwards.
function formId(f) { return f.id + ":" + (f.dataset.key || ""); }

function discardForm(id) {
  const f = document.getElementById(id);
  if (f) f.dataset.discard = "1";
}

function captureForms(root) {
  const saved = {};
  root.querySelectorAll("form[id]:not([data-discard])").forEach(f => {
    saved[formId(f)] = [...f.elements].filter(i => i.name && i.type !== "file").map(i => ({
      name: i.name, value: i.value, checked: i.checked,
      changed: i.type === "checkbox" ? i.checked !== i.defaultChecked : i.value !== i.defaultValue,
      focused: i === document.activeElement, start: i.selectionStart, end: i.selectionEnd
    }));
  });
  return saved;
}

function restoreForms(root, saved) {
  root.querySelectorAll("form[id]").forEach(f => {
    (saved[formId(f)] || []).forEach(v => {
      const input = f.elements[v.name];
      if (!input) return;
      if (v.changed) {
        if (input.type === "checkbox") input.checked = v.checked;
        else input.value = v.value;
      }
      if (v.focused) {
        input.focus({ preventScroll: true });
        if (v.start != null) input.setSelectionRange(v.start, v.end);
      }
    });
  });
}

function render() {
  const el = document.getElementById("app");
  if (state.booting || !state.authChecked) {
    el.innerHTML = `<div class="boot"><div class="spinner"></div><p>Loading GADs…</p></div>`;
    return;
  }
  let html = `<a class="skip-link" href="#main" data-skip="1">Skip to main content</a>` + noticeBanner();
  switch (state.view) {
    case "event": html += renderEvent(); break;
    case "privacy": html += renderPrivacy(); break;
    case "about": html += renderAbout(); break;
    case "contact": html += renderContact(); break;
    case "register": html += renderRegister(); break;
    case "registerSuccess": html += renderRegisterSuccess(); break;
    case "login":
    case "adminLogin":
      html += state.isAdmin ? renderAdminDashboard() : state.currentMember ? renderMemberDashboard()
        : state.view === "login" ? renderLogin() : renderAdminLogin();
      break;
    case "memberDashboard": html += state.currentMember ? renderMemberDashboard() : renderLogin(); break;
    case "adminDashboard": html += state.isAdmin ? renderAdminDashboard() : renderAdminLogin(); break;
    default: html += renderHome();
  }
  const saved = captureForms(el);
  el.innerHTML = html;
  restoreForms(el, saved);
  afterRender(el);
}

/* ---------------------------- motion ---------------------------- */

// render() rebuilds the page on every live update, so entrance animations use
// a negative delay (--elapsed) to resume where they were instead of restarting.
let viewKey = null, viewStart = 0;

function afterRender(root) {
  const key = state.view + "/" + (state.eventId || "");
  if (key !== viewKey) { viewKey = key; viewStart = performance.now(); }
  root.style.setProperty("--elapsed", ((performance.now() - viewStart) / 1000).toFixed(3) + "s");
  // Move keyboard focus into the RSVP dialog when it opens.
  if (state.modal && !document.activeElement?.closest(".modal-card")) {
    root.querySelector(".modal-card [data-rsvp-yes]")?.focus({ preventScroll: true });
  }
}

window.addEventListener("scroll", () => {
  document.body.classList.toggle("scrolled", window.scrollY > 12);
}, { passive: true });

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && state.modal) closeModal();
  if (ev.key === "Escape" && state.mobileNavOpen) { state.mobileNavOpen = false; render(); }
});

document.addEventListener("click", (ev) => {
  if (ev.target.closest("[data-skip]")) { ev.preventDefault(); document.getElementById("main")?.focus(); return; }
  const mobileToggle = ev.target.closest("[data-mobile-toggle]");
  if (mobileToggle) { state.mobileNavOpen = !state.mobileNavOpen; render(); return; }

  const nav = ev.target.closest("[data-nav]");
  if (nav) {
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey) return; // let "open in new tab" work
    ev.preventDefault();
    goto(nav.getAttribute("data-nav"));
    return;
  }

  const delGuest = ev.target.closest("[data-delete-guest]");
  if (delGuest) {
    if (confirm("Remove this guest?")) deleteGuest(delGuest.getAttribute("data-delete-guest"));
    return;
  }

  if (ev.target.closest("[data-logout]")) { logout(); return; }

  const approve = ev.target.closest("[data-approve]");
  if (approve) { approveRegistration(approve.getAttribute("data-approve")); return; }

  const decline = ev.target.closest("[data-decline]");
  if (decline) { declineRegistration(decline.getAttribute("data-decline")); return; }

  const revoke = ev.target.closest("[data-revoke]");
  if (revoke) { revokeMember(revoke.getAttribute("data-revoke")); return; }

  const delMember = ev.target.closest("[data-delete-member]");
  if (delMember) {
    if (confirm("Delete this member record? This can't be undone. (Their login will still exist in Firebase Authentication unless you also remove it there.)")) {
      deleteMember(delMember.getAttribute("data-delete-member"));
    }
    return;
  }

  const delRegistration = ev.target.closest("[data-delete-registration]");
  if (delRegistration) {
    if (confirm("Delete this registration record? This can't be undone.")) {
      deleteRegistration(delRegistration.getAttribute("data-delete-registration"));
    }
    return;
  }

  const resend = ev.target.closest("[data-resend]");
  if (resend) { resendReset(resend.getAttribute("data-resend")); return; }

  const tab = ev.target.closest("[data-admin-tab]");
  if (tab) { state.adminTab = tab.getAttribute("data-admin-tab"); render(); return; }

  const rsvpOpen = ev.target.closest("[data-rsvp-open]");
  if (rsvpOpen) { openRsvpModal(rsvpOpen.getAttribute("data-rsvp-open"), rsvpOpen.getAttribute("data-rsvp-title")); return; }

  const rsvpYes = ev.target.closest("[data-rsvp-yes]");
  if (rsvpYes) { submitRsvp(rsvpYes.getAttribute("data-rsvp-yes"), "yes"); return; }

  const rsvpNo = ev.target.closest("[data-rsvp-no]");
  if (rsvpNo) { submitRsvp(rsvpNo.getAttribute("data-rsvp-no"), "no"); return; }

  const icsBtn = ev.target.closest("[data-ics]");
  if (icsBtn) { addEventToCalendar(icsBtn.getAttribute("data-ics")); return; }

  const modalClose = ev.target.id === "modal-overlay" || ev.target.closest("[data-modal-close]");
  if (modalClose) { closeModal(); return; }

  const editEvent = ev.target.closest("[data-edit-event]");
  if (editEvent) { startEditEvent(editEvent.getAttribute("data-edit-event")); return; }

  const cancelEdit = ev.target.closest("[data-cancel-edit]");
  if (cancelEdit) { cancelEditEvent(); return; }

  const delEvent = ev.target.closest("[data-delete-event]");
  if (delEvent) {
    if (confirm("Delete this event? This can't be undone.")) deleteEvent(delEvent.getAttribute("data-delete-event"));
    return;
  }

  const delPhoto = ev.target.closest("[data-delete-photo]");
  if (delPhoto) {
    if (confirm("Remove this photo?")) deleteEventPhoto(delPhoto.getAttribute("data-delete-photo"), delPhoto.getAttribute("data-photo-path"));
    return;
  }

  const delAnnouncement = ev.target.closest("[data-delete-announcement]");
  if (delAnnouncement) {
    if (confirm("Delete this announcement?")) deleteAnnouncement(delAnnouncement.getAttribute("data-delete-announcement"));
    return;
  }

  if (ev.target.closest("[data-start-delete]")) { state.deletingAccount = true; render(); return; }
  if (ev.target.closest("[data-cancel-delete]")) { state.deletingAccount = false; render(); return; }

  const editAddress = ev.target.closest("[data-edit-address]");
  if (editAddress) { state.editingAddress = true; render(); return; }

  const cancelAddress = ev.target.closest("[data-cancel-address]");
  if (cancelAddress) { state.editingAddress = false; render(); return; }

  const forgotBtn = ev.target.closest("#forgot-btn");
  if (forgotBtn) {
    const emailInput = document.querySelector('#login-form input[name="email"]');
    forgotPassword(emailInput ? emailInput.value : "");
    return;
  }
});

document.addEventListener("change", (ev) => {
  const sel = ev.target.closest("[data-status-select]");
  if (sel) { setEventStatus(sel.getAttribute("data-status-select"), sel.value); return; }

  const photoInput = ev.target.closest("[data-photo-upload]");
  if (photoInput) {
    const eventId = photoInput.getAttribute("data-photo-upload");
    const file = photoInput.files && photoInput.files[0];
    uploadEventPhoto(eventId, file);
    photoInput.value = "";
  }
});

document.addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (ev.target.id === "register-form") submitRegistration(ev.target);
  if (ev.target.id === "guest-form") submitGuestRsvp(ev.target);
  if (ev.target.id === "login-form") {
    const fd = new FormData(ev.target);
    memberLogin(fd.get("email"), fd.get("password"));
  }
  if (ev.target.id === "admin-login-form") {
    const fd = new FormData(ev.target);
    adminLogin(fd.get("email"), fd.get("password"));
  }
  if (ev.target.id === "event-form") createOrUpdateEvent(ev.target);
  if (ev.target.id === "announcement-form") createAnnouncement(ev.target);
  if (ev.target.id === "delete-account-form") deleteMyAccount(new FormData(ev.target).get("password"));
  if (ev.target.id === "address-form") {
    const fd = new FormData(ev.target);
    updateMyAddress(fd.get("address"));
  }
});

readHash();
attachPublicListeners();
render();
