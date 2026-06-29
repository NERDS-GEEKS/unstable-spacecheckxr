// // SaveLocationUI.ts
// import { Component, ContextManager } from "@zcomponent/core";
// import { useOverlay } from "@zcomponent/core";
// import { useCamera } from "@zcomponent/three";

// /**
//  * @zcomponent
//  * NOTE: The FAB button is hidden since this functionality is now accessible 
//  * via the Explore -> Places tab in DestinationSearchUI.
//  * The save logic and API calls are preserved for backwards compatibility.
//  */
// export default class SaveLocationUI extends Component {
//   private _fabBtn: HTMLButtonElement | null = null;        // Hidden - functionality moved to Explore
//   private _drawer: HTMLDivElement | null = null;           // Drawer with saved list + Add New button
//   private _saveModal: HTMLDivElement | null = null;        // Modal to enter name & save
//   private _intervalId: number | null = null;

//   constructor(contextManager: ContextManager) {
//     super(contextManager);
//     console.log("[SaveLocationUI] Constructor called");
//     this._createUI();
//   }

//   private _createUI() {
//     const overlay = useOverlay(this.contextManager);

//     this.register(overlay, (overlayEl) => {
//       if (!overlayEl) {
//         console.warn("[SaveLocationUI] Overlay not available");
//         return;
//       }

//       console.log("[SaveLocationUI] Overlay ready – building UI (FAB hidden, using Explore -> Places)");

//       this._buildFAB(overlayEl);           // Single + button (hidden)
//       this._buildDrawer(overlayEl);        // Drawer with saved list + Add New
//       this._buildSaveModal(overlayEl);     // Modal to enter name
//       this._attachEvents();
//       // Don't watch login state since FAB is hidden
//       // this._watchLoginState();
//     });
//   }

//   // ────────────────────────────────────────────────
//   // Single Floating Action Button (+) → opens drawer
//   // NOTE: This is now HIDDEN - functionality moved to Explore -> Places
//   // ────────────────────────────────────────────────
//   private _buildFAB(overlay: HTMLElement) {
//     this._fabBtn = document.createElement("button");
//     this._fabBtn.innerHTML = "+";
//     this._fabBtn.style.cssText = `
//       position: absolute;
//       bottom: 32px;
//       right: 32px;
//       width: 64px;
//       height: 64px;
//       border-radius: 50%;
//       background: #6366f1;
//       color: white;
//       font-size: 36px;
//       font-weight: bold;
//       border: none;
//       box-shadow: 0 6px 20px rgba(99,102,241,0.5);
//       cursor: pointer;
//       z-index: 100000;
//       display: none;
//       pointer-events: auto;
//       transition: all 0.2s ease;
//     `;

//     // Hover effect
//     this._fabBtn.addEventListener("mouseenter", () => {
//       this._fabBtn!.style.transform = "scale(1.15)";
//     });
//     this._fabBtn.addEventListener("mouseleave", () => {
//       this._fabBtn!.style.transform = "scale(1)";
//     });

//     overlay.appendChild(this._fabBtn);
//   }

//   // ────────────────────────────────────────────────
//   // Drawer – shows saved locations + "Add New" button in header
//   // ────────────────────────────────────────────────
//   private _buildDrawer(overlay: HTMLElement) {
//     this._drawer = document.createElement("div");
//     this._drawer.style.cssText = `
//       position: fixed;
//       bottom: -100%;
//       left: 0;
//       right: 0;
//       height: 70vh;
//       background: white;
//       border-top-left-radius: 24px;
//       border-top-right-radius: 24px;
//       box-shadow: 0 -10px 40px rgba(0,0,0,0.4);
//       z-index: 99999;
//       transition: bottom 0.4s ease;
//       overflow: hidden;
//       display: flex;
//       flex-direction: column;
//     `;

//     this._drawer.innerHTML = `
//       <div style="padding:16px 24px; border-bottom:1px solid #e2e8f0; display:flex; justify-content:space-between; align-items:center; background:#f8fafc;">
//         <h3 style="margin:0; font-size:1.4rem; color:#1e293b;">My Saved Locations</h3>
//         <div style="display:flex; gap:12px; align-items:center;">
//           <button id="add-new-btn" style="
//             background:#6366f1; color:white; border:none; border-radius:50%; 
//             width:40px; height:40px; font-size:24px; font-weight:bold; cursor:pointer;
//           ">+</button>
//           <button id="close-drawer-btn" style="
//             font-size:28px; font-weight:bold; color:#64748b; background:none; 
//             border:none; cursor:pointer; line-height:1;
//           ">×</button>
//         </div>
//       </div>
//       <div id="saved-list" style="flex:1; overflow-y:auto; padding:16px;"></div>
//     `;

//     overlay.appendChild(this._drawer);
//   }

