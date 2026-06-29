import { Component, ContextManager, useOnBeforeRender } from '@zcomponent/core';
import { useCamera } from '@zcomponent/three';
import Scene from '../../Scene.zcomp';
import { resolveStoragePublicUrl, supabase } from '../data/supabaseClient';
import { getPjOwner, isEnabled } from '../data/featureFlags';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Fired by customtrackingui when Visible0 / Visible clip plays. */
const MEDIA_VISIBLE_EVENT = 'pj-media-visible';
/** Fired by customtrackingui when Off0 / turnoff clip plays. */
const MEDIA_HIDDEN_EVENT = 'pj-media-hidden';
const CLICK_OVERLAY_STYLE_ID = 'pj-media-click-overlay-styles';
const MEDIA_STORAGE_BUCKET = 'project-media';
const MEDIA_RELOAD_DEBOUNCE_MS = 1500;
const MEDIA_LOAD_RETRY_MS = 500;
const MEDIA_LOAD_MAX_ATTEMPTS = 120;
const MEDIA_VISIBILITY_POLL_MS = 500;
const MIN_BILLBOARD_SIZE = 1.5;

interface ProjectMediaRow {
  id: string;
  owner?: string | null;
  poi_type: string;
  media_url: string;
  storage_path?: string | null;
  media_type: 'image' | 'video' | 'model';
  mime_type?: string | null;
  file_name?: string | null;
  label?: string | null;
  redirect_link?: string | null;
  pos_x: number;
  pos_y: number;
  pos_z: number;
  rot_x: number;
  rot_y: number;
  rot_z: number;
  scale_x: number;
  scale_y: number;
  scale_z: number;
  width: number;
  height: number;
  is_active?: boolean | null;
}

interface MediaEntry {
  group: THREE.Group;
  billboard?: THREE.Mesh;
  redirectLink?: string;
  clickOverlay?: HTMLAnchorElement;
  dispose: () => void;
}

/**
 * CustomMedia Component
 * Loads AR billboards from `pj_media` for the active PJ owner.
 * @zcomponent
 */
export class CustomMedia extends Component {
  /**
   * @zui
   * @zdefault ""
   */
  public mediaSource = "";

  protected zcomponent = this.getZComponentInstance(Scene);

  private _mediaRoot: THREE.Group | null = null;
  private _entries: MediaEntry[] = [];
  private _loading = false;
  private _mediaVisible = false;
  private _camPos = new THREE.Vector3();
  private _projectCorner = new THREE.Vector3();
  private _clickOverlayStylesInjected = false;
  private _reloadDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private _visibilityPollTimer: ReturnType<typeof setInterval> | null = null;
  private _billboardLoopRegistered = false;
  private _onMediaVisible = () => this._syncVisibilityFromTrackingState();
  private _onMediaHidden = () => this._syncVisibilityFromTrackingState();
  private _onChromeSync = () => this._syncVisibilityFromTrackingState();
  private _onLocalizationReady = () => {
    void this._reloadProjectMedia();
  };

  private async _reloadProjectMedia(): Promise<void> {
    await this._loadAndDisplayProjectMedia();
    this._ensureBillboardLoop();
    this._startVisibilityPoll();
    this._syncVisibilityFromTrackingState();
  };
  private _onAppResumed = () => {
    this._syncVisibilityFromTrackingState();
    if (document.visibilityState === 'hidden') return;
    this._scheduleMediaReload();
  };

  constructor(
    contextManager: ContextManager,
    constructorProps: {}
  ) {
    super(contextManager, constructorProps);

    if (!isEnabled('CUSTOM_MEDIA')) {
      console.log('[CustomMedia] CUSTOM_MEDIA disabled (featureFlags)');
      return;
    }

    console.log('[CustomMedia] component initialized');

    window.addEventListener(MEDIA_VISIBLE_EVENT, this._onMediaVisible);
    window.addEventListener(MEDIA_HIDDEN_EVENT, this._onMediaHidden);
    window.addEventListener('pj-journey-chrome-sync', this._onChromeSync);
    window.addEventListener('zcomponent-localized', this._onLocalizationReady);
    window.addEventListener('pj-localization-complete', this._onLocalizationReady);
    window.addEventListener('focus', this._onAppResumed);
    document.addEventListener('visibilitychange', this._onAppResumed);
    (window as unknown as { __pjCustomMedia?: CustomMedia }).__pjCustomMedia = this;
    void this._scheduleLoad();
  }

