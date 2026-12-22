import config from './config';
import scope from './scope';
import * as status from './status';
import { lettersDo } from './font';
import {
  EqualDistanceConstraint,
  FixedDistanceConstraint,
  FixedPointConstraint,
  HorizontalOrVerticalConstraint,
  PointInstanceConstraint,
  PointOnArcConstraint,
  PointOnLineConstraint,
  SizeConstraint,
  WeightConstraint,
} from './constraints';
import ConstraintSet from './ConstraintSet';
import { Position, boundingBox, pointDist, rotateAround, scaleAround } from './helpers';
import { Arc, Handle, Instance, Line, Thing } from './things';
import { thisWorld, List, Var } from './state';
import { drawHollowPoint, drawPoint } from './canvas';

export class Drawing {
  private readonly _things = new Var(new List<Thing>());

  get things() {
    return this._things.value;
  }

  set things(newThings: List<Thing>) {
    this._things.value = newThings;
  }

  private readonly _attachers = new Var(new List<Handle>());

  get attachers() {
    return this._attachers.value;
  }

  set attachers(newAttachers: List<Handle>) {
    this._attachers.value = newAttachers;
  }

  readonly constraints = new ConstraintSet();

  clear() {
    this.things = new List();
    this.attachers = new List();
    this.constraints.clear();
  }

  isEmpty() {
    return this.things.isEmpty();
  }

  relax() {
    return this.constraints.relax(this.getRelaxableVars());
  }

  render(transform = scope.toScreenPosition, color?: string, depth = 0) {
    if (depth > config().maxDepth) {
      return;
    }

    // render the instances first, then this drawing's own things, so that the
    // latter (e.g., attachers that happen to be instance points) end up on top
    this.things.forEach((t) => {
      if (t instanceof Instance) {
        t.render(transform, color, depth + 1);
      }
    });
    this.things.forEach((t) => {
      if (!(t instanceof Instance)) {
        t.render(transform, color, depth + 1);
      }
    });
    if (depth === 0) {
      // an attacher that is also an instance point is drawn as a ring,
      // so that the instance point (drawn above) shows through
      const instancePoints = new Set<Handle>();
      this.things.forEach((t) => {
        if (t instanceof Instance) {
          t.attachers.forEach((h) => instancePoints.add(h));
        }
      });
      if (config().showInstanceSideAttachers) {
        // (SHIFT+Z hides these, too)
        this.attachers.forEach((h) => {
          const draw = instancePoints.has(h) ? drawHollowPoint : drawPoint;
          draw(h, config().masterSideAttacherColor, transform);
        });
      }
      this.constraints.forEach((c) => {
        if (c instanceof FixedDistanceConstraint && config().showDistanceConstraintLabels) {
          let e = (c.computeError() * config().distanceConstraintLabelMultiplier).toFixed();
          if (e === '-0') {
            e = '0';
          }
          this.drawText(
            e,
            config().distanceConstraintTextScale /** pointDist(c.a, c.b)) / 250*/,
            transform({
              x: c.a.x + config().distanceConstraintLabelPct * (c.b.x - c.a.x),
              y: c.a.y + config().distanceConstraintLabelPct * (c.b.y - c.a.y),
            }),
          );
        }
      });
    }
  }

  contains(drawing: Drawing) {
    if (this === drawing) {
      return true;
    }
    for (const thing of this.things) {
      if (thing instanceof Instance && thing.master.contains(drawing)) {
        return true;
      }
    }
    return false;
  }

  addInstance(master: Drawing, { x, y }: Position, size: number, angle: number) {
    const instance = new Instance(master, x, y, size, angle, this);
    this.things.unshift(instance);
    return instance;
  }

  resizeInstanceAt(pos: Position, scaleMultiplier: number) {
    const thing = this.thingAt(pos);
    if (!(thing instanceof Instance)) {
      return false;
    }

    thing.scale *= scaleMultiplier;
    for (const attacher of thing.attachers) {
      const { x, y } = scaleAround(attacher, thing, scaleMultiplier);
      attacher.x = x;
      attacher.y = y;
    }
    return true;
  }

  rotateInstanceAt(pos: Position, dAngle: number) {
    const thing = this.thingAt(pos);
    if (!(thing instanceof Instance)) {
      return false;
    }

    thing.angle += dAngle;
    for (const attacher of thing.attachers) {
      const { x, y } = rotateAround(attacher, thing, dAngle);
      attacher.x = x;
      attacher.y = y;
    }
    return true;
  }