//   // ────────────────────────────────────────────────
//   // Save Modal – enter name for current position
//   // ────────────────────────────────────────────────
//   private _buildSaveModal(overlay: HTMLElement) {
//     this._saveModal = document.createElement("div");
//     this._saveModal.style.cssText = `
//       display: none;
//       position: absolute;
//       inset: 0;
//       background: rgba(0,0,0,0.65);
//       z-index: 100001;
//       justify-content: center;
//       align-items: center;
//       backdrop-filter: blur(6px);
//     `;

//     this._saveModal.innerHTML = `
//       <div style="background:white; padding:32px; border-radius:20px; width:90%; max-width:420px; box-shadow:0 15px 50px rgba(0,0,0,0.6);">
//         <h3 style="margin:0 0 24px; font-size:1.5rem; color:#1e293b;">Save Current Location</h3>
//         <input id="saveLocationName" type="text" placeholder="e.g. Entrance, Coffee Area, Meeting Room"
//           style="width:100%; padding:16px; margin-bottom:24px; border:1px solid #94a3b8; border-radius:12px; font-size:17px; outline:none;"/>
//         <div style="display:flex; gap:16px; justify-content:flex-end;">
//           <button id="cancelSaveBtn" style="padding:12px 24px; background:#e2e8f0; border:none; border-radius:12px; cursor:pointer; font-weight:500;">Cancel</button>
//           <button id="confirmSaveBtn" style="padding:12px 24px; background:#6366f1; color:white; border:none; border-radius:12px; cursor:pointer; font-weight:600;">Save</button>
//         </div>
//       </div>
//     `;

//     overlay.appendChild(this._saveModal);
//   }

//   // ────────────────────────────────────────────────
//   // Events
//   // ────────────────────────────────────────────────
//   private _attachEvents() {
//     if (!this._fabBtn || !this._drawer || !this._saveModal) return;

//     // Single + FAB button → open drawer (shows list + Add New inside)
//     this._fabBtn.addEventListener("click", () => {
//       this._openSavedDrawer();
//     });

//     // Close drawer
//     this._drawer.querySelector("#close-drawer-btn")?.addEventListener("click", () => {
//       this._closeDrawer();
//     });

//     // Add New button inside drawer header → open save modal
//     this._drawer.querySelector("#add-new-btn")?.addEventListener("click", () => {
//       const nameInput = this._saveModal!.querySelector("#saveLocationName") as HTMLInputElement;
//       if (nameInput) nameInput.value = "";
//       this._saveModal!.style.display = "flex";
//     });

//     // Save modal – confirm
//     const nameInput = this._saveModal.querySelector("#saveLocationName") as HTMLInputElement;
//     const cancelBtn = this._saveModal.querySelector("#cancelSaveBtn") as HTMLButtonElement;
//     const confirmBtn = this._saveModal.querySelector("#confirmSaveBtn") as HTMLButtonElement;

//     cancelBtn.addEventListener("click", () => {
//       this._saveModal!.style.display = "none";
//     });

//     confirmBtn.addEventListener("click", async () => {
//       this._saveModal!.style.display = "none";

//       const name = nameInput.value.trim();
//       if (!name) {
//         alert("Please enter a location name");
//         return;
//       }

//       const camera = useCamera(this.contextManager).value;
//       if (!camera) {
//         alert("Camera not ready");
//         return;
//       }

//       const pos = camera.position;

//       const payload = {
//         node_name: window.APP_USER?.name || "User",
//         floor_no: 1,
//         pos_x: Number(pos.x.toFixed(4)),
//         pos_y: Number(pos.y.toFixed(4)),
//         pos_z: Number(pos.z.toFixed(4)),
//         static_ids: "AR_SESSION",
//         created_by: window.APP_USER?.email || "unknown@example.com",
//         saved_point_name: name,
//       };

//       try {
//         const res = await fetch(
//           "https://g3cb3b1c0924a5d-rho2ag4cklj4nhpl.adb.ap-hyderabad-1.oraclecloudapps.com/ords/ng/ar/GETSAVEDLOATION?email=${encodeURIComponent(loggedInEmail)}",
//           {
//             method: "POST",
//             headers: { "Content-Type": "application/json" },
//             body: JSON.stringify(payload),
//           }
//         );

//         if (res.ok) {
//           alert(`"${name}" saved successfully!`);
//           // Auto-refresh drawer after save
//           this._openSavedDrawer();
//         } else {
//           alert("Failed to save location");
//         }
//       } catch (err) {
//         console.error(err);
//         alert("Network error – check connection");
//       }
//     });
//   }

//   // ────────────────────────────────────────────────
//   // Open Drawer – shows only YOUR saved locations
//   // ────────────────────────────────────────────────
//   private async _openSavedDrawer() {
//     const loggedInEmail = window.APP_USER?.email?.toLowerCase()?.trim();
//     if (!loggedInEmail) {
//       alert("Please log in first");
//       return;
//     }

//     const listContainer = this._drawer?.querySelector("#saved-list") as HTMLElement;
//     if (!listContainer) return;

