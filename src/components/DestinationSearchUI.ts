import { Component, ContextManager, Observable, Event } from "@zcomponent/core";
import { useOverlay } from "@zcomponent/core";

// Import external HTML and CSS files
const destinationHTMLUrl = new URL('../../html/destination.html', import.meta.url);
const destinationCSSUrl = new URL('../styles/destination.css', import.meta.url);

import "../styles/destination.css";
// Import from root-level files
import type { ConstructorProps, Destination } from "../data/types";
import { categoryIcons, getDestinationIcon } from "../data/icons";
import { nodeMap, layerClipMap } from "../data/destinations-data";
import { loadIconPosition, saveIconPosition } from "../utils/utils";
import { formatDateTimeInFeatureTimeZone } from "../utils/timezone";
import { LONG_PRESS_DURATION_MS } from "../data/constants";
// import PeopleSearchUI from "./PeopleSearchUi";
// import SaveLocationUI from "./saveLocation";


import * as THREE from "three";
import wsClient from "../websocket/WebSocketClient";
import { supabase } from "../data/supabaseClient";

// Global coordinates & navigation variables (shared by shops and saved locations)
(window as any).globalX = 0;
(window as any).globalY = 0;
(window as any).globalZ = 0;
(window as any).globalShopId = "";
(window as any).globalShopName = "";        // Display name for shop POI (97a4cddb4e9949ff98569f09a8fb2e15)
(window as any).globalSavedPointName = "";  // Display name for saved location POI (5a19ccf31df544259dfe3afaf3a98a6e)

// Extended Destination interface for filters
interface ExtendedDestination extends Destination {
  hasActiveInfo?: boolean;
  activeInfoCount?: number;
}

// Filter state interface
interface FilterState {
  floors: number[];
  hasInfo: boolean;
}
/**
 * @zcomponent
 */

export class DestinationSearchUI extends Component<ConstructorProps> {
  private _getCameraXYZForSave(): { x: number; y: number; z: number } {
    const camPos = (window as any).cameraWorldPos;

    if (!camPos) {
      throw new Error("Camera position not available");
    }

    return {
      x: Number(camPos.x),
      y: Number(camPos.y),
      z: Number(camPos.z),
    };
  }


  private _categoryIcons: Record<string, string> = categoryIcons;
  public searchQuery = new Observable<string>("");
  public selectedCategory = new Observable<string>("");
  public selectedDestination = new Observable<string>("");
  public onDestinationSelected = new Event<[destination: Destination]>();
  public onNavigateToDestination = new Event<[destinationId: string, destinationName: string]>();
  public onSearchChanged = new Event<[query: string]>();

  private _onSelectedUserChanged = () => {
    this._filterDestinations();
  };

  private _overlay: HTMLDivElement | null = null;
  private _searchInput: HTMLInputElement | null = null;
  private _destinationsContainer: HTMLDivElement | null = null;
  private _categoriesContainer: HTMLDivElement | null = null;
  private _filtersSection: HTMLDivElement | null = null;
  private _searchIcon: HTMLElement | null = null;
  private _positionMenu: HTMLElement | null = null;
  private _longPressTimer: number | null = null;
  private _isShowingMenu = false;
  private _iconPosition: 'left' | 'right' = 'right';
  private _gestureState: 'idle' | 'tap_pending' | 'long_press_detected' | 'tap_cancelled' = 'idle';
  private _touchStartTime = 0;
  private _htmlTemplate = '';
  private _showAdvancedFilters = false;

  // Filter state
  private _filterState: FilterState = {
    floors: [],
    hasInfo: false
  };

  // Available filter options (populated from data)
  private _availableFloors: number[] = [];

  private _destinations: ExtendedDestination[] = [
    {
      id: "7e333b27e526428d847da379ea7c3dda",
      name: () => {
        const user = (window as any).selectedUser;
        if (!user) return "No user connected";
        return user.email || "Connected User";
      },
      category: "Friend",
      description: "Live location of connected user",
      position: () => [
        (window as any).selectedX ?? 0,
        (window as any).selectedY ?? 0,
        (window as any).selectedZ ?? 0,
      ],
    },
  ];

  private _filteredDestinations: ExtendedDestination[] = [];
  private _categories: string[] = [];


  constructor(contextManager: ContextManager, constructorProps: ConstructorProps) {
    super(contextManager, constructorProps);
    this._loadSavedPosition();
    this._initializeData();

    this._loadExternalAssets().then(() => {
      this._createUI();
      this._setupEventListeners();
    });

    window.addEventListener("selected-user-changed", this._onSelectedUserChanged);
  }

  protected start() {
    this._createCoordinateDisplay();
    this._setNodePositions();
  }

  private _createCoordinateDisplay(): void {
    const div = document.createElement('div');
    div.id = 'global-coords-display';
    div.style.cssText = `
          position: fixed;
          top: 120px;
          left: 50%;
          transform: translateX(-50%);
          background: rgba(0,0,0,0.75);
          color: #00ff9d;
          padding: 8px 16px;
          border-radius: 8px;
          font-family: monospace;
          font-size: 14px;
          font-weight: bold;
          z-index: 99999;
          pointer-events: none;
          box-shadow: 0 2px 12px rgba(0,0,0,0.6);
        `;
    document.body.appendChild(div);

    const update = () => {
      div.textContent = `GLOBAL → X: ${Number((window as any).globalX).toFixed(2)}  Y: ${Number((window as any).globalY).toFixed(2)}  Z: ${Number((window as any).globalZ).toFixed(2)}`;
    };

    update();
    // Subscribe to WebSocket events for coordinate updates (replaces polling)
    wsClient.on('global-coords-changed', update);
    wsClient.on('position-update', update);
  }

  private async _fetchDynamicPOIs(): Promise<void> {
    try {
      const { data, error } = await supabase
        .from('ar_ropin_pois')
        .select('*');

      if (error) throw new Error(error.message);

      const items = data || [];

      console.log(`[fetchDynamicPOIs] Found ${items.length} POI rows from Supabase`);

      const roomMap = new Map<string, any>();

      items.forEach((row: any) => {
        const rid = row.id;
        if (!roomMap.has(rid)) {
          roomMap.set(rid, {
            id: rid,
            poi_name: row.poi_name,
            poi_type: row.poi_type || "Uncategorized",
            icon_url: row.icon_url,
            pos_x: row.pos_x,
            pos_y: row.pos_y,
            pos_z: row.pos_z,
            is_active: row.is_active,
            show_in_ar: row.show_in_ar,
          });
        }
      });

      const rooms: ExtendedDestination[] = Array.from(roomMap.values()).map((s) => {
        const x = Number(s.pos_x ?? 0);
        const y = Number(s.pos_y ?? 0);
        const z = Number(s.pos_z ?? 0);

        if (s.pos_x == null || s.pos_y == null || s.pos_z == null) {
          console.warn(`POI "${s.poi_name}" (id ${s.id}) has no position → placed at [0,0,0]`);
        }

        return {
          id: `room-${s.id}`,
          name: s.poi_name || `POI ${s.id}`,
          category: s.poi_type,
          description: "",
          position: () => [x, y, z],
          hasActiveInfo: false,
          activeInfoCount: 0,
        };
      });

      // Remove any previously loaded rooms before adding fresh data
      this._destinations = this._destinations.filter(d => !d.id.startsWith('room-'));
      this._destinations = [...this._destinations, ...rooms];
      console.log(`Loaded ${rooms.length} unique rooms with filters: ${this._availableFloors.length} floors`);

      this._initializeData();
      this._filterDestinations();

      // Refresh new UI components if they exist
      this._refreshNewUIAfterDataLoad();

    } catch (err) {
      console.error("Failed to load rooms:", err);
    }
  }

  private _refreshNewUIAfterDataLoad(): void {
    // Check if new UI is being used
    const spatialApp = document.querySelector('#spatial-app');
    if (spatialApp) {
      this._populateCategoryChips();
      this._populateShopCards();

      // Pre-fetch room images for instantaneous updates
      this._prefetchShopImages(this._filteredDestinations);
      this._populateSavedPlaces();
    }
  }

  private _initializeData(): void {
    this._categories = [...new Set(this._destinations.map(d => d.category))];
    this._filteredDestinations = [...this._destinations];
  }

  private async _loadExternalAssets(): Promise<void> {
    try {
      const cssRes = await fetch(destinationCSSUrl);
      const cssText = await cssRes.text();
      const style = document.createElement('style');
      style.textContent = cssText;
      document.head.appendChild(style);

      const htmlRes = await fetch(destinationHTMLUrl);
      this._htmlTemplate = await htmlRes.text();

      await this._fetchDynamicPOIs();
    } catch (error) {
      console.warn('Could not load assets or shops:', error);
    }
  }

  private _uiCreated = false;

  private _createUI(): void {
    const overlay = useOverlay(this.contextManager);
    this.register(overlay, (overlayElement) => {
      if (!overlayElement) return;
      this._overlay = overlayElement;
      if (!this._uiCreated) {
        this._uiCreated = true;
        this._createSearchInterface();
      }
    });
  }

  // Track if spatial panel is open
  private _isSpatialPanelOpen = false;

  private _createSearchInterface(): void {
    if (!this._htmlTemplate) {
      console.warn('[NavME] Missing template');
      return;
    }

    console.log('[NavME] Creating search interface...');

    const temp = document.createElement('div');
    temp.innerHTML = this._htmlTemplate;

    // Append FAB and spatial panel directly to document.body so they
    // persist regardless of Mattercraft overlay lifecycle changes.
    const navSearchFab = temp.querySelector('#nav-search-fab');
    if (navSearchFab) {
      console.log('[NavME] Found nav-search-fab, appending to body');
      document.body.appendChild(navSearchFab);
      this._setupNavSearchFab();
    } else {
      console.warn('[NavME] nav-search-fab NOT found in template');
    }

    const spatialApp = temp.querySelector('#spatial-app');
    if (spatialApp) {
      console.log('[NavME] Found spatial-app, appending to body');
      spatialApp.classList.add('hidden');
      document.body.appendChild(spatialApp);
      this._setupSpatialPanelControls();
      this._setupModeTabListeners();
      this._setupNewUIComponents();
      return;
    }

    // Fallback: Legacy FAB-based structure
    const fabContainer = temp.querySelector('#fab-container');
    const peoplePopup = temp.querySelector('#people-popup');
    const placesPopup = temp.querySelector('#places-popup');
    const containerEl = temp.querySelector('#expandable-search-container');

    if (fabContainer) {
      document.body.appendChild(fabContainer);
      this._setupFABButtons();
    }

    if (peoplePopup) {
      document.body.appendChild(peoplePopup);
      this._setupPeoplePopup();
    }

    if (placesPopup) {
      document.body.appendChild(placesPopup);
      this._setupPlacesPopup();
    }

    const iconEl = temp.querySelector('#floating-search-icon');
    if (iconEl) {
      this._searchIcon = iconEl as HTMLElement;
      document.body.appendChild(this._searchIcon);
    }

    if (containerEl) {
      document.body.appendChild(containerEl);
      this._setupSearchContainer();
    }
  }

  // Current mode: 'people' | 'explore' | 'places'
  private _currentMode: 'people' | 'explore' | 'places' = 'explore';

  // Offer filter state for new UI
  private _minOfferPercent = 0;
  private _maxOfferPercent = 100;