  addLine(aPos: Position, bPos: Position, isGuide = false, snap = true) {
    const line = new Line(aPos, bPos, isGuide);
    if (!isGuide && snap) {
      this.mergeAndAddImplicitConstraints(line.a);
      this.mergeAndAddImplicitConstraints(line.b);
    }
    for (const thing of this.things) {
      thing.forEachHandle((h) => {
        if (h !== line.a && h !== line.b && line.contains(h)) {
          this.constraints.add(new PointOnLineConstraint(h, line.a, line.b));
        }
      });
    }
    this.things.unshift(line);
    return line;
  }

  addArc(aPos: Position, bPos: Position, cPos: Position, snap = true) {
    const arc = new Arc(aPos, bPos, cPos);
    if (snap) {
      this.mergeAndAddImplicitConstraints(arc.c);
      this.mergeAndAddImplicitConstraints(arc.a);
      this.mergeAndAddImplicitConstraints(arc.b);
    }
    this.constraints.add(new EqualDistanceConstraint(arc.a, arc.c, arc.b, arc.c));
    for (const thing of this.things) {
      thing.forEachHandle((h) => {
        if (h !== arc.a && h !== arc.b && h !== arc.c && arc.contains(h)) {
          this.constraints.add(new PointOnArcConstraint(h, arc.a, arc.b, arc.c));
        }
      });
    }
    this.things.unshift(arc);
    return arc;
  }

  mergeAndAddImplicitConstraints(handle: Handle) {
    const thingsToIgnore = new Set<Thing>();
    for (const thing of this.things) {
      thing.forEachHandle((h) => {
        if (h !== handle && h.contains(handle)) {
          this.replaceHandle(h, handle);
          thingsToIgnore.add(thing);
        }
      });
    }

    for (const thing of this.things) {
      if (thingsToIgnore.has(thing) || !thing.contains(handle)) {
        // skip
      } else if (thing instanceof Line) {
        this.constraints.add(new PointOnLineConstraint(handle, thing.a, thing.b));
        if (config().showImplicitConstraints) {
          status.set('(point on line)', handle, thing);
        }
      } else if (thing instanceof Arc && handle !== thing.a && handle !== thing.b) {
        this.constraints.add(new PointOnArcConstraint(handle, thing.a, thing.b, thing.c));
        if (config().showImplicitConstraints) {
          status.set('(point on arc)', handle, thing);
        }
      }
    }
  }

  replaceHandle(oldHandle: Handle, newHandle: Handle) {
    this.things.forEach((thing) => thing.replaceHandle(oldHandle, newHandle));
    this.attachers = this.attachers.map((a) => (a === oldHandle ? newHandle : a));
    this.constraints.replaceHandle(oldHandle, newHandle);
  }

  delete(pointerPos: Position) {
    const deletedThing = this.thingAt(pointerPos);
    if (deletedThing) {
      return this.deleteThing(deletedThing);
    } else {
      return false;
    }
  }

  deleteThing(deletedThing: Thing) {
    this.things = this.things.filter((thing) => thing !== deletedThing);
    status.set('delete', deletedThing);
    return true;
  }

  fixedPoint(pointerPos: Position) {
    const h = this.handleAt(pointerPos, null);
    if (h) {
      this.constraints.add(new FixedPointConstraint(h));
      status.set('fixed point', h);
      return true;
    } else {
      return false;
    }
  }

  // In Sketchpad, moving an object with the light pen unfixes it (thesis, Appendix B).
  unfix(thing: Thing) {
    const handles = new Set<Handle>();
    thing.forEachHandle((h) => handles.add(h));
    const unfixed: Handle[] = [];
    this.constraints.forEach((c) => {
      if (c instanceof FixedPointConstraint) {
        c.forEachHandle((h) => {
          if (handles.has(h)) {
            this.constraints.remove(c);
            unfixed.push(h);
          }
        });
      }
    });
    if (unfixed.length > 0) {
      status.set('unfixed', unfixed[0]);
    }
  }

  weight(pointerPos: Position) {
    const h = this.handleAt(pointerPos, null);
    if (h) {
      this.constraints.add(new WeightConstraint(h));
      status.set('weight', h);
      return true;
    } else {
      return false;
    }
  }

  fixedDistance(pointerPos: Position) {
    const thing = this.thingAt(pointerPos);
    if (thing instanceof Line) {
      this.constraints.add(new FixedDistanceConstraint(thing.a, thing.b));
      status.set('fixed distance', thing);
      return true;
    } else {
      return false;
    }
  }

  horizontalOrVertical(pointerPos: Position) {
    const thing = this.thingAt(pointerPos);
    if (thing instanceof Line) {
      this.constraints.add(new HorizontalOrVerticalConstraint(thing.a, thing.b));
      status.set('', thing);
      return true;
    } else {
      return false;
    }
  }

