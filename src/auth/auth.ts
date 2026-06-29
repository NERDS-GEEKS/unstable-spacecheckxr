// ────────────────────────────────────────────────
// AUTH MODULE
// ────────────────────────────────────────────────

import { GOOGLE_CLIENT_ID, STORAGE_KEY, SEVEN_DAYS_MS } from "../data/constants";
import { supabase } from "../data/supabaseClient";
import { decodeJwt } from "../utils/utils";
import type { AuthData } from "../data/types";

declare const google: any;

// ────────────────────────────────────────────────
// DATABASE REGISTRATION
// ────────────────────────────────────────────────

async function registerUserInDatabase(
  name: string,
  email: string,
  userType?: string,
  role?: string,
  skills?: string,
  hobbies?: string,
  about?: string
): Promise<void> {
  try {
    console.log("📡 Registering user in database:", { name, email, userType });

    const { data, error } = await supabase
      .from('ar_ropin_users')
      .upsert({
        email,
        user_name: name,
        share_enabled: false,
        last_seen_at: new Date().toISOString(),
        role: userType || role || null,
        skills: skills || null,
        hobbies: hobbies || null,
        about: about || null
      }, { onConflict: 'email' });

    if (!error) {
      console.log("✅ User registered in database successfully");
      if (data && Array.isArray(data) && data.length > 0) {
        (window as any).APP_USER_DB_ID = data[0].id;
        if ((window as any).APP_USER) {
          (window as any).APP_USER.userId = data[0].id;
        }
        console.log("✅ User DB ID stored:", data[0].id);
      }
    } else {
      console.error("❌ Database registration FAILED:", error);
      alert("Something went wrong. Please try again.");
    }
  } catch (e) {
    console.error("❌ Failed to register user in database:", e);
  }
}

// ────────────────────────────────────────────────
// LOCAL STORAGE FUNCTIONS
// ────────────────────────────────────────────────

function checkLocalStorage(resolve: () => void): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;

    const data: AuthData = JSON.parse(raw);
    const now = Date.now();

    if (now - data.timestamp > SEVEN_DAYS_MS) {
      console.log("Auth session expired");
      localStorage.removeItem(STORAGE_KEY);
      return false;
    }

    window.APP_USER = {
      name: data.name,
      email: data.email,
      userType: data.userType,
      role: data.role,
      skills: data.skills,
      hobbies: data.hobbies,
      about: data.about
    };
    console.log("✅ Restored user from storage:", window.APP_USER);

    registerUserInDatabase(data.name, data.email, data.userType, data.role, data.skills, data.hobbies, data.about)
      .then(() => console.log("✅ DB registration verified on restore"))
      .catch((e) => console.warn("⚠️ DB registration on restore failed:", e));

    resolve();
    return true;
  } catch (e) {
    console.error("Storage parse error", e);
    localStorage.removeItem(STORAGE_KEY);
    return false;
  }
}

