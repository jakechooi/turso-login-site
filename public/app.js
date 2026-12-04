const authView = document.getElementById("auth-view");
const dashboardView = document.getElementById("dashboard-view");

const tabLogin = document.getElementById("tab-login");
const tabRegister = document.getElementById("tab-register");
const formTitle = document.getElementById("form-title");
const formSubtitle = document.getElementById("form-subtitle");
const authForm = document.getElementById("auth-form");
const submitBtn = document.getElementById("submit-btn");
const statusMsg = document.getElementById("status-msg");
const passwordInput = document.getElementById("password");

const userDisplay = document.getElementById("user-display");
const userId = document.getElementById("user-id");
const userName = document.getElementById("user-name");
const logoutBtn = document.getElementById("logout-btn");

let mode = "login"; // "login" or "register"

function setStatus(message, type = "") {
  statusMsg.textContent = message;
  statusMsg.className = `status ${type}`.trim();
}

function switchMode(newMode) {
  mode = newMode;
  setStatus("");
  if (mode === "login") {
    tabLogin.classList.add("active");
    tabRegister.classList.remove("active");
    formTitle.textContent = "Welcome Back";
    formSubtitle.textContent = "Sign in to access your account.";
    submitBtn.textContent = "Log In";
    passwordInput.autocomplete = "current-password";
  } else {
    tabRegister.classList.add("active");
    tabLogin.classList.remove("active");
    formTitle.textContent = "Create Account";
    formSubtitle.textContent = "Register a new username and password.";
    submitBtn.textContent = "Create Account";
    passwordInput.autocomplete = "new-password";
  }
}

function showDashboard(user) {
  authView.classList.add("hidden");
  dashboardView.classList.remove("hidden");
  userDisplay.textContent = user.username;
  userId.textContent = user.id;
  userName.textContent = user.username;
}

function showAuth() {
  dashboardView.classList.add("hidden");
  authView.classList.remove("hidden");
  authForm.reset();
  setStatus("");
}

async function checkSession() {
  try {
    const res = await fetch("/api/me");
    if (res.ok) {
      const data = await res.json();
      showDashboard(data.user);
    } else {
      showAuth();
    }
  } catch {
    showAuth();
  }
}

tabLogin.addEventListener("click", () => switchMode("login"));
tabRegister.addEventListener("click", () => switchMode("register"));

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");
  submitBtn.disabled = true;

  const username = document.getElementById("username").value.trim();
  const password = passwordInput.value;
  const endpoint = mode === "login" ? "/api/login" : "/api/register";

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (!res.ok) {
      setStatus(data.error || "Request failed.", "error");
      return;
    }

    if (mode === "register") {
      switchMode("login");
      setStatus(data.message, "success");
    } else {
      showDashboard(data.user);
    }
  } catch {
    setStatus("Network error. Could not reach server.", "error");
  } finally {
    submitBtn.disabled = false;
  }
});

logoutBtn.addEventListener("click", async () => {
  await fetch("/api/logout", { method: "POST" });
  showAuth();
});

checkSession();