  fullSize(pointerPos: Position) {
    const thing = this.thingAt(pointerPos);
    if (thing instanceof Instance) {
      this.constraints.add(new SizeConstraint(thing));
      status.set('full size', thing);
      return true;
    } else {
      return false;
    }
  }

  dismember(pointerPos: Position) {
    const thing = this.thingAt(pointerPos);
    if (thing instanceof Instance) {
      this.inline(thing);
      status.set('dismember', thing);
      return true;
    } else {
      return false;
    }
  }

  dismemberAllInstances() {
    while (true) {
      let didSomething = false;
      for (const t of this.things) {
        if (t instanceof Instance) {
          didSomething = true;
          this.inline(t);
        }
      }
      if (!didSomething) {
        break;
      }
    }
  }

  private inline(instance: Instance) {
    const { things, constraints } = instance.master;
    const handleMap = new Map<Handle, Handle>();
    const thingMap = new Map<Thing, Thing>();
    for (const thing of things) {
      if (thing instanceof Line) {
        const line = this.addLine(
          instance.transform(thing.a),
          instance.transform(thing.b),
          thing.isGuide,
        );
        handleMap.set(thing.a, line.a);
        handleMap.set(thing.b, line.b);
      } else if (thing instanceof Arc) {
        const arc = this.addArc(
          instance.transform(thing.a),
          instance.transform(thing.b),
          instance.transform(thing.c),
        );
        handleMap.set(thing.a, arc.a);
        handleMap.set(thing.b, arc.b);
        handleMap.set(thing.c, arc.c);
      } else if (thing instanceof Instance) {
        const newInstance = this.addInstance(
          thing.master,
          instance.transform(thing), // move the center to the right place
          instance.scale * thing.size,
          instance.angle + thing.angle,
        )!;
        thingMap.set(thing, newInstance);
      } else {
        throw new Error('unsupported thing type: ' + thing.constructor.name);
      }
    }

    constraints.forEach((c) => {
      this.constraints.add(c.map(thingMap, handleMap, instance.transform));
    });

    this.things = this.things.filter((thing) => thing !== instance);
  }

  snap(pos: Position, dragThing?: Thing, snapPos?: Position) {
    const handle = this.handleAt(pos, dragThing);
    if (handle) {
      updatePosAndDragThing(handle);
      return 'H';
    }

    if (snapPos) {
      const dist = pointDist(pos, snapPos);
      if (dist <= config().closeEnough / scope.scale) {
        updatePosAndDragThing(snapPos);
        return 'H';
      }
    }

    let dest: Position | null = null;
    const signature: string[] = [];
    thisWorld().doInTempChild(() => {
      const constraints = new ConstraintSet();
      const snappedPos = new Handle(pos);
      const vars = new Set<Var<number>>();
      snappedPos.forEachRelaxableVar((v) => vars.add(v));

      for (const thing of this.things) {
        if (
          thing === dragThing ||
          (dragThing instanceof Handle && hasHandle(thing, dragThing)) ||
          !thing.contains(pos)
        ) {
          // ignore
        } else if (thing instanceof Line) {
          constraints.add(new PointOnLineConstraint(snappedPos, thing.a, thing.b));
          signature.push('L');
        } else if (thing instanceof Arc) {
          constraints.add(new PointOnArcConstraint(snappedPos, thing.a, thing.b, thing.c));
          signature.push('A');
        }
      }

      if (constraints.isEmpty()) {
        return;
      }

      while (constraints.relax(vars)) {
        // keep going
      }
      dest = { x: snappedPos.x, y: snappedPos.y };
    });
    if (dest) {
      updatePosAndDragThing(dest);
    }
    return signature.join();

    function updatePosAndDragThing(dest: Position) {
      if (dragThing) {
        const dx = dest.x - dragThing.x;
        const dy = dest.y - dragThing.y;
        dragThing.moveBy(dx, dy);
      }
      pos.x = dest.x;
      pos.y = dest.y;
    }

    function hasHandle(t: Thing, h: Handle) {
      let ans = false;
      t.forEachHandle((th) => {
        if (th === h) {
          ans = true;
        }
      });
      return ans;
    }
  }

  handleAt(pos: Position, dragThing: Thing | null = null): Handle | null {
    let minDist = Infinity;
    let nearestHandle: Handle | null = null;
    for (const thing of this.things) {
      thing.forEachHandle((h) => {
        if (h !== dragThing && h.contains(pos)) {
          const dist = pointDist(pos, h);
          if (dist < minDist) {
            nearestHandle = h;
            minDist = dist;
          }
        }
      });
    }
    return nearestHandle;
  }