//     listContainer.innerHTML = `<div style="text-align:center; padding:40px 0;">Loading...</div>`;

//     if (this._drawer) {
//       this._drawer.style.bottom = "0";
//     }

//     try {
//       const url = `https://g3cb3b1c0924a5d-rho2ag4cklj4nhpl.adb.ap-hyderabad-1.oraclecloudapps.com/ords/ng/ar/GETSAVEDLOATION?email=${encodeURIComponent(loggedInEmail)}`;

//       const res = await fetch(url);
//       if (!res.ok) throw new Error(`HTTP ${res.status}`);

//       const data = await res.json();
//       const items = data.items || [];

//       const mySavedItems = items.filter((loc: any) => {
//         const createdBy = (loc.created_by || "").toString().toLowerCase().trim();
//         const savedName = (loc.saved_point_name || "").trim();
//         return createdBy === loggedInEmail && savedName !== "" && savedName !== null;
//       });

//       if (mySavedItems.length === 0) {
//         listContainer.innerHTML = `<div style="text-align:center; padding:40px 0; color:#64748b;">No saved locations yet.</div>`;
//         return;
//       }

//       listContainer.innerHTML = "";

//       mySavedItems.forEach((loc: any) => {
//         const item = document.createElement("div");
//         item.style.cssText = `
//           padding: 16px;
//           margin: 8px 0;
//           background: #f8fafc;
//           border-radius: 12px;
//           border: 1px solid #e2e8f0;
//           cursor: pointer;
//         `;

//         item.innerHTML = `
//           <strong>${loc.saved_point_name}</strong><br>
//           <small>${Number(loc.pos_x).toFixed(2)}, ${Number(loc.pos_y).toFixed(2)}, ${Number(loc.pos_z).toFixed(2)} • Floor ${loc.floor_no || "?"}</small><br>
//           <small style="color:#64748b;">Saved: ${new Date(loc.created_at).toLocaleString()}</small>
//         `;

//         item.addEventListener("click", () => {
//           try {
//             const zcomp = this.getZComponentInstance();

//             // Set global coordinates (used by many parts of the app)
//             (window as any).globalX = Number(loc.pos_x);
//             (window as any).globalY = Number(loc.pos_y);
//             (window as any).globalZ = Number(loc.pos_z);

//             // Set the saved location ID
//             (window as any).globalSavedId = loc.id;

//             // Also mirror to selectedX/Y/Z (same as people navigation uses)
//             (window as any).selectedX = Number(loc.pos_x);
//             (window as any).selectedY = Number(loc.pos_y);
//             (window as any).selectedZ = Number(loc.pos_z);

//             console.log(`[SaveLocationUI] Selected saved location: ${loc.saved_point_name}`, {
//               id: loc.id,
//               globalSavedId: (window as any).globalSavedId,
//               globalX: (window as any).globalX,
//               globalY: (window as any).globalY,
//               globalZ: (window as any).globalZ,
//               selectedX: (window as any).selectedX,
//               selectedY: (window as any).selectedY,
//               selectedZ: (window as any).selectedZ
//             });

//             // Play the animation clip for saved locations
//             const poiLayer = zcomp.animation.layers.POI;
//             const clipName = "savedlocation";  // ← changed to the name you specified

//             if (clipName && poiLayer?.clips?.[clipName]) {
//               poiLayer.clips[clipName].play();
//               console.log(`[SaveLocationUI] Played animation clip: ${clipName} for static ID 5a19ccf31df544259dfe3afaf3a98a6e`);
//             } else {
//               console.warn(`[SaveLocationUI] Animation clip "${clipName}" not found in POI layer`);
//             }

//             alert(`Navigating to "${loc.saved_point_name}"`);
//             this._closeDrawer();

//           } catch (err) {
//             console.error("[SaveLocationUI] Navigation error:", err);
//             alert("Navigation failed – check console");
//           }
//         });

//         listContainer.appendChild(item);
//       });
//     } catch (err) {
//       console.error("[SaveLocationUI] Error loading saved:", err);
//       listContainer.innerHTML = `<div style="text-align:center; padding:40px 0; color:#ef4444;">Failed to load saved locations</div>`;
//     }
//   }

//   private _closeDrawer() {
//     if (this._drawer) {
//       this._drawer.style.bottom = "-100%";
//     }
//   }

//   private _watchLoginState() {
//     const check = () => {
//       if (window.APP_USER?.email && this._fabBtn) {
//         this._fabBtn.style.display = "block";
//         console.log("[SaveLocationUI] + button visible – logged in");
//         if (this._intervalId) {
//           clearInterval(this._intervalId);
//           this._intervalId = null;
//         }
//       }
//     };

//     check();
//     this._intervalId = setInterval(check, 1500);
//   }

//   dispose() {
//     if (this._intervalId) clearInterval(this._intervalId);
//     [this._fabBtn, this._drawer, this._saveModal].forEach(el => el?.remove());
//     return super.dispose();
//   }
// }