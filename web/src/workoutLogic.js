const EXERCISE_KINDS = new Set(['strength', 'timed', 'cardio', 'bodyweight']);

function canonicalize(_, value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]]),
    );
  }
  return value;
}

/**
 * Order-independent deep equality for workout session drafts and exercises.
 */
export function compareDrafts(a, b) {
  return JSON.stringify(a, canonicalize) === JSON.stringify(b, canonicalize);
}

/**
 * Infer exercise input column kind (`strength` | `timed` | `cardio` | `bodyweight`)
 * from explicit `exercise.kind` or set measurement fields for legacy drafts.
 */
export function inferExerciseKind(exercise) {
  if (exercise && EXERCISE_KINDS.has(exercise.kind)) {
    return exercise.kind;
  }
  const sets = Array.isArray(exercise?.sets) ? exercise.sets : [];
  const entries = sets.length > 0 ? sets : (exercise ? [exercise] : []);
  if (entries.some((s) => s?.distance_meters != null)) {
    return 'cardio';
  }
  if (entries.some((s) => s?.duration_seconds != null && s?.reps == null)) {
    return 'timed';
  }
  return 'strength';
}

function mergeScalar(baseVal, localVal, remoteVal) {
  const localChanged = localVal !== baseVal;
  const remoteChanged = remoteVal !== baseVal;
  if (localChanged && remoteChanged && localVal !== remoteVal) {
    return { conflict: true };
  }
  return { conflict: false, value: remoteChanged ? remoteVal : localVal };
}

const SET_MERGE_FIELDS = ['reps', 'weight', 'duration_seconds', 'distance_meters', 'detail', 'done'];

function normalizeSetField(set, field) {
  if (field === 'done') return Boolean(set?.done);
  const val = set?.[field];
  return val === undefined ? null : val;
}

function mergeSingleSet(baseSet, localSet, remoteSet) {
  const merged = { ...localSet };
  for (const field of SET_MERGE_FIELDS) {
    const res = mergeScalar(
      normalizeSetField(baseSet, field),
      normalizeSetField(localSet, field),
      normalizeSetField(remoteSet, field),
    );
    if (res.conflict) return { conflict: true };
    if (field === 'done') {
      merged.done = Boolean(res.value);
    } else if (res.value === null) {
      merged[field] = null;
    } else {
      merged[field] = res.value;
    }
  }
  return { conflict: false, set: merged };
}

function mergeSetLists(baseSets = [], localSets = [], remoteSets = []) {
  const localChanged = !compareDrafts(localSets, baseSets);
  const remoteChanged = !compareDrafts(remoteSets, baseSets);
  if (!localChanged) return { conflict: false, sets: remoteSets };
  if (!remoteChanged) return { conflict: false, sets: localSets };
  if (compareDrafts(localSets, remoteSets)) return { conflict: false, sets: remoteSets };

  const baseLen = baseSets.length;
  const localLen = localSets.length;
  const remoteLen = remoteSets.length;

  // Allow merging when lengths match or when at most one side appended sets to the same base prefix
  const localGrewOnly = localLen > baseLen && remoteLen === baseLen;
  const remoteGrewOnly = remoteLen > baseLen && localLen === baseLen;
  if (!(localLen === baseLen && remoteLen === baseLen) && !localGrewOnly && !remoteGrewOnly) {
    return { conflict: true };
  }

  const merged = [];
  for (let i = 0; i < baseLen; i += 1) {
    const res = mergeSingleSet(baseSets[i], localSets[i], remoteSets[i]);
    if (res.conflict) return { conflict: true };
    merged.push(res.set);
  }
  if (localGrewOnly) {
    merged.push(...localSets.slice(baseLen));
  } else if (remoteGrewOnly) {
    merged.push(...remoteSets.slice(baseLen));
  }
  return { conflict: false, sets: merged };
}

function mergeExercise(baseEx, localEx, remoteEx) {
  const nameMerge = mergeScalar(baseEx.name, localEx.name, remoteEx.name);
  if (nameMerge.conflict) return { conflict: true };

  const baseKind = baseEx.kind ?? null;
  const localKind = localEx.kind ?? null;
  const remoteKind = remoteEx.kind ?? null;
  const kindChangedLocal = localKind !== baseKind;
  const kindChangedRemote = remoteKind !== baseKind;
  if (kindChangedLocal && kindChangedRemote && localKind !== remoteKind) {
    return { conflict: true };
  }

  const setsMerge = mergeSetLists(baseEx.sets || [], localEx.sets || [], remoteEx.sets || []);
  if (setsMerge.conflict) {
    return { conflict: true };
  }

  const merged = {
    ...localEx,
    id: localEx.id,
    name: nameMerge.value,
    sets: setsMerge.sets,
  };
  if (kindChangedRemote) {
    if (remoteEx.kind === undefined) delete merged.kind;
    else merged.kind = remoteEx.kind;
  }
  return { conflict: false, exercise: merged };
}