  protected start() {
    if (!isEnabled('CUSTOM_MEDIA')) return;
    void this._scheduleLoad();
  }

  private async _scheduleLoad(): Promise<void> {
    if (!isEnabled('CUSTOM_MEDIA')) return;
    if (this._loading) return;
    this._loading = true;

    try {
      for (let attempt = 0; attempt < MEDIA_LOAD_MAX_ATTEMPTS; attempt++) {
        const anchor = this._getMediaAnchor();
        if (anchor) {
          await this._loadAndDisplayProjectMedia();
          this._ensureBillboardLoop();
          this._startVisibilityPoll();
          this._syncVisibilityFromTrackingState();
          return;
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, MEDIA_LOAD_RETRY_MS));
      }
      console.warn('[CustomMedia] Scene anchor unavailable after retries');
    } catch (err) {
      console.error('[CustomMedia] Startup failed:', err);
    } finally {
      this._loading = false;
    }
  }

  /** Prefer scene root — same world space as camera.position / pj_pois coords. */
  private _getMediaAnchor(): THREE.Object3D | null {
    try {
      const root = (this.zcomponent as any)?.element;
      if (root && typeof root.add === 'function') return root;
    } catch (_) { /* ignore */ }

    const camera = useCamera(this.contextManager).value;
    if (!camera) return null;

    let obj: THREE.Object3D = camera;
    while (obj.parent) obj = obj.parent;
    return obj;
  }

  private async _loadAndDisplayProjectMedia(): Promise<void> {
    const owner = getPjOwner();
    console.log(`[CustomMedia] Loading media for owner: ${owner}`);

    try {
      const { data, error } = await supabase
        .from('pj_media')
        .select('*')
        .eq('owner', owner);

      if (error) {
        console.error('[CustomMedia] Failed to load media rows:', error.message);
        return;
      }

      const rows = (Array.isArray(data) ? data : []) as ProjectMediaRow[];
      const filtered = rows.filter((row) => row.is_active !== false);

      console.log(`[CustomMedia] Found ${filtered.length} active media item(s) for "${owner}"`);

      const sceneRoot = this._getMediaAnchor();
      if (!sceneRoot) {
        console.warn('[CustomMedia] Scene anchor unavailable — retrying in 500ms');
        window.setTimeout(() => void this._loadAndDisplayProjectMedia(), MEDIA_LOAD_RETRY_MS);
        return;
      }

      this._clearMedia();

      if (filtered.length === 0) return;

      this._mediaRoot = new THREE.Group();
      this._mediaRoot.name = 'CustomMediaRoot';
      sceneRoot.add(this._mediaRoot);

      let placed = 0;
      for (const row of filtered) {
        try {
          const entry = await this._createMediaEntry(row);
          if (entry) {
            this._mediaRoot.add(entry.group);
            this._entries.push(entry);
            placed++;
            console.log(
              `[CustomMedia] Placed "${row.label || row.id}" at`,
              Number(row.pos_x), Number(row.pos_y), Number(row.pos_z),
              row.redirect_link ? `redirect=${row.redirect_link}` : '(no redirect_link)'
            );
          }
        } catch (err) {
          console.error('[CustomMedia] Failed to create media entry:', row.label || row.id, err);
        }
      }

      console.log(
        `[CustomMedia] ${placed} media object(s) added to scene`,
        `visible=${this._shouldShowMedia()}`
      );
      this._syncVisibilityFromTrackingState();
    } catch (err) {
      console.error('[CustomMedia] Unexpected load error:', err);
    }
  }

  private _shouldShowMedia(): boolean {
    return !document.body.classList.contains('navme-surface-scanning');
  }

  private _startVisibilityPoll(): void {
    if (this._visibilityPollTimer !== null) return;
    this._visibilityPollTimer = window.setInterval(() => {
      this._syncVisibilityFromTrackingState();
    }, MEDIA_VISIBILITY_POLL_MS);
  }

  private _stopVisibilityPoll(): void {
    if (this._visibilityPollTimer === null) return;
    window.clearInterval(this._visibilityPollTimer);
    this._visibilityPollTimer = null;
  }

  /** Match scan / localization chrome from customtrackingui. */
  private _syncVisibilityFromTrackingState(): void {
    this._setMediaVisible(this._shouldShowMedia());
  }

  private _scheduleMediaReload(): void {
    if (!isEnabled('CUSTOM_MEDIA')) return;
    if (this._reloadDebounceTimer !== null) {
      window.clearTimeout(this._reloadDebounceTimer);
    }
    this._reloadDebounceTimer = window.setTimeout(() => {
      this._reloadDebounceTimer = null;
      void this._reloadProjectMedia();
    }, MEDIA_RELOAD_DEBOUNCE_MS);
  }

  private _setMediaVisible(visible: boolean): void {
    this._mediaVisible = visible;
    this._applyMediaVisibility();
  }

  private _applyMediaVisibility(): void {
    if (this._mediaRoot) {
      this._mediaRoot.visible = this._mediaVisible;
    }
    for (const entry of this._entries) {
      entry.group.visible = this._mediaVisible;
      if (!this._mediaVisible && entry.clickOverlay) {
        entry.clickOverlay.style.display = 'none';
      }
    }
  }

  private _normalizeRedirectLink(raw: string | null | undefined): string | undefined {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return undefined;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  private _ensureClickOverlayStyles(): void {
    if (this._clickOverlayStylesInjected || document.getElementById(CLICK_OVERLAY_STYLE_ID)) {
      this._clickOverlayStylesInjected = true;
      return;
    }

    const style = document.createElement('style');
    style.id = CLICK_OVERLAY_STYLE_ID;
    style.textContent = `
      .pj-media-click-overlay {
        position: fixed;
        z-index: 8500;
        display: none;
        margin: 0;
        padding: 0;
        border: 0;
        background: transparent;
        cursor: pointer;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }
    `;
    document.head.appendChild(style);
    this._clickOverlayStylesInjected = true;
  }

  private _createClickOverlay(redirectLink: string, label: string): HTMLAnchorElement {
    this._ensureClickOverlayStyles();

    const overlay = document.createElement('a');
    overlay.className = 'pj-media-click-overlay';
    overlay.href = redirectLink;
    overlay.target = '_blank';
    overlay.rel = 'noopener noreferrer';
    overlay.setAttribute('aria-label', `Open ${label}`);

    let lastOpenedAt = 0;
    const openLink = (event: Event) => {
      const now = Date.now();
      if (now - lastOpenedAt < 500) return;
      lastOpenedAt = now;

      event.preventDefault();
      event.stopPropagation();
      window.open(redirectLink, '_blank', 'noopener,noreferrer');
    };

    overlay.addEventListener('click', openLink);
    overlay.addEventListener('touchend', openLink, { passive: false });
    document.body.appendChild(overlay);
    return overlay;
  }

  private _removeClickOverlay(overlay?: HTMLAnchorElement): void {
    if (!overlay) return;
    overlay.remove();
  }

  private _updateClickOverlay(
    entry: MediaEntry,
    camera: THREE.Camera,
    rect: DOMRect
  ): void {
    const overlay = entry.clickOverlay;
    const mesh = entry.billboard;
    if (!overlay || !mesh || !entry.redirectLink) return;

    if (!entry.group.visible || !this._mediaVisible) {
      overlay.style.display = 'none';
      return;
    }

    mesh.updateMatrixWorld(true);
    const params = (mesh.geometry as THREE.PlaneGeometry).parameters;
    const halfW = Math.max(Number(params.width) || 1, 0.01) / 2;
    const halfH = Math.max(Number(params.height) || 1, 0.01) / 2;
    const localCorners: Array<[number, number]> = [
      [-halfW, -halfH],
      [halfW, -halfH],
      [halfW, halfH],
      [-halfW, halfH],
    ];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let anyVisible = false;

    for (const [localX, localY] of localCorners) {
      this._projectCorner.set(localX, localY, 0);
      mesh.localToWorld(this._projectCorner);
      this._projectCorner.project(camera);
      if (this._projectCorner.z > 1) continue;

      anyVisible = true;
      const screenX = (this._projectCorner.x * 0.5 + 0.5) * rect.width + rect.left;
      const screenY = (-this._projectCorner.y * 0.5 + 0.5) * rect.height + rect.top;
      minX = Math.min(minX, screenX);
      minY = Math.min(minY, screenY);
      maxX = Math.max(maxX, screenX);
      maxY = Math.max(maxY, screenY);
    }

    if (!anyVisible || maxX - minX < 6 || maxY - minY < 6) {
      overlay.style.display = 'none';
      return;
    }

    overlay.style.display = 'block';
    overlay.style.left = `${minX}px`;
    overlay.style.top = `${minY}px`;
    overlay.style.width = `${Math.max(maxX - minX, 24)}px`;
    overlay.style.height = `${Math.max(maxY - minY, 24)}px`;
  }

  private _ensureBillboardLoop(): void {
    if (this._billboardLoopRegistered) return;
    this._billboardLoopRegistered = true;
    this._setupBillboardLoop();
  }

  private _setupBillboardLoop(): void {
    const onBeforeRender = useOnBeforeRender(this.contextManager);
    this.register(onBeforeRender, () => {
      const camera = useCamera(this.contextManager).value;
      if (!camera || this._entries.length === 0) return;

      const canvas = document.querySelector('canvas');
      const rect = canvas?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
      };

      camera.getWorldPosition(this._camPos);

      for (const entry of this._entries) {
        if (!entry.billboard || !entry.group.visible) continue;
        entry.billboard.lookAt(this._camPos);
        this._updateClickOverlay(entry, camera, rect as DOMRect);
      }
    });
  }

  private _applyTransform(group: THREE.Group, row: ProjectMediaRow): void {
    group.position.set(
      Number(row.pos_x) || 0,
      Number(row.pos_y) || 0,
      Number(row.pos_z) || 0
    );
    group.rotation.set(
      Number(row.rot_x) || 0,
      Number(row.rot_y) || 0,
      Number(row.rot_z) || 0
    );
    group.scale.set(
      Number(row.scale_x) || 1,
      Number(row.scale_y) || 1,
      Number(row.scale_z) || 1
    );
  }

  private _inferMediaType(row: ProjectMediaRow): 'image' | 'video' | 'model' {
    const explicit = String(row.media_type || '').toLowerCase();
    if (explicit === 'image' || explicit === 'video' || explicit === 'model') {
      return explicit;
    }

    const url = this._resolveMediaUrl(row).toLowerCase();
    if (/\.(mp4|webm|mov|m4v)(\?|$)/.test(url)) return 'video';
    if (/\.(glb|gltf)(\?|$)/.test(url)) return 'model';
    return 'image';
  }

  private _resolveMediaUrl(row: ProjectMediaRow): string {
    return resolveStoragePublicUrl(
      MEDIA_STORAGE_BUCKET,
      row.storage_path,
      row.media_url,
    );
  }

  private async _createMediaEntry(row: ProjectMediaRow): Promise<MediaEntry | null> {
    const mediaType = this._inferMediaType(row);
    const url = this._resolveMediaUrl(row);
    if (!url) return null;

    const group = new THREE.Group();
    group.name = row.label || row.file_name || `media-${row.id}`;
    this._applyTransform(group, row);

    if (mediaType === 'image') {
      return this._createImageEntry(group, row, url);
    }
    if (mediaType === 'video') {
      return this._createVideoEntry(group, row, url);
    }
    return this._createModelEntry(group, row, url);
  }

  private async _createImageEntry(
    group: THREE.Group,
    row: ProjectMediaRow,
    url: string
  ): Promise<MediaEntry> {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const texture = await loader.loadAsync(url);
    texture.encoding = THREE.sRGBEncoding;

    const width = Math.max(Number(row.width) || MIN_BILLBOARD_SIZE, MIN_BILLBOARD_SIZE);
    const height = Math.max(Number(row.height) || MIN_BILLBOARD_SIZE, MIN_BILLBOARD_SIZE);
    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${group.name}-image`;
    mesh.renderOrder = 2000;
    mesh.frustumCulled = false;
    group.add(mesh);

    const redirectLink = this._normalizeRedirectLink(row.redirect_link);
    const clickOverlay = redirectLink
      ? this._createClickOverlay(redirectLink, row.label || row.file_name || 'media')
      : undefined;

    return {
      group,
      billboard: mesh,
      redirectLink,
      clickOverlay,
      dispose: () => {
        this._removeClickOverlay(clickOverlay);
        geometry.dispose();
        material.dispose();
        texture.dispose();
      },
    };
  }

  private async _createVideoEntry(
    group: THREE.Group,
    row: ProjectMediaRow,
    url: string
  ): Promise<MediaEntry> {
    const video = document.createElement('video');
    video.src = url;
    video.crossOrigin = 'anonymous';
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.preload = 'auto';

    await new Promise<void>((resolve, reject) => {
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(`Video failed to load: ${url}`));
      };
      const cleanup = () => {
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('error', onError);
      void video.play().catch(() => undefined);
    });

    const texture = new THREE.VideoTexture(video);
    texture.encoding = THREE.sRGBEncoding;

    const width = Math.max(Number(row.width) || MIN_BILLBOARD_SIZE, MIN_BILLBOARD_SIZE);
    const height = Math.max(Number(row.height) || MIN_BILLBOARD_SIZE, MIN_BILLBOARD_SIZE);
    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${group.name}-video`;
    mesh.renderOrder = 2000;
    mesh.frustumCulled = false;
    group.add(mesh);

    const redirectLink = this._normalizeRedirectLink(row.redirect_link);
    const clickOverlay = redirectLink
      ? this._createClickOverlay(redirectLink, row.label || row.file_name || 'media')
      : undefined;

    return {
      group,
      billboard: mesh,
      redirectLink,
      clickOverlay,
      dispose: () => {
        this._removeClickOverlay(clickOverlay);
        video.pause();
        video.src = '';
        video.load();
        geometry.dispose();
        material.dispose();
        texture.dispose();
      },
    };
  }

  private async _createModelEntry(
    group: THREE.Group,
    row: ProjectMediaRow,
    url: string
  ): Promise<MediaEntry> {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(url);
    const model = gltf.scene;
    model.name = `${group.name}-model`;
    group.add(model);

    return {
      group,
      dispose: () => {
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material;
          if (!mat) return;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        });
      },
    };
  }

  private _clearMedia(): void {
    for (const entry of this._entries) {
      this._removeClickOverlay(entry.clickOverlay);
      entry.group.parent?.remove(entry.group);
      entry.dispose();
    }
    this._entries = [];

    if (this._mediaRoot) {
      this._mediaRoot.parent?.remove(this._mediaRoot);
      this._mediaRoot = null;
    }
  }

  dispose() {
    this._stopVisibilityPoll();
    if (this._reloadDebounceTimer !== null) {
      window.clearTimeout(this._reloadDebounceTimer);
      this._reloadDebounceTimer = null;
    }
    window.removeEventListener(MEDIA_VISIBLE_EVENT, this._onMediaVisible);
    window.removeEventListener(MEDIA_HIDDEN_EVENT, this._onMediaHidden);
    window.removeEventListener('pj-journey-chrome-sync', this._onChromeSync);
    window.removeEventListener('zcomponent-localized', this._onLocalizationReady);
    window.removeEventListener('pj-localization-complete', this._onLocalizationReady);
    window.removeEventListener('focus', this._onAppResumed);
    document.removeEventListener('visibilitychange', this._onAppResumed);
    this._clearMedia();
    return super.dispose();
  }
}

export default CustomMedia;
