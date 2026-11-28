import { thisWorld } from './state';
import * as canvas from './canvas';
import * as app from './app';
import * as persistence from './persistence';
import * as tablet from './tablet';
import * as demos from './demos';
import * as mouseAndKeyboard from './mouseAndKeyboard';
import * as embed from './embed';
import { isTablet } from './helpers';

canvas.init(document.getElementById('canvas') as HTMLCanvasElement);

const params = new URLSearchParams(window.location.search);
const controller = params.has('embed')
  ? embed
  : isTablet()
    ? tablet
    : mouseAndKeyboard;
controller.init();

function onFrame() {
  // TODO: consider only calling this when config().undo is true
  const origWorld = thisWorld();
  origWorld.seal();

  controller.onFrame();
  app.onFrame();

  canvas.clear();
  controller.render();
  if (controller.isInConfigScreen()) {
    canvas.withGlobalAlpha(0.25, () => app.render());
  } else {
    app.render();
  }

  const newWorld = thisWorld();
  if (newWorld !== origWorld && !newWorld.hasWrites()) {
    origWorld.disown(newWorld);
    origWorld.goInto();
  }

  requestAnimationFrame(onFrame);
}

onFrame();

(window as any).app = app;
(window as any).demos = demos;
(window as any).persistence = persistence;
