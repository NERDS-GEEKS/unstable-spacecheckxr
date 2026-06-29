/**
 * Move "Add New Point" button to the bottom of the screen
 */

const style = document.createElement('style');
style.id = 'fix-add-point-button-position';
style.innerHTML = `
  /* Move Add New Point button to bottom */
  .pj-custom-point-fab,
  #pj-custom-point-fab {
    top: auto !important;
    bottom: calc(max(20px, env(safe-area-inset-bottom, 0px)) + 20px) !important;
  }
`;
document.head.appendChild(style);

console.log('✅ Add New Point button moved to bottom');