  thingAt(pos: Position): Thing | null {
    let minDist = Infinity;
    let ans: Thing | null = null;
    for (const thing of this.things) {
      if (thing.contains(pos)) {
        const dist = thing.distanceTo(pos);
        if (dist < minDist) {
          ans = thing;
          minDist = dist;
        }
      }
    }
    return ans;
  }

  leave() {
    this.center();
    // TODO: move instances to correct for the master's re-centering?
    // if so, this should happen every time a master changes, really
    // (think about recursive instances, etc.)
  }

  center() {
    const { topLeft, bottomRight } = this.boundingBox();
    const dx = -(topLeft.x + bottomRight.x) / 2;
    const dy = -(topLeft.y + bottomRight.y) / 2;
    for (const h of this.getPositions()) {
      h.x += dx;
      h.y += dy;
    }
  }

  boundingBox(stopAt: Drawing = this): { topLeft: Position; bottomRight: Position } {
    const ps = [...this.getPositions(false)];
    for (const thing of this.things) {
      if (thing instanceof Arc) {
        ps.push(...thing.getBoundingBoxPoints());
      } else if (thing instanceof Instance && thing.master !== stopAt) {
        const { topLeft, bottomRight } = thing.boundingBox(stopAt);
        // an instance of an empty master has no extent, so its bounding box isn't finite --
        // leave it out (the instance's own position is already in ps)
        if ([topLeft.x, topLeft.y, bottomRight.x, bottomRight.y].every(Number.isFinite)) {
          ps.push(topLeft);
          ps.push(bottomRight);
        }
      }
    }
    return boundingBox(ps);
  }

  get size() {
    let size2 = 0;
    for (const { x, y } of this.getPositions()) {
      size2 = Math.max(size2, Math.pow(x, 2) + Math.pow(y, 2));
    }
    return Math.sqrt(size2) * 2;
  }

  getHandle(handleIdx: number) {
    let handle: Handle;
    let idx = 0;
    for (const thing of this.things) {
      thing.forEachHandle((h) => {
        if (idx++ === handleIdx) {
          handle = h;
        }
      });
    }
    return handle!;
  }

  private getPositions(includeArcCenters = true) {
    const ps = new Set<Position>();
    for (const thing of this.things) {
      if (thing instanceof Instance) {
        ps.add(thing);
      }
      thing.forEachHandle((h) => {
        if (!(thing instanceof Arc) || includeArcCenters || h !== thing.c) {
          ps.add(h);
        }
      });
    }
    return ps;
  }

  forEachVar(fn: (v: Var<any>) => void) {
    this.constraints.forEachVar(fn);
    fn(this._things);
    this.things.forEachVar(fn);
    this.things.forEach((t) => t.forEachVar(fn));
    fn(this._attachers);
    this.attachers.forEachVar(fn);
    this.attachers.forEach((a) => a.forEachVar(fn));
  }

  private getRelaxableVars() {
    // fixed points are left out of constraint satisfaction, as in Sketchpad
    const fixedVars = new Set<Var<number>>();
    this.constraints.forEach((c) => {
      if (c instanceof FixedPointConstraint) {
        c.p.forEachRelaxableVar((v) => fixedVars.add(v));
      }
    });
    const vars = new Set<Var<number>>();
    for (const thing of this.things) {
      thing.forEachRelaxableVar((v) => {
        if (!fixedVars.has(v)) {
          vars.add(v);
        }
      });
    }
    return vars;
  }

  onAttacherAdded(m: Drawing, a: Handle) {
    // add point-instance constraint and instance-side attacher to every instance of m
    for (const thing of this.things) {
      if (thing instanceof Instance && thing.master === m) {
        thing.addAttacher(a, this);
      }
    }
  }

  onAttacherRemoved(m: Drawing, a: Handle) {
    // remove point-instance constraint and instance-side attacher from every instance of m
    this.constraints.forEach((constraint) => {
      if (constraint instanceof PointInstanceConstraint && constraint.masterPoint === a) {
        const { instance, instancePoint } = constraint;
        instance.attachers = instance.attachers.filter((h) => h !== instancePoint);
        this.constraints.remove(constraint);
      }
    });
  }

  drawText(text: string, scale: number, pos: Position) {
    lettersDo(text, scale, (letter, x0, ls) =>
      letter.render(
        ({ x, y }) => ({
          x: x * ls + x0 - scope.center.x + pos.x,
          y: -y * ls + pos.y,
        }),
        undefined,
        1,
      ),
    );
  }
}

(window as any).Drawing = Drawing;
