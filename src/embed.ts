// In addition to the existing tablet and mouse/keyboard controllers, this lil controller
// makes it so you can embed Sketchpad in an iframe and then drive it from outside
// using whatever custom buttons and such you want.

// To enable this controller, add ?embed to the URL.
// The embedding page should access window.config and window.app on the iframe.

// Stubbs the Zombie in Rebel Without a Pulse
export function init() {}
export function onFrame() {}
export function render() {}

// Make index.ts happy
export const isInConfigScreen = () => false;
