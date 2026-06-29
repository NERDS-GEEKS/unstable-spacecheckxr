/**
 * NUCLEAR OPTION: Completely disable all localization popups
 * This script runs at startup and kills any localization UI that tries to show
 */

// Hide any localization popups with CSS - IMMEDIATE
const killLocalizationStyle = document.createElement('style');
killLocalizationStyle.id = 'kill-localization-popup-styles';
killLocalizationStyle.innerHTML = `
  /* KILL ALL LOCALIZATION POPUPS */
  #pj-localization-ui,
  .pj-localization-ui,
  .pj-localize-overlay,
  #pj-localize-overlay,
  [class*="localize"],
  [id*="localize"],
  [class*="localiz"],
  [id*="localiz"] {
    display: none !important;
    opacity: 0 !important;
    visibility: hidden !important;
    pointer-events: none !important;
    position: absolute !important;
    top: -9999px !important;
    left: -9999px !important;
  }
`;
document.head.appendChild(killLocalizationStyle);

// Intercept and block the localization start event
const originalAddEventListener = window.addEventListener;
(window as any).addEventListener = function(type: string, listener: any, options?: any) {
  if (type === 'pj-localization-start') {
    console.log('🚫 BLOCKED pj-localization-start event listener');
    return; // Don't register it!
  }
  return originalAddEventListener.call(window, type, listener, options);
};

// Intercept and block dispatch of localization events
const originalDispatch = window.dispatchEvent;
(window as any).dispatchEvent = function(event: Event) {
  if (event.type === 'pj-localization-start') {
    console.log('🚫 BLOCKED pj-localization-start dispatch, auto-completing...');
    // Instead, immediately dispatch complete event
    setTimeout(() => {
      originalDispatch.call(window, new CustomEvent('pj-localization-complete'));
    }, 0);
    return true;
  }
  return originalDispatch.call(window, event);
};

// Mutation Observer - remove any localization elements that get added to DOM
const observer = new MutationObserver((mutations) => {
  mutations.forEach((mutation) => {
    mutation.addedNodes.forEach((node) => {
      if (node instanceof HTMLElement) {
        const id = node.id || '';
        const className = node.className || '';
        
        if (
          id.includes('localize') || 
          id.includes('localiz') ||
          className.toString().includes('localize') ||
          className.toString().includes('localiz')
        ) {
          console.log('🗑️ REMOVED localization element:', node);
          node.remove();
        }
      }
    });
  });
});

observer.observe(document.body, {
  childList: true,
  subtree: true
});

console.log('✅ Localization popup killer activated!');
console.log('   - CSS hiding applied');
console.log('   - Event interception active');  
console.log('   - DOM mutation observer running');

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
  observer.disconnect();
});