  /**
   * Sets up the floating search FAB button that opens the spatial panel
   */
  private _setupNavSearchFab(): void {
    const fab = document.querySelector('#nav-search-fab') as HTMLElement;
    if (!fab) {
      console.warn('[NavME] FAB not found for event setup');
      return;
    }

    console.log('[NavME] Setting up FAB click handler');

    fab.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      console.log('[NavME] FAB clicked!');
      this._openSpatialPanel();
    });

    // Also add touch support for mobile
    fab.addEventListener('touchend', (e) => {
      e.preventDefault();
      console.log('[NavME] FAB touched!');
      this._openSpatialPanel();
    });
  }

  /**
   * Sets up the close button and backdrop for the spatial panel
   */
  private _setupSpatialPanelControls(): void {
    const closeBtn = document.querySelector('#close-spatial-app');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this._closeSpatialPanel();
      });
    }

    // Optional: Close when clicking outside the panel (on overlay backdrop)
    const spatialApp = document.querySelector('#spatial-app');
    if (spatialApp) {
      spatialApp.addEventListener('click', (e) => {
        // Only close if clicking directly on the backdrop, not on panel content
        if (e.target === spatialApp) {
          this._closeSpatialPanel();
        }
      });
    }
  }

  /**
   * Opens the spatial navigation panel
   */
  private _openSpatialPanel(): void {
    console.log('[NavME] _openSpatialPanel called');

    const spatialApp = document.querySelector('#spatial-app') as HTMLElement;
    const fab = document.querySelector('#nav-search-fab') as HTMLElement;

    console.log('[NavME] spatialApp found:', !!spatialApp, 'fab found:', !!fab);

    if (spatialApp) {
      console.log('[NavME] Removing hidden class from spatial-app');
      console.log('[NavME] Classes before:', spatialApp.className);
      spatialApp.classList.remove('hidden');
      console.log('[NavME] Classes after:', spatialApp.className);
      this._isSpatialPanelOpen = true;
    } else {
      console.error('[NavME] spatial-app element NOT found!');
    }

    document.body.classList.add('spatial-panel-open');

    const fabMenuApi = (window as unknown as { FABMenu?: { close: () => void } }).FABMenu;
    if (fabMenuApi && typeof fabMenuApi.close === 'function') {
      fabMenuApi.close();
    }

    if (fab) {
      fab.classList.add('hidden');
    }

    console.log('[NavME] Spatial panel opened');
  }

  /**
   * Closes the spatial navigation panel
   */
  private _closeSpatialPanel(): void {
    const spatialApp = document.querySelector('#spatial-app') as HTMLElement;
    const fab = document.querySelector('#nav-search-fab') as HTMLElement;

    if (spatialApp) {
      spatialApp.classList.add('hidden');
      spatialApp.style.display = '';
      this._isSpatialPanelOpen = false;
    }

    document.body.classList.remove('spatial-panel-open');

    if (fab) {
      fab.classList.remove('hidden');
    }

    console.log('[NavME] Spatial panel closed');
  }

  /**
   * Toggles the spatial panel open/closed
   */
  private _toggleSpatialPanel(): void {
    if (this._isSpatialPanelOpen) {
      this._closeSpatialPanel();
    } else {
      this._openSpatialPanel();
    }
  }

  private _setupModeTabListeners(): void {
    const modeTabs = document.querySelectorAll('.mode-tab');
    modeTabs?.forEach(tab => {
      tab.addEventListener('click', (e) => {
        e.preventDefault();
        const tabId = (tab as HTMLElement).id;

        if (tabId === 'mode-people') {
          this._switchMode('people');
        } else if (tabId === 'mode-explore') {
          this._switchMode('explore');
        } else if (tabId === 'mode-places') {
          this._switchMode('places');
        }
      });
    });
  }

  private _switchMode(mode: 'people' | 'explore' | 'places'): void {
    this._currentMode = mode;

    // Update tab active states
    const modeTabs = document.querySelectorAll('.mode-tab');
    modeTabs?.forEach(tab => {
      const tabId = (tab as HTMLElement).id;
      const isActive =
        (mode === 'people' && tabId === 'mode-people') ||
        (mode === 'explore' && tabId === 'mode-explore') ||
        (mode === 'places' && tabId === 'mode-places');

      tab.classList.toggle('active', isActive);
    });

    // Update content visibility with animations
    const peopleContent = document.querySelector('#people-content') as HTMLElement;
    const exploreContent = document.querySelector('#explore-content') as HTMLElement;
    const placesContent = document.querySelector('#places-content') as HTMLElement;

    // Hide all first
    [peopleContent, exploreContent, placesContent].forEach(content => {
      if (content) {
        content.classList.add('hidden');
        content.classList.remove('animate-float-in');
      }
    });

    // Show selected mode with animation
    setTimeout(() => {
      let activeContent: HTMLElement | null = null;

      if (mode === 'people') {
        activeContent = peopleContent;
      } else if (mode === 'explore') {
        activeContent = exploreContent;
      } else if (mode === 'places') {
        activeContent = placesContent;
      }

      if (activeContent) {
        activeContent.classList.remove('hidden');
        activeContent.classList.add('animate-float-in');

        // Refresh data when switching tabs
        if (mode === 'places') {
          console.log('[DestinationSearchUI] Switching to Places mode, refreshing saved places...');
          this._populateSavedPlaces();
        } else if (mode === 'people') {
          console.log('[DestinationSearchUI] Switching to People mode, refreshing...');
          // Verify connection state is still valid before showing
          this._verifyConnectionState();
          this._loadPeopleList();
          this._checkIncomingRequests();
          this._renderConnectedUser();
        }
      }
    }, 100);
  }

  private _setupNewUIComponents(): void {
    // Setup People mode
    this._setupPeopleMode();

    // Setup Explore mode (shop cards, categories, offer filter)
    this._setupExploreMode();

    // Setup Places mode
    this._setupPlacesMode();

    // Setup Add Place popup
    this._setupAddPlacePopup();

    // Setup Manual Refresh Buttons
    this._setupRefreshButtons();

    // Start People mode polling
    this._setupPeopleEvents();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PEOPLE MODE // WebSocket-based updates only (Polling removed)
  // ═══════════════════════════════════════════════════════════════════════════

  private _connectedEmails: Set<string> = new Set();
  private _handledAcceptedRequests: Set<string> = new Set();
  private _handledRejectedRequests: Set<string> = new Set();
  private _isLocationSharingEnabled: boolean = false;

  private readonly POLL_INTERVAL_MS = 4000;
  private readonly SELECTED_POSITION_POLL_MS = 1000;

  // API: Supabase tables (replaces Oracle ORDS endpoints)
  // All database calls now use the imported `supabase` client directly

  private _setupPeopleMode(): void {
    const toggle = document.querySelector('#location-share-toggle') as HTMLInputElement;
    const statusText = document.querySelector('#sharing-status-text');

    if (!toggle) return;

    // Initialize toggle state from database
    this._initLocationToggle(toggle, statusText as HTMLElement);

    // Toggle change handler
    toggle.addEventListener('change', async () => {
      const enabled = toggle.checked;
      await this._updateLocationSharing(enabled);
      this._updateSharingStatusText(statusText as HTMLElement, enabled);

      if (enabled) {
        // Show loading state immediately to feel reactive
        const container = document.querySelector('#people-cards');
        if (container) {
          container.innerHTML = `
            <div class="empty-state">
              <p style="color: rgba(255,255,255,0.6);">Loading...</p>
            </div>
          `;
        }
        this._loadPeopleList();
      } else {
        // ═══════════════════════════════════════════════════════════════════════════
        // FORCEFUL DISCONNECT: When user disables their location, reset EVERYTHING
        // ═══════════════════════════════════════════════════════════════════════════
        this._forceFullDisconnect();

        // Clear the people list UI
        const container = document.querySelector('#people-cards');
        if (container) {
          container.innerHTML = `
                <div class="empty-state">
                  <svg class="empty-icon" viewBox="0 0 24 24">
                    <path d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
                    <path d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
                  </svg>
                  <p>Enable location sharing to see people nearby</p>
                </div>
              `;
        }
      }
    });
  }

  private async _initLocationToggle(toggle: HTMLInputElement, statusText: HTMLElement): Promise<void> {
    const userEmail = this._getCurrentUserEmail();
    if (!userEmail) {
      toggle.disabled = true;
      if (statusText) statusText.textContent = 'Please log in first';
      return;
    }

    try {
      const { data, error } = await supabase
        .from('ar_ropin_users')
        .select('*')
        .ilike('email', userEmail.trim())
        .limit(1);

      if (error) return;

      const myRecord = (data || [])[0];

      this._isLocationSharingEnabled = myRecord?.share_enabled === true || myRecord?.share_enabled === 'true';
      toggle.checked = this._isLocationSharingEnabled;
      this._updateSharingStatusText(statusText, this._isLocationSharingEnabled);

      if (this._isLocationSharingEnabled) {
        this._loadPeopleList();
      }
    } catch (e) {
      console.error('[People] Could not init toggle:', e);
    }
  }

  private _updateSharingStatusText(statusText: HTMLElement | null, enabled: boolean): void {
    if (!statusText) return;
    if (enabled) {
      statusText.textContent = 'On - Others can see you';
      statusText.classList.add('active');
    } else {
      statusText.textContent = 'Off - Others can\'t see you';
      statusText.classList.remove('active');
    }
  }

  private async _updateLocationSharing(enabled: boolean): Promise<void> {
    const userEmail = this._getCurrentUserEmail();
    const userName = this._getCurrentUserName();
    if (!userEmail) return;

    try {
      await supabase
        .from('ar_ropin_users')
        .upsert({
          email: userEmail,
          user_name: userName,
          share_enabled: enabled,
          last_seen_at: new Date().toISOString()
        }, { onConflict: 'email' });
      this._isLocationSharingEnabled = enabled;
      // Broadcast to other clients for real-time updates
      // sendLocationSharingChanged sends 'location-sharing-changed' to server,
      // which then broadcasts 'people-list-changed' to all clients automatically
      wsClient.sendLocationSharingChanged(enabled);
      console.log('[People] Location sharing:', enabled ? 'enabled' : 'disabled');
    } catch (e) {
      console.error('[People] Could not update sharing:', e);
    }
  }

  private _setupPeopleEvents(): void {
    // ═══════════════════════════════════════════════════════════════════════════
    // WebSocket-based real-time updates (kept for redundancy if needed)
    // ═══════════════════════════════════════════════════════════════════════════

    // Refresh people list on user connect/disconnect or sharing changes
    wsClient.on('people-list-changed', () => {
      if (this._currentMode === 'people' && this._isLocationSharingEnabled) {
        this._loadPeopleList();
      }
    });
    wsClient.on('location-sharing-changed', (data: { email?: string; name?: string; enabled?: boolean }) => {
      console.log('[People] 📡 Received location-sharing-changed event:', data);

      // Handle both enabled=false and enabled='false' (string vs boolean)
      const isDisabled = data.enabled === false || data.enabled === 'false' as any || !data.enabled;

      if (isDisabled && data.email) {
        const disabledEmail = data.email.toLowerCase().trim();
        const connectedEmail = (window as any).selectedUser?.email?.toLowerCase()?.trim();
        const myEmail = this._getCurrentUserEmail()?.toLowerCase()?.trim();

        console.log('[People] User disabled sharing:', disabledEmail, 'Connected to:', connectedEmail);

        // Skip if it's our own event (we handle our own disconnect locally)
        if (disabledEmail === myEmail) {
          console.log('[People] Ignoring own sharing change event');
          return;
        }

        // Check if this user is in our connected emails set
        if (this._connectedEmails.has(disabledEmail)) {
          console.log('[People] 🔴 Connected user disabled sharing, forcing disconnect');
          const userName = data.name || data.email.split('@')[0];
          this._showConnectionExpiredPopup(userName, data.email);
          this._handleConnectionExpired(data.email);
        }

        // Also check if this is our currently selected/tracked user
        if (connectedEmail === disabledEmail) {
          console.log('[People] 🔴 Tracked user disabled sharing, forcing disconnect');
          const userName = data.name || data.email.split('@')[0];
          // Only show popup if not already shown above
          if (!this._connectedEmails.has(disabledEmail)) {
            this._showConnectionExpiredPopup(userName, data.email);
          }
          this._handleConnectionExpired(data.email);
        }
      }

      // Refresh people list regardless
      if (this._currentMode === 'people') {
        this._loadPeopleList();
      }
    });
    wsClient.on('user-connected', () => {
      if (this._currentMode === 'people') {
        this._loadPeopleList();
      }
    });
    wsClient.on('user-disconnected', () => {
      if (this._currentMode === 'people') {
        this._loadPeopleList();
      }
    });

    // Handle incoming connection requests (listen for both event names)
    wsClient.on('request-received', (data: any) => {
      console.log('[People] 📥 Received request-received event:', data);
      this._checkIncomingRequests();
      this._loadPeopleList();
    });

    // Also listen for request-sent (server may broadcast with original event name)
    wsClient.on('request-sent', (data: any) => {
      console.log('[People] 📥 Received request-sent event:', data);
      const myEmail = this._getCurrentUserEmail()?.toLowerCase()?.trim();
      // Only process if this request is for me
      if (data?.toEmail?.toLowerCase()?.trim() === myEmail) {
        console.log('[People] 📥 This request is for me, checking incoming requests');
        this._checkIncomingRequests();
        this._loadPeopleList();
      }
    });

    // Handle request responses (accepted/rejected)
    wsClient.on('request-responded', (data: any) => {
      console.log('[People] 📥 Received request-responded event:', data);
      // This is critical - when someone accepts/rejects our request, we need to update
      this._checkIncomingRequests();
      this._loadPeopleList();
    });

    // Update connected user position in real-time
    wsClient.on('position-update', (data: { email: string; x: number; y: number; z: number }) => {
      const selectedEmail = (window as any).selectedUser?.email?.toLowerCase()?.trim();
      if (data.email?.toLowerCase()?.trim() === selectedEmail) {
        // Update position directly from WebSocket data
        (window as any).selectedX = data.x;
        (window as any).selectedY = data.y;
        (window as any).selectedZ = data.z;

        if ((window as any).selectedUser) {
          (window as any).selectedUser.position = { x: data.x, y: data.y, z: data.z };
        }

        // Update UI if connected section is visible
        if (!document.querySelector('#connected-user-section')?.classList.contains('hidden')) {
          this._renderConnectedUser();
        }

        // Dispatch event for other components
        window.dispatchEvent(new CustomEvent('selected-user-changed'));
      }
    });

    console.log('[People] WebSocket event handlers registered');

    // ═══════════════════════════════════════════════════════════════════════════
    // Polling Logic has been removed in favor of WebSocket events
    // ═══════════════════════════════════════════════════════════════════════════

    console.log('[People] Event listeners registered (no polling)');
  }

  private async _loadPeopleList(): Promise<void> {
    const container = document.querySelector('#people-cards');
    if (!container) return;

    const userEmail = this._getCurrentUserEmail();
    if (!userEmail) {
      container.innerHTML = `
            <div class="empty-state">
              <svg class="empty-icon" viewBox="0 0 24 24">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              </svg>
              <p>Please log in to see people nearby</p>
            </div>
          `;
      return;
    }

    if (!this._isLocationSharingEnabled) {
      container.innerHTML = `
            <div class="empty-state">
              <svg class="empty-icon" viewBox="0 0 24 24">
                <path d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
                <path d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
              </svg>
              <p>Enable location sharing to see people nearby</p>
            </div>
          `;
      return;
    }

    try {
      // Fetch all shared locations from Supabase (via user_nodes view joining ar_ropin_navnode + ar_ropin_users)
      const { data: nodesData, error: nodesError } = await supabase
        .from('user_nodes')
        .select('*');

      if (nodesError) throw new Error('Failed to load');

      const items = nodesData || [];

      // Get pending outgoing requests from Supabase
      const { data: requestsData } = await supabase
        .from('connection_requests_view')
        .select('*');

      const pendingSentTo = new Set<string>();

      if (requestsData) {
        (requestsData || []).forEach((req: any) => {
          if (
            req.from_user_email?.toLowerCase()?.trim() === userEmail.toLowerCase() &&
            req.status?.toUpperCase() === 'PENDING'
          ) {
            pendingSentTo.add(req.to_user_email?.toLowerCase()?.trim());
          }
        });
      }

      // Filter to shared users (not me)
      const sharedUsers = items.filter((item: any) => {
        const shareEnabled = item.share_enabled;
        const createdBy = item.created_by;
        return (shareEnabled === true || shareEnabled === 'true') &&
          createdBy?.toLowerCase()?.trim() !== userEmail.toLowerCase();
      });

      // ═══════════════════════════════════════════════════════════════════════════
      // CRITICAL: Check if our connected user stopped sharing (backup for WebSocket)
      // ═══════════════════════════════════════════════════════════════════════════
      const connectedEmail = (window as any).selectedUser?.email?.toLowerCase()?.trim();
      if (connectedEmail) {
        const connectedUserStillSharing = sharedUsers.some((item: any) => {
          const email = item.created_by?.toLowerCase()?.trim();
          return email === connectedEmail;
        });

        if (!connectedUserStillSharing) {
          console.log('[People] 🔴 Connected user no longer sharing (detected via API), forcing disconnect');
          const userName = (window as any).selectedUser?.name || connectedEmail.split('@')[0];
          this._showConnectionExpiredPopup(userName, connectedEmail);
          this._handleConnectionExpired(connectedEmail);
        }
      }

      // Build map of unique users with latest positions
      const usersMap = new Map<string, any>();
      sharedUsers.forEach((item: any) => {
        const email = item.created_by?.toLowerCase()?.trim();
        const itemId = item.id;
        if (!email) return;

        const existing = usersMap.get(email);

        if (!existing || (item.created_at > (existing.created_at || ''))) {
          usersMap.set(email, item);
        }
      });

      if (usersMap.size === 0) {
        container.innerHTML = `
              <div class="empty-state">
                <svg class="empty-icon" viewBox="0 0 24 24">
                  <path d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/>
                  <path d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/>
                </svg>
                <p>No one is sharing their location right now</p>
              </div>
            `;
        return;
      }

      // Smart update for people cards
      const currentEmails = new Set(usersMap.keys());

      // Remove users who are no longer sharing
      container.querySelectorAll('.person-card-clickable').forEach(card => {
        const email = (card as HTMLElement).dataset.email;
        if (email && !currentEmails.has(email)) {
          card.remove();
        }
      });

      const sortedUsers = [...usersMap.values()].sort((a, b) => {
        const nameA = (a.node_name || a.created_by || '').toLowerCase();
        const nameB = (b.node_name || b.created_by || '').toLowerCase();
        return nameA.localeCompare(nameB);
      });

      sortedUsers.forEach((user: any) => {
        const email = user.created_by?.toLowerCase()?.trim();
        const name = (user.node_name || email).split('@')[0];
        const isPending = pendingSentTo.has(email);
        const isConnected = this._connectedEmails.has(email);

        const existingCard = Array.from(container.querySelectorAll('.person-card-clickable')).find(el => (el as HTMLElement).dataset.email === email) as HTMLElement;

        if (existingCard) {
          // Update status if changed
          const statusContainer = existingCard.querySelector('.status-container');
          if (statusContainer) {
            let statusText = isConnected ? 'Connected' : isPending ? 'Pending' : '';
            let badgeClass = isConnected ? 'status-badge-accepted' : 'status-badge-pending';

            if (!this._isLocationSharingEnabled && isPending) {
              statusText = 'Expired';
              badgeClass = 'status-badge-expired';
            }

            const newStatusHTML = statusText ? `<span class="status-badge ${badgeClass}">${statusText}</span>` : '';
            if (statusContainer.innerHTML !== newStatusHTML) {
              statusContainer.innerHTML = newStatusHTML;
            }
          }
          // Update name if changed
          const nameEl = existingCard.querySelector('h4');
          if (nameEl && nameEl.textContent !== name) nameEl.textContent = name;

          existingCard.classList.toggle('pending', isPending);
          return;
        }

        const card = this._createPersonCard(name, email, isPending, isConnected);
        container.appendChild(card);
      });

      // Cleanup: ALWAYS remove empty-state if we have users added
      const emptyState = container.querySelector('.empty-state');
      if (emptyState && (usersMap.size > 0 || container.querySelectorAll('.person-card-clickable').length > 0)) {
        emptyState.remove();
      }

    } catch (e) {
      console.error('[People] Load error:', e);
      container.innerHTML = `
            <div class="empty-state">
              <p style="color: #ef4444;">Failed to load. Please try again.</p>
            </div>
          `;
    }
  }

  private _createPersonCard(name: string, email: string, isPending: boolean, isConnected: boolean): HTMLElement {
    const card = document.createElement('div');
    card.className = `spatial-card person-card-clickable ${isPending ? 'pending' : ''}`;
    card.dataset.email = email; // Store email for smart updates

    const initials = name.substring(0, 2).toUpperCase();
    const colors = ['blue', 'emerald', 'violet'];
    const colorClass = colors[Math.abs(email.charCodeAt(0)) % colors.length];

    // Handle "Expired" state if sharing is disabled
    let statusText = isConnected ? 'Connected' : isPending ? 'Pending' : '';
    let badgeClass = isConnected ? 'status-badge-accepted' : 'status-badge-pending';

    if (!this._isLocationSharingEnabled && isPending) {
      statusText = 'Expired';
      badgeClass = 'status-badge-expired'; // You'll need to add this CSS or use a generic one
    }

    let statusHTML = statusText ? `<span class="status-badge ${badgeClass}">${statusText}</span>` : '';

    card.innerHTML = `
          <div class="person-card-header">
            <div class="person-info">
              <div class="person-avatar ${colorClass}">${initials}</div>
              <div class="person-details">
                <h4>${name}</h4>
                <p>${email}</p>
              </div>
            </div>
            <div class="status-container">${statusHTML}</div>
          </div>
        `;

    if (!isPending && !isConnected && this._isLocationSharingEnabled) {
      card.addEventListener('click', async () => {
        // Instant feedback
        card.style.pointerEvents = 'none';
        card.style.opacity = '0.6';
        const statusContainer = card.querySelector('.status-container');
        if (statusContainer) {
          statusContainer.innerHTML = `<span class="status-badge status-badge-pending">Sending...</span>`;
        }

        await this._sendConnectionRequest(email, name);
      });
    }

    return card;
  }

  private async _sendConnectionRequest(toEmail: string, toName: string): Promise<void> {
    const userEmail = this._getCurrentUserEmail();
    if (!userEmail) {
      alert('Please log in first');
      return;
    }

    try {
      const { error } = await supabase
        .from('ar_ropin_connections')
        .insert({
          from_user_email: userEmail,
          to_user_email: toEmail,
          status: 'PENDING'
        });

      if (!error) {
        this._showRequestSentPopup(toName, toEmail);
        // Notify recipient via WebSocket for real-time request updates
        wsClient.sendRequestNotification(toEmail);
        this._loadPeopleList(); // Refresh to show pending state
      } else {
        throw new Error('Failed to send');
      }
    } catch (e) {
      console.error('[People] Send request error:', e);
      alert('Failed to send request. Please try again.');

      // Revert UI state
      this._loadPeopleList(); // This will re-render the card with original state
    }
  }

  private _showRequestSentPopup(name: string, email: string): void {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
          <div class="floating-glass-panel modal-content">
            <div class="status-popup-shell">
              <div class="status-popup-icon status-popup-icon--info">
                <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 6h16v12H4z"></path>
                  <path d="m4 8 8 6 8-6"></path>
                </svg>
              </div>
              <h3 class="modal-title">Request Sent</h3>
              <p class="status-popup-detail">
                Waiting for <strong style="color: var(--text-primary);">${name}</strong> to accept your request.
              </p>
              <button class="btn-spatial-primary status-popup-action">OK</button>
            </div>
          </div>
        `;

    overlay.querySelector('button')?.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);

    setTimeout(() => overlay.remove(), 5000);
  }

  private async _checkIncomingRequests(): Promise<void> {
    const currentUserEmail = this._getCurrentUserEmail();
    if (!currentUserEmail) return;

    const userEmailLower = currentUserEmail.toLowerCase().trim();

    try {
      const { data, error } = await supabase
        .from('connection_requests_view')
        .select('*');

      if (error) return;

      const items = data || [];

      // Filter for active incoming requests (requests sent TO me)
      const incoming = items.filter((req: any) => {
        const toEmail = req.to_user_email?.toLowerCase()?.trim();
        const status = req.status?.toUpperCase();
        return toEmail === userEmailLower && status === 'PENDING';
      });

      this._renderIncomingRequests(incoming);

      // Check for responses to my sent requests (requests sent BY me)
      for (const req of items) {
        const fromEmail = req.from_user_email?.toLowerCase()?.trim();
        const toEmail = req.to_user_email?.toLowerCase()?.trim();
        const status = req.status?.toUpperCase();
        const reqId = req.request_id;

        // I sent a request and it was ACCEPTED
        if (fromEmail === userEmailLower && status === 'ACCEPTED' && !this._handledAcceptedRequests.has(reqId)) {
          console.log('[People] ✅ My request was accepted by:', toEmail);
          this._handledAcceptedRequests.add(reqId);
          const receiverEmail = toEmail;
          const receiverName = req.to_user_name || toEmail?.split('@')[0] || 'User';

          this._connectedEmails.add(receiverEmail);
          await this._setConnectedUser(receiverEmail, receiverName);
          this._showConnectedPopup(receiverName, receiverEmail);
          this._loadPeopleList();
        }
        // I sent a request and it was REJECTED
        else if (fromEmail === userEmailLower && status === 'REJECTED' && !this._handledRejectedRequests.has(reqId)) {
          console.log('[People] ❌ My request was rejected by:', toEmail);
          this._handledRejectedRequests.add(reqId);
          const receiverEmail = toEmail;
          this._connectedEmails.delete(receiverEmail);
          this._showRejectedPopup(receiverEmail);
          this._loadPeopleList();
        }
      }

    } catch (e) {
      console.error('[People] Request check error:', e);
    }
  }

  private _renderIncomingRequests(requests: any[]): void {
    const section = document.querySelector('#incoming-requests-section');
    const list = document.querySelector('#incoming-requests-list');
    const badge = document.querySelector('#request-count');

    if (!section || !list) return;

    if (requests.length === 0) {
      section.classList.add('hidden');
      return;
    }

    section.classList.remove('hidden');
    if (badge) badge.textContent = requests.length.toString();

    // Smart update: instead of list.innerHTML = '', we update existing or add new
    const existingIds = new Set(Array.from(list.querySelectorAll('.request-card')).map(el => (el as HTMLElement).dataset.requestId));
    const newIds = new Set(requests.map(req => req.request_id.toString()));

    // Remove cards that are no longer in the request list
    list.querySelectorAll('.request-card').forEach(card => {
      const id = (card as HTMLElement).dataset.requestId;
      if (id && !newIds.has(id)) {
        card.remove();
      }
    });

    // Add or update cards
    requests.forEach((req: any) => {
      const reqId = req.request_id.toString();
      const fromEmail = req.from_user_email || '';
      const fromName = req.from_user_name || fromEmail.split('@')[0];
      const initials = fromName.substring(0, 2).toUpperCase();

      if (existingIds.has(reqId)) {
        // Update existing card if needed (though name/email rarely change)
        return;
      }

      const card = document.createElement('div');
      card.className = 'request-card';
      card.dataset.requestId = reqId;
      card.innerHTML = `
            <div class="request-info">
              <div class="request-avatar">${initials}</div>
              <span class="request-name">${fromName}</span>
            </div>
            <div class="request-actions">
              <button class="btn-accept" data-id="${req.request_id}">Accept</button>
              <button class="btn-reject" data-id="${req.request_id}">Reject</button>
            </div>
          `;

      card.querySelector('.btn-accept')?.addEventListener('click', (e) => {
        const btn = e.currentTarget as HTMLButtonElement;
        const rejectBtn = card.querySelector('.btn-reject') as HTMLButtonElement;
        btn.disabled = true;
        btn.textContent = 'Processing...';
        if (rejectBtn) rejectBtn.disabled = true;

        this._respondToRequest(req.request_id, 'ACCEPTED', fromEmail, fromName);
      });

      card.querySelector('.btn-reject')?.addEventListener('click', (e) => {
        const btn = e.currentTarget as HTMLButtonElement;
        const acceptBtn = card.querySelector('.btn-accept') as HTMLButtonElement;
        btn.disabled = true;
        btn.textContent = 'Processing...';
        if (acceptBtn) acceptBtn.disabled = true;

        this._respondToRequest(req.request_id, 'REJECTED', fromEmail, fromName);
      });

      list.appendChild(card);
    });
  }

  private async _respondToRequest(requestId: string, status: 'ACCEPTED' | 'REJECTED', fromEmail: string, fromName: string): Promise<void> {
    console.log('[People] 📤 Responding to request:', { requestId, status, fromEmail, fromName });

    try {
      const { error } = await supabase
        .from('ar_ropin_connections')
        .update({
          status: status,
          responded_at: new Date().toISOString()
        })
        .eq('request_id', requestId);

      if (error) throw new Error('Failed');

      console.log('[People] ✅ Response sent to server');

      // Notify requester via WebSocket for real-time response updates
      console.log('[People] 📤 Sending WebSocket notification to:', fromEmail);
      wsClient.sendRequestResponse(Number(requestId), fromEmail, status);

      if (status === 'ACCEPTED') {
        console.log('[People] 🔗 Adding to connected emails:', fromEmail);
        this._connectedEmails.add(fromEmail.toLowerCase().trim());
        await this._setConnectedUser(fromEmail, fromName);
        this._showConnectedPopup(fromName, fromEmail);
      }

      this._checkIncomingRequests();
      this._loadPeopleList();
    } catch (e) {
      console.error('[People] Respond to request error:', e);
      alert('Failed to respond. Please try again.');
      this._checkIncomingRequests(); // Refresh to revert button state
    }
  }

  private async _setConnectedUser(email: string, name: string): Promise<void> {
    console.log('[People] 🔗 Setting connected user:', email, name);

    try {
      // Fetch their latest position via user_nodes view (joins navnode + users)
      const { data, error } = await supabase
        .from('user_nodes')
        .select('*')
        .ilike('created_by', email.trim())
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) {
        console.warn('[People] Failed to fetch position for:', email);
        return;
      }

      console.log('[People] Position data received:', data);
      const latest = data?.[0];

      const x = latest ? Number(latest.pos_x) || 0 : 0;
      const y = latest ? Number(latest.pos_y) || 0 : 0;
      const z = latest ? Number(latest.pos_z) || 0 : 0;

      window.selectedUser = {
        email: email.toLowerCase().trim(),
        name: name,
        position: { x, y, z },
        floor: undefined,
        lastSeen: latest?.created_at ? formatDateTimeInFeatureTimeZone(latest.created_at) : undefined,
        role: latest?.role || undefined,
        skills: latest?.skills || undefined,
        hobbies: latest?.hobbies || undefined,
        about: latest?.about || undefined
      };

      window.selectedX = x;
      window.selectedY = y;
      window.selectedZ = z;

      console.log('[People] ✅ Connected user set:', window.selectedUser);
      console.log('[People] ✅ Coordinates set:', { x: window.selectedX, y: window.selectedY, z: window.selectedZ });

      window.dispatchEvent(new CustomEvent('selected-user-changed'));

      // Update connected section UI
      this._renderConnectedUser();
    } catch (e) {
      console.error('[People] Set connected user error:', e);
    }
  }

  private _renderConnectedUser(): void {
    const section = document.querySelector('#connected-user-section');
    const card = document.querySelector('#connected-user-card');

    if (!section || !card) return;

    const user = window.selectedUser;
    if (!user) {
      section.classList.add('hidden');
      return;
    }

    section.classList.remove('hidden');

    const initials = user.name.substring(0, 2).toUpperCase();
    const pos = user.position;
    const posText = pos ? `${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}` : 'Unknown';

    card.innerHTML = `
          <div class="connected-user-info">
            <div class="connected-avatar">${initials}</div>
            <div class="connected-details">
              <h4>${user.name}</h4>
              <p>${user.email}</p>
            </div>
          </div>
          <div class="connected-meta">
            <span>Floor: ${user.floor || '?'}</span>
            <span>Last seen: ${user.lastSeen || 'Just now'}</span>
          </div>
          <button class="btn-navigate-person" id="navigate-to-person-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
            </svg>
            Navigate to ${user.name}
          </button>
          <button class="btn-disconnect" id="disconnect-person-btn">Disconnect</button>
        `;

    card.querySelector('#navigate-to-person-btn')?.addEventListener('click', () => {
      this._navigateToPerson();
    });

    card.querySelector('#disconnect-person-btn')?.addEventListener('click', () => {
      this._disconnectFromPerson();
    });
  }

  private _navigateToPerson(): void {
    const zcomp = this.getZComponentInstance();
    const user = window.selectedUser;
    if (!user?.position) {
      alert('Position not available');
      return;
    }

    // Set global coordinates for navigation
    (window as any).globalX = user.position.x;
    (window as any).globalY = user.position.y;
    (window as any).globalZ = user.position.z;
    window.dispatchEvent(new CustomEvent('global-coords-changed'));

    console.log(`[People] Navigating to ${user.name} at:`, user.position);

    // Notify distance calculator
    this._notifyDistanceCalculator("5389fd36a79640a0a1bd31f8c8bcd31e");

    // 2. Play the animation clip "Destination"
    const poiLayer = zcomp.animation.layers.POI;
    const clipName = "Destination";
    if (clipName && poiLayer?.clips?.[clipName]) {
      poiLayer.clips[clipName].play();
      console.log(`→ Successfully played animation clip: ${clipName}`);
    } else {
      console.warn(`⚠️ Animation clip '${clipName}' NOT found in POI layer`);
    }
    // Close the panel
    this._closeSpatialPanel();

    // Emit navigation event
    this.onNavigateToDestination.emit('person-' + user.email, user.name);
  }

  private _disconnectFromPerson(): void {
    const email = window.selectedUser?.email;
    const name = window.selectedUser?.name || email?.split('@')[0] || 'User';

    if (email) {
      this._connectedEmails.delete(email);

      // Show disconnected popup
      this._showDisconnectedPopup(name, email);
    }

    window.selectedUser = undefined;
    window.selectedX = 0;
    window.selectedY = 0;
    window.selectedZ = 0;

    // Also clear global navigation coordinates
    (window as any).globalX = 0;
    (window as any).globalY = 0;
    (window as any).globalZ = 0;

    window.dispatchEvent(new CustomEvent('selected-user-changed'));
    window.dispatchEvent(new CustomEvent('global-coords-changed'));

    const section = document.querySelector('#connected-user-section');
    section?.classList.add('hidden');

    this._loadPeopleList();
  }

  /**
   * Show popup when user manually disconnects
   */
  private _showDisconnectedPopup(name: string, email: string): void {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="floating-glass-panel modal-content">
        <div class="status-popup-shell">
          <div class="status-popup-icon status-popup-icon--neutral">
            <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9"></circle>
              <path d="M9 9l6 6"></path>
              <path d="M15 9l-6 6"></path>
            </svg>
          </div>
          <h3 class="modal-title">Disconnected</h3>
          <p class="status-popup-emphasis">${name}</p>
          <p class="status-popup-meta">${email}</p>
          <p class="status-popup-detail">
            You have disconnected from this user.<br/>Navigation has been stopped.
          </p>
          <button class="btn-spatial-primary status-popup-action status-popup-action--neutral">
            OK
          </button>
        </div>
      </div>
    `;

    overlay.querySelector('button')?.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
    setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 4000);
  }

  /**
   * FORCE FULL DISCONNECT - Called when current user turns off their location
   * This completely resets all connection state
   */
  private _forceFullDisconnect(): void {
    console.log('[People] 🔴 Force full disconnect - clearing all connections');

    // Clear ALL connected emails
    this._connectedEmails.clear();

    // Clear ALL handled request tracking
    this._handledAcceptedRequests.clear();
    this._handledRejectedRequests.clear();

    // Clear selected user and navigation coordinates
    window.selectedUser = undefined;
    window.selectedX = 0;
    window.selectedY = 0;
    window.selectedZ = 0;

    // Clear global navigation coordinates
    (window as any).globalX = 0;
    (window as any).globalY = 0;
    (window as any).globalZ = 0;

    // Dispatch events to notify other components
    window.dispatchEvent(new CustomEvent('selected-user-changed'));
    window.dispatchEvent(new CustomEvent('global-coords-changed'));

    // Hide connected user section
    const section = document.querySelector('#connected-user-section');
    if (section) {
      section.classList.add('hidden');
    }

    // Hide incoming requests section
    const requestsSection = document.querySelector('#incoming-requests-section');
    if (requestsSection) {
      requestsSection.classList.add('hidden');
    }

    console.log('[People] ✅ All connections cleared');
  }

  /**
   * Verify current connection state is still valid
   * Called when switching to People tab to ensure stale connections are cleared
   */
  private async _verifyConnectionState(): Promise<void> {
    // If location sharing is off, force full disconnect
    if (!this._isLocationSharingEnabled) {
      this._forceFullDisconnect();
      return;
    }

    // If we have a connected user, verify they're still sharing
    const connectedEmail = (window as any).selectedUser?.email?.toLowerCase()?.trim();
    if (!connectedEmail) return;

    try {
      const { data, error } = await supabase
        .from('user_nodes')
        .select('*');

      if (error) return;

      const items = data || [];

      // Check if connected user is still sharing
      const connectedUserRecord = items.find((item: any) => {
        const email = item.created_by?.toLowerCase()?.trim();
        const shareEnabled = item.share_enabled;
        return email === connectedEmail && (shareEnabled === true || shareEnabled === 'true');
      });

      if (!connectedUserRecord) {
        console.log('[People] 🔴 Connected user no longer sharing (verified on tab switch)');
        const userName = (window as any).selectedUser?.name || connectedEmail.split('@')[0];
        this._showConnectionExpiredPopup(userName, connectedEmail);
        this._handleConnectionExpired(connectedEmail);
      }
    } catch (e) {
      console.error('[People] Error verifying connection state:', e);
    }
  }

  /**
   * Handle when a connected user disables their location sharing
   */
  private _handleConnectionExpired(email: string): void {
    console.log('[People] 🔴 Connection expired for:', email);

    // Remove from connected emails
    this._connectedEmails.delete(email.toLowerCase().trim());

    // Clear selected user if it's the one who expired
    const selectedEmail = (window as any).selectedUser?.email?.toLowerCase()?.trim();
    if (selectedEmail === email.toLowerCase().trim()) {
      // Clear user tracking
      window.selectedUser = undefined;
      window.selectedX = 0;
      window.selectedY = 0;
      window.selectedZ = 0;

      // Also clear global navigation coordinates to stop any active navigation
      (window as any).globalX = 0;
      (window as any).globalY = 0;
      (window as any).globalZ = 0;

      // Dispatch events
      window.dispatchEvent(new CustomEvent('selected-user-changed'));
      window.dispatchEvent(new CustomEvent('global-coords-changed'));
    }

    // Hide connected user section
    const section = document.querySelector('#connected-user-section');
    if (section) {
      section.classList.add('hidden');
    }

    // Refresh people list to update statuses
    this._loadPeopleList();

    console.log('[People] ✅ Connection expired handled');
  }

  /**
   * Show popup when connected user disables their location sharing
   */
  private _showConnectionExpiredPopup(name: string, email: string): void {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="floating-glass-panel modal-content">
        <div class="status-popup-shell">
          <div class="status-popup-icon status-popup-icon--warning">
            <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 4 3 20h18L12 4z"></path>
              <path d="M12 10v4"></path>
              <path d="M12 17h.01"></path>
            </svg>
          </div>
          <h3 class="modal-title">Connection Expired</h3>
          <p class="status-popup-emphasis">${name}</p>
          <p class="status-popup-meta">${email}</p>
          <p class="status-popup-detail">
            has turned off their location sharing.<br/>Navigation has been stopped.
          </p>
          <button class="btn-spatial-primary status-popup-action status-popup-action--warning">
            OK
          </button>
        </div>
      </div>
    `;

    overlay.querySelector('button')?.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
    setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 6000);

    this._loadPeopleList();
  }

  private async _updateConnectedUserPosition(): Promise<void> {
    if (!window.selectedUser?.email) return;

    try {
      const { data, error } = await supabase
        .from('user_nodes')
        .select('*')
        .ilike('created_by', window.selectedUser.email.trim())
        .order('created_at', { ascending: false })
        .limit(1);

      if (error) return;

      const latest = data?.[0];
      if (!latest) return;

      const x = Number(latest.pos_x) || 0;
      const y = Number(latest.pos_y) || 0;
      const z = Number(latest.pos_z) || 0;

      window.selectedUser = {
        ...window.selectedUser,
        position: { x, y, z },
        floor: undefined,
        lastSeen: latest.created_at ? formatDateTimeInFeatureTimeZone(latest.created_at) : undefined
      };

      window.selectedX = x;
      window.selectedY = y;
      window.selectedZ = z;

      // Update UI if connected section is visible
      if (!document.querySelector('#connected-user-section')?.classList.contains('hidden')) {
        this._renderConnectedUser();
      }
    } catch (e) {
      // Silently fail position updates
    }
  }

  private _showConnectedPopup(name: string, email: string): void {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
          <div class="floating-glass-panel modal-content">
            <div class="status-popup-shell">
              <div class="status-popup-icon status-popup-icon--success">
                <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"></circle>
                  <path d="m8.5 12 2.5 2.5 4.5-5"></path>
                </svg>
              </div>
              <h3 class="modal-title">Connected</h3>
              <p class="status-popup-copy">
                You are now connected to
              </p>
              <p class="status-popup-emphasis">
                ${name}
              </p>
              <p class="status-popup-meta">
                ${email}
              </p>
              <button class="btn-spatial-primary status-popup-action status-popup-action--success">
                Start Navigation
              </button>
            </div>
          </div>
        `;

    overlay.querySelector('button')?.addEventListener('click', () => {
      overlay.remove();
      this._navigateToPerson();
    });

    document.body.appendChild(overlay);
    setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 8000);
  }

  private _showRejectedPopup(email: string): void {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
          <div class="floating-glass-panel modal-content">
            <div class="status-popup-shell">
              <div class="status-popup-icon status-popup-icon--danger">
                <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"></circle>
                  <path d="M9 9l6 6"></path>
                  <path d="M15 9l-6 6"></path>
                </svg>
              </div>
              <h3 class="modal-title">Request Declined</h3>
              <p class="status-popup-detail">
                Your request to <strong style="color: var(--text-primary);">${email}</strong> was declined.
              </p>
              <button class="btn-spatial-primary status-popup-action status-popup-action--danger">
                OK
              </button>
            </div>
          </div>
        `;

    overlay.querySelector('button')?.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
    setTimeout(() => { if (overlay.parentNode) overlay.remove(); }, 4000);
  }

  private _getCurrentUserEmail(): string | null {
    // Try window.APP_USER first
    let email = (window as any).APP_USER?.email;

    // Fallback to localStorage
    if (!email) {
      try {
        const stored = localStorage.getItem('navme_auth_data');
        if (stored) {
          const authData = JSON.parse(stored);
          email = authData.email;
        }
      } catch (e) { }
    }

    return email || null;
  }

  private _getCurrentUserName(): string | null {
    // Try window.APP_USER first
    let name = (window as any).APP_USER?.name;

    // Fallback to localStorage
    if (!name) {
      try {
        const stored = localStorage.getItem('navme_auth_data');
        if (stored) {
          const authData = JSON.parse(stored);
          name = authData.name;
        }
      } catch (e) { }
    }

    return name || null;
  }

  private _setupExploreMode(): void {
    // Populate category chips
    this._populateCategoryChips();

    // Setup offer filter sliders
    this._setupOfferFilterSliders();

    // Setup explore search
    this._setupExploreSearch();

    // Populate shop cards
    this._populateShopCards();
  }

  private _setupExploreSearch(): void {
    const searchInput = document.querySelector('#explore-search-input') as HTMLInputElement;
    if (!searchInput) return;

    let debounceTimer: number | null = null;

    searchInput.addEventListener('input', () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        this._exploreSearchQuery = searchInput.value.toLowerCase().trim();
        this._filterAndUpdateShopCards();
      }, 200);
    });
  }

  private _exploreSearchQuery: string = '';

  private _populateCategoryChips(): void {
    const container = document.querySelector('#category-chips');
    if (!container) return;

    container.innerHTML = '';

    // Add "All" chip first
    const allChip = document.createElement('button');
    allChip.className = 'spatial-chip active';
    allChip.textContent = 'All';
    allChip.dataset.category = '';
    allChip.addEventListener('click', () => this._handleCategoryChipClick(allChip, ''));
    container.appendChild(allChip);

    // Add category chips from database (excluding "Friend" category)
    this._categories
      .filter(category => category.toLowerCase() !== 'friend')
      .forEach(category => {
        const chip = document.createElement('button');
        chip.className = 'spatial-chip';
        chip.textContent = category;
        chip.dataset.category = category;
        chip.addEventListener('click', () => this._handleCategoryChipClick(chip, category));
        container.appendChild(chip);
      });
  }

  private _handleCategoryChipClick(chipElement: HTMLElement, category: string): void {
    // Update active state
    const chips = document.querySelectorAll('.spatial-chip');
    chips?.forEach(chip => chip.classList.remove('active'));
    chipElement.classList.add('active');

    // Update selected category and filter
    this.selectedCategory.value = category;
    this._filterAndUpdateShopCards();
  }

  private _setupOfferFilterSliders(): void {
    const minRange = document.querySelector('#min-range') as HTMLInputElement;
    const maxRange = document.querySelector('#max-range') as HTMLInputElement;
    const filterDisplay = document.querySelector('#filter-range-display');

    const updateFilter = () => {
      const min = parseInt(minRange?.value || '0');
      const max = parseInt(maxRange?.value || '100');

      this._minOfferPercent = min;
      this._maxOfferPercent = max;

      if (filterDisplay) {
        filterDisplay.textContent = `${min}% – ${max}%`;
      }

      this._filterAndUpdateShopCards();
    };

    minRange?.addEventListener('input', updateFilter);
    maxRange?.addEventListener('input', updateFilter);
  }

  private _filterAndUpdateShopCards(): void {
    const category = this.selectedCategory.value;

    this._filteredDestinations = this._destinations.filter(dest => {
      // Category filter
      let matchCategory = true;
      if (category) {
        matchCategory = dest.category === category;
      }

      // Search filter
      let matchSearch = true;
      if (this._exploreSearchQuery) {
        const roomName = this._getDestinationName(dest).toLowerCase();
        const categoryName = dest.category.toLowerCase();
        matchSearch = roomName.includes(this._exploreSearchQuery) || categoryName.includes(this._exploreSearchQuery);
      }

      return matchCategory && matchSearch;
    });

    this._populateShopCards();
  }

  private _populateShopCards(): void {
    const container = document.querySelector('#shop-cards-container');
    if (!container) return;

    container.innerHTML = '';

    // Filter to only rooms (exclude the friend destination)
    const shops = this._filteredDestinations.filter(d => d.id.startsWith('room-'));

    if (shops.length === 0) {
      container.innerHTML = `
            <div class="spatial-card" style="text-align: center; padding: 32px;">
              <p style="color: #6b7280; margin: 0;">No rooms match your filters</p>
            </div>
          `;
      return;
    }

    shops.forEach(shop => {
      const card = this._createShopCard(shop);
      container.appendChild(card);
    });
  }

  private _createShopCard(shop: ExtendedDestination): HTMLElement {
    const card = document.createElement('div');
    card.className = 'spatial-card shop-card';
    card.dataset.shopId = shop.id;

    const shopName = this._getDestinationName(shop);
    const category = shop.category.toLowerCase();

    const iconClass = this._getCategoryIconClass(category);

    const shopIconContent = `<svg class="shop-fallback-icon" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
              <polyline points="9 22 9 12 15 12 15 22"></polyline>
            </svg>`;

    card.innerHTML = `
          <div class="shop-card-header">
            <div class="shop-info">
              <div class="shop-icon ${iconClass}">${shopIconContent}</div>
              <div class="shop-details">
                <h4>${shopName}</h4>
                <p>${shop.category}</p>
              </div>
            </div>
            <div class="shop-actions">
              ${shop.hasActiveInfo ? `<div class="offer-badge ${iconClass}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg> Info</div>` : ''}
              <button class="btn-spatial-secondary shop-navigate-btn" data-shop-id="${shop.id}" title="Navigate">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
                </svg>
              </button>
            </div>
          </div>
        `;

    // Add navigate button listener
    const navigateBtn = card.querySelector('.shop-navigate-btn');
    navigateBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._navigateToShop(shop);
    });

    // Card click also navigates
    card.addEventListener('click', () => {
      this._navigateToShop(shop);
    });

    return card;
  }

  private _getCategoryIconClass(category: string): string {
    const categoryLower = category.toLowerCase();
    if (categoryLower.indexOf('food') > -1 || categoryLower.indexOf('restaurant') > -1) return 'food';
    if (categoryLower.indexOf('fashion') > -1 || categoryLower.indexOf('clothing') > -1) return 'fashion';
    if (categoryLower.indexOf('electronic') > -1 || categoryLower.indexOf('tech') > -1) return 'electronics';
    if (categoryLower.indexOf('coffee') > -1 || categoryLower.indexOf('cafe') > -1) return 'coffee';
    if (categoryLower.indexOf('health') > -1 || categoryLower.indexOf('pharmacy') > -1) return 'health';
    return 'default';
  }

  
  private _navigateToShop(shop: ExtendedDestination): void {
    const shopName = this._getDestinationName(shop);
    const [x, y, z] = shop.position();

    this.selectedDestination.value = shop.id;
    this.onDestinationSelected.emit(shop);
    this.onNavigateToDestination.emit(shop.id, shopName);

    (window as any).globalShopId = shop.id;
    (window as any).globalShopName = shopName;
    (window as any).globalX = x;
    (window as any).globalY = y;
    (window as any).globalZ = z;

    console.log(`Selected → ${shopName} | ID: ${shop.id} | Pos: ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);

    window.dispatchEvent(new CustomEvent('shop-navigation-changed', {
      detail: {
        shopId: shop.id,
        shopName: shopName,
        x: x,
        y: y,
        z: z
      }
    }));
    window.dispatchEvent(new CustomEvent('global-coords-changed'));

    this._activateNavigationLayer(shop.id);

    // Close the spatial panel after navigation starts
    this._closeSpatialPanel();
  }

  private _setupPlacesMode(): void {
    this._populateSavedPlaces();
    this._setupAddPlacePopup();
  }

  private async _populateSavedPlaces(): Promise<void> {
    const container = document.querySelector('#places-cards');
    if (!container) {
      console.warn('[Places] Container not found');
      return;
    }

    // Show loading
    container.innerHTML = `
          <div class="spatial-card" style="text-align: center; padding: 32px;">
            <p style="color: rgba(255,255,255,0.6); margin: 0;">Loading saved places...</p>
          </div>
        `;

    // Get user email - try window.APP_USER first, then localStorage
    let userEmail = (window as any).APP_USER?.email;
    console.log('[Places] APP_USER email:', userEmail);

    // Fallback: check localStorage if APP_USER not set
    if (!userEmail) {
      try {
        const stored = localStorage.getItem('navme_auth_data');
        console.log('[Places] localStorage navme_auth_data:', stored);
        if (stored) {
          const authData = JSON.parse(stored);
          userEmail = authData.email;
          console.log('[Places] Got email from localStorage:', userEmail);
        }
      } catch (e) {
        console.warn('[Places] Could not read localStorage:', e);
      }
    }

    console.log('[Places] Final userEmail:', userEmail);

    if (!userEmail) {
      container.innerHTML = `
            <div class="spatial-card" style="text-align: center; padding: 32px;">
              <p style="color: rgba(255,255,255,0.6); margin: 0;">Please log in to see saved places</p>
            </div>
          `;
      return;
    }

    try {
      // Fetch saved places via view (joins with users for created_by email)
      console.log('[Places] Fetching saved locations for:', userEmail);

      const { data, error } = await supabase
        .from('saved_places_view')
        .select('*')
        .ilike('created_by', userEmail.trim());

      console.log('[Places] Response:', { data, error });
      if (error) throw new Error(error.message);

      const items = data || [];
      console.log('[Places] Total items from API:', items.length);

      // Log all items to see what's in there
      items.forEach((item: any, i: number) => {
        console.log(`[Places] Item ${i}: created_by="${item.created_by}", saved_point_name="${item.saved_point_name}"`);
      });

      // Filter by user email and valid saved_point_name (case-insensitive)
      const userEmailLower = userEmail.toLowerCase().trim();
      const myPlaces = items.filter((loc: any) => {
        const createdBy = (loc.created_by || '').toLowerCase().trim();
        const name = (loc.saved_point_name || '').trim();
        return createdBy === userEmailLower && name;
      });

      console.log('[Places] Found', myPlaces.length, 'places for user');

      if (myPlaces.length === 0) {
        container.innerHTML = `
              <div class="spatial-card" style="text-align: center; padding: 32px;">
                <p style="color: rgba(255,255,255,0.6); margin: 0;">No saved places yet. Tap + to add one!</p>
              </div>
            `;
        return;
      }

      container.innerHTML = '';

      myPlaces.forEach((place: any) => {
        const card = document.createElement('div');
        card.className = 'spatial-card place-card';
        card.dataset.placeId = place.id || place.nav_node_id;
        card.innerHTML = `
              <div class="place-info">
                <div class="place-icon">
                  <svg viewBox="0 0 24 24" fill="currentColor">
                    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z"/>
                  </svg>
                </div>
                <div class="place-details">
                  <h4>${place.saved_point_name}</h4>
                  <p>${Number(place.pos_x).toFixed(1)}, ${Number(place.pos_y).toFixed(1)}, ${Number(place.pos_z).toFixed(1)}</p>
                </div>
              </div>
              <div class="place-actions">
                <button class="btn-spatial-secondary place-go-btn">Go</button>
                <button class="btn-delete-place" title="Delete">
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                    <line x1="10" y1="11" x2="10" y2="17"></line>
                    <line x1="14" y1="11" x2="14" y2="17"></line>
                  </svg>
                </button>
              </div>
            `;

        // Delete button handler
        card.querySelector('.btn-delete-place')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const placeId = place.id || place.nav_node_id;
          const placeName = place.saved_point_name;
          this._showDeleteConfirmation(placeId, placeName, card);
        });

        card.querySelector('.place-go-btn')?.addEventListener('click', () => {
          try {
            const zcomp = this.getZComponentInstance();

            const x = Number(place.pos_x) || 0;
            const y = Number(place.pos_y) || 0;
            const z = Number(place.pos_z) || 0;

            // Set global variables (shared with shop navigation)
            (window as any).globalSavedId = place.nav_node_id;
            (window as any).globalX = x;
            (window as any).globalY = y;
            (window as any).globalZ = z;
            (window as any).globalSavedPointName = place.saved_point_name;

            // Notify both systems
            window.dispatchEvent(new CustomEvent('global-coords-changed'));
            window.dispatchEvent(new CustomEvent('saved-location-changed', {
              detail: {
                savedId: place.nav_node_id,
                name: place.saved_point_name
              }
            }));

            console.log(`[Places] Navigating to saved place: ${place.saved_point_name}`, {
              name: place.saved_point_name,
              nav_node_id: (window as any).globalSavedId,
              globalX: (window as any).globalX,
              globalY: (window as any).globalY,
              globalZ: (window as any).globalZ
            });

            // Notify distance calculator
            this._notifyDistanceCalculator("5a19ccf31df544259dfe3afaf3a98a6e");

            // 2. Play the animation clip "savedlocation0"
            const poiLayer = zcomp.animation.layers.POI;

            if (poiLayer && poiLayer.clips && poiLayer.clips["savedlocation0"]) {
              poiLayer.clips["savedlocation0"].play();
              console.log("→ Successfully played animation clip: savedlocation0");
            } else {
              console.warn("⚠️ Animation clip 'savedlocation0' NOT found in POI layer");
            }

            // 3. Close the panel
            this._closeSpatialPanel();

          } catch (err) {
            console.error("[Places] Error while navigating to saved place:", err);
            alert("Navigation failed – check console");
          }
        });

        container.appendChild(card);
      });

    } catch (err) {
      console.error('[Places] Error:', err);
      container.innerHTML = `
            <div class="spatial-card" style="text-align: center; padding: 32px;">
              <p style="color: rgba(255,255,255,0.6); margin: 0;">Could not load places</p>
            </div>
          `;
    }
  }

  /**
   * Show delete confirmation popup
   */
  private _showDeleteConfirmation(placeId: string | number, placeName: string, cardElement: HTMLElement): void {
    const overlay = document.createElement('div');
    overlay.className = 'delete-confirm-overlay';

    overlay.innerHTML = `
      <div class="floating-glass-panel delete-confirm-popup">
        <div class="status-popup-icon status-popup-icon--danger">
          <svg viewBox="0 0 24 24" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 6h18"></path>
            <path d="M8 6V4h8v2"></path>
            <path d="M6 6l1 13h10l1-13"></path>
            <path d="M10 10v6"></path>
            <path d="M14 10v6"></path>
          </svg>
        </div>
        <h3 class="delete-confirm-title">Delete Location?</h3>
        <p class="delete-confirm-copy">
          Are you sure you want to delete
        </p>
        <p class="delete-confirm-name">
          "${placeName}"
        </p>
        <p class="delete-confirm-note">
          This action cannot be undone.
        </p>
        <div class="delete-confirm-actions">
          <button id="cancel-delete-btn" class="btn-spatial-secondary">Cancel</button>
          <button id="confirm-delete-btn" class="btn-spatial-primary status-popup-action--danger">Delete</button>
        </div>
      </div>
    `;

    // Cancel button
    overlay.querySelector('#cancel-delete-btn')?.addEventListener('click', () => {
      overlay.remove();
    });

    // Click outside to close
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        overlay.remove();
      }
    });

    // Confirm delete button
    overlay.querySelector('#confirm-delete-btn')?.addEventListener('click', async () => {
      const confirmBtn = overlay.querySelector('#confirm-delete-btn') as HTMLButtonElement;
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Deleting...';
      }

      const success = await this._deleteSavedPlace(placeId);

      if (success) {
        // Remove card from UI with animation
        cardElement.style.transition = 'all 0.3s ease';
        cardElement.style.opacity = '0';
        cardElement.style.transform = 'translateX(-20px)';
        setTimeout(() => {
          cardElement.remove();

          // Check if no places left
          const container = document.querySelector('#places-cards');
          if (container && container.querySelectorAll('.place-card').length === 0) {
            container.innerHTML = `
              <div class="spatial-card" style="text-align: center; padding: 32px;">
                <p style="color: rgba(255,255,255,0.6); margin: 0;">No saved places yet. Tap + to add one!</p>
              </div>
            `;
          }
        }, 300);

        // Show success message
        this._showDeleteSuccessPopup(placeName);
        overlay.remove();
      } else {
        if (confirmBtn) {
          confirmBtn.disabled = false;
          confirmBtn.textContent = 'Delete';
        }
        alert('Failed to delete. Please try again.');
      }
    });

    document.body.appendChild(overlay);
  }

  /**
   * Delete saved place from database
   */
  private async _deleteSavedPlace(placeId: string | number): Promise<boolean> {
    try {
      console.log('[Places] Deleting place with ID:', placeId);

      const { error } = await supabase
        .from('ar_ropin_saved_places')
        .delete()
        .eq('id', placeId);

      if (error) {
        console.error('[Places] Delete error:', error.message);
        return false;
      }

      console.log('[Places] Delete successful');
      return true;
    } catch (err) {
      console.error('[Places] Delete error:', err);
      return false;
    }
  }

  /**
   * Show success popup after deletion
   */
  private _showDeleteSuccessPopup(placeName: string): void {
    const toast = document.createElement('div');
    toast.style.cssText = `
      position: fixed;
      bottom: 100px;
      left: 50%;
      transform: translateX(-50%);
      background: rgba(16, 185, 129, 0.95);
      color: white;
      padding: 12px 24px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 600;
      z-index: 99999;
      box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
      animation: slideUp 0.3s ease;
    `;
    toast.innerHTML = `"${placeName}" deleted successfully`;

    // Add animation keyframes
    const style = document.createElement('style');
    style.textContent = `
      @keyframes slideUp {
        from { opacity: 0; transform: translateX(-50%) translateY(20px); }
        to { opacity: 1; transform: translateX(-50%) translateY(0); }
      }
    `;
    document.head.appendChild(style);

    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => {
        toast.remove();
        style.remove();
      }, 300);
    }, 3000);
  }

  private _setupAddPlacePopup(): void {
    const addPlaceBtn = document.querySelector('#add-place-btn');
    const addPlacePopup = document.querySelector('#add-place-popup') as HTMLElement;
    const cancelBtn = addPlacePopup?.querySelector('#cancel-add');
    const confirmBtn = addPlacePopup?.querySelector('#confirm-add');
    const placeNameInput = addPlacePopup?.querySelector('#place-name') as HTMLInputElement;
    const modalContent = addPlacePopup?.querySelector('.modal-content') as HTMLElement;

    // CRITICAL: Prevent events from bubbling through the input
    if (placeNameInput) {
      placeNameInput.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('touchstart', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('keyup', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('keypress', (e) => {
        e.stopPropagation();
      });
      placeNameInput.addEventListener('input', (e) => {
        e.stopPropagation();
      });
    }

    // Prevent modal content from closing when clicked
    modalContent?.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    addPlaceBtn?.addEventListener('click', () => {
      if (addPlacePopup) {
        addPlacePopup.classList.remove('hidden');
        // Focus with a slight delay to ensure visibility
        setTimeout(() => {
          placeNameInput?.focus();
        }, 100);
      }
    });

    cancelBtn?.addEventListener('click', () => {
      if (addPlacePopup) {
        addPlacePopup.classList.add('hidden');
        if (placeNameInput) placeNameInput.value = '';
      }
    });

    confirmBtn?.addEventListener('click', () => {
      const placeName = placeNameInput?.value?.trim();
      if (placeName) {
        this._saveNewPlace(placeName);
        if (addPlacePopup) {
          addPlacePopup.classList.add('hidden');
          if (placeNameInput) placeNameInput.value = '';
        }
      }
    });

    // Close on backdrop click
    addPlacePopup?.addEventListener('click', (e) => {
      if (e.target === addPlacePopup) {
        addPlacePopup.classList.add('hidden');
      }
    });
  }

  private async _saveNewPlace(placeName: string): Promise<void> {
    const confirmBtn = document.querySelector('#confirm-add') as HTMLButtonElement;
    const originalText = confirmBtn?.textContent || 'Save';

    try {
      // ─────────────────────────────────────────
      // Loading state
      // ─────────────────────────────────────────
      if (confirmBtn) {
        confirmBtn.textContent = 'Saving...';
        confirmBtn.disabled = true;
      }

      // ─────────────────────────────────────────
      // ✅ GET CAMERA XYZ (ONLY FOR THIS SAVE)
      // ─────────────────────────────────────────
      const camPos = (window as any).cameraWorldPos;

      if (!camPos) {
        alert('Camera position not ready yet');
        return;
      }

      const posX = Number(camPos.x) || 0;
      const posY = (Number(camPos.y) || 0); // 🔥 Y OFFSET ADDED
      const posZ = Number(camPos.z) || 0;


      // Optional safety check
      if (posX === 0 && posY === 0 && posZ === 0) {
        console.warn('[SavePlace] Camera XYZ is (0,0,0)');
      }

      // ─────────────────────────────────────────
      // User email
      // ─────────────────────────────────────────
      let userEmail = (window as any).APP_USER?.email;

      if (!userEmail) {
        try {
          const stored = localStorage.getItem('navme_auth_data');
          if (stored) {
            const authData = JSON.parse(stored);
            userEmail = authData.email;
          }
        } catch (e) { }
      }

      if (!userEmail) {
        alert('Please log in to save places');
        return;
      }

      // ─────────────────────────────────────────
      // Payload
      // ─────────────────────────────────────────
      const nodeName = `saved_${Date.now()}_${Math.random()
        .toString(36)
        .substr(2, 9)}`;

      const userId = (window as any).APP_USER?.userId || null;
      const payload = {
        user_id: userId,
        place_name: placeName,
        pos_x: posX,
        pos_y: posY,
        pos_z: posZ,
      };

      console.log('[Places] Saving camera-based location:', payload);

      const { error } = await supabase
        .from('ar_ropin_saved_places')
        .insert(payload);

      if (error) {
        throw new Error(error.message);
      }

      console.log('[Places] Saved successfully');

      // Refresh saved places list
      await this._populateSavedPlaces();

    } catch (e) {
      console.error('Could not save place:', e);
      alert('Could not save place. Please try again.');
    } finally {
      // Reset button
      if (confirmBtn) {
        confirmBtn.textContent = originalText;
        confirmBtn.disabled = false;
      }
    }
  }

  private _setupFABButtons(): void {
    const fabSearch = document.querySelector('#fab-search') as HTMLButtonElement;
    const fabPeople = document.querySelector('#fab-people') as HTMLButtonElement;
    const fabPlaces = document.querySelector('#fab-places') as HTMLButtonElement;

    // Search button - opens search panel
    if (fabSearch) {
      fabSearch.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._closeFABPopups();
        this._toggleSearchContainer(true);
      });
    }

    // People button - opens people popup
    if (fabPeople) {
      fabPeople.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._toggleSearchContainer(false);
        this._togglePopup('people-popup', fabPeople);
      });
    }

    // Places button - opens places popup
    if (fabPlaces) {
      fabPlaces.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._toggleSearchContainer(false);
        this._togglePopup('places-popup', fabPlaces);
      });
    }
  }

  private _togglePopup(popupId: string, fabButton?: HTMLButtonElement): void {
    const popup = document.querySelector(`#${popupId}`) as HTMLElement;
    if (!popup) return;

    const isActive = popup.classList.contains('active');

    // Close all popups first
    this._closeFABPopups();

    if (!isActive) {
      popup.classList.add('active');
      if (fabButton) {
        fabButton.classList.add('active');
      }

      // Setup backdrop click to close
      const backdrop = popup.querySelector('.popup-backdrop');
      backdrop?.addEventListener('click', () => {
        this._closeFABPopups();
      }, { once: true });
    }
  }

  private _closeFABPopups(): void {
    const popups = document.querySelectorAll('.popup-panel');
    popups?.forEach(popup => popup.classList.remove('active'));

    const fabButtons = document.querySelectorAll('.fab-button');
    fabButtons?.forEach(btn => btn.classList.remove('active'));
  }

  private _setupPeoplePopup(): void {
    const popup = document.querySelector('#people-popup') as HTMLElement;
    if (!popup) return;

    // Close button
    const closeBtn = popup.querySelector('#people-popup-close');
    closeBtn?.addEventListener('click', () => {
      this._closeFABPopups();
    });

    // Enable sharing button
    const enableSharingBtn = popup.querySelector('#enable-sharing-btn');
    const sharingCard = popup.querySelector('#enable-sharing-card');
    const peopleList = popup.querySelector('#people-list');

    enableSharingBtn?.addEventListener('click', () => {
      if (sharingCard) {
        sharingCard.classList.add('hidden');
        sharingCard.remove();
      }
      // Add sample connected people
      if (peopleList) {
        peopleList.innerHTML = this._getPeopleCardsHTML();
      }
    });
  }

  private _setupPlacesPopup(): void {
    const popup = document.querySelector('#places-popup') as HTMLElement;
    if (!popup) return;

    // Close button
    const closeBtn = popup.querySelector('#places-popup-close');
    closeBtn?.addEventListener('click', () => {
      this._closeFABPopups();
    });

    // Populate saved places
    const placesList = popup.querySelector('#places-list');
    if (placesList) {
      placesList.innerHTML = this._getSavedPlacesHTML();
    }

    // Add place button
    const addPlaceBtn = popup.querySelector('#add-place-btn');
    addPlaceBtn?.addEventListener('click', () => {
      this._showAddPlaceModal();
    });
  }

  // Legacy method kept for compatibility - People mode now uses _loadPeopleList
  private _getPeopleCardsHTML(): string {
    return `<div class="empty-state"><p>Loading people...</p></div>`;
  }

  private _getSavedPlacesHTML(): string {
    // Try to get saved places from localStorage
    let savedPlaces: Array<{ name: string, address: string }> = [];
    try {
      const stored = localStorage.getItem('navme-saved-places');
      if (stored) {
        savedPlaces = JSON.parse(stored);
      }
    } catch (e) {
      console.warn('Could not load saved places:', e);
    }

    if (savedPlaces.length === 0) {
      // Default places
      savedPlaces = [
        { name: 'Home', address: '123 Main St, Downtown' },
        { name: 'Office', address: 'Tech Park, Building A' },
        { name: 'Café Luna', address: 'Riverside District' }
      ];
    }

    return savedPlaces.map((place, idx) => {
      const colors = ['', 'emerald', 'amber', 'violet'];
      const colorClass = colors[idx % colors.length] || '';
      const initials = place.name.substring(0, 2).toUpperCase();

      return `
            <div class="place-card" data-place-name="${place.name}">
              <div class="card-avatar ${colorClass}">${initials}</div>
              <div class="card-info">
                <p class="card-name">${place.name}</p>
                <p class="card-meta">${place.address}</p>
              </div>
              <button class="card-action-btn">Go</button>
            </div>
          `;
    }).join('');
  }

  private _showAddPlaceModal(): void {
    // Create modal overlay
    const modal = document.createElement('div');
    modal.className = 'add-place-modal';
    modal.innerHTML = `
          <div class="add-place-modal-backdrop"></div>
          <div class="add-place-modal-content popup-content floating-glass-panel modal-content">
            <div class="popup-header">
              <h2 class="popup-title">Save This Location</h2>
              <button class="popup-close add-place-modal-close" aria-label="Close">
                <svg class="popup-close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                  <line x1="18" y1="6" x2="6" y2="18"/>
                  <line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>
            <div class="popup-body">
              <div class="add-place-form">
                <label class="form-label">Location Name</label>
                <input type="text" class="form-input add-place-name-input" placeholder="e.g., Favorite Coffee Shop">
              </div>
            </div>
            <div class="popup-footer add-place-modal-footer">
              <button class="add-place-cancel-btn btn-spatial-secondary">Cancel</button>
              <button class="add-place-save-btn btn-spatial-primary">Save Location</button>
            </div>
          </div>
        `;

    // Add modal styles
    const modalStyle = document.createElement('style');
    modalStyle.textContent = `
          .add-place-modal {
            position: fixed;
            inset: 0;
            z-index: 4000;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
          }
          .add-place-modal-backdrop {
            position: absolute;
            inset: 0;
            background:
              radial-gradient(circle at 18% 18%, rgba(37, 99, 235, 0.14), transparent 26%),
              linear-gradient(145deg, rgba(10, 10, 10, 0.82) 0%, rgba(18, 18, 18, 0.76) 52%, rgba(33, 33, 35, 0.72) 100%);
            backdrop-filter: blur(18px) saturate(150%);
          }
          .add-place-modal-content {
            position: relative;
            width: 100%;
            max-width: 380px;
            padding: 24px;
            transform: none !important;
            translate: 0 0;
            animation:
              scaleIn 0.38s var(--ease-spring),
              glassPanelFloat 4.8s ease-in-out 0.42s infinite;
          }
          .popup-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 16px;
            margin-bottom: 20px;
          }
          .popup-title {
            margin: 0;
            font-size: 22px;
            font-weight: 650;
            letter-spacing: -0.04em;
            color: var(--text-primary);
          }
          .popup-close {
            width: 38px;
            height: 38px;
            padding: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border-radius: 999px;
            border: 1px solid rgba(148, 163, 184, 0.12);
            background: rgba(255, 255, 255, 0.05);
            color: var(--text-secondary);
            cursor: pointer;
            transition: all 0.24s var(--ease-smooth);
          }
          .popup-close:hover {
            background: rgba(17, 24, 39, 0.94);
            color: var(--text-primary);
            box-shadow: 0 0 18px rgba(59, 130, 246, 0.14);
          }
          .popup-close-icon {
            width: 18px;
            height: 18px;
          }
          .popup-body {
            margin-bottom: 20px;
          }
          .add-place-form {
            margin: 0;
          }
          .add-place-name-input {
            min-height: 52px;
          }
          .add-place-modal-footer {
            display: flex;
            gap: 12px;
          }
          .add-place-modal-footer button {
            flex: 1;
          }
          @media (prefers-reduced-motion: reduce) {
            .add-place-modal-content {
              animation: none;
              translate: 0 0;
            }
          }
        `;
    document.head.appendChild(modalStyle);
    document.body.appendChild(modal);

    // Focus input
    const input = modal.querySelector('.add-place-name-input') as HTMLInputElement;
    setTimeout(() => input?.focus(), 100);

    // Close handlers
    const closeModal = () => {
      modal.remove();
      modalStyle.remove();
    };

    modal.querySelector('.add-place-modal-backdrop')?.addEventListener('click', closeModal);
    modal.querySelector('.add-place-modal-close')?.addEventListener('click', closeModal);
    modal.querySelector('.add-place-cancel-btn')?.addEventListener('click', closeModal);

    // Save handler
    modal.querySelector('.add-place-save-btn')?.addEventListener('click', () => {
      const placeName = input?.value?.trim();
      if (placeName) {
        // Save to localStorage
        try {
          let saved: Array<{ name: string, address: string }> = [];
          const stored = localStorage.getItem('navme-saved-places');
          if (stored) {
            saved = JSON.parse(stored);
          }
          saved.push({ name: placeName, address: 'Current Location' });
          localStorage.setItem('navme-saved-places', JSON.stringify(saved));

          // Refresh places list
          const placesList = document.querySelector('#places-list');
          if (placesList) {
            placesList.innerHTML = this._getSavedPlacesHTML();
          }
        } catch (e) {
          console.error('Could not save place:', e);
        }
        closeModal();
      }
    });
  }

  private _setupSearchContainer(): void {
    const container = document.querySelector('#expandable-search-container') as HTMLElement;
    if (!container) return;

    this._searchInput = container.querySelector('.search-input') as HTMLInputElement;
    if (this._searchInput) {
      this._searchInput.placeholder = this.constructorProps?.searchPlaceholder ?? "Search rooms & destinations…";
    }

    this._categoriesContainer = container.querySelector('.categories-container') as HTMLDivElement;
    this._destinationsContainer = container.querySelector('.destinations-container') as HTMLDivElement;

    // Create filters section after categories
    this._createFiltersSection(container);

    const closeBtn = container.querySelector('.close-button');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this._toggleSearchContainer(false));
    }

    if (this.constructorProps?.showCategories !== false) {
      this._createCategoriesSection();
    }

    this._updateDestinationsList();
    this._updateSearchContainerPosition();
  }

  private _createFiltersSection(container: HTMLElement): void {
    // Find the categories container to insert after it
    const categoriesContainer = container.querySelector('.categories-container');
    if (!categoriesContainer) return;

    // Create filters section
    const filtersSection = document.createElement('div');
    filtersSection.className = 'filters-section';
    filtersSection.innerHTML = `
          <div class="filters-header">
            <span class="filters-title">Filters</span>
            <button class="filters-toggle-btn" id="filtersToggleBtn">
              <svg class="filter-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon>
              </svg>
              <span>Advanced</span>
              <span class="active-filters-count" style="display: none;">0</span>
            </button>
          </div>
          <div class="advanced-filters-panel" id="advancedFiltersPanel">
            <!-- Floor Filter -->
            <div class="filter-group" id="floorFilterGroup">
              <div class="filter-group-title">
                <svg class="filter-group-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
                  <line x1="3" y1="9" x2="21" y2="9"></line>
                  <line x1="3" y1="15" x2="21" y2="15"></line>
                </svg>
                Floor Level
              </div>
              <div class="filter-options" id="floorFilterOptions">
                <!-- Populated dynamically -->
              </div>
            </div>

            <!-- Quick Filters -->
            <div class="filter-group">
              <div class="filter-group-title">
                <svg class="filter-group-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon>
                </svg>
                Quick Filters
              </div>
              <div class="filter-options">
                <button class="filter-pill" id="filterHasInfo" data-filter="hasInfo">
                  <svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <circle cx="12" cy="12" r="10"></circle>
                    <line x1="12" y1="16" x2="12" y2="12"></line>
                    <line x1="12" y1="8" x2="12.01" y2="8"></line>
                  </svg>
                  Has Info
                  <svg class="filter-pill-check" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                </button>
              </div>
            </div>

            <!-- Clear Filters -->
            <button class="clear-filters-btn" id="clearFiltersBtn">
              <svg class="clear-filters-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
              Clear All Filters
            </button>
          </div>
        `;

    // Insert after categories
    categoriesContainer.insertAdjacentElement('afterend', filtersSection);
    this._filtersSection = filtersSection;

    // Setup filter event listeners
    this._setupFilterEventListeners();
  }

  private _setupFilterEventListeners(): void {
    // Toggle advanced filters
    const toggleBtn = this._filtersSection?.querySelector('#filtersToggleBtn');
    const panel = this._filtersSection?.querySelector('#advancedFiltersPanel');

    toggleBtn?.addEventListener('click', () => {
      this._showAdvancedFilters = !this._showAdvancedFilters;
      panel?.classList.toggle('show', this._showAdvancedFilters);
      toggleBtn.classList.toggle('active', this._showAdvancedFilters);

      // Populate filter options when first opened
      if (this._showAdvancedFilters) {
        this._populateFilterOptions();
      }
    });

    // Quick filters
    const hasInfoBtn = this._filtersSection?.querySelector('#filterHasInfo');
    hasInfoBtn?.addEventListener('click', () => {
      this._filterState.hasInfo = !this._filterState.hasInfo;
      hasInfoBtn.classList.toggle('active', this._filterState.hasInfo);
      this._updateActiveFiltersCount();
      this._filterDestinations();
    });

    // Clear filters
    const clearBtn = this._filtersSection?.querySelector('#clearFiltersBtn');
    clearBtn?.addEventListener('click', () => {
      this._clearAllFilters();
    });
  }

  private _populateFilterOptions(): void {
    // Populate floor options
    const floorOptions = this._filtersSection?.querySelector('#floorFilterOptions');
    if (floorOptions && floorOptions.children.length === 0) {
      this._availableFloors.forEach(floor => {
        const pill = document.createElement('button');
        pill.className = 'filter-pill';
        pill.dataset.floor = String(floor);
        pill.innerHTML = `
              <svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
              </svg>
              Floor ${floor}
              <svg class="filter-pill-check" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <polyline points="20 6 9 17 4 12"></polyline>
              </svg>
            `;
        pill.addEventListener('click', () => {
          const idx = this._filterState.floors.indexOf(floor);
          if (idx > -1) {
            this._filterState.floors.splice(idx, 1);
            pill.classList.remove('active');
          } else {
            this._filterState.floors.push(floor);
            pill.classList.add('active');
          }
          this._updateActiveFiltersCount();
          this._filterDestinations();
        });
        floorOptions.appendChild(pill);
      });
    }
  }

  private _getItemTypeIcon(type: string): string {
    const iconMap: Record<string, string> = {
      'Beverage': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M17 8h1a4 4 0 1 1 0 8h-1"></path><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"></path><line x1="6" y1="2" x2="6" y2="4"></line><line x1="10" y1="2" x2="10" y2="4"></line><line x1="14" y1="2" x2="14" y2="4"></line></svg>',
      'Clothing': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"></path><line x1="3" y1="6" x2="21" y2="6"></line></svg>',
      'FOOD': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M18 8h1a4 4 0 0 1 0 8h-1"></path><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path><line x1="6" y1="1" x2="6" y2="4"></line><line x1="10" y1="1" x2="10" y2="4"></line><line x1="14" y1="1" x2="14" y2="4"></line></svg>',
      'TOY': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle><path d="M8 14s1.5 2 4 2 4-2 4-2"></path><line x1="9" y1="9" x2="9.01" y2="9"></line><line x1="15" y1="9" x2="15.01" y2="9"></line></svg>',
      'Electronic': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>',
      'Accessory': '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>',
    };
    return iconMap[type] || '<svg class="filter-pill-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"></circle></svg>';
  }

  private _updateActiveFiltersCount(): void {
    const countEl = this._filtersSection?.querySelector('.active-filters-count') as HTMLElement;
    if (!countEl) return;

    let count = 0;
    count += this._filterState.floors.length;
    if (this._filterState.hasInfo) count++;

    if (count > 0) {
      countEl.textContent = String(count);
      countEl.style.display = 'inline-flex';
    } else {
      countEl.style.display = 'none';
    }
  }

  private _clearAllFilters(): void {
    this._filterState = {
      floors: [],
      hasInfo: false
    };

    // Reset UI
    this._filtersSection?.querySelectorAll('.filter-pill.active').forEach(pill => {
      pill.classList.remove('active');
    });

    this._updateActiveFiltersCount();
    this._filterDestinations();
  }

  private _isShopOpenNow(openTime?: string, closeTime?: string): boolean {
    if (!openTime || !closeTime) return true; // Assume open if no times specified

    try {
      const now = new Date();
      const currentMinutes = now.getHours() * 60 + now.getMinutes();

      // Parse time strings like "09:00 AM" or "10:00 PM"
      const parseTime = (timeStr: string): number => {
        const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (!match) return 0;
        let hours = parseInt(match[1]);
        const minutes = parseInt(match[2]);
        const isPM = match[3].toUpperCase() === 'PM';
        if (isPM && hours !== 12) hours += 12;
        if (!isPM && hours === 12) hours = 0;
        return hours * 60 + minutes;
      };

      const openMinutes = parseTime(openTime);
      const closeMinutes = parseTime(closeTime);

      return currentMinutes >= openMinutes && currentMinutes <= closeMinutes;
    } catch {
      return true;
    }
  }

  private _toggleSearchContainer(show: boolean): void {
    const container = document.querySelector('#expandable-search-container') as HTMLElement;
    const icon = document.querySelector('#floating-search-icon') as HTMLElement;
    if (!container || !icon) return;

    if (show) {
      container.classList.add('active');
      container.style.display = 'flex';
      container.offsetHeight; // Force reflow
      requestAnimationFrame(() => {
        container.style.pointerEvents = 'auto';
        container.style.opacity = '1';
        container.style.transform = 'translateY(0)';
      });
      icon.style.opacity = '0';
      icon.style.transform = 'scale(0.8)';
      icon.style.pointerEvents = 'none';

      // Focus search input after animation
      setTimeout(() => {
        this._searchInput?.focus();
      }, 350);
    } else {
      container.classList.remove('active');
      container.style.opacity = '0';
      container.style.transform = 'translateY(100%)';
      container.style.pointerEvents = 'none';
      if (this._searchInput) this._searchInput.blur();

      setTimeout(() => {
        icon.style.opacity = '1';
        icon.style.transform = 'scale(1)';
        icon.style.pointerEvents = 'auto';
      }, 200);
    }

    if (show) {
      const handleOutside = (e: MouseEvent) => {
        const t = e.target as HTMLElement;
        if (!container.contains(t) && !icon.contains(t)) {
          this._toggleSearchContainer(false);
          document.removeEventListener('click', handleOutside);
        }
      };
      setTimeout(() => document.addEventListener('click', handleOutside), 100);
    }
  }

  private _createCategoriesSection(): void {
    if (!this._categoriesContainer) return;
    this._categoriesContainer.innerHTML = '';

    // Added: Discounts filter chip
    this._createCategoryChip('discounts', 'Discounts');

    this._createCategoryChip('', 'All');
    this._categories.forEach(cat => this._createCategoryChip(cat, cat));
  }

  private _createCategoryChip(categoryId: string, label: string): void {
    if (!this._categoriesContainer) return;
    const button = document.createElement('button');
    button.className = 'category-chip';
    const icon = this._categoryIcons[label] || this._categoryIcons['All'] || '';
    button.innerHTML = `${icon}<span>${label}</span>`;

    // Active state logic
    const isActive =
      (categoryId === 'discounts' && this.selectedCategory.value === 'discounts') ||
      (categoryId === '' && this.selectedCategory.value === '') ||
      (categoryId === this.selectedCategory.value);

    if (isActive) button.classList.add('active');

    button.addEventListener('click', () => {
      this.selectedCategory.value = categoryId;
      this._updateCategoryButtons();
      this._filterDestinations();
    });
    this._categoriesContainer.appendChild(button);
  }

  private _updateCategoryButtons(): void {
    if (!this._categoriesContainer) return;
    const buttons = this._categoriesContainer.querySelectorAll('.category-chip');
    buttons.forEach(btn => {
      const span = btn.querySelector('span');
      const label = span?.textContent?.trim() || '';

      let active = false;
      if (label === 'Discounts' && this.selectedCategory.value === 'discounts') active = true;
      else if (label === 'All' && this.selectedCategory.value === '') active = true;
      else if (label === this.selectedCategory.value) active = true;

      btn.classList.toggle('active', active);
    });
  }

  private _updateDestinationsList(): void {
    if (!this._destinationsContainer) return;
    this._destinationsContainer.innerHTML = '';

    // Add results header
    const resultsHeader = document.createElement('div');
    resultsHeader.className = 'results-header';
    resultsHeader.innerHTML = `
          <span class="results-count">
            <strong>${this._filteredDestinations.length}</strong> ${this._filteredDestinations.length === 1 ? 'result' : 'results'} found
          </span>
        `;
    this._destinationsContainer.appendChild(resultsHeader);

    if (this._filteredDestinations.length === 0) {
      const noResults = document.createElement('div');
      noResults.className = 'no-results';
      noResults.innerHTML = `
            <svg class="no-results-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <circle cx="11" cy="11" r="8"></circle>
              <path d="M21 21l-4.35-4.35"></path>
              <path d="M8 8l6 6"></path>
              <path d="M14 8l-6 6"></path>
            </svg>
            <h3 class="no-results-title">No rooms found</h3>
            <p class="no-results-text">Try adjusting your filters or search term</p>
          `;
      this._destinationsContainer.appendChild(noResults);
      return;
    }

    this._filteredDestinations.forEach(d => this._createDestinationCard(d));
  }

  private _createDestinationCard(destination: ExtendedDestination): void {
    const card = document.createElement('div');
    card.className = 'destination-card';
    card.setAttribute('data-destination', destination.id);

    // Info badge
    const infoBadge = destination.hasActiveInfo
      ? `<span class="offer-badge"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg> ${destination.activeInfoCount ?? ''} Info${(destination.activeInfoCount ?? 0) > 1 ? 's' : ''}</span>`
      : '';

    // Floor badge
    const floorBadge = '';

    card.innerHTML = `
          <div class="destination-icon-wrapper">
            ${this._getDestinationSVG(destination.id)}
          </div>
          <div class="destination-info">
            <h3 class="destination-name">
              ${this._getDestinationName(destination)}
              ${infoBadge}
            </h3>
            <div class="destination-meta">
              <span class="destination-category">${destination.category}</span>
              ${floorBadge}
            </div>
            ${destination.description ? `<p class="destination-description">${destination.description}</p>` : ''}
          </div>
          <div class="card-arrow">
            <svg class="card-arrow-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <polyline points="9 18 15 12 9 6"></polyline>
            </svg>
          </div>
        `;

    card.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      this.selectedDestination.value = destination.id;
      this.onDestinationSelected.emit(destination);
      this.onNavigateToDestination.emit(destination.id, this._getDestinationName(destination));

      (window as any).globalShopId = destination.id;

      console.log(`Selected → ${this._getDestinationName(destination)} | ID: ${destination.id}`);

      this._activateNavigationLayer(destination.id);

      setTimeout(() => this._toggleSearchContainer(false), 400);
    });

    this._destinationsContainer?.appendChild(card);
  }

  private _getDestinationName(destination: Destination): string {
    return typeof destination.name === "function" ? destination.name() : destination.name;
  }

  private _getDestinationSVG(destinationId: string): string {
    return getDestinationIcon(destinationId);
  }

  private _filterDestinations(): void {
    const query = this.searchQuery.value.toLowerCase();
    const category = this.selectedCategory.value;

    this._filteredDestinations = this._destinations.filter(dest => {
      const name = this._getDestinationName(dest).toLowerCase();
      const desc = dest.description?.toLowerCase() ?? "";
      const catText = dest.category.toLowerCase();

      // Text search
      const matchSearch = !query || name.includes(query) || desc.includes(query) || catText.includes(query);

      // Category filter
      let matchCategory = true;
      if (category === 'discounts') {
        matchCategory = !!dest.hasActiveInfo;
      } else if (category) {
        matchCategory = dest.category === category;
      }

      let matchFloor = true;

      // Has info filter
      let matchInfo = true;
      if (this._filterState.hasInfo) {
        matchInfo = !!dest.hasActiveInfo;
      }

      return matchSearch && matchCategory && matchFloor && matchInfo;
    });

    this._updateDestinationsList();
  }

  private _activateNavigationLayer(destinationId: string): void {
    try {
      const zcomp = this.getZComponentInstance();
      const destination = this._destinations.find(d => d.id === destinationId);
      if (!destination) return;

      const [x, y, z] = destination.position();

      (window as any).globalX = x;
      (window as any).globalY = y;
      (window as any).globalZ = z;
      window.dispatchEvent(new CustomEvent('global-coords-changed'));

      console.log(`Navigating to ${destinationId} → ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);

      (window as any).RuntimeDestinationMover.moveTo(x, y, z);

      const poiLayer = zcomp.animation.layers.POI;
      const clipName = layerClipMap[destinationId] || "DynamicPois0";
      if (clipName && poiLayer?.clips?.[clipName]) {
        poiLayer.clips[clipName].play();
      }

      const navigationRoute = zcomp.nodes.NavigationRoute as any;
      if (navigationRoute?.visible) {
        navigationRoute.visible.value = true;
      }

      this._notifyDistanceCalculator(destinationId);
    } catch (error) {
      console.error("Error activating navigation:", error);
    }
  }

  private _notifyDistanceCalculator(destinationId: string): void {
    try {
      const zcomp = this.getZComponentInstance();
      // Store globally so DistanceCalculator can access it for offer animations
      (window as any).ZComponentInstance = zcomp;
      let distanceCalculator = zcomp.nodes.DistanceCalculator as any;
      if (!distanceCalculator) {
        distanceCalculator = (window as any).DistanceCalculator;
      }
      if (distanceCalculator && typeof distanceCalculator.setTarget === 'function') {
        distanceCalculator.setTarget(destinationId);
      }
    } catch (e) {
      console.warn("Could not notify DistanceCalculator:", e);
    }
  }

  private _setupEventListeners(): void {
    if (this._searchInput) {
      this._searchInput.addEventListener('input', (e) => {
        const target = e.target as HTMLInputElement;
        this.searchQuery.value = target.value;
        this.onSearchChanged.emit(target.value);
        this._filterDestinations();
      });
    }

    this.register(this.searchQuery, () => this._filterDestinations());
    this.register(this.selectedCategory, () => {
      this._updateCategoryButtons();
      this._filterDestinations();
    });
  }

  private _setNodePositions(): void {
    try {
      const zcomp = this.getZComponentInstance();
      this._destinations.forEach(dest => {
        // Only try to position if we have a known node mapping
      });
    } catch (e) {
      console.warn("Node positioning failed:", e);
    }
  }

  private _loadSavedPosition(): void {
    try {
      const saved = localStorage.getItem('mattercraft-search-icon-position');
      if (saved === 'left' || saved === 'right') {
        this._iconPosition = saved;
      }
    } catch { }
  }

  private _savePosition(): void {
    try {
      localStorage.setItem('mattercraft-search-icon-position', this._iconPosition);
    } catch { }
  }

  private _updateIconPosition(): void {
    if (!this._searchIcon) return;
    this._searchIcon.classList.remove('position-left', 'position-right');
    this._searchIcon.classList.add(`position-${this._iconPosition}`);
  }

  private _setupIconInteractions(searchIcon: HTMLElement): void {
    searchIcon.addEventListener('touchstart', (e) => {
      e.preventDefault();
      this._handleGestureStart();
    });

    searchIcon.addEventListener('touchend', (e) => {
      e.preventDefault();
      this._handleGestureEnd();
    });

    searchIcon.addEventListener('mousedown', (e) => {
      if (e.button === 0) {
        e.preventDefault();
        this._handleGestureStart();
      }
    });

    searchIcon.addEventListener('mouseup', (e) => {
      e.preventDefault();
      this._handleGestureEnd();
    });

    searchIcon.addEventListener('mouseleave', () => this._resetGestureState());

    searchIcon.addEventListener('click', (e) => {
      e.preventDefault();
    });
  }

  private _handleGestureStart(): void {
    this._touchStartTime = Date.now();
    this._gestureState = 'tap_pending';
    this._cancelLongPress();

    this._longPressTimer = window.setTimeout(() => {
      if (this._gestureState === 'tap_pending') {
        this._gestureState = 'long_press_detected';
        this._showPositionMenu();
      }
    }, 600);
  }

  private _handleGestureEnd(): void {
    const duration = Date.now() - this._touchStartTime;
    if (this._gestureState === 'tap_pending' && duration < 600) {
      this._gestureState = 'idle';
      this._cancelLongPress();
      if (!this._isShowingMenu) {
        setTimeout(() => this._handleSearchIconClick(), 50);
      }
    } else if (this._gestureState === 'long_press_detected') {
      this._gestureState = 'idle';
      this._cancelLongPress();
    } else {
      this._resetGestureState();
    }
  }

  private _resetGestureState(): void {
    this._gestureState = 'idle';
    this._cancelLongPress();
    this._touchStartTime = 0;
  }

  private _cancelLongPress(): void {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
  }

  private _handleSearchIconClick(): void {
    if (!this._searchIcon) return;
    this._searchIcon.classList.add('clicked');
    setTimeout(() => {
      if (this._searchIcon) {
        this._searchIcon.classList.remove('clicked');
        this._toggleSearchContainer(true);
      }
    }, 120);
  }

  private _showPositionMenu(): void {
    if (this._isShowingMenu || !this._searchIcon) return;
    this._isShowingMenu = true;

    const menu = document.createElement('div');
    menu.className = 'position-menu';
    menu.classList.add(`position-${this._iconPosition}`);
    this._positionMenu = menu;

    this._createPositionButton(menu, 'left', '← Left');
    this._createPositionButton(menu, 'right', 'Right →');

    document.body.appendChild(menu);

    requestAnimationFrame(() => menu.classList.add('visible'));

    if (this._searchIcon) this._searchIcon.classList.add('menu-active');

    setTimeout(() => this._hidePositionMenu(), 4000);

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (menu && !menu.contains(target) && !this._searchIcon?.contains(target)) {
        this._hidePositionMenu();
        document.removeEventListener('click', handleOutside);
      }
    };
    setTimeout(() => document.addEventListener('click', handleOutside), 100);
  }

  private _createPositionButton(menu: HTMLElement, position: 'left' | 'right', label: string): void {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.className = 'position-button';
    if (position === this._iconPosition) btn.classList.add('active');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._moveIconToPosition(position);
    });
    menu.appendChild(btn);
  }

  private _moveIconToPosition(newPosition: 'left' | 'right'): void {
    if (newPosition === this._iconPosition) {
      this._hidePositionMenu();
      return;
    }

    this._iconPosition = newPosition;
    this._savePosition();
    this._updateIconPosition();
    this._updateSearchContainerPosition();
    this._syncNavigationUIPosition(newPosition);

    setTimeout(() => this._hidePositionMenu(), 400);
  }

  private _updateSearchContainerPosition(): void {
    const container = document.querySelector('#expandable-search-container') as HTMLElement;
    if (container) {
      container.classList.remove('position-left', 'position-right');
      container.classList.add(`position-${this._iconPosition}`);
    }
  }

  private _hidePositionMenu(): void {
    if (!this._isShowingMenu || !this._positionMenu) return;
    this._isShowingMenu = false;
    this._positionMenu.classList.remove('visible');
    if (this._searchIcon) this._searchIcon.classList.remove('menu-active');

    setTimeout(() => {
      if (this._positionMenu) {
        this._positionMenu.remove();
        this._positionMenu = null;
      }
    }, 250);
  }

  private _syncNavigationUIPosition(side: 'left' | 'right'): void {
    try {
      const zcomp = this.getZComponentInstance();
      const dcBehavior = Array.from(zcomp.entityByID.values()).find(e =>
        (e as any).constructor?.name === 'DistanceCalculator'
      );
      if (dcBehavior && typeof (dcBehavior as any).updateUIPosition === 'function') {
        (dcBehavior as any).updateUIPosition(side);
      }
    } catch { }
  }

  public addDestination(destination: Destination | ExtendedDestination): void {
    this._destinations.push(destination as ExtendedDestination);
    this._initializeData();
    this._filterDestinations();
  }

  public removeDestination(destinationId: string): void {
    this._destinations = this._destinations.filter(d => d.id !== destinationId);
    this._initializeData();
    this._filterDestinations();
  }

  public getDestinations(): ExtendedDestination[] {
    return [...this._destinations];
  }

  dispose() {
    this._resetGestureState();
    if (this._isShowingMenu) this._hidePositionMenu();

    const cleanupIds = ['#nav-search-fab', '#spatial-app', '#expandable-search-container', '#floating-search-icon', '.position-menu'];
    cleanupIds.forEach(sel => {
      const el = document.querySelector(sel);
      el?.remove();
    });

    // Unsubscribe from WebSocket events if needed, usually handled by general window events or wsClient singleton lifespan
    window.removeEventListener("selected-user-changed", this._onSelectedUserChanged);
    return super.dispose();
  }

  private _setupRefreshButtons(): void {
    const refreshPeople = document.querySelector('#refresh-people');
    const refreshExplore = document.querySelector('#refresh-explore');
    const refreshPlaces = document.querySelector('#refresh-places');

    refreshPeople?.addEventListener('click', () => this._handleManualRefresh('people', refreshPeople as HTMLElement));
    refreshExplore?.addEventListener('click', () => this._handleManualRefresh('explore', refreshExplore as HTMLElement));
    refreshPlaces?.addEventListener('click', () => this._handleManualRefresh('places', refreshPlaces as HTMLElement));
  }

  private async _handleManualRefresh(mode: 'people' | 'explore' | 'places', btn: HTMLElement): Promise<void> {
    if (btn.classList.contains('spinning')) return;

    btn.classList.add('spinning');
    console.log(`[NavME] Manual refresh triggered for: ${mode}`);

    try {
      if (mode === 'people') {
        await Promise.all([
          this._loadPeopleList(),
          this._checkIncomingRequests()
        ]);
      } else if (mode === 'explore') {
        // Clear current shops to show activity
        const container = document.querySelector('#shop-cards-container');
        if (container) container.innerHTML = '<div class="empty-state"><p style="color: rgba(255,255,255,0.6);">Refreshing...</p></div>';

        await this._fetchDynamicPOIs();
      } else if (mode === 'places') {
        this._populateSavedPlaces();
        // Give a tiny delay for feel
        await new Promise(r => setTimeout(r, 600));
      }
    } catch (e) {
      console.error(`[NavME] Refresh failed for ${mode}:`, e);
    } finally {
      // Keep spinning for at least 800ms for visual satisfaction
      setTimeout(() => {
        btn.classList.remove('spinning');
      }, 800);
    }
  }

  /**
   * Pre-fetches shop images to warm up the browser cache
   */
  private _prefetchShopImages(_destinations: ExtendedDestination[]): void {
    // No image URLs to prefetch — POIs use SVG icons
  }
}

/* ============================================================
  Runtime Destination Mover
  ============================================================ */
class RuntimeDestinationMover {
  private static _object: THREE.Object3D | null = null;

  static register(object: THREE.Object3D) {
    this._object = object;
    console.log("RuntimeDestinationMover registered");
  }

  static moveTo(x: number, y: number, z: number) {
    if (!this._object) {
      console.warn("Destination object not registered");
      return;
    }
    this._object.position.set(x, y, z);
    this._object.updateMatrixWorld(true);
    console.log(`Moved to: ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`);
  }
}

(window as any).RuntimeDestinationMover = RuntimeDestinationMover;