/**
 * Three-way merge between `base` (last synced revision), `local` (dirty widget edits),
 * and `remote` (latest stored draft, e.g. edits from a different tab).
 *
 * Returns:
 * - `{ status: 'accept', session: remote }` when local has no edits (or matches remote)
 * - `{ status: 'merged', session }` when edits merge without conflict
 * - `{ status: 'conflict' }` when both local and remote edited conflicting fields/sets
 */
export function mergeWorkoutDraft(base, local, remote) {
  if (!remote) return { status: 'conflict' };
  if (compareDrafts(local, remote)) {
    return { status: 'accept', session: remote };
  }
  if (!base) {
    return { status: 'conflict' };
  }
  if (compareDrafts(local, base)) {
    return { status: 'accept', session: remote };
  }

  const titleMerge = mergeScalar(base.title, local.title, remote.title);
  if (titleMerge.conflict) return { status: 'conflict' };

  const descMerge = mergeScalar(
    base.description ?? null,
    local.description ?? null,
    remote.description ?? null,
  );
  if (descMerge.conflict) return { status: 'conflict' };

  const baseById = new Map((base.exercises || []).map((ex) => [ex.id, ex]));
  const localById = new Map((local.exercises || []).map((ex) => [ex.id, ex]));
  const remoteById = new Map((remote.exercises || []).map((ex) => [ex.id, ex]));

  const mergedById = new Map();
  const survivingSharedIds = new Set();

  for (const [id, baseEx] of baseById.entries()) {
    const localEx = localById.get(id);
    const remoteEx = remoteById.get(id);

    if (!remoteEx && localEx) {
      if (!compareDrafts(localEx, baseEx)) return { status: 'conflict' };
      continue;
    }
    if (!localEx && remoteEx) {
      if (!compareDrafts(remoteEx, baseEx)) return { status: 'conflict' };
      continue;
    }
    if (!localEx && !remoteEx) {
      continue;
    }

    const res = mergeExercise(baseEx, localEx, remoteEx);
    if (res.conflict) return { status: 'conflict' };
    mergedById.set(id, res.exercise);
    survivingSharedIds.add(id);
  }

  for (const [id, remoteEx] of remoteById.entries()) {
    if (baseById.has(id)) continue;
    const localEx = localById.get(id);
    if (localEx && !compareDrafts(localEx, remoteEx)) {
      return { status: 'conflict' };
    }
  }

  const baseSharedOrder = (base.exercises || []).filter((e) => survivingSharedIds.has(e.id)).map((e) => e.id);
  const localSharedOrder = (local.exercises || []).filter((e) => survivingSharedIds.has(e.id)).map((e) => e.id);
  const remoteSharedOrder = (remote.exercises || []).filter((e) => survivingSharedIds.has(e.id)).map((e) => e.id);

  const localReordered = JSON.stringify(localSharedOrder) !== JSON.stringify(baseSharedOrder);
  const remoteReordered = JSON.stringify(remoteSharedOrder) !== JSON.stringify(baseSharedOrder);

  if (
    localReordered &&
    remoteReordered &&
    JSON.stringify(localSharedOrder) !== JSON.stringify(remoteSharedOrder)
  ) {
    return { status: 'conflict' };
  }

  let mergedExercises;
  if (remoteReordered && !localReordered) {
    mergedExercises = [];
    for (const remoteEx of remote.exercises || []) {
      if (mergedById.has(remoteEx.id)) mergedExercises.push(mergedById.get(remoteEx.id));
      else if (!baseById.has(remoteEx.id)) mergedExercises.push(remoteEx);
    }
    let anchor = -1;
    for (const localEx of local.exercises || []) {
      const idx = mergedExercises.findIndex((item) => item.id === localEx.id);
      if (idx >= 0) anchor = idx;
      else if (!baseById.has(localEx.id) && !remoteById.has(localEx.id)) {
        mergedExercises.splice(++anchor, 0, localEx);
      }
    }
  } else {
    mergedExercises = [];
    for (const localEx of local.exercises || []) {
      if (mergedById.has(localEx.id)) mergedExercises.push(mergedById.get(localEx.id));
      else if (!baseById.has(localEx.id)) mergedExercises.push(localEx);
    }
    let anchor = -1;
    for (const remoteEx of remote.exercises || []) {
      const idx = mergedExercises.findIndex((item) => item.id === remoteEx.id);
      if (idx >= 0) anchor = idx;
      else if (!baseById.has(remoteEx.id)) {
        mergedExercises.splice(++anchor, 0, remoteEx);
      }
    }
  }

  if (mergedExercises.length === 0 && (base.exercises || []).length > 0) {
    return { status: 'conflict' };
  }

  return {
    status: 'merged',
    session: {
      ...local,
      title: titleMerge.value,
      description: descMerge.value,
      exercises: mergedExercises,
    },
  };
}
