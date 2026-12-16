import config from './config';
import scope from './scope';
import { Constraint } from './constraints';
import { Handle } from './things';
import { List, Var } from './state';

export default class ConstraintSet {
  private readonly _constraints = new Var(new List<Constraint>());

  get constraints() {
    return this._constraints.value;
  }

  set constraints(newConstraints: List<Constraint>) {
    this._constraints.value = newConstraints;
  }

  add(constraint: Constraint) {
    const sig = constraint.signature;
    if (!this.constraints.find((c) => c.signature === sig)) {
      // only add if it's not a duplicate
      this.constraints.unshift(constraint);
    }
  }

  remove(constraintToRemove: Constraint) {
    this.constraints = this.constraints.filter((constraint) => constraint !== constraintToRemove);
  }

  clear() {
    this.constraints = new List();
  }

  isEmpty() {
    return this.constraints.isEmpty();
  }

  replaceHandle(oldHandle: Handle, newHandle: Handle) {
    const constraints = this.constraints;
    this.constraints = new List();
    constraints.forEach((constraint) => {
      constraint.replaceHandle(oldHandle, newHandle);
      this.add(constraint);
    });
  }

  forEach(fn: (constraint: Constraint) => void) {
    this.constraints.forEach(fn);
  }

  forEachVar(fn: (v: Var<any>) => void) {
    this.constraints.forEach((c) => c.forEachVar(fn));
  }

  relax(vars: Set<Var<number>>) {
    this.forEach((c) => c.preRelax());
    const epsilon = scope.scale > 0 ? 1 / scope.scale : 1;
    const constraintsByVar = this.constraintsByVar();
    let ans = false;
    for (const v of vars) {
      ans = this.relaxWithVar(v, epsilon, constraintsByVar.get(v) ?? []) || ans;
    }
    return ans;
  }

  totalSquaredError(constraints = this.constraints) {
    return this.computeError(constraints);
  }

  probeRelaxationDeltas(vars: Iterable<Var<number>>) {
    this.forEach((c) => c.preRelax());
    const epsilon = scope.scale > 0 ? 1 / scope.scale : 1;
    const constraintsByVar = this.constraintsByVar();
    const deltas = new Map<Var<number>, number>();
    for (const v of vars) {
      deltas.set(v, this.relaxationStep(v, epsilon, constraintsByVar.get(v) ?? []));
    }
    return deltas;
  }

  // An optimization: changing v only changes the errors of the constraints that involve it,
  // so we only need to add those up to see if a step in v is an improvement. (The rest of the
  // total error is the same before and after the step, so the answer doesn't change.)
  private constraintsByVar() {
    const ans = new Map<Var<number>, Constraint[]>();
    this.forEach((c) => {
      const vars = new Set<Var<number>>();
      c.forEachHandle((h) => h.forEachRelaxableVar((v) => vars.add(v)));
      c.forEachThing((t) => t.forEachRelaxableVar((v) => vars.add(v)));
      for (const v of vars) {
        let cs = ans.get(v);
        if (!cs) {
          cs = [];
          ans.set(v, cs);
        }
        cs.push(c);
      }
    });
    return ans;
  }

  private relaxWithVar(v: Var<number>, epsilon: number, constraints: Constraint[]) {
    const step = this.relaxationStep(v, epsilon, constraints);
    if (step !== 0) {
      v.value += step;
      return true;
    }
    return false;
  }

  // Try a step of epsilon (one pixel). If that's too big to help (both +epsilon and
  // -epsilon make things worse), try half of it, and so on, down to about a thousandth
  // of a pixel. We have to go that small because when vars are chained together by
  // constraints, each one can only move once its neighbor has moved, and it needs a
  // step about half the size of the one its neighbor just took.
  // (config().maxStepHalvings is 10 by default. Raising it, e.g., to 16, makes the solver
  // keep refining after the point where it would normally stop.)
  private relaxationStep(v: Var<number>, epsilon: number, constraints: Constraint[]) {
    for (let n = 0; n < config().maxStepHalvings; n++) {
      const step = this.relaxationStepOfSize(v, epsilon, constraints);
      if (step !== 0) {
        return step;
      }
      epsilon /= 2;
    }
    return 0;
  }

  private relaxationStepOfSize(v: Var<number>, epsilon: number, constraints: Constraint[]) {
    // The error is a sum of squares, so the improvement we can expect from a step of
    // epsilon shrinks like epsilon^2 -- the threshold has to shrink the same way.
    const minWorthwhileErrorImprovement = config().minWorthwhileErrorImprovement * epsilon ** 2;

    const origValue = v.value;
    const errorToBeat = this.computeError(constraints) - minWorthwhileErrorImprovement;

    v.value = origValue + epsilon;
    const ePlusEpsilon = this.computeError(constraints);

    v.value = origValue - epsilon;
    const eMinusEpsilon = this.computeError(constraints);

    v.value = origValue;

    if (ePlusEpsilon < Math.min(errorToBeat, eMinusEpsilon)) {
      return epsilon;
    } else if (eMinusEpsilon < Math.min(errorToBeat, ePlusEpsilon)) {
      return -epsilon;
    }
    return 0;
  }

  private computeError(constraints: Iterable<Constraint>) {
    let e = 0;
    for (const c of constraints) {
      e += c.computeError() ** 2;
    }
    return e;
  }
}