function saveToStorage(
  name: string,
  email: string,
  userType?: 'staff' | 'customer',
  role?: string,
  skills?: string,
  hobbies?: string,
  about?: string
) {
  const data: AuthData = { name, email, timestamp: Date.now(), userType, role, skills, hobbies, about };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

// ────────────────────────────────────────────────
// MAIN AUTH FUNCTION
// ────────────────────────────────────────────────

export async function initializeAuth(): Promise<void> {
  console.log("NavMe: initializeAuth called");
  return new Promise((resolve) => {
    if (checkLocalStorage(resolve)) {
      console.log("NavMe: Local storage check passed. Popup skipped.");
      return;
    }
    console.log("NavMe: Local storage check failed. Showing popup.");
    showRoleSelector(resolve);
  });
}

// ────────────────────────────────────────────────
// STEP 1 — Role Selector
// ────────────────────────────────────────────────

function showRoleSelector(resolve: () => void): void {
  const overlay = document.createElement("div");
  overlay.id = "auth-overlay";
  overlay.style.cssText = `
    position:fixed;inset:0;z-index:20000;
    display:flex;align-items:center;justify-content:center;
    font-family:-apple-system,BlinkMacSystemFont,'Inter','Segoe UI',sans-serif;
    background:linear-gradient(165deg, #f1f5f9 0%, #e2e8f0 50%, #f8fafc 100%);
  `;

  overlay.innerHTML = `
    <style>
      @keyframes authGridDrift {
        0%{ transform:translate(0,0); }
        100%{ transform:translate(40px,40px); }
      }
      @keyframes authCardIn {
        from{ opacity:0; transform:scale(0.96) translateY(16px); }
        to{ opacity:1; transform:scale(1) translateY(0); }
      }
      @keyframes authSpin { to{ transform:rotate(360deg); } }
      #auth-overlay::before {
        content:'';position:absolute;inset:-15%;
        background-image:
          linear-gradient(rgba(37,99,235,0.04) 1px, transparent 1px),
          linear-gradient(90deg, rgba(37,99,235,0.04) 1px, transparent 1px);
        background-size: 40px 40px;
        animation: authGridDrift 20s linear infinite;
        pointer-events: none;
      }
      .auth-card {
        width: 348px; max-width: 92%;
        padding: 40px 30px;
        position: relative; z-index: 1;
        background: rgba(255,255,255,0.7);
        backdrop-filter: blur(40px) saturate(180%);
        -webkit-backdrop-filter: blur(40px) saturate(180%);
        border: 1px solid rgba(255,255,255,0.6);
        border-radius: 24px;
        box-shadow:
          0 0 0 1px rgba(0,0,0,0.04) inset,
          0 24px 56px rgba(0,0,0,0.08),
          0 8px 24px rgba(37,99,235,0.06);
        color: #111111;
        animation: authCardIn 0.5s cubic-bezier(0.34,1.56,0.64,1) forwards;
      }
      .auth-card::before {
        content:''; position: absolute; top:0; left:0; right:0; height:45%;
        background: linear-gradient(180deg, rgba(255,255,255,0.4) 0%, transparent 100%);
        border-radius: 24px 24px 0 0; pointer-events: none;
      }
      .auth-logo { text-align: center; margin-bottom: 22px; position: relative; z-index: 1; }
      .auth-logo img { height: 38px; width: auto; object-fit: contain; display: block; margin: 0 auto; }
      .auth-logo img[style*="display: none"] { display: none !important; }
      .auth-title {
        text-align: center; font-size: 21px; font-weight: 700; margin: 0 0 6px;
        color: #0f172a; letter-spacing: -0.03em; position: relative; z-index: 1;
      }
      .auth-sub { text-align: center; font-size: 13px; color: #64748b; margin: 0 0 26px; position: relative; z-index: 1; }
      .role-label {
        font-size: 11px; font-weight: 600; color: #64748b;
        text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 12px;
        position: relative; z-index: 1;
      }
      .role-cards { display: flex; gap: 12px; margin-bottom: 26px; position: relative; z-index: 1; }
      .role-card {
        flex: 1; padding: 18px 12px; border-radius: 16px; cursor: pointer;
        border: 1px solid rgba(0,0,0,0.06);
        background: rgba(255,255,255,0.5);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        text-align: center;
        transition: all 0.25s cubic-bezier(0.34,1.56,0.64,1);
      }
      .role-card:hover {
        background: rgba(255,255,255,0.75);
        border-color: rgba(37,99,235,0.2);
        box-shadow: 0 4px 16px rgba(37,99,235,0.08);
      }
      .role-card:active { transform: scale(0.98); }
      .role-card.selected {
        border-color: rgba(37,99,235,0.5);
        background: rgba(37,99,235,0.08);
        box-shadow: 0 0 0 1px rgba(37,99,235,0.15), 0 4px 20px rgba(37,99,235,0.12);
      }
      .role-icon { font-size: 30px; margin-bottom: 8px; display: block; }
      .role-name { font-size: 14px; font-weight: 600; color: #0f172a; }
      .role-desc { font-size: 11px; color: #64748b; margin-top: 2px; }
      .auth-input {
        width: 100%; padding: 14px 16px; margin-bottom: 12px;
        border-radius: 14px; border: 1px solid rgba(0,0,0,0.08);
        background: rgba(255,255,255,0.6);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        color: #111111; font-size: 14px;
        box-sizing: border-box; outline: none;
        transition: all 0.2s ease;
        position: relative; z-index: 1;
      }
      .auth-input:focus {
        border-color: rgba(37,99,235,0.5);
        background: rgba(255,255,255,0.9);
        box-shadow: 0 0 0 3px rgba(37,99,235,0.12);
      }
      .auth-input::placeholder { color: #94a3b8; }
      .auth-btn {
        width: 100%; padding: 15px; border: none; border-radius: 14px;
        font-size: 15px; font-weight: 600; cursor: pointer;
        transition: all 0.25s cubic-bezier(0.34,1.56,0.64,1);
        font-family: inherit; position: relative; z-index: 1;
      }
      .auth-btn-customer {
        background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
        color: #fff;
        box-shadow: 0 4px 20px rgba(37,99,235,0.35);
      }
      .auth-btn-customer:hover:not(:disabled) {
        transform: translateY(-2px);
        box-shadow: 0 8px 28px rgba(37,99,235,0.45);
      }
      .auth-btn-staff { background: linear-gradient(135deg, #1d4ed8 0%, #1e40af 100%); color: #fff; }
      .auth-btn:active:not(:disabled) { transform: translateY(0) scale(0.98); }
      .auth-btn:disabled { opacity: 0.6; cursor: not-allowed; }
      .auth-divider { display: flex; align-items: center; margin: 18px 0; gap: 12px; position: relative; z-index: 1; }
      .auth-divider-line { flex: 1; height: 1px; background: rgba(0,0,0,0.08); }
      .auth-divider-text { font-size: 11px; color: #94a3b8; }
      .auth-loading { display: none; text-align: center; padding: 24px; position: relative; z-index: 1; }
      .auth-spin {
        width: 36px; height: 36px; border: 2px solid rgba(37,99,235,0.15);
        border-top-color: #2563eb; border-radius: 50%;
        animation: authSpin 0.8s linear infinite; margin: 0 auto 12px;
      }
      .auth-step { display: none; }
      .auth-step.active { display: block; }
    </style>

    <div class="auth-card">
      <div class="auth-logo">
        <img src="assets/navmelogo.png" alt="" onerror="this.style.display='none'" />
      </div>
      <h2 class="auth-title">Welcome to SpaceCheck XR</h2>
      <p class="auth-sub">Sign in to continue</p>

      <div class="auth-step active" id="step-role">
        <div class="role-label">Select your role</div>
        <div class="role-cards">
          <div class="role-card customer-card" id="role-customer">
            <span class="role-icon">&#128104;&#8205;&#128188;</span>
            <div class="role-name">Customer</div>
            <div class="role-desc">Report issues</div>
          </div>
          <div class="role-card staff-card" id="role-staff">
            <span class="role-icon">&#128295;</span>
            <div class="role-name">Staff</div>
            <div class="role-desc">Manage complaints</div>
          </div>
        </div>
        <button class="auth-btn auth-btn-customer" id="next-to-login" disabled>Continue</button>
      </div>

      <div class="auth-step" id="step-login">
        <div id="role-badge" style="
          display:inline-flex;align-items:center;gap:6px;
          padding:6px 14px;border-radius:20px;font-size:12px;font-weight:600;
          margin-bottom:20px;color:#374151;
        "></div>

        <div id="googleSignInContainer" style="display:flex;justify-content:center;margin-bottom:16px;">
          <div id="googleSignInBtn"></div>
        </div>

        <div class="auth-divider">
          <div class="auth-divider-line"></div>
          <span class="auth-divider-text">or</span>
          <div class="auth-divider-line"></div>
        </div>

        <input id="userName" class="auth-input" placeholder="Your name" />
        <input id="userEmail" class="auth-input" type="email" placeholder="Email address" />
        <button class="auth-btn auth-btn-customer" id="submitUser">Sign in</button>

        <div class="auth-loading" id="authLoading">
          <div class="auth-spin"></div>
          <p style="margin:0;color:#64748b;font-size:13px;">Signing you in…</p>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  // Auto-select customer — skip the role selection step entirely
  const selectedRole: 'staff' | 'customer' = 'customer';

  const submitBtn = overlay.querySelector("#submitUser") as HTMLButtonElement;
  const roleBadge = overlay.querySelector("#role-badge") as HTMLElement;

  // Hide step-role, show step-login immediately
  (overlay.querySelector("#step-role") as HTMLElement).classList.remove("active");
  (overlay.querySelector("#step-login") as HTMLElement).classList.add("active");

  roleBadge.style.cssText += "background:rgba(0,0,0,0.06);border:1px solid rgba(0,0,0,0.08);color:#374151;";
  roleBadge.innerHTML = "Customer";
  submitBtn.className = "auth-btn auth-btn-customer";

  setTimeout(() => initGoogle(), 100);

  // Complete login
  const complete = async (name: string, email: string) => {
    if (!selectedRole) return;

    const form = overlay.querySelector("#step-login") as HTMLElement;
    const loading = overlay.querySelector("#authLoading") as HTMLElement;
    form.style.opacity = "0.4";
    form.style.pointerEvents = "none";
    loading.style.display = "block";

    window.APP_USER = { name, email, userType: selectedRole, role: selectedRole };
    saveToStorage(name, email, selectedRole, selectedRole);
    await registerUserInDatabase(name, email, selectedRole, selectedRole);

    console.log("✅ App user logged in:", window.APP_USER);
    overlay.remove();
    resolve();
  };

  // Google OAuth
  const initGoogle = () => {
    if (typeof google === 'undefined' || !google.accounts) {
      setTimeout(initGoogle, 200);
      return;
    }
    google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: (res: any) => {
        const payload = decodeJwt(res.credential);
        if (payload?.email) {
          const name = payload.name || payload.given_name || "User";
          complete(name, payload.email);
        } else {
          alert("Sign-in did not complete. Please enter your name and email below.");
        }
      }
    });
    const btnEl = document.getElementById("googleSignInBtn");
    if (btnEl) {
      google.accounts.id.renderButton(btnEl, {
        theme: "filled_blue", size: "large", width: 280, shape: "pill"
      });
    }
  };

  // Manual submit
  submitBtn.addEventListener("click", async () => {
    const name = (overlay.querySelector("#userName") as HTMLInputElement).value.trim();
    const email = (overlay.querySelector("#userEmail") as HTMLInputElement).value.trim();
    if (!name || !email) { alert("Please enter your name and email."); return; }
    try {
      submitBtn.disabled = true;
      submitBtn.textContent = "Signing in…";
      await complete(name, email);
    } catch {
      submitBtn.disabled = false;
      submitBtn.textContent = "Sign in";
      alert("Something went wrong. Please try again.");
    }
  });
}
